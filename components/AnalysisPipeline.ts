import { analyzeCandlePatterns, createCandlePatternEvidence } from "./CandlePatterns";
import { analyzeConfluences } from "./ConfluenceAnalysis";
import { analyzeMarketStructure } from "./MarketStructure";
import { analyzePullback } from "./PullbackAnalysis";
import { analyzeSignal, type SignalHeadroomContext } from "./SignalEngine";
import { analyzeSupportResistance } from "./SupportResistance";
import { analyzeTrend } from "./TrendAnalysis";
import { analyzeChartPatterns } from "@/lib/analysis/chartPatterns";
import { analyzeTrendlines } from "@/lib/analysis/trendlines";
import { analyzeVolatility } from "@/lib/analysis/volatility";
import { auditDataQuality } from "@/lib/analysis/dataQuality";
import { analyzeMultiTimeframe } from "@/lib/analysis/multiTimeframe";
import {
  analyzeInstitutionalPatterns,
  institutionalPatternsToEvidence,
} from "@/lib/analysis/institutionalPatterns";
import {
  buildEvidenceRegistry,
  type Evidence,
  type EvidenceRegistry,
} from "@/lib/analysis/evidence";
import {
  type StrategyConfig,
  DEFAULT_STRATEGY_CONFIG,
} from "@/lib/analysis/strategyConfig";
import {
  evaluateConsolidatedOpportunities,
  type ConsolidatedTradeOpportunity,
} from "@/lib/analysis/consolidatedPriceAction";
import {
  evaluateMasterConsensus,
  type MasterConsensusResult,
} from "@/lib/analysis/masterConsensusFilter";
import {
  analyzeCandleIntelligence,
  type CandleReadingSummary,
} from "@/lib/analysis/unifiedMarketIntelligence";
import {
  detectOpeningRangeBreakout,
  type OpeningRangeBreakoutResult,
} from "@/lib/analysis/openingRangeBreakout";
import {
  analyzeMarketRegime,
  type MarketRegimeResult,
} from "@/lib/analysis/marketRegime";
import {
  analyzeMomentum,
  type MomentumAnalysisResult,
} from "@/lib/analysis/momentum";
import {
  calculateSuperTrend,
  type SuperTrendResult,
} from "@/lib/analysis/supertrend";
import {
  analyzeInstitutionalZones,
  type InstitutionalZoneConfluence,
} from "@/lib/analysis/institutionalZones";
import {
  analyzeInstitutionalEdge,
  type InstitutionalEdgeAnalysis,
} from "@/lib/analysis/institutionalEdge";

export type Candle = {
  datetime: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume?: number | string;
};

export interface AnalyzeSnapshotOptions {
  /**
   * Quando true, os candles recebidos já correspondem exclusivamente a velas fechadas
   * (sem a vela ao vivo em formação no último índice), evitando duplo corte (lag de 2 barras).
   */
  candlesAlreadyClosed?: boolean;
  /**
   * Permite pular módulos pesados de UI (ex.: oportunidades consolidadas / ORB) durante backtests em lote.
   */
  lightweight?: boolean;
  /**
   * Símbolo do ativo ativo (ex.: "BTC/USDT", "EUR/USD") para rotular corretamente leitura estrutural e cards.
   */
  asset?: string;
}

function parseCandleTime(datetime: string): number {
  if (!datetime) return 0;
  let iso = datetime.trim();
  if (!iso.includes("T")) iso = iso.replace(" ", "T");
  if (!iso.endsWith("Z") && !/[+-]\d{2}:\d{2}$/.test(iso)) iso += "Z";
  const timestamp = Date.parse(iso);
  if (Number.isFinite(timestamp)) return timestamp;
  const fallback = Date.parse(datetime);
  return Number.isFinite(fallback) ? fallback : 0;
}

export function sortCandles(candles: Candle[]): Candle[] {
  if (!candles || candles.length === 0) return [];
  // Pre-parse timestamps once in O(N) instead of inside O(N log N) comparator
  const map = new Map<number, Candle>();
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (!c || !c.datetime) continue;
    const t = parseCandleTime(c.datetime);
    if (t > 0) {
      map.set(t, c);
    }
  }
  const entries = Array.from(map.entries());
  entries.sort((first, second) => first[0] - second[0]);
  const sorted = new Array<Candle>(entries.length);
  for (let i = 0; i < entries.length; i++) {
    sorted[i] = entries[i][1];
  }
  return sorted;
}

