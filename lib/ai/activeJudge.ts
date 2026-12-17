/**
 * lib/ai/activeJudge.ts
 *
 * IA Juíza Ativa (Comitê de Risco Gemini 2.5 Flash) com Proteção de Cota:
 * - NÃO roda em cada tick ou em mercado parado (evita estourar limite gratuito do Gemini).
 * - É acionada SOMENTE quando o Motor Matemático (4 Pilares) detecta um Pré-Alerta
 *   ou Candidato Forte de entrada.
 * - Recebe o raio-X completo (últimas velas, Macro HTF real, cluster DonForex/Fibo/POC,
 *   RSI, ADX, CHOP e histórico Bayesiano) e decide: APROVAR, CAUTELA ou VETAR.
 * - Possui cache por (ativo|timeframe|vela|direção|fase) e guarda diária de cota (120/dia),
 *   com fallback transparente caso GEMINI_API_KEY ainda não esteja configurada.
 */

import { GoogleGenAI } from "@google/genai";
import type { Candle } from "@/components/AnalysisPipeline";

export type ActiveJudgeVerdict = "APROVAR" | "VETAR" | "CAUTELA";

export interface ActiveJudgeInput {
  asset: string;
  timeframe: string;
  direction: "CALL" | "PUT";
  stage: "PRE_ALERT" | "CONFIRMED" | "BORDERLINE_PROMOTE" | "MICRO_QUADRANT";
  candleTime: string;
  price: number;
  decimals: number;
  score: number;
  confidence: number;
  realMacroTimeframe?: string;
  realMacroTrend?: string;
  realMacroAligned?: boolean;
  institutionalZoneSummary?: string;
  institutionalClusterStrength?: number;
  wallObstacle?: string | null;
  rsiValue?: number;
  adxValue?: number;
  chopValue?: number;
  pillarsSummary?: string;
  regimeSummary?: string;
  sessionLiquiditySummary?: string;
  correlationSummary?: string;
  headroomSummary?: string;
  zoneHealthSummary?: string;
  topConfluences: string[];
  bayesianTrustLabel?: string;
  historicalMemorySummary?: string;
  recentCandles?: Candle[];
}

export interface ActiveJudgeResult {
  approved: boolean;
  verdict: ActiveJudgeVerdict;
  rationale: string;
  modelUsed: string;
  fromCache: boolean;
  geminiActive: boolean;
  /** True quando a decisão veio de resposta real ao vivo do Gemini (não fallback matemático) */
  liveAiConfirmed?: boolean;
  diagnostic?: string;
}

const JUDGE_TIMEOUT_MS = 10_000;
const JUDGE_CACHE_TTL_MS = 300_000; // 5 min: nunca reavalia a mesma vela fechada
const MAX_CALLS_PER_MINUTE = 6; // Bem abaixo do limite RPM gratuito do Gemini
const MAX_CALLS_PER_HOUR = 45; // Distribui cota ao longo de 24h sem estourar
const DAILY_MAX_CALLS = 180; // Teto diário seguro com folga para uso interativo + Cron 24/7
const RATE_LIMIT_COOLDOWN_MS = 90_000; // Circuit breaker automático se receber HTTP 429
export const GEMINI_MODELS_CASCADE: ReadonlyArray<{ model: string; disableThinking: boolean }> = [
  { model: "gemini-2.5-flash-lite", disableThinking: false },
  { model: "gemini-2.5-flash", disableThinking: true },
  { model: "gemini-flash-latest", disableThinking: false },
  { model: "gemini-3.5-flash-lite", disableThinking: false },
  { model: "gemini-3.5-flash", disableThinking: false },
  { model: "gemini-3.0-flash", disableThinking: false },
];

let discoveredModelCache: { expiresAt: number; models: string[] } | null = null;

/**
 * Descobre dinamicamente modelos Gemini Flash ativos na conta do usuário
 * (impede quebra futura caso o Google aposente um nome de modelo).
 */
