import { NextRequest, NextResponse } from "next/server";
import { verifySessionToken, AUTH_CONFIG } from "@/lib/auth";
import {
  runLiveMarketScreener,
  type ScreenerAssetItem,
} from "@/lib/analysis/screenerService";
import {
  DEFAULT_CRON_MIN_PAYOUT_PERCENT,
  EBINEX_PRIORITY_ASSETS,
  filterAssetsByMinPayout,
  getAssetInfo,
  getAssetMeta,
} from "@/lib/market/assets";
import {
  AVAILABLE_PAYOUT_TIERS,
  DEFAULT_PAYOUT_FILTER_CONFIG,
  describePayoutFilter,
  getPayoutFilterFromPreset,
  normalizePayoutFilterConfig,
  resolvePayoutFilterAssets,
  type PayoutFilterConfig,
  type PayoutFilterPresetId,
} from "@/lib/analysis/payoutFilter";
import {
  loadCloudPatternGroups,
  loadCloudPayoutFilter,
  loadCloudTimeframeFilter,
} from "@/lib/persistence/bankrollCloudRepository";
import {
  DEFAULT_PATTERN_GROUPS_CONFIG,
  normalizePatternGroupsConfig,
  type BuiltinPatternGroupId,
  type PatternGroupId,
  type PatternGroupsConfig,
} from "@/lib/analysis/patternGroups";
import {
  buildAssetMemorySummary,
  evaluateSetupBayesianTrust,
  type HistoricalOutcomeSample,
} from "@/lib/analysis/bayesianLearning";
import {
  buildDailyTelegramSummary,
  DEFAULT_SUMMARY_TIMEZONE,
  getZonedDateParts,
} from "@/lib/analysis/dailySummaryService";
import {
  auditAndSettleAnalyses,
  createAnalysisRecord,
  listAnalysisHistory,
} from "@/lib/persistence/analysisRepository";
import { normalizeCandleDatetime } from "@/lib/analysis/candleIdentity";
import { getTimeframeSeconds } from "@/lib/analysis/signalProjection";
import { runActiveAIJudge, type ActiveJudgeResult } from "@/lib/ai/activeJudge";
import { type M15QuarterMicroSignal } from "@/lib/analysis/m15QuarterMicroEngine";
import {
  evaluateCronSignalQuality,
  isMicroQuadrantAllowedInCron,
  requiresLiveAiApproval,
} from "@/lib/analysis/cronQualityGate";
import { formatPortoVelhoTime } from "@/lib/dateUtils";

export const maxDuration = 30;

const PRIORITY_EBINEX_ASSETS = EBINEX_PRIORITY_ASSETS;

// Deduplicação em memória para chamadas rápidas consecutivas na mesma instância
const dispatchedFingerprints = new Set<string>();
const sentOutcomeIds = new Set<string>();
const sentPreAlertFingerprints = new Set<string>();
const lastAssetDispatchMs = new Map<string, number>();
const sentDailySummaryDates = new Set<string>();
const armedPreAlerts = new Map<
  string,
  {
    asset: string;
    timeframe: string;
    direction: "CALL" | "PUT";
    formingCandleTime: string;
    expectedEntryLabel: string;
    sentAtMs: number;
  }
>();

interface CronDispatchDetail {
  asset: string;
  timeframe: string;
  signal: "CALL" | "PUT";
  stage?: "PRE_ALERT" | "CONFIRMED" | "CANCELLED" | "MICRO_QUADRANT";
  tier?: "MACRO_M15" | "SNIPER_M5" | "SNIPER_M1" | "MICRO_M1_Q15";
  score: number;
  confidence: number;
  candleTime: string;
  bayesianTrust: string;
  bayesianWinRate: number;
  hourStatus: string;
  aiJudgeVerdict?: string;
  aiJudgeModel?: string;
  telegramSent: boolean;
  discordSent: boolean;
  dryRun: boolean;
  error?: string;
}

interface EbinexOrderSchedule {
  currentCandleStartMs: number;
  currentClockRO: string;
  nextEntryMs: number;
  nextEntryClockRO: string;
  nextEntryNormalizedUtc: string;
  cutoffMs: number;
  cutoffClockRO: string;
  secondsToCutoff: number;
  expiryFromCurrentClockRO: string;
  expiryFromNextClockRO: string;
  sentClockRO: string;
}

function parseUtcIsoMs(raw?: string): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const norm = trimmed.includes("T") ? trimmed : `${trimmed.replace(" ", "T")}Z`;
  const withZone = norm.endsWith("Z") || /[+-]\d{2}(?::?\d{2})?$/.test(norm) ? norm : `${norm}Z`;
  const ms = Date.parse(withZone);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Calcula exatamente o relógio operacional da Ebinex (fuso Porto Velho / RO):
 * Na Ebinex, ordens enviadas durante a vela atual entram na ABERTURA DA PRÓXIMA VELA,
 * desde que clicadas ANTES dos últimos 5 segundos (cutoff = próxima abertura - 5s).
 */
function computeEbinexOrderSchedule(params: {
  formingCandleTime?: string;
  closedCandleTime?: string;
  timeframe: string;
  expCandles: number;
  secondsRemaining?: number;
}): EbinexOrderSchedule {
  const tfMs = getTimeframeSeconds(params.timeframe) * 1000;
  const formingMs = parseUtcIsoMs(params.formingCandleTime);
  const closedMs = parseUtcIsoMs(params.closedCandleTime);
  const currentCandleStartMs =
    formingMs ??
    (closedMs !== null ? closedMs + tfMs : Math.floor(Date.now() / tfMs) * tfMs);

  const nextEntryMs = currentCandleStartMs + tfMs;
  const cutoffMs = nextEntryMs - 5_000;
  const rawRem = Number.isFinite(params.secondsRemaining)
    ? Math.max(0, Math.round(params.secondsRemaining!))
    : Math.max(0, Math.round((nextEntryMs - Date.now()) / 1000));
  const secondsToCutoff = Math.max(0, rawRem - 5);

  const exp = Math.max(1, params.expCandles);
  const expiryFromCurrentMs = currentCandleStartMs + exp * tfMs;
  const expiryFromNextMs = nextEntryMs + exp * tfMs;

  return {
    currentCandleStartMs,
    currentClockRO: formatPortoVelhoTime(new Date(currentCandleStartMs).toISOString(), false),
    nextEntryMs,
    nextEntryClockRO: formatPortoVelhoTime(new Date(nextEntryMs).toISOString(), false),
    nextEntryNormalizedUtc: new Date(nextEntryMs).toISOString().replace("T", " ").slice(0, 19),
    cutoffMs,
    cutoffClockRO: formatPortoVelhoTime(new Date(cutoffMs).toISOString(), true),
    secondsToCutoff,
    expiryFromCurrentClockRO: formatPortoVelhoTime(new Date(expiryFromCurrentMs).toISOString(), false),
    expiryFromNextClockRO: formatPortoVelhoTime(new Date(expiryFromNextMs).toISOString(), false),
    sentClockRO: formatPortoVelhoTime(new Date().toISOString(), true),
  };
}

function computeExpectedEntryLabel(formingCandleTime: string | undefined, timeframe: string): string {
  return computeEbinexOrderSchedule({
    formingCandleTime,
    timeframe,
    expCandles: 1,
  }).nextEntryClockRO;
}

function buildPreAlertTelegramHtml(params: {
  item: ScreenerAssetItem;
  direction: "CALL" | "PUT";
  timeframe: string;
  expiration: number;
  expectedEntryLabel: string;
  recommendedStakeBRL: number;
  judge: ActiveJudgeResult;
}): string {
  const { item, direction, timeframe, expiration, recommendedStakeBRL, judge } = params;
  const dirLabel = direction === "CALL" ? "COMPRA (CALL) ▲" : "VENDA (PUT) ▼";
  const displayScore = Math.min(100, Math.round(item.liveFormingScore ?? item.score));
  const displayConf = Math.min(100, Math.round(item.liveFormingConfidence ?? item.confidence));
  const confluencesText =
    (item.liveFormingConfluences?.length ? item.liveFormingConfluences : item.topConfluences)
      .slice(0, 4)
      .join(" • ") || item.pattern;

  const expCandles = Math.max(1, item.recommendedExpirationCandles ?? expiration);
  const expText = item.recommendedExpirationLabel || `${expCandles} vela(s)`;
  const sched = computeEbinexOrderSchedule({
    formingCandleTime: item.formingCandleTime,
    closedCandleTime: item.candleTime,
    timeframe,
    expCandles,
    secondsRemaining: item.secondsRemaining,
  });

  return [
    `<b>🟡 ${item.asset} • ${direction === "CALL" ? "CALL ▲" : "PUT ▼"} (${timeframe}) — PRÉ-ALERTA EBINEX</b>`,
    `━━━━━━━━━━━━━━━━━━━`,
    `📊 <b>Ativo:</b> ${item.asset} (${timeframe})`,
    `🎯 <b>Operação:</b> <code>${dirLabel}</code>`,
    `⏰ <b>Vela Alvo Ebinex (RO):</b> <b>${sched.nextEntryClockRO}</b> (enviado às ${sched.sentClockRO})`,
    `⏳ <b>Clique na Ebinex até:</b> <b>${sched.cutoffClockRO}</b> (faltam <b>~${sched.secondsToCutoff}s</b> — ANTES dos últimos 5s!)`,
    `🏁 <b>Expiração Ebinex:</b> <b>${sched.expiryFromNextClockRO} (RO)</b> • ${expText}`,
    `📈 <b>Força atual:</b> <b>${displayScore}%</b> • Conf. ${displayConf}%`,
    `🌐 <b>Macro Real (${item.realMacroTimeframe || "M15"}):</b> ${item.realMacroTrend || "ALINHADO"}`,
    item.institutionalZoneSummary
      ? `🏛️ <b>Zona Institucional:</b> ${item.institutionalZoneSummary}`
      : null,
    `💰 <b>Valor GEREN sugerido:</b> R$ ${recommendedStakeBRL.toFixed(2)}`,
    item.patternGroupLabel
      ? `📐 <b>Padrão/Grupo:</b> ${item.patternGroupLabel}`
      : null,
    `🔎 <b>Confluências:</b> ${confluencesText}`,
    `🧠 <b>IA Juíza (${judge.verdict}):</b> ${judge.rationale}`,
    `━━━━━━━━━━━━━━━━━━━`,
    `⚡ <i>Regra Ebinex: abra ${item.asset} e clique ANTES de ${sched.cutoffClockRO} (últimos 5s) para a ordem entrar na abertura exata das ${sched.nextEntryClockRO}.</i>`,
  ]
    .filter(Boolean)
    .join("\n");
}