export interface BaseMarketAnalysis {
  orderedCandles: Candle[];
  consolidatedCandles: Candle[];
  timeframe: string;
  asset?: string;
  lastIndex: number;
  lastCandle: Candle | null;
  dataQuality: ReturnType<typeof auditDataQuality>;
  trend: ReturnType<typeof analyzeTrend>;
  supportResistance: ReturnType<typeof analyzeSupportResistance>;
  pullback: ReturnType<typeof analyzePullback>;
  candlePatterns: ReturnType<typeof analyzeCandlePatterns>;
  marketStructure: ReturnType<typeof analyzeMarketStructure>;
  chartPatterns: ReturnType<typeof analyzeChartPatterns>;
  trendlines: ReturnType<typeof analyzeTrendlines>;
  volatility: ReturnType<typeof analyzeVolatility>;
  multiTimeframe: ReturnType<typeof analyzeMultiTimeframe>;
  institutional: ReturnType<typeof analyzeInstitutionalPatterns>;
  marketRegime: MarketRegimeResult;
  momentum: MomentumAnalysisResult;
  supertrend: SuperTrendResult;
  institutionalZones: InstitutionalZoneConfluence;
  institutionalEdge: InstitutionalEdgeAnalysis;
  headroom: SignalHeadroomContext;
  confluences: ReturnType<typeof analyzeConfluences>;
  masterConsensus: MasterConsensusResult;
  candleIntelligence: CandleReadingSummary;
  allRawEvidences: Evidence[];
  consolidatedOpportunities: ConsolidatedTradeOpportunity[];
  orb: OpeningRangeBreakoutResult;
}

/**
 * Executa todos os detectores independentes de estratégia UMA única vez sobre a série ordenada.
 * Pode ser reutilizado para avaliar múltiplas estratégias em O(1) durante backtests comparativos.
 */
