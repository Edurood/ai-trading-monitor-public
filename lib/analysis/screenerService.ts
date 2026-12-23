/**
 * lib/analysis/screenerService.ts
 *
 * Serviço compartilhado de varredura multi-ativos em tempo real (Binance, Kraken, TwelveData).
 * Usado tanto pela rota interativa `/api/screener` quanto pelo monitor 24/7 `/api/cron/signals`.
 */

import { analyzeMarketSnapshot, sortCandles, type Candle } from "@/components/AnalysisPipeline";
import { analyzeTrend } from "@/components/TrendAnalysis";
import { isCryptoAsset } from "@/lib/analysis/cronQualityGate";
import { evaluateEconomicEventRisk } from "@/lib/analysis/economicCalendar";
import {
  evaluateEntryTimingWindow,
  getTimingThresholds,
  type EntryTimingPhase,
} from "@/lib/analysis/entryTiming";
import {
  analyzeInstitutionalZones,
  type InstitutionalZoneConfluence,
} from "@/lib/analysis/institutionalZones";
import {
  evaluateM15QuarterMicroSignal,
  PRODUCTION_ENABLED_MICRO_SETUPS,
  type M15QuarterMicroSignal,
} from "@/lib/analysis/m15QuarterMicroEngine";
import {
  EBINEX_PRIORITY_ASSETS,
  getAssetInfo,
  getAssetMeta,
  OPEN_MARKET_ASSETS,
} from "@/lib/market/assets";
import {
  DEFAULT_PATTERN_GROUPS_CONFIG,
  evaluateSimultaneousPatternGroups,
  normalizePatternGroupsConfig,
  resolveRegimeAutoPatternGroups,
  type CustomPatternGroup,
  type PatternGroupId,
} from "@/lib/analysis/patternGroups";
import { aggregateCandlesForTimeframe } from "@/lib/market/timeframes";
import { fetchYahooFinanceCandles } from "@/lib/market/yahooFinance";

export { EBINEX_PRIORITY_ASSETS };

export interface ScreenerAssetItem {
  asset: string;
  category: string;
  price: number;
  decimals: number;
  trend: "ALTA" | "BAIXA" | "LATERAL";
  signal: "CALL" | "PUT" | "AGUARDAR";
  liveFormingSignal: "CALL" | "PUT" | "AGUARDAR";
  liveFormingScore?: number;
  liveFormingConfidence?: number;
  liveFormingClassification?: "FORTE" | "MODERADO" | "AGUARDAR";
  liveFormingConfluences?: string[];
  formingCandleTime?: string;
  classification: "FORTE" | "MODERADO" | "AGUARDAR";
  score: number;
  confidence: number;
  confluencesCount: number;
  topConfluences: string[];
  pattern: string;
  status: "HOT" | "NORMAL" | "WAIT";
  orbState: string;
  orbLabel: string;
  entryPhase: EntryTimingPhase;
  entryPhaseLabel: string;
  entryActionHint: string;
  secondsRemaining: number;
  isEntrySafe: boolean;
  macroBlocked: boolean;
  macroReason: string | null;
  dataSource: "BINANCE_REAL" | "KRAKEN_REAL" | "TWELVEDATA_REAL" | "YAHOO_REAL";
  candleTime: string;
  regimeLabel: string;
  realMacroTimeframe?: string;
  realMacroTrend?: "ALTA" | "BAIXA" | "LATERAL";
  realMacroAligned?: boolean;
  institutionalZoneSummary?: string;
  institutionalClusterStrength?: number;
  wallObstacle?: string | null;
  rsiValue?: number;
  adxValue?: number;
  chopValue?: number;
  fourPillarsSummary?: string;
  sessionName?: string;
  liquidityTier?: "HIGH" | "NORMAL" | "LOW";
  liquidityLabel?: string;
  headroomSummary?: string;
  zoneExhaustionWarning?: string | null;
  nearestZoneTouches?: number;
  correlationLeader?: string;
  correlationAligned?: boolean;
  correlationNote?: string;
  /** Expiração rápida inteligente para Ebinex (ex.: "2–3 min (M1 dentro do M5)" ou "5 min (1 vela M5)") */
  recommendedExpirationCandles?: number;
  recommendedExpirationLabel?: string;
  /** True quando um sinal M1 está apoiado por zona institucional real de M5 + macro M15 */
  topDownZoneValidated?: boolean;
  /** Camada 3 isolada: sinal cirúrgico de Micro-Quadrante M15 em M1 (não altera M5/M15 nem sinal padrão) */
  microQuadrantSignal?: M15QuarterMicroSignal | null;
  /** Grupo/padrão de indicadores que disparou o sinal (ex.: CONFLUENCE_SNIPER, FIBO_POC, RSI_BOLLINGER) */
  patternGroupId?: PatternGroupId;
  patternGroupLabel?: string;
  /** Grupos especialistas ativados automaticamente pelo regime atual desta vela */
  activeRegimeGroups?: PatternGroupId[];
  matchedPatternGroups?: Array<{
    groupId: PatternGroupId;
    badge: string;
    signal: "CALL" | "PUT";
    score: number;
    confidence: number;
    patternLabel: string;
  }>;
}

export interface ScreenerScanPayload {
  timeframe: string;
  scannedAt: string;
  totalRequested: number;
  realAssetsCount: number;
  isRealMarketData: boolean;
  /** True nos fins de semana (Forex/Ouro/DXY fechados -> varrendo apenas Cripto 24/7) */
  weekendCryptoOnly?: boolean;
  topPick: ScreenerAssetItem | null;
  results: ScreenerAssetItem[];
  /** Velas reais obtidas por ativo (opcional, útil para auditoria automática no Cron 24/7) */
  candlesByAsset?: Record<string, Candle[]>;
}

const binanceIntervals: Record<string, string> = {
  M1: "1m",
  M2: "1m",
  M5: "5m",
  M15: "15m",
  M30: "30m",
  H1: "1h",
  H4: "4h",
};

const krakenIntervals: Record<string, number> = {
  M1: 1,
  M2: 1,
  M5: 5,
  M15: 15,
  M30: 30,
  H1: 60,
  H4: 240,
};

const twelveIntervals: Record<string, string> = {
  M1: "1min",
  M5: "5min",
  M15: "15min",
  M30: "30min",
  H1: "1h",
  H4: "4h",
};

const screenerCache = new Map<string, { timestamp: number; payload: ScreenerScanPayload }>();
const inFlightScans = new Map<string, Promise<ScreenerScanPayload>>();
const htfTrendCache = new Map<string, { timestamp: number; trend: "ALTA" | "BAIXA" | "LATERAL" }>();
const m5ZoneContextCache = new Map<
  string,
  { timestamp: number; trend: "ALTA" | "BAIXA" | "LATERAL"; zones: InstitutionalZoneConfluence }