function buildCancelTelegramHtml(params: {
  asset: string;
  timeframe: string;
  direction: "CALL" | "PUT";
  expectedEntryLabel: string;
}): string {
  return [
    `<b>⚪ ${params.asset} (${params.timeframe}) — PRÉ-ALERTA CANCELADO</b>`,
    `A vela das <b>${params.expectedEntryLabel}</b> não confirmou <code>${params.direction}</code> no fechamento.`,
    `🛡️ <b>NÃO ENTRAR</b> — capital protegido.`,
  ].join("\n");
}

function buildTelegramHtml(params: {
  item: ScreenerAssetItem;
  timeframe: string;
  expiration: number;
  recommendedStakeBRL: number;
  bayesianTrustLabel: string;
  bayesianWinRate: number;
  sampleSize: number;
  hourStatus: string;
  wasPreAlerted?: boolean;
  judge?: ActiveJudgeResult;
}): string {
  const {
    item,
    timeframe,
    expiration,
    recommendedStakeBRL,
    bayesianTrustLabel,
    bayesianWinRate,
    sampleSize,
    hourStatus,
    wasPreAlerted,
    judge,
  } = params;

  const emoji = item.signal === "CALL" ? "🟢" : "🔴";
  const displayScore = Math.min(100, Math.round(item.score));
  const confluencesText =
    item.topConfluences.length > 0 ? item.topConfluences.slice(0, 4).join(" • ") : item.pattern;
  const expCandles = Math.max(1, item.recommendedExpirationCandles ?? expiration);
  const expText = item.recommendedExpirationLabel || `${expCandles} vela(s)`;
  const sched = computeEbinexOrderSchedule({
    formingCandleTime: item.formingCandleTime,
    closedCandleTime: item.candleTime,
    timeframe,
    expCandles,
    secondsRemaining: item.secondsRemaining,
  });

  // Regra real da Ebinex: como a vela atual (currentClockRO) já está em andamento,
  // qualquer clique agora entra agendado para a PRÓXIMA vela (nextEntryClockRO), desde que antes dos últimos 5s!
  const isM1NextCandle = timeframe === "M1";
  const targetEntryClock = wasPreAlerted && !isM1NextCandle ? sched.currentClockRO : sched.nextEntryClockRO;
  const targetExpiryClock = wasPreAlerted && !isM1NextCandle ? sched.expiryFromCurrentClockRO : sched.expiryFromNextClockRO;

  const ebinexInstruction =
    wasPreAlerted && !isM1NextCandle
      ? `✅ Confirmado para quem já entrou antecipado nas <b>${sched.currentClockRO}</b> (não abrir nova ordem atrasada)`
      : `clique AGORA até <b>${sched.cutoffClockRO}</b> (faltam <b>~${sched.secondsToCutoff}s</b> — ANTES dos últimos 5s!) para entrar na abertura das <b>${sched.nextEntryClockRO}</b>`;

  const modeHeader =
    isM1NextCandle
      ? "SNIPER M1 — PRÓXIMA VELA EBINEX"
      : wasPreAlerted
      ? `CONFIRMADO NO FECHAMENTO (${timeframe})`
      : `SINAL 24/7 CONFIRMADO (${timeframe} • PRÓXIMA VELA EBINEX)`;

  return [
    `<b>${emoji} ${item.asset} • ${item.signal} (${timeframe}) — ${modeHeader}</b>`,
    `━━━━━━━━━━━━━━━━━━━`,
    `📊 <b>Ativo:</b> ${item.asset} (${timeframe})`,
    `⚡ <b>Operação:</b> <code>${item.signal}</code>`,
    `⏰ <b>Próxima Vela Ebinex (RO):</b> <b>${targetEntryClock}</b> (enviado às ${sched.sentClockRO})`,
    `⏳ <b>Janela de Clique Ebinex:</b> ${ebinexInstruction}`,
    `🏁 <b>Expiração Ebinex:</b> <b>${targetExpiryClock} (RO)</b> • ${expText}`,
    `🎯 <b>Preço Ref.:</b> ${item.price.toFixed(item.decimals)}`,
    `📈 <b>Score:</b> <b>${displayScore}%</b> (${item.classification}) • Conf. ${Math.min(100, Math.round(item.confidence))}%`,
    `🚦 <b>Janela:</b> ${item.entryPhaseLabel}`,
    item.realMacroTrend
      ? `🌐 <b>Macro Real (${item.realMacroTimeframe || "M15"}):</b> ${item.realMacroTrend}`
      : null,
    item.institutionalZoneSummary && item.institutionalZoneSummary !== "Sem cluster institucional próximo"
      ? `🏛️ <b>Zona Institucional:</b> ${item.institutionalZoneSummary}`
      : null,
    `💰 <b>Entrada GEREN:</b> R$ ${recommendedStakeBRL.toFixed(2)}`,
    `🧠 <b>Confiança Bayesiana:</b> ${bayesianTrustLabel} (${bayesianWinRate.toFixed(1)}% • n=${sampleSize})`,
    `🕒 <b>Horário (UTC):</b> ${hourStatus}`,
    `🌍 <b>Filtro Macro:</b> LIVRE (Zero notícia 3 touros)`,
    item.patternGroupLabel
      ? `📐 <b>Padrão/Grupo:</b> ${item.patternGroupLabel}`
      : null,
    `🔎 <b>Confluências:</b> ${confluencesText}`,
    judge ? `🤖 <b>IA Juíza (${judge.verdict}):</b> ${judge.rationale}` : null,
    `━━━━━━━━━━━━━━━━━━━`,
    `🤖 <i>Monitor 24/7 AI Trading Analyzer • Fonte: ${item.dataSource}</i>`,
  ]
    .filter(Boolean)
    .join("\n");
}

function buildMicroQuadrantTelegramHtml(params: {
  item: ScreenerAssetItem;
  micro: M15QuarterMicroSignal;
  recommendedStakeBRL: number;
  bayesianTrustLabel: string;
  bayesianWinRate: number;
  sampleSize: number;
  hourStatus: string;
  judge: ActiveJudgeResult;
}): string {
  const {
    item,
    micro,
    recommendedStakeBRL,
    bayesianTrustLabel,
    bayesianWinRate,
    sampleSize,
    hourStatus,
    judge,
  } = params;

  const emoji = micro.signal === "CALL" ? "🟢" : "🔴";
  const sched = computeEbinexOrderSchedule({
    formingCandleTime: item.formingCandleTime,
    closedCandleTime: item.candleTime,
    timeframe: "M1",
    expCandles: micro.expirationCandles,
    secondsRemaining: item.secondsRemaining,
  });

  const zoneText =
    item.institutionalZoneSummary && item.institutionalZoneSummary !== "Sem cluster institucional próximo"
      ? item.institutionalZoneSummary
      : micro.institutionalSummary !== "Sem cluster institucional próximo"
      ? micro.institutionalSummary
      : null;

  return [
    `<b>⚡${emoji} ${item.asset} • ${micro.signal} (M1) — MICRO-QUADRANTE M15</b>`,
    `━━━━━━━━━━━━━━━━━━━`,
    `📊 <b>Ativo:</b> ${item.asset} (M1 dentro do Quadrante M15)`,
    `🧩 <b>Setup:</b> ${micro.setupLabel}`,
    `⚡ <b>Operação:</b> <code>${micro.signal}</code>`,
    `⏰ <b>Próxima Vela Ebinex (RO):</b> <b>${sched.nextEntryClockRO}</b> (enviado às ${sched.sentClockRO})`,
    `⏳ <b>Clique na Ebinex até:</b> <b>${sched.cutoffClockRO}</b> (faltam <b>~${sched.secondsToCutoff}s</b> — ANTES dos últimos 5s!)`,
    `🏁 <b>Expiração Ebinex:</b> <b>${sched.expiryFromNextClockRO} (RO)</b> • ${micro.expirationLabel}`,
    `🎯 <b>Regra Ebinex:</b> clique agora enquanto a vela ${sched.currentClockRO} está rolando (antes de ${sched.cutoffClockRO}) para abrir posicionado exatamente nas <b>${sched.nextEntryClockRO}</b> (Ref. ${item.price.toFixed(item.decimals)})`,
    `📐 <b>Quadrante M15:</b> min <b>${micro.quarterContext.minuteOfQuarter}/14</b> • viés ${micro.quarterContext.quarterBias} (abertura ${micro.quarterContext.quarterOpen.toFixed(item.decimals)})`,
    `📈 <b>Score Micro:</b> <b>${micro.score}%</b> • Conf. ${micro.confidence}%`,
    item.realMacroTrend
      ? `🌐 <b>Macro Real (M15):</b> ${item.realMacroTrend}`
      : null,
    zoneText ? `🏛️ <b>Zona Institucional:</b> ${zoneText}` : null,
    `💰 <b>Entrada GEREN (Micro):</b> R$ ${recommendedStakeBRL.toFixed(2)}`,
    `🧠 <b>Confiança Bayesiana:</b> ${bayesianTrustLabel} (${bayesianWinRate.toFixed(1)}% • n=${sampleSize})`,
    `🕒 <b>Horário (UTC):</b> ${hourStatus}`,
    `🔎 <b>Leitura Micro:</b> ${micro.reasons.slice(0, 3).join(" • ")}`,
    `🤖 <b>IA Juíza (${judge.verdict} ao vivo):</b> ${judge.rationale}`,
    `━━━━━━━━━━━━━━━━━━━`,
    `⚡ <i>Camada 3 Isolada (não interfere em M5/M15) • Fonte: ${item.dataSource}</i>`,
  ]
    .filter(Boolean)
    .join("\n");
}