export function computeBaseMarketAnalysis(
  orderedCandles: Candle[],
  timeframe = "M5",
  options: AnalyzeSnapshotOptions = {}
): BaseMarketAnalysis {
  const { candlesAlreadyClosed = false, lightweight = false, asset } = options;
  const lastIndex = orderedCandles.length - 1;
  const lastCandle = lastIndex >= 0 ? orderedCandles[lastIndex] : null;

  // Regra de Price Action Estrito: avalia velas consolidadas sem duplo corte
  const consolidatedCandles =
    !candlesAlreadyClosed && orderedCandles.length > 2
      ? orderedCandles.slice(0, orderedCandles.length - 1)
      : orderedCandles;
  const lastConsolidatedIndex = consolidatedCandles.length - 1;
  const lastConsolidatedCandle =
    lastConsolidatedIndex >= 0 ? consolidatedCandles[lastConsolidatedIndex] : lastCandle;

  const dataQuality = auditDataQuality(consolidatedCandles, timeframe);
  // Zero-Repaint Estrito: TODOS os motores estruturais e de sinal operam sobre velas fechadas (consolidatedCandles),
  // eliminando oscilações segundo a segundo durante a formação da vela ao vivo.
  const trend = analyzeTrend(consolidatedCandles);
  const supportResistance = analyzeSupportResistance(consolidatedCandles);
  const pullback = analyzePullback(consolidatedCandles, trend.direction);
  const candlePatterns = analyzeCandlePatterns(consolidatedCandles);
  const marketStructure = analyzeMarketStructure(consolidatedCandles);
  const chartPatterns = analyzeChartPatterns(consolidatedCandles, lastConsolidatedIndex);
  const trendlines = analyzeTrendlines(consolidatedCandles, lastConsolidatedIndex);
  const volatility = analyzeVolatility(consolidatedCandles, 14, lastConsolidatedIndex);
  const multiTimeframe = analyzeMultiTimeframe(consolidatedCandles, timeframe);
  const institutional = analyzeInstitutionalPatterns(consolidatedCandles, lastConsolidatedIndex);
  const institutionalEvidences = institutionalPatternsToEvidence(institutional, lastConsolidatedIndex);

  // Novos motores quantitativos: Regime (ADX/CHOP/ER/EMA), Momentum (RSI/MACD/Divergência/VWAP) e SuperTrend
  const marketRegime = analyzeMarketRegime(consolidatedCandles, 14);
  const momentum = analyzeMomentum(
    consolidatedCandles,
    volatility.atr > 0 ? volatility.atr : marketRegime.atr
  );
  const supertrend = calculateSuperTrend(consolidatedCandles, { period: 10, multiplier: 3.0 });

  const currentPrice = consolidatedCandles.length
    ? Number(consolidatedCandles[lastConsolidatedIndex].close)
    : null;
  const effectiveAtr = volatility.atr > 0 ? volatility.atr : marketRegime.atr;
  const institutionalZones = analyzeInstitutionalZones(consolidatedCandles, effectiveAtr);
  const institutionalEdge = analyzeInstitutionalEdge(consolidatedCandles, effectiveAtr);

  // Espaço livre (Headroom) até o próximo obstáculo de Suporte/Resistência em múltiplos de ATR
  const supPrice = supportResistance.support?.price ?? null;
  const resPrice = supportResistance.resistance?.price ?? null;
  const supportAtr =
    currentPrice !== null && supPrice !== null && effectiveAtr > 0 && currentPrice > supPrice
      ? Number(((currentPrice - supPrice) / effectiveAtr).toFixed(2))
      : null;
  const resistanceAtr =
    currentPrice !== null && resPrice !== null && effectiveAtr > 0 && resPrice > currentPrice
      ? Number(((resPrice - currentPrice) / effectiveAtr).toFixed(2))
      : null;

  const headroom: SignalHeadroomContext = {
    supportAtr,
    resistanceAtr,
    supportStrong:
      (supportResistance.support?.touches ?? 0) >= 3 || Boolean(supportResistance.support?.isMacro),
    resistanceStrong:
      (supportResistance.resistance?.touches ?? 0) >= 3 || Boolean(supportResistance.resistance?.isMacro),
    currentPrice: Number.isFinite(currentPrice) ? currentPrice : null,
    atr: effectiveAtr,
  };

  const allRawEvidences: Evidence[] = [
    ...(marketStructure.evidences ?? []),
    ...(trend.evidences ?? []),
    ...(supportResistance.evidences ?? []),
    ...(pullback.evidences ?? []),
    ...(chartPatterns.evidences ?? []),
    ...(trendlines.evidences ?? []),
    ...(volatility.evidences ?? []),
    ...(multiTimeframe.evidences ?? []),
    ...institutionalEvidences,
    ...(lastConsolidatedCandle
      ? candlePatterns.map((pattern) =>
          createCandlePatternEvidence(pattern, lastConsolidatedCandle, lastConsolidatedIndex)
        )
      : []),
  ];

  const confluences = analyzeConfluences({
    trendDirection: trend.direction,
    trendStrength: trend.strength,
    pullbackDirection: pullback.direction,
    pullbackStrength: pullback.strength,
    candlePatterns,
    support: supPrice,
    resistance: resPrice,
    currentPrice: Number.isFinite(currentPrice) ? currentPrice : null,
    marketStructureDirection: marketStructure.direction,
    marketStructurePoints: marketStructure.points,
  });

  const masterConsensus: MasterConsensusResult = evaluateMasterConsensus({
    candles: consolidatedCandles,
    timeframe,
    activeChannel: chartPatterns.channel,
    trendlineLTA: trendlines.lta,
    trendlineLTB: trendlines.ltb,
    volatility,
    macroTrend: trend.direction,
    marketRegime,
  });

  const candleIntelligence: CandleReadingSummary = analyzeCandleIntelligence({
    asset,
    candles: consolidatedCandles,
    timeframe,
    support: supportResistance.support,
    resistance: supportResistance.resistance,
    lta: trendlines.lta,
    ltb: trendlines.ltb,
  });

  const consolidatedOpportunities: ConsolidatedTradeOpportunity[] = lightweight
    ? []
    : evaluateConsolidatedOpportunities({
        asset,
        candles: consolidatedCandles,
        timeframe,
        support: supportResistance.support,
        resistance: supportResistance.resistance,
        lta: trendlines.lta,
        ltb: trendlines.ltb,
        candlesAlreadyClosed: true,
      });

  const orb: OpeningRangeBreakoutResult = lightweight
    ? {
        rangeHigh: 0,
        rangeLow: 0,
        rangeMid: 0,
        rangeWidthPct: 0,
        entryState: "INSIDE_RANGE",
        direction: "NEUTRO",
        breakoutPrice: null,
        breakoutDatetime: null,
        barsSinceBreakout: null,
        distanceToHighPct: 0,
        distanceToLowPct: 0,
        volumeConfirmed: false,
        label: "ORB omitido em modo leve",
        description: "ORB omitido durante backtest em lote.",
      }
    : detectOpeningRangeBreakout(consolidatedCandles);

  return {
    orderedCandles,
    consolidatedCandles,
    timeframe,
    asset,
    lastIndex,
    lastCandle,
    dataQuality,
    trend,
    supportResistance,
    pullback,
    candlePatterns,
    marketStructure,
    chartPatterns,
    trendlines,
    volatility,
    multiTimeframe,
    institutional,
    marketRegime,
    momentum,
    supertrend,
    institutionalZones,
    institutionalEdge,
    headroom,
    confluences,
    masterConsensus,
    candleIntelligence,
    allRawEvidences,
    consolidatedOpportunities,
    orb,
  };
}

/**
 * Aplica os fatores, pesos e gates de uma estratégia específica sobre o BaseMarketAnalysis pré-calculado.
 */
