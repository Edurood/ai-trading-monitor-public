/**
 * lib/analysis/bayesianLearning.ts
 *
 * Motor de Aprendizado Estatístico Bayesiano (Zero Overfitting):
 * - Substitui regras frágeis de amostra minúscula (ex: n >= 2) por suavização Beta-Binomial.
 * - Avalia confiabilidade por contexto multi-dimensional: Ativo + Timeframe + Padrão + Hora do Dia.
 * - Gera Heatmap de 24h (descobrindo horários "OURO" vs horários "EVITAR").
 * - Concede selo objetivo de maturidade: APROVADO_REAL | EM_OBSERVACAO | BLOQUEADO_EV_NEGATIVO.
 */

import { calculateBreakevenWinRate } from "@/lib/banca";

export type BayesianTrustLevel =
  | "APROVADO_REAL"
  | "EM_OBSERVACAO"
  | "BLOQUEADO_EV_NEGATIVO";

export interface HistoricalOutcomeSample {
  asset: string;
  timeframe: string;
  pattern: string;
  timestamp: string; // ISO ou "YYYY-MM-DD HH:mm:ss"
  result: "WIN" | "LOSS" | "DRAW";
  signal?: "CALL" | "PUT";
  score?: number;
}

export interface HourlyHeatmapCell {
  hourUtc: number; // 0..23
  hourLabel: string; // "00h", "01h", ...
  total: number;
  wins: number;
  losses: number;
  draws: number;
  rawWinRate: number; // %
  bayesianWinRate: number; // % suavizado
  expectedEvPercent: number; // % EV com payout
  status: "OURO" | "NEUTRO" | "EVITAR";
}

export interface PatternTrustRow {
  key: string;
  asset: string;
  timeframe: string;
  pattern: string;
  total: number;
  wins: number;
  losses: number;
  draws: number;
  rawWinRate: number;
  bayesianWinRate: number;
  breakevenWinRate: number;
  edgeOverBreakeven: number;
  adaptiveScoreDelta: number; // -8 a +8 (escalado pelo peso da amostra)
  trustLevel: BayesianTrustLevel;
  trustLabel: string;
}

export interface BayesianContextEvaluation {
  trustLevel: BayesianTrustLevel;
  trustLabel: string;
  sampleSize: number;
  rawWinRate: number;
  bayesianWinRate: number;
  breakevenWinRate: number;
  adaptiveScoreDelta: number; // ajuste seguro para o score (-8..+8)
  hourStatus: "OURO" | "NEUTRO" | "EVITAR";
  hourBayesianWinRate: number;
  shouldPenalizeOrBlock: boolean;
  summary: string;
  poolScope?: "PADRAO" | "ATIVO_TF" | "ATIVO";
}

export interface AssetHistoricalMemoryStats {
  asset: string;
  timeframe: string;
  assetTfWins: number;
  assetTfLosses: number;
  assetTfDraws: number;
  assetTfWinRate: number | null;
  assetWins: number;
  assetLosses: number;
  assetDraws: number;
  assetWinRate: number | null;
  recentOutcomes: Array<"W" | "L" | "D">; // últimos 5 do ativo (mais antigo -> mais recente)
  recentLossStreak: number;
  overallRecentWins: number;
  overallRecentLosses: number;
  overallRecentWinRate: number | null;
  summary: string;
}

// Prior conservador equivalente a 12 operações neutras a 50% (impede falsos 100% em 2 trades)
export const BAYESIAN_PRIOR_ALPHA = 6;
export const BAYESIAN_PRIOR_BETA = 6;
export const MIN_DECISIVE_TRADES_FOR_REAL = 15;
export const MIN_DECISIVE_ASSET_GUARD = 8;