export async function discoverAvailableGeminiFlashModels(apiKey: string): Promise<string[]> {
  if (discoveredModelCache && discoveredModelCache.expiresAt > Date.now()) {
    return discoveredModelCache.models;
  }
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
      { signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const candidates = (data.models ?? [])
      .filter(
        (m) =>
          typeof m.name === "string" &&
          m.name.toLowerCase().includes("gemini") &&
          m.name.toLowerCase().includes("flash") &&
          !/preview|omni|exp|tts|image|live/i.test(m.name) &&
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes("generateContent")
      )
      .map((m) => m.name!.replace(/^models\//, ""))
      .sort((a, b) => b.localeCompare(a));
    discoveredModelCache = {
      expiresAt: Date.now() + 30 * 60_000,
      models: candidates.slice(0, 6),
    };
    return discoveredModelCache.models;
  } catch {
    return [];
  }
}

export interface GeminiQuotaStatus {
  usedLastMinute: number;
  maxPerMinute: number;
  usedLastHour: number;
  maxPerHour: number;
  usedToday: number;
  maxPerDay: number;
  cooldownRemainingSec: number;
  canCallNow: boolean;
}

export interface GeminiHealthStatus {
  geminiConfigured: boolean;
  keySource: string | null;
  ok: boolean;
  modelUsed?: string;
  latencyMs?: number;
  quota?: GeminiQuotaStatus;
  error?: string;
}

function resolveGeminiKeyWithSource(): { key: string; source: string | null } {
  if (process.env.GEMINI_API_KEY?.trim()) {
    return { key: process.env.GEMINI_API_KEY.trim(), source: "GEMINI_API_KEY" };
  }
  if (process.env.GOOGLE_API_KEY?.trim()) {
    return { key: process.env.GOOGLE_API_KEY.trim(), source: "GOOGLE_API_KEY" };
  }
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()) {
    return {
      key: process.env.GOOGLE_GENERATIVE_AI_API_KEY.trim(),
      source: "GOOGLE_GENERATIVE_AI_API_KEY",
    };
  }
  return { key: "", source: null };
}

function resolveGeminiKey(): string {
  return resolveGeminiKeyWithSource().key;
}

function sanitizeGeminiError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/AIza[0-9A-Za-z_-]{10,}/g, "AIza***").slice(0, 220);
}