>();
const m15ZoneContextCache = new Map<
  string,
  { timestamp: number; trend: "ALTA" | "BAIXA" | "LATERAL"; zones: InstitutionalZoneConfluence }
>();
const M15_ZONE_CACHE_TTL_MS = 15 * 60 * 1000; // Atualiza zonas principais M15 a cada 15 min

/**
 * Detecta fechamento de fim de semana do mercado Forex/Ouro/DXY (Sex 22:00 UTC até Dom 21:50 UTC).
 * Evita gastar CPU e timeouts na Vercel tentando buscar 19 pares fechados durante 48h/semana!
 */
export function isForexMarketClosedUtc(now = new Date()): boolean {
  const day = now.getUTCDay(); // 0=Dom, 5=Sex, 6=Sab
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (day === 6) return true;
  if (day === 5 && mins >= 22 * 60) return true;
  if (day === 0 && mins < 21 * 60 + 50) return true;
  return false;
}

function getHigherMacroTimeframe(tf: string): string {
  // Top-Down Sniper: M1, M2 e M5 usam M15 real como bússola macro; M15 usa H1 real
  if (tf === "M1" || tf === "M2" || tf === "M5") return "M15";
  if (tf === "M15" || tf === "M30") return "H1";
  return "H4";
}

function computeFastEbinexExpiration(timeframe: string): {
  candles: number;
  label: string;
} {
  if (timeframe === "M1") {
    const nowMin = new Date().getUTCMinutes();
    const minIntoM5 = nowMin % 5; // 0, 1, 2, 3, 4
    const remainingM5 = 5 - minIntoM5;
    if (remainingM5 >= 2 && remainingM5 <= 3) {
      return {
        candles: remainingM5,
        label: `${remainingM5} min (fim da vela M5 / ${remainingM5}v M1)`,
      };
    }
    return {
      candles: 2,
      label: "2–3 min (2 a 3 velas M1)",
    };
  }
  if (timeframe === "M2") {
    return {
      candles: 1,
      label: "2 min (1 vela M2)",
    };
  }
  if (timeframe === "M5") {
    return {
      candles: 1,
      label: "5 min (1 vela M5)",
    };
  }
  if (timeframe === "M15") {
    return {
      candles: 1,
      label: "15 min (1 vela M15)",
    };
  }
  return {
    candles: 1,
    label: `1 vela (${timeframe})`,
  };
}

function getScreenerTtlMs(timeframe: string): number {
  if (timeframe === "M1") return 25_000;
  if (timeframe === "M5") return 45_000;
  return 90_000;
}

function formatUtcDatetime(epochMs: number): string {
  return new Date(epochMs).toISOString().replace("T", " ").slice(0, 19);
}