export function finalizeSnapshotForStrategy(
  base: BaseMarketAnalysis,
  strategyConfig?: StrategyConfig
) {
  const activeStrategy = strategyConfig ?? DEFAULT_STRATEGY_CONFIG;
  const factors = activeStrategy.factors;

  const rawEvidences = base.allRawEvidences.filter((ev) => {
    if (ev.type === "SUPPORT" && !factors.support) return false;
    if (ev.type === "RESISTANCE" && !factors.resistance) return false;
    if (ev.type === "CHANNEL" && !factors.channels) return false;
    if (ev.type === "TRENDLINE" && !factors.trendlines) return false;
    if (ev.type === "PULLBACK" && !factors.pullback) return false;
    if (ev.type === "STRUCTURE_POINT" && !factors.marketStructure) return false;
    if (ev.type === "BOS" && !factors.bos) return false;
    if (ev.type === "REVERSAL" && !factors.reversal) return false;
    if (ev.type === "CANDLE_PATTERN" && !factors.candlePatterns) return false;
    if (ev.type === "CHART_PATTERN" && !factors.chartPatterns) return false;
    if (ev.type === "TREND" && !factors.trend) return false;
    if (ev.type === "VOLATILITY" && !factors.volatility) return false;
    if (
      (ev.type === "INSTITUTIONAL" ||
        ev.metadata?.pattern === "FAIR_VALUE_GAP" ||
        ev.metadata?.pattern === "ORDER_BLOCK" ||
        ev.metadata?.pattern === "TWO_LEGGED_PULLBACK") &&
      factors.institutional === false
    ) {
      return false;
    }
    return true;
  });

  const effectiveIdx = Math.max(0, base.consolidatedCandles.length - 1);
  const effectiveCandle = base.consolidatedCandles[effectiveIdx] ?? base.lastCandle;
  const evidenceRegistry: EvidenceRegistry = buildEvidenceRegistry(
    effectiveCandle?.datetime ?? "",
    effectiveIdx,
    rawEvidences
  );

  const signal = analyzeSignal({
    trendDirection: base.trend.direction,
    trendStrength: base.trend.strength,
    pullbackDirection: base.pullback.direction,
    pullbackStrength: base.pullback.strength,
    candlePatterns: base.candlePatterns,
    confluenceDirection: base.confluences.direction,
    confluenceScore: base.confluences.score,
    confluenceFactors: base.confluences.totalFactors,
    marketStructureDirection: base.marketStructure.direction,
    marketStructureBOS: base.marketStructure.bos,
    marketStructureReversal: base.marketStructure.reversal,
    marketStructurePoints: base.marketStructure.points,
    evidenceRegistry,
    strategyConfig: activeStrategy,
    dataQualityReport: base.dataQuality,
    volatilityResult: base.volatility,
    multiTimeframeResult: base.multiTimeframe,
    institutionalResult: base.institutional,
    masterConsensusResult: base.masterConsensus,
    candleReading: base.candleIntelligence,
    marketRegime: base.marketRegime,
    momentum: base.momentum,
    supertrend: base.supertrend,
    institutionalZones: base.institutionalZones,
    institutionalEdge: base.institutionalEdge,
    headroom: base.headroom,
    observationIndex: base.lastIndex,
    timeframe: base.timeframe,
    asset: base.asset,
  });

  return {
    orderedCandles: base.orderedCandles,
    consolidatedCandles: base.consolidatedCandles,
    dataQuality: base.dataQuality,
    trend: base.trend,
    supportResistance: base.supportResistance,
    pullback: base.pullback,
    candlePatterns: base.candlePatterns,
    marketStructure: base.marketStructure,
    chartPatterns: base.chartPatterns,
    trendlines: base.trendlines,
    volatility: base.volatility,
    multiTimeframe: base.multiTimeframe,
    institutional: base.institutional,
    marketRegime: base.marketRegime,
    momentum: base.momentum,
    supertrend: base.supertrend,
    institutionalZones: base.institutionalZones,
    institutionalEdge: base.institutionalEdge,
    headroom: base.headroom,
    confluences: base.confluences,
    signal,
    candleIntelligence: base.candleIntelligence,
    masterConsensus: base.masterConsensus,
    evidenceRegistry,
    evidences: evidenceRegistry.evidences,
    strategyConfig: activeStrategy,
    consolidatedOpportunities: base.consolidatedOpportunities,
    orb: base.orb,
  };
}

export function analyzeMarketSnapshot(
  candles: Candle[],
  strategyConfig?: StrategyConfig,
  timeframe = "M5",
  options: AnalyzeSnapshotOptions = {}
) {
  const orderedCandles = sortCandles(candles);
  const base = computeBaseMarketAnalysis(orderedCandles, timeframe, options);
  return finalizeSnapshotForStrategy(base, strategyConfig);
}