function parseSampleEpochMs(timestamp: string): number {
  if (!timestamp) return 0;
  let normalized = timestamp.trim();
  if (!normalized.includes("T")) normalized = normalized.replace(" ", "T");
  if (!normalized.endsWith("Z") && !/[+-]\d{2}:\d{2}$/.test(normalized)) {
    normalized += "Z";
  }
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Constrói um resumo objetivo da memória real (Supabase) do ativo, do ativo+TF
 * e da forma recente do robô para alimentar a IA Juíza (custo zero de chamadas extras).
 */
export function analyzeAssetHistoricalMemory(
  samples: HistoricalOutcomeSample[],
  asset: string,
  timeframe: string
): AssetHistoricalMemoryStats {
  const safeSamples = Array.isArray(samples) ? samples : [];
  const sortedAsc = [...safeSamples].sort(
    (a, b) => parseSampleEpochMs(a.timestamp) - parseSampleEpochMs(b.timestamp)
  );

  let assetTfWins = 0;
  let assetTfLosses = 0;
  let assetTfDraws = 0;
  let assetWins = 0;
  let assetLosses = 0;
  let assetDraws = 0;
  const assetRecords: HistoricalOutcomeSample[] = [];
  const overallDecisive: HistoricalOutcomeSample[] = [];

  for (const s of sortedAsc) {
    if (s.result === "WIN" || s.result === "LOSS") {
      overallDecisive.push(s);
    }
    if (s.asset === asset) {
      assetRecords.push(s);
      if (s.result === "WIN") assetWins += 1;
      else if (s.result === "LOSS") assetLosses += 1;
      else assetDraws += 1;

      if (s.timeframe === timeframe) {
        if (s.result === "WIN") assetTfWins += 1;
        else if (s.result === "LOSS") assetTfLosses += 1;
        else assetTfDraws += 1;
      }
    }
  }

  const assetTfDecisive = assetTfWins + assetTfLosses;
  const assetDecisive = assetWins + assetLosses;
  const assetTfWinRate =
    assetTfDecisive > 0 ? Number(((assetTfWins / assetTfDecisive) * 100).toFixed(1)) : null;
  const assetWinRate =
    assetDecisive > 0 ? Number(((assetWins / assetDecisive) * 100).toFixed(1)) : null;

  const recentOutcomes: Array<"W" | "L" | "D"> = assetRecords
    .slice(-5)
    .map((r) => (r.result === "WIN" ? "W" : r.result === "LOSS" ? "L" : "D"));

  let recentLossStreak = 0;
  for (let i = assetRecords.length - 1; i >= 0; i--) {
    const res = assetRecords[i].result;
    if (res === "LOSS") recentLossStreak += 1;
    else if (res === "WIN") break;
  }

  const recentOverallSlice = overallDecisive.slice(-15);
  const overallRecentWins = recentOverallSlice.filter((r) => r.result === "WIN").length;
  const overallRecentLosses = recentOverallSlice.length - overallRecentWins;
  const overallRecentWinRate =
    recentOverallSlice.length > 0
      ? Number(((overallRecentWins / recentOverallSlice.length) * 100).toFixed(1))
      : null;

  const parts: string[] = [];
  if (assetTfDecisive > 0 && assetTfWinRate !== null) {
    parts.push(`${asset} (${timeframe}): ${assetTfWins}W/${assetTfLosses}L (${assetTfWinRate}% WR)`);
  }
  if (assetDecisive > 0 && assetWinRate !== null) {
    const seq = recentOutcomes.length > 0 ? ` • últimos: ${recentOutcomes.join(",")}` : "";
    const streakAlert = recentLossStreak >= 3 ? ` [ALERTA: ${recentLossStreak} LOSS seguidos]` : "";
    parts.push(
      `${asset} geral: ${assetWins}W/${assetLosses}L (${assetWinRate}% WR${seq})${streakAlert}`
    );
  } else {
    parts.push(`${asset}: sem histórico auditado ainda`);
  }

  if (recentOverallSlice.length > 0 && overallRecentWinRate !== null) {
    parts.push(
      `Robô geral (últ. ${recentOverallSlice.length}): ${overallRecentWins}W/${overallRecentLosses}L (${overallRecentWinRate}%)`
    );
  }

  return {
    asset,
    timeframe,
    assetTfWins,
    assetTfLosses,
    assetTfDraws,
    assetTfWinRate,
    assetWins,
    assetLosses,
    assetDraws,
    assetWinRate,
    recentOutcomes,
    recentLossStreak,
    overallRecentWins,
    overallRecentLosses,
    overallRecentWinRate,
    summary: parts.join(" | "),
  };
}

export function buildAssetMemorySummary(
  samples: HistoricalOutcomeSample[],
  asset: string,
  timeframe: string
): string {
  return analyzeAssetHistoricalMemory(samples, asset, timeframe).summary;
}

export function extractUtcHour(timestamp: string): number {
  if (!timestamp) return 12;
  let normalized = timestamp.trim();
  if (!normalized.includes("T")) normalized = normalized.replace(" ", "T");
  if (!normalized.endsWith("Z") && !/[+-]\d{2}:\d{2}$/.test(normalized)) {
    normalized += "Z";
  }
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return 12;
  return d.getUTCHours();
}

export function computeBayesianWinRate(
  wins: number,
  losses: number,
  alpha0 = BAYESIAN_PRIOR_ALPHA,
  beta0 = BAYESIAN_PRIOR_BETA
): number {
  const safeWins = Math.max(0, wins);
  const safeLosses = Math.max(0, losses);
  const posterior = (safeWins + alpha0) / (safeWins + safeLosses + alpha0 + beta0);
  return Number((posterior * 100).toFixed(2));
}

export function computeExpectedEvPercent(winRatePct: number, payoutPercent = 87): number {
  const wr = Math.max(0, Math.min(100, winRatePct)) / 100;
  const payout = Math.max(1, payoutPercent) / 100;
  const ev = wr * payout - (1 - wr);
  return Number((ev * 100).toFixed(2));
}

export function classifyBayesianTrust(
  wins: number,
  losses: number,
  payoutPercent = 87
): {
  trustLevel: BayesianTrustLevel;
  trustLabel: string;
  bayesianWinRate: number;
  breakevenWinRate: number;
  edgeOverBreakeven: number;
  adaptiveScoreDelta: number;
} {
  const decisive = Math.max(0, wins) + Math.max(0, losses);
  const breakeven = calculateBreakevenWinRate(payoutPercent);
  const bayesianWinRate = computeBayesianWinRate(wins, losses);
  const edge = Number((bayesianWinRate - breakeven).toFixed(2));

  // Fator de maturidade da amostra: 0 em n=0, 0.5 em n=12, 0.71 em n=30
  const sampleConfidence = decisive / (decisive + 12);
  // Bônus/penalidade contínuo suavizado (-8 a +8), praticamente nulo com n <= 3
  const rawDelta =
    decisive < 5 ? 0 : Math.max(-8, Math.min(8, (edge / 2.2) * sampleConfidence));
  const adaptiveScoreDelta = Math.round(rawDelta);

  if (decisive >= MIN_DECISIVE_TRADES_FOR_REAL && edge >= 3) {
    return {
      trustLevel: "APROVADO_REAL",
      trustLabel: "Aprovado p/ Conta Real",
      bayesianWinRate,
      breakevenWinRate: breakeven,
      edgeOverBreakeven: edge,
      adaptiveScoreDelta,
    };
  }

  if (decisive >= MIN_DECISIVE_TRADES_FOR_REAL && edge <= -3) {
    return {
      trustLevel: "BLOQUEADO_EV_NEGATIVO",
      trustLabel: "Bloqueado (EV Negativo)",
      bayesianWinRate,
      breakevenWinRate: breakeven,
      edgeOverBreakeven: edge,
      adaptiveScoreDelta: Math.min(-4, adaptiveScoreDelta),
    };
  }

  return {
    trustLevel: "EM_OBSERVACAO",
    trustLabel:
      decisive < MIN_DECISIVE_TRADES_FOR_REAL
        ? `Em Observação (${decisive}/${MIN_DECISIVE_TRADES_FOR_REAL})`
        : "Neutro (Próximo ao Breakeven)",
    bayesianWinRate,
    breakevenWinRate: breakeven,
    edgeOverBreakeven: edge,
    adaptiveScoreDelta,
  };
}

/**
 * Constrói o Heatmap de 24 horas (UTC) com classificação OURO / NEUTRO / EVITAR.
 */
export function buildHourlyHeatmap(
  samples: HistoricalOutcomeSample[],
  payoutPercent = 87
): HourlyHeatmapCell[] {
  const buckets = Array.from({ length: 24 }, (_, hourUtc) => ({
    hourUtc,
    wins: 0,
    losses: 0,
    draws: 0,
  }));

  for (const s of samples) {
    const h = extractUtcHour(s.timestamp);
    if (s.result === "WIN") buckets[h].wins += 1;
    else if (s.result === "LOSS") buckets[h].losses += 1;
    else buckets[h].draws += 1;
  }

  const breakeven = calculateBreakevenWinRate(payoutPercent);

  return buckets.map((b) => {
    const decisive = b.wins + b.losses;
    const total = decisive + b.draws;
    const rawWinRate = decisive > 0 ? Number(((b.wins / decisive) * 100).toFixed(1)) : 0;
    const bayesianWinRate = computeBayesianWinRate(b.wins, b.losses);
    const expectedEvPercent = computeExpectedEvPercent(bayesianWinRate, payoutPercent);

    let status: "OURO" | "NEUTRO" | "EVITAR" = "NEUTRO";
    if (decisive >= 8 && bayesianWinRate >= breakeven + 3) {
      status = "OURO";
    } else if (decisive >= 8 && bayesianWinRate <= breakeven - 7) {
      status = "EVITAR";
    }

    return {
      hourUtc: b.hourUtc,
      hourLabel: `${String(b.hourUtc).padStart(2, "0")}h`,
      total,
      wins: b.wins,
      losses: b.losses,
      draws: b.draws,
      rawWinRate,
      bayesianWinRate,
      expectedEvPercent,
      status,
    };
  });
}

/**
 * Ranking de confiança Bayesiana por contexto (Ativo + Timeframe + Padrão).
 */
export function buildPatternTrustRanking(
  samples: HistoricalOutcomeSample[],
  payoutPercent = 87
): PatternTrustRow[] {
  const map = new Map<
    string,
    { asset: string; timeframe: string; pattern: string; wins: number; losses: number; draws: number }
  >();

  for (const s of samples) {
    const pattern = (s.pattern || "Confluência Mestre").trim();
    const key = `${s.asset}|${s.timeframe}|${pattern}`;
    const cur = map.get(key) ?? {
      asset: s.asset,
      timeframe: s.timeframe,
      pattern,
      wins: 0,
      losses: 0,
      draws: 0,
    };
    if (s.result === "WIN") cur.wins += 1;
    else if (s.result === "LOSS") cur.losses += 1;
    else cur.draws += 1;
    map.set(key, cur);
  }

  const rows: PatternTrustRow[] = [];
  for (const [key, item] of map.entries()) {
    const decisive = item.wins + item.losses;
    const total = decisive + item.draws;
    const rawWinRate = decisive > 0 ? Number(((item.wins / decisive) * 100).toFixed(1)) : 0;
    const trust = classifyBayesianTrust(item.wins, item.losses, payoutPercent);

    rows.push({
      key,
      asset: item.asset,
      timeframe: item.timeframe,
      pattern: item.pattern,
      total,
      wins: item.wins,
      losses: item.losses,
      draws: item.draws,
      rawWinRate,
      bayesianWinRate: trust.bayesianWinRate,
      breakevenWinRate: trust.breakevenWinRate,
      edgeOverBreakeven: trust.edgeOverBreakeven,
      adaptiveScoreDelta: trust.adaptiveScoreDelta,
      trustLevel: trust.trustLevel,
      trustLabel: trust.trustLabel,
    });
  }

  return rows.sort((a, b) => {
    const tierOrder: Record<BayesianTrustLevel, number> = {
      APROVADO_REAL: 2,
      EM_OBSERVACAO: 1,
      BLOQUEADO_EV_NEGATIVO: 0,
    };
    if (tierOrder[b.trustLevel] !== tierOrder[a.trustLevel]) {
      return tierOrder[b.trustLevel] - tierOrder[a.trustLevel];
    }
    return b.bayesianWinRate - a.bayesianWinRate;
  });
}

/**
 * Avalia um setup específico em tempo real usando histórico acumulado (hierarquia ágil:
 * Ativo+TF+Padrão -> Ativo+TF -> Ativo geral) + guarda rápida de má fase (n >= 8) + Heatmap do horário atual.
 */
export function evaluateSetupBayesianTrust(params: {
  samples: HistoricalOutcomeSample[];
  asset: string;
  timeframe: string;
  pattern: string;
  hourUtc?: number;
  payoutPercent?: number;
}): BayesianContextEvaluation {
  const {
    samples,
    asset,
    timeframe,
    pattern,
    hourUtc = new Date().getUTCHours(),
    payoutPercent = 87,
  } = params;

  const countDecisive = (list: HistoricalOutcomeSample[]) =>
    list.reduce((acc, s) => acc + (s.result === "WIN" || s.result === "LOSS" ? 1 : 0), 0);

  const exactPool = samples.filter(
    (s) => s.asset === asset && s.timeframe === timeframe && s.pattern === pattern
  );
  const assetTfPool = samples.filter((s) => s.asset === asset && s.timeframe === timeframe);
  const assetPool = samples.filter((s) => s.asset === asset);

  const exactDecisive = countDecisive(exactPool);
  const assetTfDecisive = countDecisive(assetTfPool);
  const assetDecisive = countDecisive(assetPool);

  let chosenPool: HistoricalOutcomeSample[];
  let poolScope: "PADRAO" | "ATIVO_TF" | "ATIVO";
  if (exactDecisive >= 6) {
    chosenPool = exactPool;
    poolScope = "PADRAO";
  } else if (assetTfDecisive >= 4) {
    chosenPool = assetTfPool;
    poolScope = "ATIVO_TF";
  } else if (assetDecisive >= 4) {
    chosenPool = assetPool;
    poolScope = "ATIVO";
  } else if (assetTfDecisive >= exactDecisive && assetTfDecisive > 0) {
    chosenPool = assetTfPool;
    poolScope = "ATIVO_TF";
  } else if (assetDecisive > exactDecisive) {
    chosenPool = assetPool;
    poolScope = "ATIVO";
  } else {
    chosenPool = exactPool;
    poolScope = "PADRAO";
  }

  let wins = 0;
  let losses = 0;
  for (const s of chosenPool) {
    if (s.result === "WIN") wins += 1;
    else if (s.result === "LOSS") losses += 1;
  }
  const decisive = wins + losses;
  const rawWinRate = decisive > 0 ? Number(((wins / decisive) * 100).toFixed(1)) : 0;

  const baseTrust = classifyBayesianTrust(wins, losses, payoutPercent);
  let trustLevel = baseTrust.trustLevel;
  let trustLabel = baseTrust.trustLabel;
  let baseDelta = baseTrust.adaptiveScoreDelta;

  const scopeSuffix =
    poolScope === "ATIVO_TF" ? "Ativo+TF" : poolScope === "ATIVO" ? "Ativo" : "Padrão";

  // Guarda ágil de aprendizado (n >= 8): bloqueia automaticamente pares em má fase real
  // sem precisar esperar 15 operações no padrão exato.
  if (trustLevel === "EM_OBSERVACAO" && decisive >= MIN_DECISIVE_ASSET_GUARD) {
    if (
      baseTrust.edgeOverBreakeven <= -5 ||
      (rawWinRate <= 37.5 && baseTrust.edgeOverBreakeven <= -3.5)
    ) {
      trustLevel = "BLOQUEADO_EV_NEGATIVO";
      trustLabel = `Bloqueado (Má Fase ${scopeSuffix} • ${wins}W/${losses}L)`;
      baseDelta = Math.min(-5, baseDelta);
    } else if (decisive >= 10 && baseTrust.edgeOverBreakeven >= 5 && rawWinRate >= 70) {
      trustLevel = "APROVADO_REAL";
      trustLabel = `Aprovado p/ Conta Real (${scopeSuffix})`;
      baseDelta = Math.max(3, baseDelta);
    } else {
      trustLabel = `Em Observação (${decisive}/${MIN_DECISIVE_TRADES_FOR_REAL} • ${scopeSuffix})`;
    }
  } else if (trustLevel === "EM_OBSERVACAO" && decisive > 0 && poolScope !== "PADRAO") {
    trustLabel = `Em Observação (${decisive}/${MIN_DECISIVE_TRADES_FOR_REAL} • ${scopeSuffix})`;
  }

  // Só usa heatmap horário quando há amostra suficiente do próprio par/TF (nunca mistura ativos globais para vetar um par)
  const heatmap =
    assetTfPool.length >= 10 ? buildHourlyHeatmap(assetTfPool, payoutPercent) : null;
  const hourCell = heatmap
    ? heatmap[Math.max(0, Math.min(23, hourUtc))]
    : {
        hourUtc,
        hourLabel: `${String(hourUtc).padStart(2, "0")}h`,
        total: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        rawWinRate: 0,
        bayesianWinRate: baseTrust.bayesianWinRate,
        expectedEvPercent: 0,
        status: "NEUTRO" as const,
      };

  let totalDelta = baseDelta;
  if (hourCell.status === "OURO") totalDelta = Math.min(8, totalDelta + 2);
  if (hourCell.status === "EVITAR") totalDelta = Math.max(-10, totalDelta - 4);

  // Não trava o par permanentemente por histórico antigo: penaliza (-4 pts) e alerta,
  // só bloqueando em caso extremo de >= 6 LOSSes seguidos recentes (últimas 24h) sem nenhum WIN.
  const nowMs = Date.now();
  const recentPool = assetTfPool
    .filter((s) => {
      const ts = parseSampleEpochMs(s.timestamp);
      return Number.isFinite(ts) && nowMs - ts < 24 * 3600_000;
    })
    .slice(0, 6);
  const sixConsecutiveLosses =
    recentPool.length >= 6 && recentPool.every((s) => s.result === "LOSS");
  const shouldPenalizeOrBlock = sixConsecutiveLosses;

  const summary =
    trustLevel === "APROVADO_REAL"
      ? `Setup comprovado em ${scopeSuffix} (${wins}W/${losses}L • ${baseTrust.bayesianWinRate}% Bayesiano vs ${baseTrust.breakevenWinRate}% breakeven). Horário ${hourCell.hourLabel}: ${hourCell.status}.`
      : trustLevel === "BLOQUEADO_EV_NEGATIVO"
      ? `Bloqueio automático (${scopeSuffix}): desempenho real abaixo do breakeven (${wins}W/${losses}L • ${rawWinRate}% bruto / ${baseTrust.bayesianWinRate}% Bayesiano). Evite conta real neste contexto.`
      : `Coletando amostra em ${scopeSuffix} (${decisive}/${MIN_DECISIVE_TRADES_FOR_REAL} operações decisivas • ${wins}W/${losses}L). Win rate Bayesiano atual: ${baseTrust.bayesianWinRate}%.`;

  return {
    trustLevel,
    trustLabel,
    sampleSize: decisive,
    rawWinRate,
    bayesianWinRate: baseTrust.bayesianWinRate,
    breakevenWinRate: baseTrust.breakevenWinRate,
    adaptiveScoreDelta: totalDelta,
    hourStatus: hourCell.status,
    hourBayesianWinRate: hourCell.bayesianWinRate,
    shouldPenalizeOrBlock,
    summary,
    poolScope,
  };
}