async function fetchBinanceCandles(
  asset: string,
  timeframe: string,
  decimals: number,
  limit = 500
): Promise<Candle[] | null> {
  const interval = binanceIntervals[timeframe] || "1m";
  const symbol = asset.replace("/", "").toUpperCase();
  const rawNeeded = timeframe === "M2" ? limit * 2 : limit;
  const cappedLimit = Math.min(Math.max(rawNeeded, 30), 1000);
  const urls = [
    `https://data-api.binance.vision/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${cappedLimit}`,
    `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${cappedLimit}`,
  ];

  try {
    const raw = await Promise.any(
      urls.map(async (url) => {
        const res = await fetch(url, {
          cache: "no-store",
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(2400),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!Array.isArray(json) || json.length < 25) throw new Error("Insufficient klines");
        return json as unknown[][];
      })
    );

    const mapped: Candle[] = raw.map((row) => ({
      datetime: formatUtcDatetime(Number(row[0])),
      open: Number(row[1]).toFixed(decimals),
      high: Number(row[2]).toFixed(decimals),
      low: Number(row[3]).toFixed(decimals),
      close: Number(row[4]).toFixed(decimals),
      volume: Number(row[5]) || 0,
    }));

    if (timeframe === "M2") {
      return aggregateCandlesForTimeframe(mapped, "M2", decimals).slice(-limit) as Candle[];
    }
    return mapped;
  } catch {
    return null;
  }
}

async function fetchKrakenCandles(
  krakenPair: string,
  timeframe: string,
  decimals: number,
  limit = 90
): Promise<Candle[] | null> {
  if (!krakenPair || krakenPair.startsWith("COMPOSITE")) return null;
  const interval = krakenIntervals[timeframe] || 1;
  try {
    const url = `https://api.kraken.com/0/public/OHLC?pair=${encodeURIComponent(krakenPair)}&interval=${interval}`;
    const res = await fetch(url, {
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(1800),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { error?: string[]; result?: Record<string, unknown> };
    if (json.error && json.error.length > 0) return null;
    if (!json.result) return null;
    const pairKey = Object.keys(json.result).find((k) => k !== "last");
    if (!pairKey) return null;
    const rows = json.result[pairKey];
    if (!Array.isArray(rows) || rows.length < 25) return null;

    return rows.slice(-limit).map((r: unknown[]) => ({
      datetime: formatUtcDatetime(Number(r[0]) * 1000),
      open: Number(r[1]).toFixed(decimals),
      high: Number(r[2]).toFixed(decimals),
      low: Number(r[3]).toFixed(decimals),
      close: Number(r[4]).toFixed(decimals),
      volume: Number(r[6]) || 0,
    }));
  } catch {
    return null;
  }
}

async function fetchTwelveDataCandles(
  asset: string,
  timeframe: string,
  decimals: number,
  limit = 90
): Promise<Candle[] | null> {
  const apiKey = process.env.TWELVE_DATA_API_KEY;
  if (!apiKey) return null;
  const interval = twelveIntervals[timeframe] || "1min";
  try {
    const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(asset)}&interval=${interval}&outputsize=${limit}&apikey=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(1800),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      status?: string;
      values?: Array<{ datetime: string; open: string; high: string; low: string; close: string; volume?: string }>;
    };
    if (json.status === "error" || !Array.isArray(json.values) || json.values.length < 25) {
      return null;
    }
    return [...json.values].reverse().map((v) => ({
      datetime: v.datetime,
      open: Number(v.open).toFixed(decimals),
      high: Number(v.high).toFixed(decimals),
      low: Number(v.low).toFixed(decimals),
      close: Number(v.close).toFixed(decimals),
      volume: v.volume ? Number(v.volume) : 0,
    }));
  } catch {
    return null;
  }
}

async function fetchRealCandlesForAsset(
  asset: string,
  timeframe: string,
  limit = 500
): Promise<{ candles: Candle[]; source: "BINANCE_REAL" | "KRAKEN_REAL" | "TWELVEDATA_REAL" | "YAHOO_REAL" } | null> {
  const info = getAssetInfo(asset);
  const { decimals } = getAssetMeta(asset);
  const isBinanceCrypto = asset.endsWith("/USDT") && !info?.isSyntheticIndex;

  if (isBinanceCrypto) {
    const binance = await fetchBinanceCandles(asset, timeframe, decimals, limit);
    if (binance) return { candles: binance, source: "BINANCE_REAL" };
    return null;
  }

  // Para Forex / XAU/USD / DXY: corre Yahoo Finance (gratuito e cobre todos os 19 pares Ebinex!), Kraken e TwelveData em paralelo
  const racers: Promise<{ candles: Candle[]; source: "YAHOO_REAL" | "KRAKEN_REAL" | "TWELVEDATA_REAL" }>[] = [];
  racers.push(
    fetchYahooFinanceCandles({
      asset,
      timeframe,
      decimals,
      limit,
      requireFresh: true,
      timeoutMs: 2800,
    }).then((c) => {
      if (!c) throw new Error("Yahoo empty or market closed");
      return { candles: c, source: "YAHOO_REAL" as const };
    })
  );
  if (info?.krakenPair && (asset === "EUR/USD" || asset === "GBP/USD" || asset === "USD/JPY" || asset === "USD/CAD" || asset === "AUD/USD" || asset === "XAU/USD")) {
    racers.push(
      fetchKrakenCandles(info.krakenPair, timeframe, decimals, limit).then((c) => {
        if (!c) throw new Error("Kraken empty");
        return { candles: c, source: "KRAKEN_REAL" as const };
      })
    );
  }
  if (process.env.TWELVE_DATA_API_KEY) {
    racers.push(
      fetchTwelveDataCandles(asset, timeframe, decimals, limit).then((c) => {
        if (!c) throw new Error("TwelveData empty");
        return { candles: c, source: "TWELVEDATA_REAL" as const };
      })
    );
  }

  if (racers.length === 0) return null;
  try {
    return await Promise.any(racers);
  } catch {
    return null;
  }
}

async function scanSingleAsset(
  asset: string,
  timeframe: string,
  options: {
    cronMode?: boolean;
    patternGroups?: PatternGroupId[];
    customGroups?: CustomPatternGroup[];
  } = {}
): Promise<{ item: ScreenerAssetItem; candles: Candle[] } | null> {
  const isCronMode = Boolean(options.cronMode);
  const candleLimit = isCronMode ? 450 : 500;
  const fetched = await fetchRealCandlesForAsset(asset, timeframe, candleLimit);
  if (!fetched || fetched.candles.length < 25) return null;

  const ordered = sortCandles(fetched.candles);
  const tfMs = getTimingThresholds(timeframe).tfSec * 1000;
  const nowMs = Date.now();
  const parseCandleUtcMs = (dt?: string): number | null => {
    if (!dt) return null;
    let norm = dt.trim();
    if (!norm.includes("T")) norm = norm.replace(" ", "T");
    if (!norm.endsWith("Z") && !/[+-]\d{2}(?::?\d{2})?$/.test(norm)) norm += "Z";
    const ms = Date.parse(norm);
    return Number.isFinite(ms) ? ms : null;
  };

  let formingCandle = ordered[ordered.length - 1];
  let formingDatetimeForTiming = formingCandle?.datetime;
  // Zero Repaint: decisão principal analisa APENAS velas definitivamente fechadas (lightweight pula só módulos pesados de UI)
  let closedCandles = ordered.length >= 26 ? ordered.slice(0, -1) : ordered;

  const tailStartMs = parseCandleUtcMs(formingCandle?.datetime);
  if (tailStartMs !== null && Math.abs(nowMs - tailStartMs) < 24 * 3600_000) {
    const strictlyClosed = ordered.filter((c) => {
      const startMs = parseCandleUtcMs(c.datetime);
      return startMs !== null && startMs + tfMs <= nowMs;
    });
    if (strictlyClosed.length >= 25) {
      closedCandles = strictlyClosed;
      const unclosedTail = ordered[strictlyClosed.length];
      if (unclosedTail) {
        formingCandle = unclosedTail;
        formingDatetimeForTiming = unclosedTail.datetime;
      } else {
        const lastClosedMs =
          parseCandleUtcMs(strictlyClosed[strictlyClosed.length - 1]?.datetime) ?? tailStartMs;
        const expectedCurrentStartMs = lastClosedMs + tfMs;
        if (nowMs >= expectedCurrentStartMs && nowMs - expectedCurrentStartMs < tfMs) {
          formingDatetimeForTiming = new Date(expectedCurrentStartMs)
            .toISOString()
            .replace("T", " ")
            .slice(0, 19);
        } else {
          formingDatetimeForTiming = strictlyClosed[strictlyClosed.length - 1]?.datetime;
        }
      }
    }
  }

  const closedAnalysis = analyzeMarketSnapshot(closedCandles, undefined, timeframe, {
    candlesAlreadyClosed: true,
    lightweight: true,
    asset,
  });

  // Reaproveita zonas de M5 e M15 no cache sempre que M5/M15 rodarem (zero fetch/CPU extra!)
  if (timeframe === "M5") {
    if (m5ZoneContextCache.size > 80) m5ZoneContextCache.clear();
    m5ZoneContextCache.set(asset, {
      timestamp: Date.now(),
      trend: closedAnalysis.trend.direction,
      zones: closedAnalysis.institutionalZones,
    });
  } else if (timeframe === "M15") {
    if (m15ZoneContextCache.size > 80) m15ZoneContextCache.clear();
    m15ZoneContextCache.set(asset, {
      timestamp: Date.now(),
      trend: closedAnalysis.trend.direction,
      zones: closedAnalysis.institutionalZones,
    });
  }

  const normalizedGroupsCfg = normalizePatternGroupsConfig({
    enabledGroups: (options.patternGroups ??
      DEFAULT_PATTERN_GROUPS_CONFIG.enabledGroups) as any,
    customGroups: options.customGroups ?? [],
  });
  const activeCustomGroups = normalizedGroupsCfg.customGroups ?? [];
  const enabledGroupSet = new Set(normalizedGroupsCfg.enabledGroups);
  const closedRegimeGroups = resolveRegimeAutoPatternGroups(closedAnalysis, asset).filter((g) =>
    enabledGroupSet.has(g)
  );
  const closedGroupEval = evaluateSimultaneousPatternGroups(
    closedAnalysis,
    closedRegimeGroups,
    asset,
    activeCustomGroups
  );
  const closedBestMatch = closedGroupEval.bestMatch;
  const closedPrimarySignal: "CALL" | "PUT" | "AGUARDAR" = closedBestMatch
    ? closedBestMatch.signal
    : "AGUARDAR";

  const info = getAssetInfo(asset);
  const { decimals } = getAssetMeta(asset);
  const price = Number(formingCandle?.close ?? closedCandles[closedCandles.length - 1]?.close ?? 0);
  const economicRisk = evaluateEconomicEventRisk(asset, new Date());

  // Economia massiva de CPU (~50%): só roda a 2ª análise completa (vela viva em formação)
  // quando NÃO há sinal fechado E estamos realmente dentro da janela antecipada de pré-alerta da Ebinex!
  const prelimTiming = evaluateEntryTimingWindow({
    timeframe,
    formingCandleDatetime: formingDatetimeForTiming,
    closedSignal: closedPrimarySignal,
    liveSignal: "AGUARDAR",
    macroBlocked: economicRisk.shouldBlockSignals,
    macroReason: economicRisk.reason,
  });
  const { preAlertWindowSec } = getTimingThresholds(timeframe);
  const hasDistinctFormingBar = formingCandle !== null && closedCandles.length < ordered.length;
  const shouldEvaluateLiveForming =
    hasDistinctFormingBar &&
    !economicRisk.shouldBlockSignals &&
    closedPrimarySignal === "AGUARDAR" &&
    prelimTiming.secondsRemaining <= preAlertWindowSec &&
    prelimTiming.secondsRemaining >= 10;

  const liveAnalysis = shouldEvaluateLiveForming
    ? analyzeMarketSnapshot(ordered, undefined, timeframe, {
        candlesAlreadyClosed: true,
        lightweight: true,
        asset,
      })
    : closedAnalysis;
  const liveGroupEval = shouldEvaluateLiveForming
    ? evaluateSimultaneousPatternGroups(
        liveAnalysis,
        resolveRegimeAutoPatternGroups(liveAnalysis, asset).filter((g) => enabledGroupSet.has(g)),
        asset,
        activeCustomGroups
      )
    : closedGroupEval;
  const liveBestMatch = liveGroupEval.bestMatch;
  const livePrimarySignal: "CALL" | "PUT" | "AGUARDAR" = liveBestMatch
    ? liveBestMatch.signal
    : "AGUARDAR";

  const timing = shouldEvaluateLiveForming
    ? evaluateEntryTimingWindow({
        timeframe,
        formingCandleDatetime: formingDatetimeForTiming,
        closedSignal: closedPrimarySignal,
        liveSignal: livePrimarySignal,
        macroBlocked: economicRisk.shouldBlockSignals,
        macroReason: economicRisk.reason,
      })
    : prelimTiming;

  const effectiveSignal = economicRisk.shouldBlockSignals ? "AGUARDAR" : closedPrimarySignal;
  const effectiveScore = Math.min(
    100,
    Math.round(closedBestMatch ? closedBestMatch.score : closedAnalysis.signal.score)
  );
  const effectiveConfidence = Math.min(
    100,
    Math.round(closedBestMatch ? closedBestMatch.confidence : closedAnalysis.signal.confidence)
  );
  const effectiveClassification: "FORTE" | "MODERADO" | "AGUARDAR" =
    economicRisk.shouldBlockSignals
      ? "AGUARDAR"
      : effectiveSignal === "AGUARDAR"
      ? "AGUARDAR"
      : effectiveScore >= 80
      ? "FORTE"
      : closedAnalysis.signal.classification !== "AGUARDAR"
      ? closedAnalysis.signal.classification
      : "MODERADO";
  const isHot =
    effectiveSignal !== "AGUARDAR" &&
    !economicRisk.shouldBlockSignals &&
    effectiveScore >= 68;

  const expectedCandleType = effectiveSignal === "CALL" ? "ALTA" : effectiveSignal === "PUT" ? "BAIXA" : null;
  const alignedCandleName = expectedCandleType
    ? closedAnalysis.candlePatterns?.find((p) => p.type === expectedCandleType)?.name
    : closedAnalysis.candlePatterns?.[0]?.name;
  const primaryPattern =
    closedBestMatch?.patternLabel ||
    alignedCandleName ||
    closedAnalysis.confluences.factors?.[0] ||
    "Confluência Quantitativa";

  const regimeLabel =
    closedAnalysis.marketRegime?.summary ?? closedAnalysis.marketRegime?.regime ?? "Mercado Normal";

  const candidateDir: "CALL" | "PUT" | "AGUARDAR" =
    effectiveSignal !== "AGUARDAR"
      ? effectiveSignal
      : shouldEvaluateLiveForming && !economicRisk.shouldBlockSignals
      ? livePrimarySignal !== "AGUARDAR"
        ? livePrimarySignal
        : liveAnalysis.signal.signal
      : "AGUARDAR";

  // Validação Multi-Timeframe REAL (M15 real para M1/M5; H1 real para M15)
  const macroTf = getHigherMacroTimeframe(timeframe);
  let realMacroTrend: "ALTA" | "BAIXA" | "LATERAL" =
    closedAnalysis.multiTimeframe?.macroState?.trendDirection ?? closedAnalysis.trend.direction;

  // Para M1 Top-Down, consulta cache de M5 (4 min TTL) e só faz fetch M5 extra se houver candidato real (corta ~95% dos fetches M5 redundantes!)
  let m5Context: { trend: "ALTA" | "BAIXA" | "LATERAL"; zones: InstitutionalZoneConfluence } | null = null;
  if (timeframe === "M1" && !economicRisk.shouldBlockSignals) {
    const cachedM5 = m5ZoneContextCache.get(asset);
    if (cachedM5 && Date.now() - cachedM5.timestamp < 240_000) {
      m5Context = { trend: cachedM5.trend, zones: cachedM5.zones };
    } else if (candidateDir !== "AGUARDAR") {
      try {
        const m5Fetched = await fetchRealCandlesForAsset(asset, "M5", 320);
        if (m5Fetched && m5Fetched.candles.length >= 25) {
          const m5Sorted = sortCandles(m5Fetched.candles);
          const m5Closed = m5Sorted.length >= 26 ? m5Sorted.slice(0, -1) : m5Sorted;
          const m5TrendObj = analyzeTrend(m5Closed);
          const m5Zones = analyzeInstitutionalZones(m5Closed, 0);
          m5Context = { trend: m5TrendObj.direction, zones: m5Zones };
          if (m5ZoneContextCache.size > 80) m5ZoneContextCache.clear();
          m5ZoneContextCache.set(asset, { timestamp: Date.now(), trend: m5TrendObj.direction, zones: m5Zones });
        }
      } catch {
        m5Context = null;
      }
    }
  }

  const effectiveCandidateDir: "CALL" | "PUT" | "AGUARDAR" = candidateDir;

  // Hierarquia Top-Down real de Zonas: M15 (cache 15 min) + M5 (cache 4 min) -> alimentam M1/M5 sem oscilar a cada minuto
  let m15Context: { trend: "ALTA" | "BAIXA" | "LATERAL"; zones: InstitutionalZoneConfluence } | null = null;
  if (macroTf === "M15") {
    const cachedM15Zones = m15ZoneContextCache.get(asset);
    if (cachedM15Zones && Date.now() - cachedM15Zones.timestamp < M15_ZONE_CACHE_TTL_MS) {
      m15Context = { trend: cachedM15Zones.trend, zones: cachedM15Zones.zones };
      realMacroTrend = cachedM15Zones.trend;
    }
  }

  if (effectiveCandidateDir === "CALL" || effectiveCandidateDir === "PUT") {
    const htfKey = `${asset}|${macroTf}`;
    const cachedHtf = htfTrendCache.get(htfKey);
    if (cachedHtf && Date.now() - cachedHtf.timestamp < 240_000 && (macroTf !== "M15" || m15Context)) {
      realMacroTrend = cachedHtf.trend;
    } else {
      try {
        const htfFetched = await fetchRealCandlesForAsset(asset, macroTf, macroTf === "M15" ? 320 : 150);
        if (htfFetched && htfFetched.candles.length >= 25) {
          const htfSorted = sortCandles(htfFetched.candles);
          const htfClosed = htfSorted.length >= 26 ? htfSorted.slice(0, -1) : htfSorted;
          const htfTrendObj = analyzeTrend(htfClosed);
          realMacroTrend = htfTrendObj.direction;
          if (htfTrendCache.size > 120) htfTrendCache.clear();
          htfTrendCache.set(htfKey, { timestamp: Date.now(), trend: realMacroTrend });
          if (macroTf === "M15") {
            const m15Zones = analyzeInstitutionalZones(htfClosed, 0);
            m15Context = { trend: realMacroTrend, zones: m15Zones };
            if (m15ZoneContextCache.size > 80) m15ZoneContextCache.clear();
            m15ZoneContextCache.set(asset, {
              timestamp: Date.now(),
              trend: realMacroTrend,
              zones: m15Zones,
            });
          }
        }
      } catch {
        // Mantém fallback do multiTimeframe interno
      }
    }
  }

  // Macro real alinhado = macro NÃO está contra a operação (LATERAL é neutro/permitido; só bloqueia quando M15/H1 está estritamente oposto)
  const realMacroAligned =
    effectiveCandidateDir === "CALL"
      ? realMacroTrend !== "BAIXA"
      : effectiveCandidateDir === "PUT"
      ? realMacroTrend !== "ALTA"
      : false;

  const localZones =
    effectiveSignal !== "AGUARDAR"
      ? closedAnalysis.institutionalZones
      : liveAnalysis.institutionalZones;

  // Top-Down combinado: combina zonas de M15 (principal), M5 (secundária) e local
  const m15ClusterForDir =
    m15Context && effectiveCandidateDir === "CALL"
      ? m15Context.zones.callClusterStrength
      : m15Context && effectiveCandidateDir === "PUT"
      ? m15Context.zones.putClusterStrength
      : 0;
  const m5ClusterForDir =
    m5Context && effectiveCandidateDir === "CALL"
      ? m5Context.zones.callClusterStrength
      : m5Context && effectiveCandidateDir === "PUT"
      ? m5Context.zones.putClusterStrength
      : 0;
  const localClusterForDir =
    effectiveCandidateDir === "CALL"
      ? localZones.callClusterStrength
      : effectiveCandidateDir === "PUT"
      ? localZones.putClusterStrength
      : 0;
  const activeClusterStrength = Math.max(localClusterForDir, m5ClusterForDir, m15ClusterForDir);

  const m15WallForDir =
    m15Context && effectiveCandidateDir === "CALL"
      ? m15Context.zones.callWallObstacle
      : m15Context && effectiveCandidateDir === "PUT"
      ? m15Context.zones.putWallObstacle
      : null;
  const m5WallForDir =
    m5Context && effectiveCandidateDir === "CALL"
      ? m5Context.zones.callWallObstacle
      : m5Context && effectiveCandidateDir === "PUT"
      ? m5Context.zones.putWallObstacle
      : null;
  const localWallForDir =
    effectiveCandidateDir === "CALL"
      ? localZones.callWallObstacle
      : effectiveCandidateDir === "PUT"
      ? localZones.putWallObstacle
      : null;
  const activeWallObstacle = m15WallForDir || m5WallForDir || localWallForDir;

  const summaryChunks: string[] = [];
  if (m15Context && m15Context.zones.summary !== "Sem cluster institucional próximo") {
    summaryChunks.push(`M15: ${m15Context.zones.summary}`);
  }
  if (m5Context && m5Context.zones.summary !== "Sem cluster institucional próximo") {
    summaryChunks.push(`M5: ${m5Context.zones.summary}`);
  }
  if (localZones.summary !== "Sem cluster institucional próximo" || summaryChunks.length === 0) {
    summaryChunks.push(localZones.summary);
  }
  const combinedZoneSummary = summaryChunks.join(" | ");

  // Elimina pré-alertas fantasmas: só arma pré-alerta quando o motor REAL já formou sinal CALL/PUT na vela atual
  const isTopDownPreAlert = false;

  const resolvedLiveSignal: "CALL" | "PUT" | "AGUARDAR" = economicRisk.shouldBlockSignals
    ? "AGUARDAR"
    : livePrimarySignal !== "AGUARDAR"
    ? livePrimarySignal
    : "AGUARDAR";

  const resolvedEntryPhase: EntryTimingPhase = timing.phase;
  const resolvedEntryPhaseLabel = timing.label;

  const liveFormingScore = Math.min(
    100,
    Math.round(
      liveBestMatch
        ? Math.max(liveAnalysis.signal.score, liveBestMatch.score)
        : liveAnalysis.signal.score
    )
  );
  const liveFormingConfidence = Math.min(
    100,
    Math.round(
      liveBestMatch
        ? Math.max(liveAnalysis.signal.confidence, liveBestMatch.confidence)
        : liveAnalysis.signal.confidence
    )
  );

  const m5ZoneReasons =
    m5Context && effectiveCandidateDir === "CALL"
      ? m5Context.zones.callZoneHits.map((z) => `M5 ${z}`)
      : m5Context && effectiveCandidateDir === "PUT"
      ? m5Context.zones.putZoneHits.map((z) => `M5 ${z}`)
      : [];

  const liveFormingConfluences = Array.from(
    new Set([
      ...(liveBestMatch?.reasons || []),
      ...m5ZoneReasons,
      ...(liveAnalysis.signal.reasons || []),
      ...(liveAnalysis.confluences.factors || []),
    ])
  ).slice(0, 5);

  const filteredClosedSignalReasons =
    closedBestMatch && closedBestMatch.groupId !== "CONFLUENCE_SNIPER"
      ? (closedAnalysis.signal.reasons || []).filter((r) => !r.includes("Bloqueado pelo Filtro de Veto"))
      : closedAnalysis.signal.reasons || [];

  const closedReasons = Array.from(
    new Set([
      ...(closedBestMatch?.reasons || []),
      ...m5ZoneReasons,
      ...filteredClosedSignalReasons,
      ...(closedAnalysis.confluences.factors || []),
    ])
  ).slice(0, 5);

  const activeGroupEval =
    effectiveSignal !== "AGUARDAR"
      ? closedGroupEval
      : resolvedLiveSignal !== "AGUARDAR"
      ? liveGroupEval
      : null;

  const baseFastExp = computeFastEbinexExpiration(timeframe);
  const isReversalBounce2v =
    (timeframe === "M5" || timeframe === "M15") &&
    Boolean(
      activeGroupEval?.matches?.some(
        (m) => m.groupId === "INSTITUTIONAL_DEFENSE" || m.groupId === "RSI_BOLLINGER"
      )
    );
  const fastExp = isReversalBounce2v
    ? {
        candles: 2,
        label: timeframe === "M5" ? "10 min (2 velas M5 — Reversão)" : "30 min (2 velas M15 — Reversão)",
      }
    : baseFastExp;
  // Em M1, aprova desde que macro M15 não esteja contra (cluster M5 é bônus, não trava que zera confirmações)
  const topDownZoneValidated = realMacroAligned;

  // === CAMADA 3 ISOLADA: MICRO-QUADRANTE M15 (exclusivo em M1 quando motor padrão aguarda) ===
  // 100% isolado de M5 e M15 — só roda os setups validados empiricamente em PRODUCTION_ENABLED_MICRO_SETUPS.
  let microQuadrantSignal: M15QuarterMicroSignal | null = null;
  if (
    timeframe === "M1" &&
    effectiveSignal === "AGUARDAR" &&
    !economicRisk.shouldBlockSignals
  ) {
    const microCandidate = evaluateM15QuarterMicroSignal({
      closedM1Candles: closedCandles,
      realM15Trend: realMacroTrend,
      realM5Context: m5Context,
      precomputedRegime: closedAnalysis.marketRegime,
      precomputedMomentum: closedAnalysis.momentum,
      precomputedZones: closedAnalysis.institutionalZones,
      precomputedEdge: closedAnalysis.institutionalEdge,
      enabledSetups: PRODUCTION_ENABLED_MICRO_SETUPS,
    });

    if (microCandidate) {
      // Se ainda não consultou o feed REAL de M15 nesta varredura, consulta agora (com cache de 2 min)
      if (effectiveCandidateDir === "AGUARDAR") {
        const htfKey = `${asset}|${macroTf}`;
        const cachedHtf = htfTrendCache.get(htfKey);
        if (cachedHtf && Date.now() - cachedHtf.timestamp < 120_000) {
          realMacroTrend = cachedHtf.trend;
        } else {
          try {
            const htfFetched = await fetchRealCandlesForAsset(asset, macroTf, 90);
            if (htfFetched && htfFetched.candles.length >= 25) {
              const htfSorted = sortCandles(htfFetched.candles);
              const htfClosed = htfSorted.length >= 26 ? htfSorted.slice(0, -1) : htfSorted;
              realMacroTrend = analyzeTrend(htfClosed).direction;
              if (htfTrendCache.size > 120) htfTrendCache.clear();
              htfTrendCache.set(htfKey, { timestamp: Date.now(), trend: realMacroTrend });
            }
          } catch {
            // Mantém tendência macro prévia se falhar rede
          }
        }
      }

      const microMacroAligned =
        microCandidate.signal === "CALL"
          ? realMacroTrend !== "BAIXA"
          : realMacroTrend !== "ALTA";

      if (microMacroAligned) {
        microQuadrantSignal = microCandidate;
      }
    }
  }

  const dirExhaustionWarning =
    effectiveCandidateDir === "CALL"
      ? (localZones.callZoneExhausted
          ? localZones.zoneExhaustionWarning
          : m5Context?.zones.callZoneExhausted
          ? m5Context.zones.zoneExhaustionWarning
          : m15Context?.zones.callZoneExhausted
          ? m15Context.zones.zoneExhaustionWarning
          : null)
      : effectiveCandidateDir === "PUT"
      ? (localZones.putZoneExhausted
          ? localZones.zoneExhaustionWarning
          : m5Context?.zones.putZoneExhausted
          ? m5Context.zones.zoneExhaustionWarning
          : m15Context?.zones.putZoneExhausted
          ? m15Context.zones.zoneExhaustionWarning
          : null)
      : localZones.zoneExhaustionWarning ?? null;
  const maxZoneTouches = Math.max(
    localZones.nearestZoneTouches ?? 0,
    m5Context?.zones.nearestZoneTouches ?? 0,
    m15Context?.zones.nearestZoneTouches ?? 0
  );

  return {
    candles: ordered,
    item: {
      asset,
      category: info?.category ?? "Crypto",
      price,
      decimals,
      trend: closedAnalysis.trend.direction,
      signal: effectiveSignal,
      liveFormingSignal: resolvedLiveSignal,
      liveFormingScore,
      liveFormingConfidence,
      liveFormingClassification: economicRisk.shouldBlockSignals
        ? "AGUARDAR"
        : isTopDownPreAlert
        ? "FORTE"
        : liveBestMatch
        ? liveFormingScore >= 80
          ? "FORTE"
          : "MODERADO"
        : liveAnalysis.signal.classification,
      liveFormingConfluences,
      formingCandleTime: formingDatetimeForTiming ?? formingCandle?.datetime ?? "",
      classification: effectiveClassification,
      score: effectiveScore,
      confidence: effectiveConfidence,
      confluencesCount: closedReasons.length,
      topConfluences: closedReasons,
      pattern: primaryPattern,
      status: isHot ? "HOT" : effectiveSignal !== "AGUARDAR" ? "NORMAL" : "WAIT",
      orbState: closedAnalysis.orb.entryState,
      orbLabel: closedAnalysis.orb.label,
      entryPhase: resolvedEntryPhase,
      entryPhaseLabel: resolvedEntryPhaseLabel,
      entryActionHint: isTopDownPreAlert
        ? `Preço encostando em zona forte de M5 (${combinedZoneSummary}) a favor da macro M15. Aguarde toque/rejeição em M1!`
        : timing.actionHint,
      secondsRemaining: timing.secondsRemaining,
      isEntrySafe: timing.isEntrySafe,
      macroBlocked: economicRisk.shouldBlockSignals,
      macroReason: economicRisk.reason,
      dataSource: fetched.source,
      candleTime: closedCandles[closedCandles.length - 1]?.datetime ?? "",
      regimeLabel,
      realMacroTimeframe: macroTf,
      realMacroTrend,
      realMacroAligned,
      institutionalZoneSummary: combinedZoneSummary,
      institutionalClusterStrength: activeClusterStrength,
      wallObstacle: activeWallObstacle,
      rsiValue: Number(closedAnalysis.momentum.rsi.toFixed(1)),
      adxValue: Number(closedAnalysis.marketRegime.adx.toFixed(1)),
      chopValue: Number(closedAnalysis.marketRegime.choppinessIndex.toFixed(1)),
      activeRegimeGroups: closedRegimeGroups,
      fourPillarsSummary: closedAnalysis.signal.fourPillars?.summary,
      sessionName: economicRisk.sessionName,
      liquidityTier: economicRisk.liquidityTier,
      liquidityLabel: economicRisk.liquidityLabel,
      headroomSummary: closedAnalysis.signal.fourPillars?.headroomSummary,
      zoneExhaustionWarning: dirExhaustionWarning ?? null,
      nearestZoneTouches: maxZoneTouches,
      recommendedExpirationCandles: fastExp.candles,
      recommendedExpirationLabel: fastExp.label,
      topDownZoneValidated,
      ...(microQuadrantSignal ? { microQuadrantSignal } : {}),
      ...(activeGroupEval?.bestMatch
        ? {
            patternGroupId: activeGroupEval.bestMatch.groupId,
            patternGroupLabel: activeGroupEval.combinedLabel || activeGroupEval.bestMatch.badge,
            matchedPatternGroups: activeGroupEval.matches.map((m) => ({
              groupId: m.groupId,
              badge: m.badge,
              signal: m.signal,
              score: m.score,
              confidence: m.confidence,
              patternLabel: m.patternLabel,
            })),
          }
        : {}),
    },
  };
}

export function applyCrossAssetCorrelation(
  items: ScreenerAssetItem[],
  leaderTrends: {
    btcTrend?: "ALTA" | "BAIXA" | "LATERAL" | null;
    dxyTrend?: "ALTA" | "BAIXA" | "LATERAL" | null;
  }
): void {
  const btcTrend = leaderTrends.btcTrend ?? items.find((i) => i.asset === "BTC/USDT")?.trend ?? null;
  const dxyTrend = leaderTrends.dxyTrend ?? items.find((i) => i.asset === "DXY")?.trend ?? null;

  for (const item of items) {
    const dir = item.signal !== "AGUARDAR" ? item.signal : item.liveFormingSignal;
    const upper = item.asset.toUpperCase();

    if (isCryptoAsset(upper)) {
      if (upper === "BTC/USDT" || upper.startsWith("BTC/")) {
        item.correlationLeader = "BTC/USDT (Líder)";
        item.correlationAligned = true;
        item.correlationNote = `Ativo líder Cripto (${item.trend})`;
        continue;
      }
      if (!btcTrend) continue;
      item.correlationLeader = "BTC/USDT";
      if (dir === "AGUARDAR" || btcTrend === "LATERAL") {
        item.correlationAligned = true;
        item.correlationNote = `BTC/USDT em ${btcTrend} (neutro/favorável)`;
      } else {
        const aligned =
          (dir === "CALL" && btcTrend === "ALTA") || (dir === "PUT" && btcTrend === "BAIXA");
        item.correlationAligned = aligned;
        item.correlationNote = aligned
          ? `Alinhado com BTC/USDT (${btcTrend})`
          : `ALERTA: ${dir} em ${item.asset} contra BTC/USDT em ${btcTrend}`;
      }
      continue;
    }

    if (upper === "DXY") {
      item.correlationLeader = "DXY (Líder USD)";
      item.correlationAligned = true;
      item.correlationNote = `Índice Dólar em ${item.trend}`;
      continue;
    }

    if (!dxyTrend) continue;
    const isInverseUsd = /\/USD$/.test(upper) || upper === "XAU/USD";
    const isDirectUsd = /^USD\//.test(upper);
    if (!isInverseUsd && !isDirectUsd) continue;

    item.correlationLeader = "DXY";
    if (dir === "AGUARDAR" || dxyTrend === "LATERAL") {
      item.correlationAligned = true;
      item.correlationNote = `DXY em ${dxyTrend}`;
    } else if (isInverseUsd) {
      // EUR/USD, GBP/USD, AUD/USD, XAU/USD movem inversamente ao DXY
      const aligned =
        (dir === "CALL" && dxyTrend === "BAIXA") || (dir === "PUT" && dxyTrend === "ALTA");
      item.correlationAligned = aligned;
      item.correlationNote = aligned
        ? `DXY (${dxyTrend}) confirmando ${dir} inverso em ${item.asset}`
        : `ALERTA: ${dir} em ${item.asset} contra DXY (${dxyTrend})`;
    } else {
      // USD/JPY, USD/CAD, USD/CHF movem na mesma direção do DXY
      const aligned =
        (dir === "CALL" && dxyTrend === "ALTA") || (dir === "PUT" && dxyTrend === "BAIXA");
      item.correlationAligned = aligned;
      item.correlationNote = aligned
        ? `DXY (${dxyTrend}) alinhado com ${dir} em ${item.asset}`
        : `ALERTA: ${dir} em ${item.asset} contra DXY (${dxyTrend})`;
    }
  }
}

function rankScreenerItem(item: ScreenerAssetItem): number {
  let rank = item.score * 0.65 + item.confidence * 0.35;
  if (item.signal !== "AGUARDAR" && !item.macroBlocked) {
    rank += 100;
    if (item.entryPhase === "CONFIRMED_ENTRY_WINDOW") rank += 25;
    else if (item.entryPhase === "LATE_ENTRY") rank += 5;
    if (item.classification === "FORTE") rank += 15;
  } else if (item.entryPhase === "PRE_ALERT_ARMING" && !item.macroBlocked) {
    rank += 50;
  }
  if (item.macroBlocked) rank -= 40;
  return rank;
}

export async function runLiveMarketScreener(params: {
  timeframe?: string;
  assets?: string[];
  limit?: number;
  bypassCache?: boolean;
  includeCandles?: boolean;
  /** Modo enxuto para Cron 24/7: reduz ~85% da CPU ativa na Vercel (220 velas + pula Forex no fim de semana) */
  cronMode?: boolean;
  /** Grupos de padrões simultâneos ativados (ex.: CONFLUENCE_SNIPER, FIBO_POC, RSI_BOLLINGER, SMC_STRUCTURE) */
  patternGroups?: PatternGroupId[];
  customGroups?: CustomPatternGroup[];
}): Promise<ScreenerScanPayload & { fromCache: boolean }> {
  const timeframe = (params.timeframe || "M1").toUpperCase();
  const limit = Math.min(30, Math.max(4, params.limit || 25));
  const rawRequestedAssets =
    params.assets && params.assets.length > 0
      ? params.assets.slice(0, 30)
      : OPEN_MARKET_ASSETS.slice(0, limit);
  const resolvedGroupsCfg = normalizePatternGroupsConfig({
    enabledGroups: (params.patternGroups ??
      DEFAULT_PATTERN_GROUPS_CONFIG.enabledGroups) as any,
    customGroups: params.customGroups ?? [],
  });
  const resolvedGroups = resolvedGroupsCfg.enabledGroups;
  const resolvedCustomGroups = resolvedGroupsCfg.customGroups ?? [];

  // No fim de semana (Forex/Ouro/DXY fechados), escaneia apenas criptos 24/7 (tanto no Cron quanto no Scanner)
  const forexClosed = isForexMarketClosedUtc();
  const weekendCryptoList = rawRequestedAssets.filter((a) => {
    const meta = getAssetInfo(a);
    return a.endsWith("/USDT") && !meta?.isSyntheticIndex;
  });
  const weekendCryptoOnly = forexClosed && weekendCryptoList.length > 0;
  const requestedAssets = weekendCryptoOnly ? weekendCryptoList : rawRequestedAssets;

  const customCacheSig = resolvedCustomGroups
    .filter((g) => g.enabled)
    .map((g) => `${g.id}:${g.indicators.join(".")}`)
    .join(",");
  const cacheKey = `${timeframe}:${params.cronMode ? "cron:" : ""}${resolvedGroups.join("+")}|${customCacheSig}:${requestedAssets.join(",")}`;
  const ttlMs = getScreenerTtlMs(timeframe);

  if (!params.bypassCache && !params.includeCandles) {
    const cached = screenerCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < ttlMs) {
      return { ...cached.payload, fromCache: true };
    }
  }

  const executeBatch = async (): Promise<ScreenerScanPayload> => {
    const concurrency = 15;
    const results: ScreenerAssetItem[] = [];
    const candlesByAsset: Record<string, Candle[]> = {};

    for (let i = 0; i < requestedAssets.length; i += concurrency) {
      const chunk = requestedAssets.slice(i, i + concurrency);
      const settled = await Promise.allSettled(
        chunk.map((a) =>
          scanSingleAsset(a, timeframe, {
            cronMode: params.cronMode,
            patternGroups: resolvedGroups,
            customGroups: resolvedCustomGroups,
          })
        )
      );
      for (const s of settled) {
        if (s.status === "fulfilled" && s.value) {
          results.push(s.value.item);
          if (params.includeCandles) {
            candlesByAsset[s.value.item.asset] = s.value.candles;
          }
        }
      }
    }

    let btcLeaderTrend = results.find((r) => r.asset === "BTC/USDT")?.trend ?? null;
    let dxyLeaderTrend = results.find((r) => r.asset === "DXY")?.trend ?? null;

    const needsBtcFetch =
      !btcLeaderTrend &&
      results.some(
        (r) =>
          isCryptoAsset(r.asset) &&
          r.asset !== "BTC/USDT" &&
          (r.signal !== "AGUARDAR" || r.liveFormingSignal !== "AGUARDAR")
      );
    const needsDxyFetch =
      !dxyLeaderTrend &&
      !forexClosed &&
      results.some(
        (r) =>
          !isCryptoAsset(r.asset) &&
          r.asset !== "DXY" &&
          (/\/USD$|^USD\//.test(r.asset.toUpperCase()) || r.asset.toUpperCase() === "XAU/USD") &&
          (r.signal !== "AGUARDAR" || r.liveFormingSignal !== "AGUARDAR")
      );

    if (needsBtcFetch) {
      try {
        const btcCandles = await fetchRealCandlesForAsset("BTC/USDT", timeframe, 80);
        if (btcCandles && btcCandles.candles.length >= 25) {
          const orderedBtc = sortCandles(btcCandles.candles);
          btcLeaderTrend = analyzeTrend(orderedBtc.slice(0, -1)).direction;
        }
      } catch {
        btcLeaderTrend = null;
      }
    }
    if (needsDxyFetch) {
      try {
        const dxyCandles = await fetchRealCandlesForAsset("DXY", timeframe, 80);
        if (dxyCandles && dxyCandles.candles.length >= 25) {
          const orderedDxy = sortCandles(dxyCandles.candles);
          dxyLeaderTrend = analyzeTrend(orderedDxy.slice(0, -1)).direction;
        }
      } catch {
        dxyLeaderTrend = null;
      }
    }

    applyCrossAssetCorrelation(results, {
      btcTrend: btcLeaderTrend,
      dxyTrend: dxyLeaderTrend,
    });

    results.sort((a, b) => rankScreenerItem(b) - rankScreenerItem(a));

    const topPick =
      results.find(
        (r) =>
          (r.signal === "CALL" || r.signal === "PUT") &&
          !r.macroBlocked &&
          r.score >= 60
      ) ||
      results.find((r) => r.entryPhase === "PRE_ALERT_ARMING" && !r.macroBlocked) ||
      null;

    return {
      timeframe,
      scannedAt: new Date().toISOString(),
      totalRequested: requestedAssets.length,
      realAssetsCount: results.length,
      isRealMarketData: true,
      weekendCryptoOnly,
      topPick,
      results,
      ...(params.includeCandles ? { candlesByAsset } : {}),
    };
  };

  if (params.includeCandles || params.bypassCache) {
    const payload = await executeBatch();
    return { ...payload, fromCache: false };
  }

  let pending = inFlightScans.get(cacheKey);
  if (!pending) {
    pending = executeBatch()
      .then((payload) => {
        if (screenerCache.size >= 40) {
          const firstKey = screenerCache.keys().next().value;
          if (firstKey) screenerCache.delete(firstKey);
        }
        screenerCache.set(cacheKey, { timestamp: Date.now(), payload });
        return payload;
      })
      .finally(() => {
        inFlightScans.delete(cacheKey);
      });
    inFlightScans.set(cacheKey, pending);
  }

  const payload = await pending;
  return { ...payload, fromCache: false };
}
