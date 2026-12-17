/**
 * lib/analysis/screenerService.ts
 *
 * Serviço compartilhado de varredura multi-ativos em tempo real (Binance, Kraken, TwelveData).
 * Usado tanto pela rota interativa `/api/screener` quanto pelo monitor 24/7 `/api/cron/signals`.
 */

import { analyzeMarketSnapshot, sortCandles, type Candle } from "@/components/AnalysisPipeline";
import { analyzeTrend } from "@/components/TrendAnalysis";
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
  const candleLimit = isCronMode ? 220 : 280;
  const fetched = await fetchRealCandlesForAsset(asset, timeframe, candleLimit);
  if (!fetched || fetched.candles.length < 25) return null;

  const ordered = sortCandles(fetched.candles);
  const formingCandle = ordered[ordered.length - 1];
  // Zero Repaint: decisão principal analisa APENAS velas definitivamente fechadas (lightweight pula só módulos pesados de UI)
  const closedCandles = ordered.length >= 26 ? ordered.slice(0, -1) : ordered;

  const closedAnalysis = analyzeMarketSnapshot(closedCandles, undefined, timeframe, {
    candlesAlreadyClosed: true,
    lightweight: true,
    asset,
  });

  // Reaproveita zonas de M5 no cache sempre que M5 rodar (zero fetch/CPU extra quando M1 consultar!)
  if (timeframe === "M5") {
    if (m5ZoneContextCache.size > 80) m5ZoneContextCache.clear();
    m5ZoneContextCache.set(asset, {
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
  const activePatternGroups = normalizedGroupsCfg.enabledGroups;
  const activeCustomGroups = normalizedGroupsCfg.customGroups ?? [];
  const closedGroupEval = evaluateSimultaneousPatternGroups(
    closedAnalysis,
    activePatternGroups,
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
    formingCandleDatetime: formingCandle?.datetime,
    closedSignal: closedPrimarySignal,
    liveSignal: "AGUARDAR",
    macroBlocked: economicRisk.shouldBlockSignals,
    macroReason: economicRisk.reason,
  });
  const { preAlertWindowSec } = getTimingThresholds(timeframe);
  const shouldEvaluateLiveForming =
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
        activePatternGroups,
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
        formingCandleDatetime: formingCandle?.datetime,
        closedSignal: closedPrimarySignal,
        liveSignal: livePrimarySignal,
        macroBlocked: economicRisk.shouldBlockSignals,
        macroReason: economicRisk.reason,
      })
    : prelimTiming;

  const effectiveSignal = economicRisk.shouldBlockSignals ? "AGUARDAR" : closedPrimarySignal;
  const effectiveScore = Math.min(
    100,
    Math.round(
      closedBestMatch
        ? Math.max(closedAnalysis.signal.score, closedBestMatch.score)
        : closedAnalysis.signal.score
    )
  );
  const effectiveConfidence = Math.min(
    100,
    Math.round(
      closedBestMatch
        ? Math.max(closedAnalysis.signal.confidence, closedBestMatch.confidence)
        : closedAnalysis.signal.confidence
    )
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

  const primaryPattern =
    closedBestMatch?.patternLabel ||
    closedAnalysis.candlePatterns?.[0]?.name ||
    closedAnalysis.confluences.factors?.[0] ||
    "Confluência Quantitativa";

  const regimeLabel =
    closedAnalysis.marketRegime?.summary ?? closedAnalysis.marketRegime?.regime ?? "Mercado Normal";

  const candidateDir: "CALL" | "PUT" | "AGUARDAR" =
    effectiveSignal !== "AGUARDAR"
      ? effectiveSignal
      : shouldEvaluateLiveForming && !economicRisk.shouldBlockSignals
      ? liveAnalysis.signal.signal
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
        const m5Fetched = await fetchRealCandlesForAsset(asset, "M5", 180);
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

  if (effectiveCandidateDir === "CALL" || effectiveCandidateDir === "PUT") {
    const htfKey = `${asset}|${macroTf}`;
    const cachedHtf = htfTrendCache.get(htfKey);
    if (cachedHtf && Date.now() - cachedHtf.timestamp < 240_000) {
      realMacroTrend = cachedHtf.trend;
    } else {
      try {
        const htfFetched = await fetchRealCandlesForAsset(asset, macroTf, 90);
        if (htfFetched && htfFetched.candles.length >= 25) {
          const htfSorted = sortCandles(htfFetched.candles);
          const htfClosed = htfSorted.length >= 26 ? htfSorted.slice(0, -1) : htfSorted;
          const htfTrendObj = analyzeTrend(htfClosed);
          realMacroTrend = htfTrendObj.direction;
          if (htfTrendCache.size > 120) htfTrendCache.clear();
          htfTrendCache.set(htfKey, { timestamp: Date.now(), trend: realMacroTrend });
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

  // Em M1 Top-Down, combina zonas institucionais de M1 com as zonas reais mais fortes de M5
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
  const activeClusterStrength = Math.max(localClusterForDir, m5ClusterForDir);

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
  const activeWallObstacle = m5WallForDir || localWallForDir;

  const combinedZoneSummary =
    m5Context && m5Context.zones.summary !== "Sem cluster institucional próximo"
      ? `M5: ${m5Context.zones.summary}`
      : localZones.summary;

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

  const closedReasons = Array.from(
    new Set([
      ...(closedBestMatch?.reasons || []),
      ...m5ZoneReasons,
      ...(closedAnalysis.signal.reasons || []),
      ...(closedAnalysis.confluences.factors || []),
    ])
  ).slice(0, 5);

  const activeGroupEval =
    effectiveSignal !== "AGUARDAR"
      ? closedGroupEval
      : resolvedLiveSignal !== "AGUARDAR"
      ? liveGroupEval
      : null;

  const fastExp = computeFastEbinexExpiration(timeframe);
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
      formingCandleTime: formingCandle?.datetime ?? "",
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
      fourPillarsSummary: closedAnalysis.signal.fourPillars?.summary,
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