async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  text: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        parse_mode: "HTML",
        text,
      }),
      signal: AbortSignal.timeout(5000),
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
    if (!res.ok || !json.ok) {
      return { ok: false, error: json.description || `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Falha de rede Telegram" };
  }
}

async function sendDiscordAlert(
  webhookUrl: string,
  item: ScreenerAssetItem,
  timeframe: string,
  expiration: number,
  bayesianTrustLabel: string,
  recommendedStakeBRL: number
): Promise<boolean> {
  if (!webhookUrl.startsWith("https://discord.com/api/webhooks/")) return false;
  try {
    const isCall = item.signal === "CALL";
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        embeds: [
          {
            title: `${isCall ? "🟢" : "🔴"} SINAL 24/7: ${item.signal} em ${item.asset} (${timeframe})`,
            description: `Score **${item.score}%** (${item.classification}) • ${item.entryPhaseLabel}`,
            color: isCall ? 0x10b981 : 0xf43f5e,
            fields: [
              { name: "🎯 Preço", value: item.price.toFixed(item.decimals), inline: true },
              { name: "💰 Entrada GEREN", value: `R$ ${recommendedStakeBRL.toFixed(2)}`, inline: true },
              { name: "⏱️ Expiração", value: `${expiration} vela(s)`, inline: true },
              { name: "🧠 Selo Bayesiano", value: bayesianTrustLabel, inline: true },
            ],
            timestamp: new Date().toISOString(),
            footer: { text: `Monitor 24/7 • ${item.dataSource}` },
          },
        ],
      }),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function isAuthorizedRequest(req: NextRequest): Promise<{ ok: boolean; viaSession: boolean; reason?: string }> {
  // 1. Verifica sessão autenticada do painel (permite botão manual dentro do app)
  const sessionToken = req.cookies.get(AUTH_CONFIG.cookieName)?.value;
  if (sessionToken) {
    const session = await verifySessionToken(sessionToken);
    if (session) return { ok: true, viaSession: true };
  }

  // 2. Verifica CRON_SECRET via Authorization: Bearer <secret> ou ?secret=<secret>
  const configuredSecret = process.env.CRON_SECRET?.trim();
  if (!configuredSecret) {
    if (process.env.NODE_ENV !== "production") {
      return { ok: true, viaSession: false };
    }
    return {
      ok: false,
      viaSession: false,
      reason: "CRON_SECRET não configurado no servidor de produção.",
    };
  }

  const authHeader = req.headers.get("authorization") || "";
  const bearer = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const querySecret = new URL(req.url).searchParams.get("secret")?.trim() || "";

  if (bearer === configuredSecret || querySecret === configuredSecret) {
    return { ok: true, viaSession: false };
  }

  return { ok: false, viaSession: false, reason: "Credencial CRON_SECRET inválida ou ausente." };
}

async function handleCronExecution(req: NextRequest) {
  const auth = await isAuthorizedRequest(req);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.reason || "Não autorizado" },
      { status: auth.reason?.includes("não configurado") ? 503 : 401 }
    );
  }

  const url = new URL(req.url);
  const dryRun = url.searchParams.get("dryRun") === "true" || url.searchParams.get("dryRun") === "1";

  let bodyOverrides: {
    botToken?: string;
    chatId?: string;
    timeframes?: string[];
    minScore?: number;
    expiration?: number;
    recommendedStakeBRL?: number;
    dryRun?: boolean;
    payoutFilter?: Partial<PayoutFilterConfig>;
    patternGroups?: Partial<PatternGroupsConfig> | PatternGroupId[];
    assets?: string[];
  } = {};

  if (req.method === "POST") {
    try {
      const parsed = await req.json();
      if (parsed && typeof parsed === "object") {
        bodyOverrides = parsed;
      }
    } catch {}
  }

  const effectiveDryRun = dryRun || Boolean(bodyOverrides.dryRun);
  const telegramToken =
    (auth.viaSession && bodyOverrides.botToken ? bodyOverrides.botToken.trim() : "") ||
    process.env.TELEGRAM_BOT_TOKEN?.trim() ||
    "";
  const telegramChatId =
    (auth.viaSession && bodyOverrides.chatId ? bodyOverrides.chatId.trim() : "") ||
    process.env.TELEGRAM_CHAT_ID?.trim() ||
    "";
  const discordWebhookUrl = process.env.DISCORD_WEBHOOK_URL?.trim() || "";

  const timeframesParam = url.searchParams.get("timeframes");
  const envTimeframes = (process.env.CRON_TIMEFRAMES || "M1,M5,M15")
    .split(",")
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);
  const { config: cloudTimeframes } =
    bodyOverrides.timeframes?.length || timeframesParam
      ? { config: null }
      : await loadCloudTimeframeFilter();
  const targetTimeframes =
    bodyOverrides.timeframes && bodyOverrides.timeframes.length > 0
      ? bodyOverrides.timeframes.map((t) => t.trim().toUpperCase())
      : timeframesParam
      ? timeframesParam.split(",").map((t) => t.trim().toUpperCase()).filter(Boolean)
      : cloudTimeframes?.enabledTimeframes?.length
      ? cloudTimeframes.enabledTimeframes
      : envTimeframes;

  const minScore = Math.max(
    55,
    Math.min(
      95,
      Number(bodyOverrides.minScore ?? url.searchParams.get("minScore") ?? process.env.CRON_MIN_SCORE) || 75
    )
  );
  const minConfidence = Math.max(
    55,
    Math.min(95, Number(process.env.CRON_MIN_CONFIDENCE) || 65)
  );
  // Por padrão aceita FORTE e MODERADO já aprovados pelos gates Sniper do SignalEngine (Score>=78, Conf>=65, ADX>=22/24, zero chop/perseguição)
  const requireStrongOnly = process.env.CRON_STRONG_ONLY === "true";
  const cooldownCandles = Math.max(1, Number(process.env.CRON_COOLDOWN_CANDLES) || 3);
  const expiration = Math.max(
    1,
    Math.min(
      5,
      Number(bodyOverrides.expiration ?? process.env.CRON_EXPIRATION) || 2
    )
  );
  const maxSignalsPerRun = Math.max(
    1,
    Math.min(6, Number(process.env.CRON_MAX_SIGNALS_PER_RUN) || 3)
  );
  const recommendedStakeBRL = Math.max(
    1,
    Number(bodyOverrides.recommendedStakeBRL ?? process.env.CRON_RECOMMENDED_STAKE_BRL) || 5
  );
  const payoutPercent = Math.max(50, Math.min(99, Number(process.env.CRON_PAYOUT_PERCENT) || 87));
  const queryAssets = url.searchParams.get("assets");
  const queryPayouts = url.searchParams.get("payouts");
  const queryPreset = url.searchParams.get("preset") as PayoutFilterPresetId | null;
  const queryMinPayout = url.searchParams.get("minPayout");

  let activePayoutFilter: PayoutFilterConfig = DEFAULT_PAYOUT_FILTER_CONFIG;
  let scanAssets: string[];

  if (Array.isArray(bodyOverrides.assets) && bodyOverrides.assets.length > 0) {
    scanAssets = bodyOverrides.assets.map((a) => a.trim()).filter(Boolean).slice(0, 30);
    activePayoutFilter = normalizePayoutFilterConfig({ focusedAssets: scanAssets });
  } else if (bodyOverrides.payoutFilter) {
    activePayoutFilter = normalizePayoutFilterConfig(bodyOverrides.payoutFilter);
    scanAssets = resolvePayoutFilterAssets(activePayoutFilter, PRIORITY_EBINEX_ASSETS);
  } else if (queryAssets) {
    scanAssets = queryAssets.split(",").map((a) => a.trim()).filter(Boolean).slice(0, 30);
    activePayoutFilter = normalizePayoutFilterConfig({ focusedAssets: scanAssets });
  } else if (queryPreset && queryPreset !== "CUSTOM") {
    activePayoutFilter = getPayoutFilterFromPreset(queryPreset);
    scanAssets = resolvePayoutFilterAssets(activePayoutFilter, PRIORITY_EBINEX_ASSETS);
  } else if (queryPayouts) {
    const tiers = queryPayouts
      .split(",")
      .map((v) => Math.round(Number(v)))
      .filter((v) => AVAILABLE_PAYOUT_TIERS.includes(v));
    activePayoutFilter = normalizePayoutFilterConfig({ enabledPayouts: tiers });
    scanAssets = resolvePayoutFilterAssets(activePayoutFilter, PRIORITY_EBINEX_ASSETS);
  } else if (queryMinPayout !== null && queryMinPayout.trim() !== "") {
    const minPayoutPercent = Math.max(0, Math.min(99, Number(queryMinPayout) || 0));
    scanAssets = filterAssetsByMinPayout(PRIORITY_EBINEX_ASSETS, minPayoutPercent);
    activePayoutFilter = normalizePayoutFilterConfig({
      enabledPayouts: AVAILABLE_PAYOUT_TIERS.filter((t) => t >= minPayoutPercent),
    });
  } else {
    const { config: cloudFilter } = await loadCloudPayoutFilter();
    if (cloudFilter) {
      activePayoutFilter = cloudFilter;
      scanAssets = resolvePayoutFilterAssets(activePayoutFilter, PRIORITY_EBINEX_ASSETS);
    } else if (process.env.CRON_ASSETS?.trim()) {
      scanAssets = process.env.CRON_ASSETS.split(",").map((a) => a.trim()).filter(Boolean).slice(0, 30);
      activePayoutFilter = normalizePayoutFilterConfig({ focusedAssets: scanAssets });
    } else if (process.env.CRON_PAYOUT_TIERS?.trim()) {
      const tiers = process.env.CRON_PAYOUT_TIERS.split(",")
        .map((v) => Math.round(Number(v)))
        .filter((v) => AVAILABLE_PAYOUT_TIERS.includes(v));
      activePayoutFilter = normalizePayoutFilterConfig({ enabledPayouts: tiers });
      scanAssets = resolvePayoutFilterAssets(activePayoutFilter, PRIORITY_EBINEX_ASSETS);
    } else if (process.env.CRON_MIN_PAYOUT_PERCENT?.trim()) {
      const minPayoutPercent = Math.max(0, Math.min(99, Number(process.env.CRON_MIN_PAYOUT_PERCENT) || 0));
      scanAssets = filterAssetsByMinPayout(PRIORITY_EBINEX_ASSETS, minPayoutPercent);
      activePayoutFilter = normalizePayoutFilterConfig({
        enabledPayouts: AVAILABLE_PAYOUT_TIERS.filter((t) => t >= minPayoutPercent),
      });
    } else {
      const minPayoutPercent = DEFAULT_CRON_MIN_PAYOUT_PERCENT;
      scanAssets = filterAssetsByMinPayout(PRIORITY_EBINEX_ASSETS, minPayoutPercent);
      activePayoutFilter = DEFAULT_PAYOUT_FILTER_CONFIG;
    }
  }

  const queryGroups = url.searchParams.get("groups");
  let activePatternGroups: PatternGroupsConfig = DEFAULT_PATTERN_GROUPS_CONFIG;
  if (Array.isArray(bodyOverrides.patternGroups) && bodyOverrides.patternGroups.length > 0) {
    activePatternGroups = normalizePatternGroupsConfig({
      enabledGroups: bodyOverrides.patternGroups as BuiltinPatternGroupId[],
    });
  } else if (
    bodyOverrides.patternGroups &&
    !Array.isArray(bodyOverrides.patternGroups) &&
    (Array.isArray(bodyOverrides.patternGroups.enabledGroups) ||
      Array.isArray(bodyOverrides.patternGroups.customGroups))
  ) {
    activePatternGroups = normalizePatternGroupsConfig(bodyOverrides.patternGroups);
  } else if (queryGroups && queryGroups.trim()) {
    activePatternGroups = normalizePatternGroupsConfig({
      enabledGroups: queryGroups.split(",").map((g) => g.trim() as BuiltinPatternGroupId),
    });
  } else {
    const { config: cloudGroups } = await loadCloudPatternGroups();
    if (cloudGroups) {
      activePatternGroups = cloudGroups;
    } else if (process.env.CRON_PATTERN_GROUPS?.trim()) {
      activePatternGroups = normalizePatternGroupsConfig({
        enabledGroups: process.env.CRON_PATTERN_GROUPS.split(",").map(
          (g) => g.trim() as BuiltinPatternGroupId
        ),
      });
    }
  }

  // 1. Carrega histórico persistido para deduplicação + cooldown + aprendizado Bayesiano + lista exata de pendentes
  const historyRecords = await listAnalysisHistory({ limit: 500 });
  const persistedKeys = new Set<string>();
  const pendingScopes = new Set<string>();
  const latestScopeSignalMs = new Map<string, number>();
  const outcomeSamples: HistoricalOutcomeSample[] = [];

  for (const r of historyRecords) {
    if (r.signal === "CALL" || r.signal === "PUT") {
      const normalizedTime = normalizeCandleDatetime(r.analyzed_at);
      persistedKeys.add(`${r.asset}|${r.timeframe}|${normalizedTime}|${r.signal}`);
      const parsedMs = Date.parse(
        normalizedTime.includes("T") ? normalizedTime : `${normalizedTime.replace(" ", "T")}Z`
      );
      if (Number.isFinite(parsedMs)) {
        const scopeKey = `${r.asset}|${r.timeframe}`;
        const prevMs = latestScopeSignalMs.get(scopeKey) ?? 0;
        if (parsedMs > prevMs) latestScopeSignalMs.set(scopeKey, parsedMs);
      }
      if (r.result === null) {
        pendingScopes.add(`${r.asset}|${r.timeframe}`);
      }
    }
    if (r.result === "WIN" || r.result === "LOSS" || r.result === "DRAW") {
      const factors = (r.factors || {}) as Record<string, unknown>;
      if (factors.settlementVersion === 2) {
        outcomeSamples.push({
          asset: r.asset,
          timeframe: r.timeframe,
          pattern:
            (typeof factors.pattern === "string" && factors.pattern) || "Confluência Mestre",
          timestamp: r.analyzed_at,
          result: r.result,
          signal: r.signal === "CALL" || r.signal === "PUT" ? r.signal : undefined,
          score: r.score,
        });
      }
    }
  }

  let totalRealAssetsScanned = 0;
  let totalAuditedPending = 0;
  const skippedReasons: Record<string, number> = {};
  const dispatched: CronDispatchDetail[] = [];

  const bumpSkip = (reason: string) => {
    skippedReasons[reason] = (skippedReasons[reason] || 0) + 1;
  };

  // 2. Varre todos os timeframes configurados sem descartar M5/M15 quando o agendador externo (ex.: GitHub Actions) atrasar alguns minutos.
  const hasExplicitTfOverride = Boolean(
    timeframesParam ||
      bodyOverrides.timeframes?.length ||
      cloudTimeframes?.enabledTimeframes?.length ||
      (process.env.CRON_TIMEFRAMES && targetTimeframes.length === 1)
  );
  const baseTimeframes = [...targetTimeframes];
  if (!hasExplicitTfOverride && !baseTimeframes.includes("M15")) {
    baseTimeframes.push("M15");
  }
  const limitedTimeframes = baseTimeframes.slice(0, 4);
  const scanResults = await Promise.all(
    limitedTimeframes.map(async (tf) => ({
      tf,
      scan: await runLiveMarketScreener({
        timeframe: tf,
        assets: scanAssets,
        limit: scanAssets.length,
        bypassCache: true,
        includeCandles: true,
        cronMode: true,
        patternGroups: activePatternGroups.enabledGroups,
        customGroups: activePatternGroups.customGroups,
      }),
    }))
  );

  // 2a. Auditoria automática 24/7 APENAS para pares que realmente têm sinais pendentes (em paralelo)
  let outcomeAlertsSent = 0;
  if (!effectiveDryRun && pendingScopes.size > 0) {
    type AuditUpdatedItem = {
      id: string;
      asset: string;
      timeframe: string;
      signal: "CALL" | "PUT";
      result: "WIN" | "LOSS" | "DRAW";
      entryPrice: number;
      exitPrice: number;
      analyzedAt: string;
      expiration: number;
      pattern: string;
      patternGroupLabel?: string;
      origin?: string;
    };
    const auditJobs: Promise<{ settledCount: number; updated: AuditUpdatedItem[] }>[] = [];
    for (const { tf, scan } of scanResults) {
      if (!scan.candlesByAsset) continue;
      for (const [asset, candles] of Object.entries(scan.candlesByAsset)) {
        if (candles.length >= 10 && pendingScopes.has(`${asset}|${tf}`)) {
          auditJobs.push(
            auditAndSettleAnalyses({ asset, timeframe: tf, candles })
              .then((res) => ({
                settledCount: res.settledCount ?? 0,
                updated: Array.isArray((res as { updated?: unknown }).updated)
                  ? ((res as { updated: AuditUpdatedItem[] }).updated)
                  : [],
              }))
              .catch(() => ({ settledCount: 0, updated: [] }))
          );
        }
      }
    }
    if (auditJobs.length > 0) {
      const settledResults = await Promise.all(auditJobs);
      totalAuditedPending = settledResults.reduce((acc, r) => acc + r.settledCount, 0);

      const allUpdated = settledResults.flatMap((r) => r.updated);
      const recentOutcomeWindowMs = 3 * 3_600_000;
      const nowMs = Date.now();
      const eligibleOutcomes = allUpdated
        .filter((u) => {
          if (!u?.id || sentOutcomeIds.has(u.id)) return false;
          if (u.origin && u.origin !== "cron_24x7") return false;
          const tsMs = parseUtcIsoMs(u.analyzedAt);
          return tsMs !== null && nowMs - tsMs <= recentOutcomeWindowMs;
        })
        .slice(0, 5);

      if (telegramToken && telegramChatId && eligibleOutcomes.length > 0) {
        const todayKeyRO = getZonedDateParts(new Date(), DEFAULT_SUMMARY_TIMEZONE).dateKey;
        let todayWins = 0;
        let todayLosses = 0;
        let todayDraws = 0;
        for (const s of outcomeSamples) {
          const dt = parseUtcIsoMs(s.timestamp);
          if (dt === null) continue;
          const rowDateRO = getZonedDateParts(new Date(dt), DEFAULT_SUMMARY_TIMEZONE).dateKey;
          if (rowDateRO !== todayKeyRO) continue;
          if (s.result === "WIN") todayWins += 1;
          else if (s.result === "LOSS") todayLosses += 1;
          else if (s.result === "DRAW") todayDraws += 1;
        }
        for (const u of eligibleOutcomes) {
          if (u.result === "WIN") todayWins += 1;
          else if (u.result === "LOSS") todayLosses += 1;
          else todayDraws += 1;
        }
        const todayDecided = todayWins + todayLosses;
        const todayWr = todayDecided > 0 ? Math.round((todayWins / todayDecided) * 100) : 0;

        for (const u of eligibleOutcomes) {
          sentOutcomeIds.add(u.id);
          if (sentOutcomeIds.size > 500) {
            const oldest = sentOutcomeIds.values().next().value;
            if (oldest) sentOutcomeIds.delete(oldest);
          }
          const dec = getAssetMeta(u.asset).decimals;
          const emoji = u.result === "WIN" ? "🟢" : u.result === "LOSS" ? "🔴" : "⚪";
          const resLabel =
            u.result === "WIN" ? "WIN ✅" : u.result === "LOSS" ? "LOSS ❌" : "EMPATE ➖";
          const entryTs = parseUtcIsoMs(u.analyzedAt);
          const clockRO = entryTs
            ? formatPortoVelhoTime(new Date(entryTs))
            : u.analyzedAt.slice(11, 16);
          const escHtml = (val: string) =>
            val.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
          const msg =
            `${emoji} <b>RESULTADO ${resLabel} — ${escHtml(u.asset)} · ${u.signal} (${u.timeframe})</b>\n` +
            `• Preço: <b>${u.entryPrice.toFixed(dec)}</b> → <b>${u.exitPrice.toFixed(dec)}</b> (${u.expiration}v ${u.timeframe})\n` +
            `• Setup: ${escHtml(u.patternGroupLabel || u.pattern)} | Sinal das ${clockRO} RO\n` +
            `• Placar de Hoje: <b>${todayWins}W / ${todayLosses}L</b>${todayDraws > 0 ? ` (${todayDraws}D)` : ""} · <b>${todayWr}%</b>`;
          const resTg = await sendTelegramMessage(telegramToken, telegramChatId, msg);
          if (resTg.ok) outcomeAlertsSent += 1;
        }
      }
    }
  }

  // 2b. Funil de 2 Tempos + Camada 3 Isolada (M15 -> M5 -> M1 sempre com prioridade para timeframes maiores)
  let preAlertsSent = 0;
  let preAlertsCancelled = 0;
  let aiCallsThisRun = 0;
  let borderlinePromotesTried = 0;
  let microSignalsSentThisRun = 0;
  const MAX_AI_CALLS_PER_RUN = 3;
  const MAX_MICRO_SIGNALS_PER_RUN = 1;
  const confirmedScopesThisRun = new Set<string>();
  const dispatchedHigherTfAssets = new Set<string>();

  const tfPriority = (tf: string) =>
    tf === "M15" ? 0 : tf === "M5" ? 1 : tf === "M1" ? 2 : 3;
  const orderedScanResults = [...scanResults].sort(
    (a, b) => tfPriority(a.tf) - tfPriority(b.tf)
  );

  for (const { tf, scan } of orderedScanResults) {
    totalRealAssetsScanned += scan.realAssetsCount;

    // Prioriza pares de 90%+ payout (foco principal) antes de pares secundários
    const sortedItems = [...scan.results].sort((a, b) => {
      const pa = getAssetInfo(a.asset)?.payout ?? 85;
      const pb = getAssetInfo(b.asset)?.payout ?? 85;
      if (pb !== pa) return pb - pa;
      return (b.score ?? 0) - (a.score ?? 0);
    });

    for (const item of sortedItems) {
      const scopeKey = `${item.asset}|${tf}`;
      const assetCandles = scan.candlesByAsset?.[item.asset];

      // === ESTÁGIO 1: PRÉ-ALERTA DE PREPARAÇÃO (30s a 3 min antes da entrada) ===
      if (
        item.signal === "AGUARDAR" &&
        item.entryPhase === "PRE_ALERT_ARMING" &&
        (item.liveFormingSignal === "CALL" || item.liveFormingSignal === "PUT") &&
        !item.macroBlocked
      ) {
        const preScore = item.liveFormingScore ?? 0;
        const preConf = item.liveFormingConfidence ?? 0;
        // Simetria estrita: pré-alerta exige o MESMO padrão mínimo da confirmação (sem pré-alertas fantasmas)
        const preMinScore = minScore;
        const preMinConf = minConfidence;
        const formingNorm = normalizeCandleDatetime(item.formingCandleTime || item.candleTime || new Date().toISOString());
        const preFingerprint = `${item.asset}|${tf}|${formingNorm}|${item.liveFormingSignal}`;

        const preDir = item.liveFormingSignal;
        const preAligned = item.realMacroAligned !== false;
        const preNoWall = !item.wallObstacle;
        const prevScopeMs = Math.max(
          latestScopeSignalMs.get(scopeKey) ?? 0,
          lastAssetDispatchMs.get(scopeKey) ?? 0
        );
        const minCooldownMs = cooldownCandles * getTimeframeSeconds(tf) * 1000;
        const inCooldown = prevScopeMs > 0 && Date.now() - prevScopeMs < minCooldownMs;

        const preSecondsToCutoff = Math.max(0, Math.round(item.secondsRemaining ?? 0) - 5);
        const preQuality = evaluateCronSignalQuality({
          asset: item.asset,
          timeframe: tf,
          confidence: preConf,
          regimeLabel: item.regimeLabel,
          adxValue: item.adxValue,
          chopValue: item.chopValue,
          realMacroTrend: item.realMacroTrend,
          realMacroAligned: item.realMacroAligned,
          patternGroupId: item.patternGroupId,
          correlationAligned: item.correlationAligned,
          correlationNote: item.correlationNote,
          liquidityTier: item.liquidityTier,
          zoneExhausted: Boolean(item.zoneExhaustionWarning),
          pattern: item.pattern,
        });
        if (
          preScore >= preMinScore &&
          preConf >= preMinConf &&
          preAligned &&
          preNoWall &&
          preQuality.allowed &&
          preSecondsToCutoff >= 8 &&
          !inCooldown &&
          !sentPreAlertFingerprints.has(preFingerprint) &&
          preAlertsSent < 3
        ) {
          const preJudge =
            aiCallsThisRun < MAX_AI_CALLS_PER_RUN
              ? await (async () => {
                  aiCallsThisRun += 1;
                  const preMemorySummary = buildAssetMemorySummary(outcomeSamples, item.asset, tf);
                  return runActiveAIJudge({
            asset: item.asset,
            timeframe: tf,
            direction: preDir,
            stage: "PRE_ALERT",
            candleTime: formingNorm,
            price: item.price,
            decimals: item.decimals,
            score: preScore,
            confidence: preConf,
            realMacroTimeframe: item.realMacroTimeframe,
            realMacroTrend: item.realMacroTrend,
            realMacroAligned: item.realMacroAligned,
            institutionalZoneSummary: item.institutionalZoneSummary,
            institutionalClusterStrength: item.institutionalClusterStrength,
            wallObstacle: item.wallObstacle,
            rsiValue: item.rsiValue,
            adxValue: item.adxValue,
            chopValue: item.chopValue,
            pillarsSummary: item.fourPillarsSummary,
            regimeSummary: item.regimeLabel,
            sessionLiquiditySummary: item.liquidityLabel || item.sessionName,
            correlationSummary: item.correlationNote,
            headroomSummary: item.headroomSummary,
            zoneHealthSummary:
              item.zoneExhaustionWarning ||
              (item.nearestZoneTouches ? `${item.nearestZoneTouches} toque(s) recente(s)` : undefined),
            topConfluences: item.liveFormingConfluences?.length ? item.liveFormingConfluences : item.topConfluences,
            historicalMemorySummary: preMemorySummary,
            recentCandles: assetCandles,
          });
                })()
              : {
                  approved: true,
                  verdict: "APROVAR" as const,
                  rationale: "Validado pelos 4 Pilares Matemáticos (pré-alerta S+1).",
                  modelUsed: "math-run-cap",
                  fromCache: false,
                  geminiActive: true,
                  liveAiConfirmed: false,
                };
          if (!preJudge.approved || preJudge.verdict === "VETAR") {
            bumpSkip("pre_alerta_vetado_ia");
            continue;
          }

          const expectedEntryLabel = computeExpectedEntryLabel(item.formingCandleTime, tf);
          let preTgOk = false;

          if (!effectiveDryRun && telegramToken && telegramChatId) {
            const html = buildPreAlertTelegramHtml({
              item,
              direction: preDir,
              timeframe: tf,
              expiration,
              expectedEntryLabel,
              recommendedStakeBRL,
              judge: preJudge,
            });
            const tgRes = await sendTelegramMessage(telegramToken, telegramChatId, html);
            preTgOk = tgRes.ok;
          }

          sentPreAlertFingerprints.add(preFingerprint);
          if (sentPreAlertFingerprints.size > 300) {
            const oldestPre = sentPreAlertFingerprints.values().next().value;
            if (oldestPre) sentPreAlertFingerprints.delete(oldestPre);
          }

          armedPreAlerts.set(scopeKey, {
            asset: item.asset,
            timeframe: tf,
            direction: preDir,
            formingCandleTime: formingNorm,
            expectedEntryLabel,
            sentAtMs: Date.now(),
          });

          preAlertsSent += 1;
          dispatched.push({
            asset: item.asset,
            timeframe: tf,
            signal: preDir,
            stage: "PRE_ALERT",
            score: preScore,
            confidence: preConf,
            candleTime: formingNorm,
            bayesianTrust: "Pré-Alerta",
            bayesianWinRate: 50,
            hourStatus: "PREPARAÇÃO",
            aiJudgeVerdict: preJudge.verdict,
            aiJudgeModel: preJudge.modelUsed,
            telegramSent: preTgOk,
            discordSent: false,
            dryRun: effectiveDryRun,
          });
          continue;
        }
      }

      if (dispatched.filter((d) => d.stage !== "PRE_ALERT").length >= maxSignalsPerRun) break;

      if (item.signal !== "CALL" && item.signal !== "PUT") {
        // === CAMADA 3 ISOLADA: MICRO-QUADRANTE M15 (desligado por padrão pela auditoria real; nunca em Cripto) ===
        if (
          tf === "M1" &&
          item.microQuadrantSignal &&
          isMicroQuadrantAllowedInCron(item.asset) &&
          !item.macroBlocked &&
          !dispatchedHigherTfAssets.has(item.asset) &&
          microSignalsSentThisRun < MAX_MICRO_SIGNALS_PER_RUN &&
          aiCallsThisRun < MAX_AI_CALLS_PER_RUN
        ) {
          const micro = item.microQuadrantSignal;
          const m1TfSec = 60;
          const m1Sched = computeEbinexOrderSchedule({
            formingCandleTime: item.formingCandleTime,
            closedCandleTime: item.candleTime,
            timeframe: "M1",
            expCandles: micro.expirationCandles,
            secondsRemaining: item.secondsRemaining,
          });
          // Nunca envia alerta M1 se restarem menos de 10s até o corte de 5s da Ebinex (evita sinal impossível de entrar como DOGE/USDT)
          if (m1Sched.secondsToCutoff < 10) {
            bumpSkip("corte_ebinex_5s_insuficiente");
            continue;
          }
          const microCandleNorm = item.candleTime ? normalizeCandleDatetime(item.candleTime) : "";
          const microEntryAnalyzedAt = m1Sched.nextEntryNormalizedUtc;
          const microFingerprint = `${item.asset}|M1|${microCandleNorm}|${micro.signal}`;
          const microEntryFingerprint = `${item.asset}|M1|${microEntryAnalyzedAt}|${micro.signal}`;
          const microEpochMs = Date.parse(
            microCandleNorm.includes("T") ? microCandleNorm : `${microCandleNorm.replace(" ", "T")}Z`
          );
          const minMicroCooldownMs = cooldownCandles * m1TfSec * 1000;
          const prevMicroMs = Math.max(
            latestScopeSignalMs.get(scopeKey) ?? 0,
            lastAssetDispatchMs.get(scopeKey) ?? 0
          );

          if (
            microCandleNorm &&
            !persistedKeys.has(microFingerprint) &&
            !persistedKeys.has(microEntryFingerprint) &&
            !dispatchedFingerprints.has(microFingerprint) &&
            !dispatchedFingerprints.has(microEntryFingerprint) &&
            !(Number.isFinite(microEpochMs) && prevMicroMs > 0 && microEpochMs - prevMicroMs < minMicroCooldownMs)
          ) {
            const microBayesian = evaluateSetupBayesianTrust({
              samples: outcomeSamples,
              asset: item.asset,
              timeframe: "M1",
              pattern: micro.setupLabel,
              payoutPercent,
            });

            if (!microBayesian.shouldPenalizeOrBlock) {
              aiCallsThisRun += 1;
              const microJudge = await runActiveAIJudge({
                asset: item.asset,
                timeframe: "M1",
                direction: micro.signal,
                stage: "MICRO_QUADRANT",
                candleTime: microCandleNorm,
                price: item.price,
                decimals: item.decimals,
                score: micro.score,
                confidence: micro.confidence,
                realMacroTimeframe: item.realMacroTimeframe || "M15",
                realMacroTrend: item.realMacroTrend,
                realMacroAligned: true,
                institutionalZoneSummary:
                  item.institutionalZoneSummary || micro.institutionalSummary,
                institutionalClusterStrength: Math.max(
                  item.institutionalClusterStrength ?? 0,
                  micro.clusterStrength
                ),
                wallObstacle: item.wallObstacle,
                rsiValue: item.rsiValue,
                adxValue: item.adxValue,
                chopValue: item.chopValue,
                pillarsSummary: item.fourPillarsSummary,
                regimeSummary: item.regimeLabel,
                sessionLiquiditySummary: item.liquidityLabel || item.sessionName,
                correlationSummary: item.correlationNote,
                headroomSummary: item.headroomSummary,
                zoneHealthSummary:
                  item.zoneExhaustionWarning ||
                  (item.nearestZoneTouches ? `${item.nearestZoneTouches} toque(s) recente(s)` : undefined),
                topConfluences: micro.reasons,
                bayesianTrustLabel: microBayesian.trustLabel,
                historicalMemorySummary: buildAssetMemorySummary(outcomeSamples, item.asset, "M1"),
                recentCandles: assetCandles,
              });

              // Exige aprovação EXPLÍCITA ao vivo do Gemini (nunca dispara por fallback matemático)
              if (microJudge.approved && microJudge.liveAiConfirmed) {
                microSignalsSentThisRun += 1;
                confirmedScopesThisRun.add(scopeKey);
                let microTgOk = false;
                let microDiscordOk = false;
                let microErr: string | undefined;

                if (!effectiveDryRun) {
                  await createAnalysisRecord({
                    asset: item.asset,
                    timeframe: "M1",
                    analyzedAt: microEntryAnalyzedAt,
                    entryPrice: item.price,
                    signal: micro.signal,
                    classification: micro.score >= 82 ? "FORTE" : "MODERADO",
                    score: micro.score,
                    confidence: micro.confidence,
                    expiration: micro.expirationCandles,
                    strategyId: "cron_micro_q15",
                    factors: {
                      tier: "MICRO_M1_Q15",
                      setupId: micro.setupId,
                      setupLabel: micro.setupLabel,
                      pattern: micro.setupLabel,
                      confluences: micro.reasons,
                      source: item.dataSource,
                      entryPhase: item.entryPhase,
                      regime: item.regimeLabel,
                      bayesianTrust: microBayesian.trustLevel,
                      realMacroTrend: item.realMacroTrend,
                      institutionalZones:
                        item.institutionalZoneSummary || micro.institutionalSummary,
                      quarterMinute: micro.quarterContext.minuteOfQuarter,
                      quarterBias: micro.quarterContext.quarterBias,
                      entryAt: microEntryAnalyzedAt,
                      settlementVersion: 2,
                      aiJudgeVerdict: microJudge.verdict,
                      aiJudgeRationale: microJudge.rationale,
                      origin: "cron_micro_q15",
                    },
                  }).catch(() => {});

                  persistedKeys.add(microFingerprint);
                  persistedKeys.add(microEntryFingerprint);
                  dispatchedFingerprints.add(microFingerprint);
                  dispatchedFingerprints.add(microEntryFingerprint);
                  if (Number.isFinite(microEpochMs)) {
                    latestScopeSignalMs.set(scopeKey, microEpochMs);
                    lastAssetDispatchMs.set(scopeKey, microEpochMs);
                  }

                  if (telegramToken && telegramChatId) {
                    const microHtml = buildMicroQuadrantTelegramHtml({
                      item,
                      micro,
                      recommendedStakeBRL,
                      bayesianTrustLabel: microBayesian.trustLabel,
                      bayesianWinRate: microBayesian.bayesianWinRate,
                      sampleSize: microBayesian.sampleSize,
                      hourStatus: microBayesian.hourStatus,
                      judge: microJudge,
                    });
                    const tgRes = await sendTelegramMessage(
                      telegramToken,
                      telegramChatId,
                      microHtml
                    );
                    microTgOk = tgRes.ok;
                    if (!tgRes.ok) microErr = tgRes.error;
                  }

                  if (discordWebhookUrl) {
                    microDiscordOk = await sendDiscordAlert(
                      discordWebhookUrl,
                      {
                        ...item,
                        signal: micro.signal,
                        score: micro.score,
                        classification: micro.score >= 82 ? "FORTE" : "MODERADO",
                      },
                      "M1 (Micro Q15)",
                      micro.expirationCandles,
                      microBayesian.trustLabel,
                      recommendedStakeBRL
                    );
                  }
                }

                dispatched.push({
                  asset: item.asset,
                  timeframe: "M1",
                  signal: micro.signal,
                  stage: "MICRO_QUADRANT",
                  tier: "MICRO_M1_Q15",
                  score: micro.score,
                  confidence: micro.confidence,
                  candleTime: microCandleNorm,
                  bayesianTrust: microBayesian.trustLabel,
                  bayesianWinRate: microBayesian.bayesianWinRate,
                  hourStatus: microBayesian.hourStatus,
                  aiJudgeVerdict: microJudge.verdict,
                  aiJudgeModel: microJudge.modelUsed,
                  telegramSent: microTgOk,
                  discordSent: microDiscordOk,
                  dryRun: effectiveDryRun,
                  ...(microErr ? { error: microErr } : {}),
                });
                continue;
              } else {
                bumpSkip("micro_quadrante_vetado_ia");
                continue;
              }
            }
          }
        }
        if (!effectiveDryRun) {
          console.log(
            `[worker-brain] ${item.asset} ${tf} | Regime: ${item.regimeLabel || item.trend} (ADX ${item.adxValue ?? "-"} CHOP ${item.chopValue ?? "-"}) | Ativos: [${(item.activeRegimeGroups || []).join(",")}] | Score: ${item.score}/${item.confidence}% | Decisão: ${item.signal} (${item.pattern || "sem gatilho"})`
          );
        }
        bumpSkip("sem_sinal");
        continue;
      }
      if (item.macroBlocked) {
        bumpSkip("bloqueio_macro");
        continue;
      }
      if (requireStrongOnly && item.classification !== "FORTE") {
        bumpSkip("apenas_sinais_fortes");
        continue;
      }
      // Em M1, nunca dispara se restarem menos de 10s até o corte de 5s da Ebinex (evita sinal impossível de clicar a tempo)
      const secondsToEbinexCutoff = Math.max(0, Math.round(item.secondsRemaining ?? 0) - 5);
      if (tf === "M1" && secondsToEbinexCutoff < 10) {
        bumpSkip("corte_ebinex_5s_insuficiente");
        continue;
      }
      // Tolerância realista para jitter do Cron externo (1–5 min):
      // Só descarta como atrasada se já passou mais de 45% da vela (ex.: >27s em M1 ou >135s em M5)
      const tfSec = getTimeframeSeconds(tf);
      const elapsedSec = Math.max(0, tfSec - (item.secondsRemaining ?? 0));
      const maxCronConfirmElapsedSec = Math.max(25, Math.round(tfSec * 0.45));
      if (item.entryPhase === "LATE_ENTRY" && elapsedSec > maxCronConfirmElapsedSec) {
        bumpSkip("entrada_atrasada");
        continue;
      }
      // Zona Cinza Institucional (Score 68–74 com Cluster >= 2 famílias como DonForex + Admiral/Girassol/Fibo/POC):
      // A IA Juíza viva pode desempatar e PROMOVER no máximo 1 setup por rodada SE aprovar explicitamente ao vivo!
      const isBorderlineInstitutional =
        item.score >= Math.max(66, minScore - 7) &&
        item.score < minScore &&
        item.confidence >= Math.max(60, minConfidence - 3) &&
        (item.institutionalClusterStrength ?? 0) >= 2 &&
        item.realMacroAligned !== false &&
        !item.wallObstacle &&
        borderlinePromotesTried < 1 &&
        aiCallsThisRun < MAX_AI_CALLS_PER_RUN;

      if (!isBorderlineInstitutional && (item.score < minScore || item.confidence < minConfidence)) {
        bumpSkip("score_ou_confianca_abaixo_do_minimo");
        continue;
      }
      if (item.realMacroAligned === false) {
        bumpSkip("contra_tendencia_macro_real");
        continue;
      }
      if (item.wallObstacle) {
        bumpSkip("bloqueio_parede_institucional");
        continue;
      }
      const qualityGate = evaluateCronSignalQuality({
        asset: item.asset,
        timeframe: tf,
        confidence: item.confidence,
        regimeLabel: item.regimeLabel,
        adxValue: item.adxValue,
        chopValue: item.chopValue,
        realMacroTrend: item.realMacroTrend,
        realMacroAligned: item.realMacroAligned,
        patternGroupId: item.patternGroupId,
        correlationAligned: item.correlationAligned,
        correlationNote: item.correlationNote,
        liquidityTier: item.liquidityTier,
        zoneExhausted: Boolean(item.zoneExhaustionWarning),
        pattern: item.pattern,
      });
      if (!qualityGate.allowed) {
        bumpSkip(qualityGate.reason || "filtro_qualidade_cron");
        continue;
      }
      if (!item.candleTime) {
        bumpSkip("sem_timestamp_vela");
        continue;
      }

      const normalizedCandle = normalizeCandleDatetime(item.candleTime);
      const fingerprint = `${item.asset}|${tf}|${normalizedCandle}|${item.signal}`;

      if (persistedKeys.has(fingerprint) || dispatchedFingerprints.has(fingerprint)) {
        bumpSkip("duplicado_ja_enviado");
        continue;
      }

      // Cooldown anti-spam por ativo/timeframe: impede rajada de sinais em velas consecutivas
      const candleEpochMs = Date.parse(
        normalizedCandle.includes("T") ? normalizedCandle : `${normalizedCandle.replace(" ", "T")}Z`
      );
      const minCooldownMs = cooldownCandles * getTimeframeSeconds(tf) * 1000;
      const prevScopeMs = Math.max(
        latestScopeSignalMs.get(scopeKey) ?? 0,
        lastAssetDispatchMs.get(scopeKey) ?? 0
      );
      if (Number.isFinite(candleEpochMs) && prevScopeMs > 0 && candleEpochMs - prevScopeMs < minCooldownMs) {
        bumpSkip("cooldown_ativo_no_ativo");
        continue;
      }

      const bayesian = evaluateSetupBayesianTrust({
        samples: outcomeSamples,
        asset: item.asset,
        timeframe: tf,
        pattern: item.pattern,
        payoutPercent,
      });

      // Má Fase Bayesiana: aplica penalidade de score (-5 pts) para não travar a recuperação dos pares;
      // só bloqueia se além de 6 LOSSes em 24h a confiança estiver abaixo de 78% (ou < 82% em pares < 90% payout).
      const itemPayout = getAssetInfo(item.asset)?.payout ?? 85;
      const minRecoveryConf = itemPayout >= 90 ? 78 : 82;
      if (bayesian.shouldPenalizeOrBlock && item.confidence < minRecoveryConf) {
        bumpSkip("bloqueio_bayesiano_6_losses_seguidos");
        continue;
      }

      // === IA JUÍZA ATIVA (Comitê de Risco + Desempate Institucional com Escudo de Cota) ===
      if (isBorderlineInstitutional) {
        borderlinePromotesTried += 1;
      }
      let judge: ActiveJudgeResult;
      if (aiCallsThisRun < MAX_AI_CALLS_PER_RUN) {
        aiCallsThisRun += 1;
        judge = await runActiveAIJudge({
          asset: item.asset,
          timeframe: tf,
          direction: item.signal,
          stage: isBorderlineInstitutional ? "BORDERLINE_PROMOTE" : "CONFIRMED",
          candleTime: normalizedCandle,
          price: item.price,
          decimals: item.decimals,
          score: item.score,
          confidence: item.confidence,
          realMacroTimeframe: item.realMacroTimeframe,
          realMacroTrend: item.realMacroTrend,
          realMacroAligned: item.realMacroAligned,
          institutionalZoneSummary: item.institutionalZoneSummary,
          institutionalClusterStrength: item.institutionalClusterStrength,
          wallObstacle: item.wallObstacle,
          rsiValue: item.rsiValue,
          adxValue: item.adxValue,
          chopValue: item.chopValue,
          pillarsSummary: item.fourPillarsSummary,
          regimeSummary: item.regimeLabel,
          sessionLiquiditySummary: item.liquidityLabel || item.sessionName,
          correlationSummary: item.correlationNote,
          headroomSummary: item.headroomSummary,
          zoneHealthSummary:
            item.zoneExhaustionWarning ||
            (item.nearestZoneTouches ? `${item.nearestZoneTouches} toque(s) recente(s)` : undefined),
          topConfluences: item.topConfluences,
          bayesianTrustLabel: bayesian.trustLabel,
          historicalMemorySummary: buildAssetMemorySummary(outcomeSamples, item.asset, tf),
          recentCandles: assetCandles,
        });
      } else {
        judge = {
          approved: !isBorderlineInstitutional,
          verdict: isBorderlineInstitutional ? "CAUTELA" : "APROVAR",
          rationale: "Limite de chamadas IA por rodada preservado; validado pelos 4 Pilares Matemáticos.",
          modelUsed: "math-run-cap",
          fromCache: false,
          geminiActive: true,
          liveAiConfirmed: false,
        };
      }

      // Nunca envia para o Telegram sinais vetados pela IA Juíza (apenas sinais aprovados);
      // Zona Cinza Institucional continua exigindo promoção explícita ao vivo.
      if (!judge.approved || judge.verdict === "VETAR") {
        bumpSkip(isBorderlineInstitutional ? "zona_cinza_nao_promovida_ia" : "vetado_ia_juiza");
        continue;
      }
      if (isBorderlineInstitutional && !judge.liveAiConfirmed) {
        bumpSkip("zona_cinza_nao_promovida_ia");
        continue;
      }

      const wasPreAlerted = armedPreAlerts.has(scopeKey);
      armedPreAlerts.delete(scopeKey);
      confirmedScopesThisRun.add(scopeKey);
      if (tf === "M5" || tf === "M15") {
        dispatchedHigherTfAssets.add(item.asset);
      }

      const signalTier: "MACRO_M15" | "SNIPER_M5" | "SNIPER_M1" =
        tf === "M15" ? "MACRO_M15" : tf === "M5" ? "SNIPER_M5" : "SNIPER_M1";

      let telegramSent = false;
      let discordSent = false;
      let sendError: string | undefined;

      const effectiveExpirationCandles = item.recommendedExpirationCandles ?? expiration;

      if (!effectiveDryRun) {
        const mainSched = computeEbinexOrderSchedule({
          formingCandleTime: item.formingCandleTime,
          closedCandleTime: item.candleTime,
          timeframe: tf,
          expCandles: effectiveExpirationCandles,
          secondsRemaining: item.secondsRemaining,
        });
        const mainEntryAt =
          wasPreAlerted && tf !== "M1"
            ? new Date(mainSched.currentCandleStartMs).toISOString().replace("T", " ").slice(0, 19)
            : mainSched.nextEntryNormalizedUtc;

        // Registra no banco para manter histórico 24/7 e deduplicação entre execuções serverless
        await createAnalysisRecord({
          asset: item.asset,
          timeframe: tf,
          analyzedAt: normalizedCandle,
          entryPrice: item.price,
          signal: item.signal,
          classification: item.classification,
          score: item.score,
          confidence: item.confidence,
          expiration: effectiveExpirationCandles,
          strategyId: "cron_24x7",
          factors: {
            tier: signalTier,
            pattern: item.pattern,
            ...(item.patternGroupId ? { patternGroupId: item.patternGroupId } : {}),
            ...(item.patternGroupLabel ? { patternGroupLabel: item.patternGroupLabel } : {}),
            confluences: item.topConfluences,
            source: item.dataSource,
            entryPhase: item.entryPhase,
            regime: item.regimeLabel,
            bayesianTrust: bayesian.trustLevel,
            realMacroTrend: item.realMacroTrend,
            institutionalZones: item.institutionalZoneSummary,
            entryAt: mainEntryAt,
            settlementVersion: 2,
            aiJudgeVerdict: judge.verdict,
            aiJudgeModel: judge.modelUsed,
            aiJudgeRationale: judge.rationale,
            origin: "cron_24x7",
          },
        }).catch(() => {});

        persistedKeys.add(fingerprint);
        dispatchedFingerprints.add(fingerprint);
        if (Number.isFinite(candleEpochMs)) {
          latestScopeSignalMs.set(scopeKey, candleEpochMs);
          lastAssetDispatchMs.set(scopeKey, candleEpochMs);
        }
        if (dispatchedFingerprints.size > 500) {
          const oldest = dispatchedFingerprints.values().next().value;
          if (oldest) dispatchedFingerprints.delete(oldest);
        }

        if (telegramToken && telegramChatId) {
          const html = buildTelegramHtml({
            item,
            timeframe: tf,
            expiration,
            recommendedStakeBRL,
            bayesianTrustLabel: bayesian.trustLabel,
            bayesianWinRate: bayesian.bayesianWinRate,
            sampleSize: bayesian.sampleSize,
            hourStatus: bayesian.hourStatus,
            wasPreAlerted,
            judge,
          });
          const tgRes = await sendTelegramMessage(telegramToken, telegramChatId, html);
          telegramSent = tgRes.ok;
          if (!tgRes.ok) sendError = tgRes.error;
        } else {
          sendError = "TELEGRAM_BOT_TOKEN ou TELEGRAM_CHAT_ID não configurados nas variáveis de ambiente.";
        }

        if (discordWebhookUrl) {
          discordSent = await sendDiscordAlert(
            discordWebhookUrl,
            item,
            tf,
            effectiveExpirationCandles,
            bayesian.trustLabel,
            recommendedStakeBRL
          );
        }
      }

      dispatched.push({
        asset: item.asset,
        timeframe: tf,
        signal: item.signal,
        stage: "CONFIRMED",
        tier: signalTier,
        score: item.score,
        confidence: item.confidence,
        candleTime: normalizedCandle,
        bayesianTrust: bayesian.trustLabel,
        bayesianWinRate: bayesian.bayesianWinRate,
        hourStatus: bayesian.hourStatus,
        aiJudgeVerdict: judge.verdict,
        aiJudgeModel: judge.modelUsed,
        telegramSent,
        discordSent,
        dryRun: effectiveDryRun,
        ...(sendError ? { error: sendError } : {}),
      });
    }
  }

  // === ESTÁGIO 2B: CANCELAMENTO AUTOMÁTICO DE PRÉ-ALERTAS QUE NÃO CONFIRMARAM NA VIRADA ===
  for (const [scopeKey, armed] of Array.from(armedPreAlerts.entries())) {
    if (confirmedScopesThisRun.has(scopeKey)) {
      armedPreAlerts.delete(scopeKey);
      continue;
    }
    const matchingScan = scanResults.find((s) => s.tf === armed.timeframe);
    const matchingItem = matchingScan?.scan.results.find((r) => r.asset === armed.asset);
    const closedNorm = matchingItem?.candleTime ? normalizeCandleDatetime(matchingItem.candleTime) : "";
    const hasCandleClosed = closedNorm === armed.formingCandleTime;
    const isExpired = Date.now() - armed.sentAtMs > getTimeframeSeconds(armed.timeframe) * 1000;

    if (hasCandleClosed || isExpired) {
      armedPreAlerts.delete(scopeKey);
      if (!effectiveDryRun && telegramToken && telegramChatId) {
        const cancelHtml = buildCancelTelegramHtml({
          asset: armed.asset,
          timeframe: armed.timeframe,
          direction: armed.direction,
          expectedEntryLabel: armed.expectedEntryLabel,
        });
        await sendTelegramMessage(telegramToken, telegramChatId, cancelHtml).catch(() => {});
        preAlertsCancelled += 1;
      }
    }
  }

  // 3. Gatilho automático do Resumo Diário às 23:55–23:59 (fuso America/Porto_Velho), sem precisar de outro cron
  let dailySummarySent = false;
  if (!effectiveDryRun && telegramToken && telegramChatId) {
    const summaryTz = process.env.SUMMARY_TIMEZONE || DEFAULT_SUMMARY_TIMEZONE;
    const nowParts = getZonedDateParts(new Date(), summaryTz);
    const isEndOfDayWindow = nowParts.hour === 23 && nowParts.minute >= 55;

    if (isEndOfDayWindow && !sentDailySummaryDates.has(nowParts.dateKey)) {
      const alreadyRecordedInDb = historyRecords.some(
        (r) =>
          r.asset === "__DAILY_SUMMARY__" &&
          typeof r.analyzed_at === "string" &&
          r.analyzed_at.startsWith(nowParts.dateKey)
      );

      if (!alreadyRecordedInDb) {
        const dailyReport = buildDailyTelegramSummary(historyRecords, {
          dateKey: nowParts.dateKey,
          timeZone: summaryTz,
          payoutPercent,
          stakeBRL: recommendedStakeBRL,
        });
        const tgSummary = await sendTelegramMessage(
          telegramToken,
          telegramChatId,
          dailyReport.telegramHtml
        );
        if (tgSummary.ok) {
          dailySummarySent = true;
          sentDailySummaryDates.add(nowParts.dateKey);
          await createAnalysisRecord({
            asset: "__DAILY_SUMMARY__",
            timeframe: "D1",
            analyzedAt: `${nowParts.dateKey} 23:55:00`,
            entryPrice: null,
            signal: "AGUARDAR",
            classification: "AGUARDAR",
            score: 0,
            confidence: 0,
            expiration: 1,
            strategyId: "daily_summary",
            factors: {
              dateKey: nowParts.dateKey,
              wins: dailyReport.wins,
              losses: dailyReport.losses,
              winRate: dailyReport.winRate,
            },
          }).catch(() => {});
        }
      } else {
        sentDailySummaryDates.add(nowParts.dateKey);
      }
    }
  }

  return NextResponse.json({
    ok: true,
    executedAt: new Date().toISOString(),
    dryRun: effectiveDryRun,
    telegramConfigured: Boolean(telegramToken && telegramChatId),
    scannedTimeframes: targetTimeframes,
    minScore,
    payoutFilter: {
      presetId: activePayoutFilter.presetId,
      enabledPayouts: activePayoutFilter.enabledPayouts,
      assetsCount: scanAssets.length,
      summary: describePayoutFilter(activePayoutFilter),
    },
    patternGroups: activePatternGroups.enabledGroups,
    realAssetsScanned: totalRealAssetsScanned,
    pendingSignalsAudited: totalAuditedPending,
    outcomeAlertsSent,
    signalsSent: dispatched.filter((d) => d.stage !== "PRE_ALERT").length,
    microSignalsSent: microSignalsSentThisRun,
    preAlertsSent,
    preAlertsCancelled,
    dailySummarySent,
    skippedReasons,
    dispatched,
  });
}

export async function GET(req: NextRequest) {
  return handleCronExecution(req);
}

export async function POST(req: NextRequest) {
  return handleCronExecution(req);
}