export async function testGeminiConnection(): Promise<GeminiHealthStatus> {
  const { key, source } = resolveGeminiKeyWithSource();
  if (!key) {
    return {
      geminiConfigured: false,
      keySource: null,
      ok: false,
      error:
        "Variável GEMINI_API_KEY não encontrada no servidor (verifique se está marcada para Production na Vercel e se fez Redeploy).",
    };
  }

  const ai = getClient(key);
  const started = Date.now();
  const errors: string[] = [];
  const tried = new Set<string>();

  const tryStep = async (model: string, disableThinking: boolean): Promise<GeminiHealthStatus | null> => {
    const stepKey = `${model}:${disableThinking}`;
    if (tried.has(stepKey)) return null;
    tried.add(stepKey);
    try {
      const response = await Promise.race([
        ai.models.generateContent({
          model,
          contents: "Responda apenas com a palavra OK.",
          config: disableThinking ? { thinkingConfig: { thinkingBudget: 0 } } : undefined,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Timeout (${JUDGE_TIMEOUT_MS / 1000}s)`)), JUDGE_TIMEOUT_MS)
        ),
      ]);
      const text = response.text?.trim() || "";
      if (text.length > 0) {
        return {
          geminiConfigured: true,
          keySource: source,
          ok: true,
          modelUsed: model,
          latencyMs: Date.now() - started,
          quota: getGeminiQuotaStatus(),
        };
      }
    } catch (err) {
      errors.push(`[${model}] ${sanitizeGeminiError(err)}`);
    }
    return null;
  };

  for (const step of GEMINI_MODELS_CASCADE) {
    const ok = await tryStep(step.model, step.disableThinking);
    if (ok) return ok;
  }

  // Fallback de auto-descoberta: consulta /v1beta/models da própria chave do usuário
  const discovered = await discoverAvailableGeminiFlashModels(key);
  for (const model of discovered) {
    const ok = await tryStep(model, false);
    if (ok) return ok;
  }

  return {
    geminiConfigured: true,
    keySource: source,
    ok: false,
    latencyMs: Date.now() - started,
    error: errors[errors.length - 1] || errors[0] || "Falha ao conectar nos modelos Gemini.",
  };
}

function extractJudgeJson(raw: string): string {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  return first !== -1 && last > first ? cleaned.slice(first, last + 1) : cleaned;
}

const judgeCache = new Map<string, { expiresAt: number; result: ActiveJudgeResult }>();
let dailyCounter = { dateKey: new Date().toISOString().slice(0, 10), count: 0 };
let recentCallTimestampsMs: number[] = [];
let rateLimitCooldownUntilMs = 0;
let cachedClient: { apiKey: string; client: GoogleGenAI } | null = null;

function getClient(apiKey: string): GoogleGenAI {
  if (!cachedClient || cachedClient.apiKey !== apiKey) {
    cachedClient = { apiKey, client: new GoogleGenAI({ apiKey }) };
  }
  return cachedClient.client;
}

function pruneSlidingWindows(now: number): void {
  const today = new Date(now).toISOString().slice(0, 10);
  if (dailyCounter.dateKey !== today) {
    dailyCounter = { dateKey: today, count: 0 };
  }
  const oneHourAgo = now - 3_600_000;
  if (recentCallTimestampsMs.length > 0) {
    recentCallTimestampsMs = recentCallTimestampsMs.filter((t) => t > oneHourAgo);
  }
}

export function getGeminiQuotaStatus(): GeminiQuotaStatus {
  const now = Date.now();
  pruneSlidingWindows(now);
  const oneMinAgo = now - 60_000;
  const usedLastMinute = recentCallTimestampsMs.filter((t) => t > oneMinAgo).length;
  const usedLastHour = recentCallTimestampsMs.length;
  const cooldownRemainingSec =
    rateLimitCooldownUntilMs > now ? Math.ceil((rateLimitCooldownUntilMs - now) / 1000) : 0;
  const canCallNow =
    cooldownRemainingSec === 0 &&
    usedLastMinute < MAX_CALLS_PER_MINUTE &&
    usedLastHour < MAX_CALLS_PER_HOUR &&
    dailyCounter.count < DAILY_MAX_CALLS;

  return {
    usedLastMinute,
    maxPerMinute: MAX_CALLS_PER_MINUTE,
    usedLastHour,
    maxPerHour: MAX_CALLS_PER_HOUR,
    usedToday: dailyCounter.count,
    maxPerDay: DAILY_MAX_CALLS,
    cooldownRemainingSec,
    canCallNow,
  };
}

export function recordGeminiRateLimitCooldown(durationMs = RATE_LIMIT_COOLDOWN_MS): void {
  rateLimitCooldownUntilMs = Math.max(rateLimitCooldownUntilMs, Date.now() + durationMs);
}

export function isGeminiQuotaError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("429") ||
    msg.includes("resource_exhausted") ||
    msg.includes("quota") ||
    msg.includes("rate limit")
  );
}

export function consumeSharedGeminiBudget(): { allowed: boolean; reason?: string } {
  const status = getGeminiQuotaStatus();
  if (status.cooldownRemainingSec > 0) {
    return {
      allowed: false,
      reason: `Escudo 429 ativo (${status.cooldownRemainingSec}s restantes)`,
    };
  }
  if (status.usedLastMinute >= MAX_CALLS_PER_MINUTE) {
    return {
      allowed: false,
      reason: `Limite preventivo/min atingido (${status.usedLastMinute}/${MAX_CALLS_PER_MINUTE})`,
    };
  }
  if (status.usedLastHour >= MAX_CALLS_PER_HOUR) {
    return {
      allowed: false,
      reason: `Limite preventivo/hora atingido (${status.usedLastHour}/${MAX_CALLS_PER_HOUR})`,
    };
  }
  if (status.usedToday >= DAILY_MAX_CALLS) {
    return {
      allowed: false,
      reason: `Limite diário preventivo atingido (${status.usedToday}/${DAILY_MAX_CALLS})`,
    };
  }
  recentCallTimestampsMs.push(Date.now());
  dailyCounter.count += 1;
  return { allowed: true };
}

export function clearActiveJudgeCache(): void {
  judgeCache.clear();
  recentCallTimestampsMs = [];
  rateLimitCooldownUntilMs = 0;
  dailyCounter = { dateKey: new Date().toISOString().slice(0, 10), count: 0 };
}

export function buildActiveJudgePrompt(input: ActiveJudgeInput): string {
  const isBorderlinePromote = input.stage === "BORDERLINE_PROMOTE";
  const isMicroQuadrant = input.stage === "MICRO_QUADRANT";

  const candlesCompact = (input.recentCandles ?? [])
    .slice(-10)
    .map((c) => {
      const o = Number(c.open);
      const h = Number(c.high);
      const l = Number(c.low);
      const cl = Number(c.close);
      const dir = cl > o ? "ALTA" : cl < o ? "BAIXA" : "DOJI";
      return `${dir}[O:${o.toFixed(input.decimals)} H:${h.toFixed(input.decimals)} L:${l.toFixed(input.decimals)} C:${cl.toFixed(input.decimals)}]`;
    })
    .join(" -> ");

  const stageHeading =
    input.stage === "PRE_ALERT"
      ? "PRÉ-ALERTA DE PREPARAÇÃO"
      : input.stage === "BORDERLINE_PROMOTE"
      ? "DESEMPATE INSTITUCIONAL (SCORE 68-74 COM CLUSTER FORTE)"
      : input.stage === "MICRO_QUADRANT"
      ? "CAMADA 3 — MICRO-QUADRANTE M15 (ENTRADA RÁPIDA M1 / 2-3 MIN)"
      : "CONFIRMAÇÃO DE ENTRADA";

  return `Você é a IA JUÍZA DE RISCO de uma mesa quantitativa de opções binárias/curto prazo (M1/M5/M15).
Sua função é ser CIRÚRGICA: qualidade e leitura limpa das velas valem mais que volume. Você atua como segunda mente viva sobre o motor matemático.

CANDIDATO ATUAL (${stageHeading}):
- Ativo: ${input.asset} (${input.timeframe}) | Direção: ${input.direction}
- Preço atual: ${input.price.toFixed(input.decimals)} | Score: ${input.score}/100 | Confiança: ${input.confidence}%
[1. AMBIENTE (SESSÃO & LIQUIDEZ)]: ${input.sessionLiquiditySummary || "Sessão regular"} | Sem bloqueio de notícia crítica 3★ ativo
[2. CORRELAÇÃO EXTERNA (BTC/DXY)]: ${input.correlationSummary || "Sem conflito externo"}
[3. ESTRUTURA & ZONA (PRICE ACTION)]:
- Macro Real (${input.realMacroTimeframe || "HTF"}): ${input.realMacroTrend || "N/A"} (Alinhado: ${input.realMacroAligned ? "SIM" : "NÃO"})
- Zonas Institucionais (DonForex SRZ/Diagonais + Admiral H1/H4/D1 + Girassol + Fibo + Volume POC): ${input.institutionalZoneSummary || "Sem cluster"} (Famílias convergentes: ${input.institutionalClusterStrength ?? 0}/5)
- Saúde da Zona (Toques): ${input.zoneHealthSummary || "Sem sinal de exaustão por múltiplos toques"}
[4. CONFLUÊNCIA TÉCNICA (INDICADORES & 4 PILARES)]:
- Contexto & Dossiê 4 Pilares (Pré-Filtrado Camada 2/3): ${input.pillarsSummary || "Não calculado"}${input.regimeSummary ? ` | Regime: ${input.regimeSummary}` : ""}
- Indicadores: RSI=${input.rsiValue ?? "N/A"} | ADX=${input.adxValue ?? "N/A"} | CHOP=${input.chopValue ?? "N/A"}
- Confluências: ${input.topConfluences.join(" • ") || "Nenhuma"}
[5. ASSIMETRIA (RISCO-RETORNO & ESPAÇO LIVRE)]: ${input.headroomSummary || (input.wallObstacle ? `Obstáculo: ${input.wallObstacle}` : "Sem parede imediata")}
[6. GATILHO FECHADO & MEMÓRIA REAL]:
- Histórico Bayesiano: ${input.bayesianTrustLabel || "Em observação"}
- Memória Real do Histórico (Supabase): ${input.historicalMemorySummary || "Sem histórico auditado ainda"}
- Últimas 10 velas fechadas: ${candlesCompact || "Indisponível"}

CRITÉRIOS DE DECISÃO:
1. VETE se as últimas 2–3 velas mostrarem força contrária agressiva (corpos grandes contra a operação sem rejeição).
2. VETE se o mercado estiver lateral/ruidoso (CHOP > 60 ou velas alternando sem direção) ou se a última vela já esticou demais (exaustão).
3. APROVE quando houver alinhamento macro + defesa limpa em zona institucional real (DonForex SRZ/Diagonal, Admiral H1/H4/D1, Girassol, Fibo ou POC) + momentum saudável.
4. MEMÓRIA REAL (AUTO-APRENDIZADO): Se a Memória Real do Supabase indicar desempenho fraco neste ativo/timeframe (< 50% WR com 4+ operações ou 3+ LOSS seguidos), seja 2x mais rigoroso e VETE na menor dúvida, pavio contra ou perda de força.${
    isBorderlinePromote
      ? "\n5. ATENÇÃO (DESEMPATE): Como o score está entre 68–74, responda APROVAR SOMENTE se a leitura de Price Action nas velas + cluster institucional estiver realmente limpa e convincente; na menor dúvida, responda CAUTELA ou VETAR."
      : isMicroQuadrant
      ? "\n5. ATENÇÃO (MICRO-QUADRANTE M15 / M1): Esta é uma micro-operação de 2–3 min dentro do quadrante de 15 minutos. Responda APROVAR SOMENTE se o micro-pullback e a retomada nas velas M1 estiverem nítidos, limpos e sem exaustão; na menor dúvida, responda CAUTELA ou VETAR."
      : ""
  }

Responda EXCLUSIVAMENTE em JSON válido:
{
  "verdict": "APROVAR" | "VETAR" | "CAUTELA",
  "rationale": "justificativa objetiva e direta em português (máximo 180 caracteres)"
}`;
}

export async function runActiveAIJudge(input: ActiveJudgeInput): Promise<ActiveJudgeResult> {
  const cacheKey = `${input.asset}|${input.timeframe}|${input.candleTime}|${input.direction}|${input.stage}`;
  const cached = judgeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.result, fromCache: true };
  }

  // Hard guard matemático antes mesmo de gastar 1 chamada de IA
  if (input.wallObstacle) {
    const blocked: ActiveJudgeResult = {
      approved: false,
      verdict: "VETAR",
      rationale: `Parede institucional detectada à frente: ${input.wallObstacle}.`,
      modelUsed: "math-guard",
      fromCache: false,
      geminiActive: Boolean(process.env.GEMINI_API_KEY?.trim()),
    };
    judgeCache.set(cacheKey, { expiresAt: Date.now() + JUDGE_CACHE_TTL_MS, result: blocked });
    return blocked;
  }

  const isBorderlinePromote = input.stage === "BORDERLINE_PROMOTE";
  const isMicroQuadrant = input.stage === "MICRO_QUADRANT";
  const requiresStrictLiveApproval = isBorderlinePromote || isMicroQuadrant;
  const apiKey = resolveGeminiKey();
  if (!apiKey) {
    const fallback: ActiveJudgeResult = {
      approved: !requiresStrictLiveApproval,
      verdict: requiresStrictLiveApproval ? "CAUTELA" : "APROVAR",
      rationale: isMicroQuadrant
        ? "Micro-Quadrante M15 (M1) exige aprovação ao vivo da IA Gemini."
        : isBorderlinePromote
        ? "Promoção de zona cinza exige IA Gemini ativa."
        : "Aprovado pelos 4 Pilares Matemáticos (adicione GEMINI_API_KEY na Vercel para ativar o Comitê Gemini).",
      modelUsed: "math-4-pillars",
      fromCache: false,
      geminiActive: false,
      liveAiConfirmed: false,
    };
    judgeCache.set(cacheKey, { expiresAt: Date.now() + JUDGE_CACHE_TTL_MS, result: fallback });
    return fallback;
  }

  const budgetCheck = consumeSharedGeminiBudget();
  if (!budgetCheck.allowed) {
    const budgetFallback: ActiveJudgeResult = {
      approved: !requiresStrictLiveApproval,
      verdict: "CAUTELA",
      rationale: `${budgetCheck.reason || "Escudo de cota IA ativo"}; ${
        requiresStrictLiveApproval
          ? "sinal restrito preservado sem aprovação ao vivo"
          : "operação validada pelos 4 Pilares Matemáticos"
      }.`,
      modelUsed: "math-budget-guard",
      fromCache: false,
      geminiActive: true,
      liveAiConfirmed: false,
    };
    return budgetFallback;
  }

  try {
    const ai = getClient(apiKey);
    const prompt = buildActiveJudgePrompt(input);

    let lastErr = "";
    const candidates: Array<{ model: string; disableThinking: boolean }> = [
      ...GEMINI_MODELS_CASCADE,
    ];
    let triedDiscovery = false;

    for (let idx = 0; idx < candidates.length; idx++) {
      const step = candidates[idx];
      try {
        const response = await Promise.race([
          ai.models.generateContent({
            model: step.model,
            contents: prompt,
            config: {
              responseMimeType: "application/json",
              ...(step.disableThinking ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`Gemini Judge timeout (${step.model})`)), JUDGE_TIMEOUT_MS)
          ),
        ]);

        const raw = extractJudgeJson(response.text?.trim() || "{}");
        const parsed = JSON.parse(raw) as { verdict?: string; rationale?: string };
        const normalizedVerdict: ActiveJudgeVerdict =
          parsed.verdict === "VETAR"
            ? "VETAR"
            : parsed.verdict === "CAUTELA"
            ? "CAUTELA"
            : "APROVAR";

        const result: ActiveJudgeResult = {
          approved: requiresStrictLiveApproval
            ? normalizedVerdict === "APROVAR"
            : normalizedVerdict !== "VETAR",
          verdict: normalizedVerdict,
          rationale:
            (parsed.rationale && parsed.rationale.trim().slice(0, 220)) ||
            (normalizedVerdict === "VETAR"
              ? "IA Juíza vetou por contexto desfavorável na leitura das velas recentes."
              : "Contexto estrutural e leitura de velas aprovados pela IA Juíza."),
          modelUsed: step.model,
          fromCache: false,
          geminiActive: true,
          liveAiConfirmed: true,
        };

        if (judgeCache.size > 150) {
          const firstKey = judgeCache.keys().next().value;
          if (firstKey) judgeCache.delete(firstKey);
        }
        judgeCache.set(cacheKey, { expiresAt: Date.now() + JUDGE_CACHE_TTL_MS, result });
        return result;
      } catch (innerErr) {
        lastErr = `[${step.model}] ${sanitizeGeminiError(innerErr)}`;
        if (isGeminiQuotaError(innerErr)) {
          // Proteção imediata contra 429: ativa circuit breaker de 90s e para de insistir em outros modelos
          recordGeminiRateLimitCooldown();
          break;
        }
        if (idx === candidates.length - 1 && !triedDiscovery) {
          triedDiscovery = true;
          const discovered = await discoverAvailableGeminiFlashModels(apiKey);
          for (const dm of discovered) {
            if (!candidates.some((c) => c.model === dm)) {
              candidates.push({ model: dm, disableThinking: false });
            }
          }
        }
      }
    }
    throw new Error(lastErr || "Falha em todos os modelos Gemini");
  } catch (err) {
    const diag = sanitizeGeminiError(err);
    console.warn("[ActiveAIJudge] Fallback matemático após erro Gemini:", diag);
    const fallback: ActiveJudgeResult = {
      approved: !requiresStrictLiveApproval,
      verdict: "CAUTELA",
      rationale: `Fallback matemático ativo (Gemini: ${diag.slice(0, 120)}).`,
      modelUsed: "gemini-3.5-flash-lite (fallback)",
      fromCache: false,
      geminiActive: true,
      liveAiConfirmed: false,
      diagnostic: diag,
    };
    return fallback;
  }
}
