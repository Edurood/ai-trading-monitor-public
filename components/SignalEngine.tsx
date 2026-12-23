import { Evidence, EvidenceRegistry } from "@/lib/analysis/evidence";
import {
  StrategyConfig,
  DEFAULT_STRATEGY_CONFIG,
  DEFAULT_STRATEGY_WEIGHTS,
  getActiveFactorNames,
  getDisabledFactorNames,
  type StrategyWeights,
  type ScoringContribution,
} from "@/lib/analysis/strategyConfig";
import { DataQualityReport } from "@/lib/analysis/dataQuality";
import { VolatilityAnalysisResult } from "@/lib/analysis/volatility";
import { MultiTimeframeAnalysisResult } from "@/lib/analysis/multiTimeframe";
import { InstitutionalAnalysisResult } from "@/lib/analysis/institutionalPatterns";
import { MasterConsensusResult } from "@/lib/analysis/masterConsensusFilter";
import { CandleReadingSummary } from "@/lib/analysis/unifiedMarketIntelligence";
import type { MarketRegimeResult } from "@/lib/analysis/marketRegime";
import type { MomentumAnalysisResult } from "@/lib/analysis/momentum";
import type { SuperTrendResult } from "@/lib/analysis/supertrend";
import type { InstitutionalZoneConfluence } from "@/lib/analysis/institutionalZones";
import type { InstitutionalEdgeAnalysis } from "@/lib/analysis/institutionalEdge";
import { HIGH_NOISE_CRYPTO_ASSETS, isCryptoAsset } from "@/lib/analysis/cronQualityGate";

export interface SignalHeadroomContext {
  supportAtr: number | null;
  resistanceAtr: number | null;
  supportStrong?: boolean;
  resistanceStrong?: boolean;
  currentPrice: number | null;
  atr: number;
}

type TrendDirection = "ALTA" | "BAIXA" | "LATERAL";
type PullbackDirection = "COMPRA" | "VENDA" | "NEUTRO";
type ConfluenceDirection = "COMPRA" | "VENDA" | "NEUTRO";
type MarketStructureBOS = "ALTA" | "BAIXA" | "NENHUM";
type MarketStructurePointType = "HH" | "HL" | "LH" | "LL";

type MarketStructurePoint = {
  type: MarketStructurePointType;
};

type CandlePattern = {
  name: string;
  type: "ALTA" | "BAIXA" | "NEUTRO";
  strength: number;
};

export type SignalClassification = "FORTE" | "MODERADO" | "AGUARDAR";

export type SignalDiagnosticSide = {
  trendCompatible: boolean;
  structureCompatible: boolean;
  confluenceCompatible: boolean;
  scoreSufficient: boolean;
  confirmationsSufficient: boolean;
  confidenceSufficient: boolean;
  candidate: boolean;
  directionCompatible: boolean;
  confluenceFactorsSufficient: boolean;
  nonLateral: boolean;
  conflictFree: boolean;
  returnedSignal: boolean;
  blockedReasons: string[];
};

export type SignalDiagnostics = {
  call: SignalDiagnosticSide;
  put: SignalDiagnosticSide;
  pointsEvaluated: number;
  trend: TrendDirection;
  structure: TrendDirection;
  direction: "COMPRA" | "VENDA" | "NEUTRO";
  confluenceFactors: number;
  hasBullishCandle: boolean;
  hasBearishCandle: boolean;
  confluence: ConfluenceDirection;
  hasConflict: boolean;
  conflictReasons: string[];
  evidenceCount?: number;
  evidenceIds?: string[];
  evidenceRegistry?: EvidenceRegistry;
  strategyId?: string;
  strategyName?: string;
  activeFactors?: string[];
  disabledFactors?: string[];
  gatesPassed?: boolean;
  independentDimensions?: string[];
  scoringContributions?: ScoringContribution[];
  weightsUsed?: StrategyWeights;
};

export type SignalResult = {
  signal: "CALL" | "PUT" | "AGUARDAR";
  classification: SignalClassification;
  confidence: number;
  score: number;
  direction: "COMPRA" | "VENDA" | "NEUTRO";
  reasons: string[];
  callFactors: string[];
  putFactors: string[];
  conflicts: string[];
  confirmations: number;
  callScore: number;
  putScore: number;
  callConfidence: number;
  putConfidence: number;
  diagnostics: SignalDiagnostics;
  evidenceRegistry?: EvidenceRegistry;
  evidences?: Evidence[];
  strategyConfig?: StrategyConfig;
  scoringContributions?: ScoringContribution[];
  masterConsensus?: MasterConsensusResult;
  marketBias?: "ALTA" | "BAIXA" | "LATERAL";
  validityCandles?: number;
  validityMinutes?: number;
  validityText?: string;
  recommendedActionText?: string;
  entryPrice?: number;
  targetPrice?: number;
  invalidationPrice?: number;
  candleReading?: CandleReadingSummary;
  fourPillars?: {
    contextMode: "TREND" | "RANGE" | "TRANSITION";
    direction: number;
    location: number;
    momentum: number;
    flow: number;
    total: number;
    summary: string;
    headroomSummary?: string;
    silencedIndicators: string[];
  };
};

function strongestPattern(
  patterns: CandlePattern[],
  type: "ALTA" | "BAIXA"
): CandlePattern | undefined {
  return patterns
    .filter((pattern) => pattern.type === type)
    .sort((first, second) => second.strength - first.strength)[0];
}

export function analyzeSignal({
  trendDirection,
  trendStrength,
  pullbackDirection,
  pullbackStrength,
  candlePatterns,
  confluenceDirection,
  confluenceScore,
  confluenceFactors = 0,
  marketStructureDirection,
  marketStructureBOS,
  marketStructureReversal,
  marketStructurePoints,
  evidenceRegistry,
  strategyConfig,
  dataQualityReport,
  volatilityResult,
  multiTimeframeResult,
  institutionalResult,
  masterConsensusResult,
  candleReading,
  marketRegime,
  momentum,
  supertrend,
  institutionalZones,
  institutionalEdge,
  headroom,
  observationIndex,
  timeframe = "M1",
  asset,
}: {
  trendDirection: TrendDirection;
  trendStrength: number;
  pullbackDirection: PullbackDirection;
  pullbackStrength: number;
  candlePatterns: CandlePattern[];
  confluenceDirection: ConfluenceDirection;
  confluenceScore: number;
  confluenceFactors?: number;
  marketStructureDirection: TrendDirection;
  marketStructureBOS: MarketStructureBOS;
  marketStructureReversal: boolean;
  marketStructurePoints: MarketStructurePoint[];
  evidenceRegistry?: EvidenceRegistry;
  strategyConfig?: StrategyConfig;
  dataQualityReport?: DataQualityReport;
  volatilityResult?: VolatilityAnalysisResult;
  multiTimeframeResult?: MultiTimeframeAnalysisResult;
  institutionalResult?: InstitutionalAnalysisResult;
  masterConsensusResult?: MasterConsensusResult;
  candleReading?: CandleReadingSummary;
  marketRegime?: MarketRegimeResult;
  momentum?: MomentumAnalysisResult;
  supertrend?: SuperTrendResult;
  institutionalZones?: InstitutionalZoneConfluence;
  institutionalEdge?: InstitutionalEdgeAnalysis;
  headroom?: SignalHeadroomContext;
  observationIndex?: number;
  timeframe?: string;
  asset?: string;
}): SignalResult {
  const activeStrategy = strategyConfig ?? DEFAULT_STRATEGY_CONFIG;
  const factors = activeStrategy.factors;

  const recentStructure = marketStructurePoints.slice(-8);
  const hasPoint = (type: MarketStructurePointType) =>
    recentStructure.some((point) => point.type === type);

  const bullishStructure =
    factors.marketStructure &&
    marketStructureDirection === "ALTA" &&
    hasPoint("HH") &&
    hasPoint("HL");
  const bearishStructure =
    factors.marketStructure &&
    marketStructureDirection === "BAIXA" &&
    hasPoint("LH") &&
    hasPoint("LL");
  const bullishTrend = factors.trend && trendDirection === "ALTA" && trendStrength >= 30;
  const bearishTrend = factors.trend && trendDirection === "BAIXA" && trendStrength >= 30;
  const bullishPullback =
    factors.pullback && pullbackDirection === "COMPRA" && pullbackStrength >= 50;
  const bearishPullback =
    factors.pullback && pullbackDirection === "VENDA" && pullbackStrength >= 50;
  const bullishCandle = factors.candlePatterns ? strongestPattern(candlePatterns, "ALTA") : undefined;
  const bearishCandle = factors.candlePatterns ? strongestPattern(candlePatterns, "BAIXA") : undefined;
  const bullishCandleConfirmed = Boolean(
    bullishCandle && bullishCandle.strength >= 75
  );
  const bearishCandleConfirmed = Boolean(
    bearishCandle && bearishCandle.strength >= 75
  );

  const fallbackBullishIndependent = [
    bullishTrend,
    bullishStructure,
    bullishPullback,
    bullishCandleConfirmed,
  ].filter(Boolean).length;
  const fallbackBearishIndependent = [
    bearishTrend,
    bearishStructure,
    bearishPullback,
    bearishCandleConfirmed,
  ].filter(Boolean).length;

  const isEvidenceAllowed = (ev: Evidence) => {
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
  };

  // Agrupamento por dimensão analítica para prevenir dupla contagem de evidências correlacionadas
  const countIndependentDimensions = (direction: "BULLISH" | "BEARISH") => {
    if (!evidenceRegistry || evidenceRegistry.evidences.length === 0) return 0;
    const confirmedEvidences = evidenceRegistry.evidences.filter(
      (e) => e.direction === direction && e.independent && e.isConfirmed && isEvidenceAllowed(e)
    );
    const dimensions = new Set<string>();
    for (const ev of confirmedEvidences) {
      if (ev.type === "BOS" || ev.type === "REVERSAL" || ev.type === "STRUCTURE_POINT") {
        dimensions.add("STRUCTURE");
      } else if (ev.type === "SUPPORT" || ev.type === "RESISTANCE") {
        dimensions.add("KEY_LEVEL");
      } else if (ev.type === "CANDLE_PATTERN") {
        dimensions.add("CANDLE_PATTERN");
      } else if (ev.type === "TREND") {
        dimensions.add("TREND");
      } else if (ev.type === "PULLBACK") {
        dimensions.add("PULLBACK");
      } else if (ev.type === "TRENDLINE") {
        dimensions.add("TRENDLINE");
      } else if (ev.type === "CHART_PATTERN" || ev.type === "CHANNEL") {
        dimensions.add("CHART_PATTERN");
      } else if (
        ev.type === "INSTITUTIONAL" ||
        ev.metadata?.pattern === "FAIR_VALUE_GAP" ||
        ev.metadata?.pattern === "ORDER_BLOCK" ||
        ev.metadata?.pattern === "TWO_LEGGED_PULLBACK"
      ) {
        dimensions.add("INSTITUTIONAL");
      } else {
        dimensions.add(ev.type);
      }
    }
    return dimensions.size;
  };

  const getIndependentDimensionNames = (dir: "BULLISH" | "BEARISH"): string[] => {
    const confirmedEvidences = (evidenceRegistry?.evidences ?? []).filter(
      (e) => e.isConfirmed && (e.direction === dir || e.direction === "NEUTRAL") && isEvidenceAllowed(e)
    );
    const dimensions = new Set<string>();
    for (const ev of confirmedEvidences) {
      if (ev.type === "BOS" || ev.type === "REVERSAL" || ev.type === "STRUCTURE_POINT") {
        dimensions.add("STRUCTURE");
      } else if (ev.type === "SUPPORT" || ev.type === "RESISTANCE") {
        dimensions.add("KEY_LEVEL");
      } else if (ev.type === "CANDLE_PATTERN") {
        dimensions.add("CANDLE_PATTERN");
      } else if (ev.type === "TREND") {
        dimensions.add("TREND");
      } else if (ev.type === "PULLBACK") {
        dimensions.add("PULLBACK");
      } else if (ev.type === "TRENDLINE") {
        dimensions.add("TRENDLINE");
      } else if (ev.type === "CHART_PATTERN" || ev.type === "CHANNEL") {
        dimensions.add("CHART_PATTERN");
      } else if (
        ev.type === "INSTITUTIONAL" ||
        ev.metadata?.pattern === "FAIR_VALUE_GAP" ||
        ev.metadata?.pattern === "ORDER_BLOCK" ||
        ev.metadata?.pattern === "TWO_LEGGED_PULLBACK"
      ) {
        dimensions.add("INSTITUTIONAL");
      } else {
        dimensions.add(ev.type);
      }
    }
    return Array.from(dimensions);
  };

  const registryBullishIndependent = countIndependentDimensions("BULLISH");
  const registryBearishIndependent = countIndependentDimensions("BEARISH");

  const bullishIndependentCount = evidenceRegistry && evidenceRegistry.evidences.length > 0
    ? registryBullishIndependent
    : fallbackBullishIndependent;
  const bearishIndependentCount = evidenceRegistry && evidenceRegistry.evidences.length > 0
    ? registryBearishIndependent
    : fallbackBearishIndependent;

  let bullishScore = 0;
  let bearishScore = 0;
  const bullishReasons: string[] = [];
  const bearishReasons: string[] = [];
  const weights = activeStrategy.weights ?? DEFAULT_STRATEGY_WEIGHTS;
  const scoringContributions: ScoringContribution[] = [];
  const adxContextMode: "TREND" | "RANGE" | "TRANSITION" =
    marketRegime?.contextMode ?? "TRANSITION";
  const silencedIndicators: string[] = [];
  const rangeTrendScale =
    typeof observationIndex === "number" &&
    observationIndex >= 14 &&
    headroom !== undefined &&
    headroom.atr > 0 &&
    adxContextMode === "RANGE"
      ? 0.5
      : 1.0;

  if (bullishTrend) {
    const raw = trendStrength >= 70 ? 25 : trendStrength >= 50 ? 20 : 12;
    const points = Math.round(raw * weights.trend * rangeTrendScale);
    if (rangeTrendScale < 1) {
      silencedIndicators.push("EMAs/Tendência reduzidas (ADX < 20)");
    }
    bullishScore += points;
    bullishReasons.push(`Tendência de alta (+${points})`);
    scoringContributions.push({
      factor: "trend",
      dimension: "TREND",
      rawScore: raw,
      weight: weights.trend * rangeTrendScale,
      finalScore: points,
      direction: "CALL",
      reason: `Tendência de alta (+${points})`,
    });
  }
  if (bearishTrend) {
    const raw = trendStrength >= 70 ? 25 : trendStrength >= 50 ? 20 : 12;
    const points = Math.round(raw * weights.trend * rangeTrendScale);
    if (rangeTrendScale < 1) {
      silencedIndicators.push("EMAs/Tendência reduzidas (ADX < 20)");
    }
    bearishScore += points;
    bearishReasons.push(`Tendência de baixa (+${points})`);
    scoringContributions.push({
      factor: "trend",
      dimension: "TREND",
      rawScore: raw,
      weight: weights.trend * rangeTrendScale,
      finalScore: points,
      direction: "PUT",
      reason: `Tendência de baixa (+${points})`,
    });
  }
  if (bullishStructure) {
    const raw = 25;
    const points = Math.round(raw * weights.structure);
    bullishScore += points;
    bullishReasons.push(`Estrutura de alta HH + HL (+${points})`);
    scoringContributions.push({
      factor: "marketStructure",
      dimension: "STRUCTURE",
      rawScore: raw,
      weight: weights.structure,
      finalScore: points,
      direction: "CALL",
      reason: `Estrutura de alta HH + HL (+${points})`,
    });
  }
  if (bearishStructure) {
    const raw = 25;
    const points = Math.round(raw * weights.structure);
    bearishScore += points;
    bearishReasons.push(`Estrutura de baixa LH + LL (+${points})`);
    scoringContributions.push({
      factor: "marketStructure",
      dimension: "STRUCTURE",
      rawScore: raw,
      weight: weights.structure,
      finalScore: points,
      direction: "PUT",
      reason: `Estrutura de baixa LH + LL (+${points})`,
    });
  }
  if (factors.bos && marketStructureBOS === "ALTA") {
    const raw = 15;
    const points = Math.round(raw * weights.bos);
    bullishScore += points;
    bullishReasons.push(`BOS de alta (+${points})`);
    scoringContributions.push({
      factor: "bos",
      dimension: "STRUCTURE",
      rawScore: raw,
      weight: weights.bos,
      finalScore: points,
      direction: "CALL",
      reason: `BOS de alta (+${points})`,
    });
  }
  if (factors.bos && marketStructureBOS === "BAIXA") {
    const raw = 15;
    const points = Math.round(raw * weights.bos);
    bearishScore += points;
    bearishReasons.push(`BOS de baixa (+${points})`);
    scoringContributions.push({
      factor: "bos",
      dimension: "STRUCTURE",
      rawScore: raw,
      weight: weights.bos,
      finalScore: points,
      direction: "PUT",
      reason: `BOS de baixa (+${points})`,
    });
  }
  if (factors.reversal && marketStructureReversal && marketStructureBOS === "ALTA") {
    const raw = 8;
    const points = Math.round(raw * weights.reversal);
    bullishScore += points;
    bullishReasons.push(`Reversão para alta (+${points})`);
    scoringContributions.push({
      factor: "reversal",
      dimension: "STRUCTURE",
      rawScore: raw,
      weight: weights.reversal,
      finalScore: points,
      direction: "CALL",
      reason: `Reversão para alta (+${points})`,
    });
  }
  if (factors.reversal && marketStructureReversal && marketStructureBOS === "BAIXA") {
    const raw = 8;
    const points = Math.round(raw * weights.reversal);
    bearishScore += points;
    bearishReasons.push(`Reversão para baixa (+${points})`);
    scoringContributions.push({
      factor: "reversal",
      dimension: "STRUCTURE",
      rawScore: raw,
      weight: weights.reversal,
      finalScore: points,
      direction: "PUT",
      reason: `Reversão para baixa (+${points})`,
    });
  }
  if (bullishPullback) {
    const raw = pullbackStrength >= 70 ? 18 : 12;
    const points = Math.round(raw * weights.pullback);
    bullishScore += points;
    bullishReasons.push(`Pullback comprador (+${points})`);
    scoringContributions.push({
      factor: "pullback",
      dimension: "PULLBACK",
      rawScore: raw,
      weight: weights.pullback,
      finalScore: points,
      direction: "CALL",
      reason: `Pullback comprador (+${points})`,
    });
  }
  if (bearishPullback) {
    const raw = pullbackStrength >= 70 ? 18 : 12;
    const points = Math.round(raw * weights.pullback);
    bearishScore += points;
    bearishReasons.push(`Pullback vendedor (+${points})`);
    scoringContributions.push({
      factor: "pullback",
      dimension: "PULLBACK",
      rawScore: raw,
      weight: weights.pullback,
      finalScore: points,
      direction: "PUT",
      reason: `Pullback vendedor (+${points})`,
    });
  }
  if (bullishCandleConfirmed && bullishCandle) {
    const raw = bullishCandle.strength >= 85 ? 14 : 10;
    const points = Math.round(raw * weights.candlePatterns);
    bullishScore += points;
    bullishReasons.push(`${bullishCandle.name} (+${points})`);
    scoringContributions.push({
      factor: "candlePatterns",
      dimension: "CANDLE_PATTERN",
      rawScore: raw,
      weight: weights.candlePatterns,
      finalScore: points,
      direction: "CALL",
      reason: `${bullishCandle.name} (+${points})`,
    });
  }
  if (bearishCandleConfirmed && bearishCandle) {
    const raw = bearishCandle.strength >= 85 ? 14 : 10;
    const points = Math.round(raw * weights.candlePatterns);
    bearishScore += points;
    bearishReasons.push(`${bearishCandle.name} (+${points})`);
    scoringContributions.push({
      factor: "candlePatterns",
      dimension: "CANDLE_PATTERN",
      rawScore: raw,
      weight: weights.candlePatterns,
      finalScore: points,
      direction: "PUT",
      reason: `${bearishCandle.name} (+${points})`,
    });
  }
  if (confluenceDirection === "COMPRA") {
    const raw = Math.min(15, Math.round(confluenceScore * 0.15));
    const points = Math.round(raw * weights.confluence);
    bullishScore += points;
    if (points > 0) {
      bullishReasons.push(`Confluências compradoras (+${points})`);
      scoringContributions.push({
        factor: "confluence",
        dimension: "CONFLUENCE",
        rawScore: raw,
        weight: weights.confluence,
        finalScore: points,
        direction: "CALL",
        reason: `Confluências compradoras (+${points})`,
      });
    }
  }
  if (confluenceDirection === "VENDA") {
    const raw = Math.min(15, Math.round(confluenceScore * 0.15));
    const points = Math.round(raw * weights.confluence);
    bearishScore += points;
    if (points > 0) {
      bearishReasons.push(`Confluências vendedoras (+${points})`);
      scoringContributions.push({
        factor: "confluence",
        dimension: "CONFLUENCE",
        rawScore: raw,
        weight: weights.confluence,
        finalScore: points,
        direction: "PUT",
        reason: `Confluências vendedoras (+${points})`,
      });
    }
  }

  // Evidências de Trendlines e Padrões Gráficos (Seções 15, 16 e 22 do Contrato Mestre)
  const confirmedEvidences = evidenceRegistry?.evidences?.filter((e) => e.isConfirmed && isEvidenceAllowed(e)) ?? [];
  const bullishTrendline = factors.trendlines ? confirmedEvidences.find((e) => e.type === "TRENDLINE" && e.direction === "BULLISH") : undefined;
  const bearishTrendline = factors.trendlines ? confirmedEvidences.find((e) => e.type === "TRENDLINE" && e.direction === "BEARISH") : undefined;
  const bullishChartPattern = (factors.chartPatterns || factors.channels) ? confirmedEvidences.find(
    (e) => (e.type === "CHART_PATTERN" || e.type === "CHANNEL") && e.direction === "BULLISH"
  ) : undefined;
  const bearishChartPattern = (factors.chartPatterns || factors.channels) ? confirmedEvidences.find(
    (e) => (e.type === "CHART_PATTERN" || e.type === "CHANNEL") && e.direction === "BEARISH"
  ) : undefined;

  if (bullishTrendline) {
    const raw = Math.min(15, Math.round(bullishTrendline.strength * 0.15));
    const points = Math.round(raw * weights.trendlines);
    bullishScore += points;
    bullishReasons.push(`LTA confirmada como suporte (+${points})`);
    scoringContributions.push({
      factor: "trendlines",
      dimension: "TRENDLINE",
      rawScore: raw,
      weight: weights.trendlines,
      finalScore: points,
      direction: "CALL",
      reason: `LTA confirmada como suporte (+${points})`,
    });
  }
  if (bearishTrendline) {
    const raw = Math.min(15, Math.round(bearishTrendline.strength * 0.15));
    const points = Math.round(raw * weights.trendlines);
    bearishScore += points;
    bearishReasons.push(`LTB confirmada como resistência (+${points})`);
    scoringContributions.push({
      factor: "trendlines",
      dimension: "TRENDLINE",
      rawScore: raw,
      weight: weights.trendlines,
      finalScore: points,
      direction: "PUT",
      reason: `LTB confirmada como resistência (+${points})`,
    });
  }
  if (bullishChartPattern) {
    const raw = Math.min(16, Math.round(bullishChartPattern.strength * 0.16));
    const points = Math.round(raw * weights.chartPatterns);
    bullishScore += points;
    const name = (bullishChartPattern.metadata?.pattern as string) || (bullishChartPattern.metadata?.channelType as string) || "Padrão gráfico de alta";
    bullishReasons.push(`${name} (+${points})`);
    scoringContributions.push({
      factor: "chartPatterns",
      dimension: "CHART_PATTERN",
      rawScore: raw,
      weight: weights.chartPatterns,
      finalScore: points,
      direction: "CALL",
      reason: `${name} (+${points})`,
    });
  }
  if (bearishChartPattern) {
    const raw = Math.min(16, Math.round(bearishChartPattern.strength * 0.16));
    const points = Math.round(raw * weights.chartPatterns);
    bearishScore += points;
    const name = (bearishChartPattern.metadata?.pattern as string) || (bearishChartPattern.metadata?.channelType as string) || "Padrão gráfico de baixa";
    bearishReasons.push(`${name} (+${points})`);
    scoringContributions.push({
      factor: "chartPatterns",
      dimension: "CHART_PATTERN",
      rawScore: raw,
      weight: weights.chartPatterns,
      finalScore: points,
      direction: "PUT",
      reason: `${name} (+${points})`,
    });
  }

  // Multi-Timeframe (Seções 47 e 72.6 do Contrato Mestre)
  if (multiTimeframeResult && multiTimeframeResult.alignment === "ALIGNED") {
    const raw = multiTimeframeResult.scoreBonus;
    const points = Math.round(raw * weights.multiTimeframe);
    if (trendDirection === "ALTA") {
      bullishScore += points;
      bullishReasons.push(`Confluência Multi-Timeframe com ${multiTimeframeResult.macroTimeframe} (+${points})`);
      scoringContributions.push({
        factor: "multiTimeframe",
        dimension: "MULTI_TIMEFRAME",
        rawScore: raw,
        weight: weights.multiTimeframe,
        finalScore: points,
        direction: "CALL",
        reason: `Confluência Multi-Timeframe com ${multiTimeframeResult.macroTimeframe} (+${points})`,
      });
    } else if (trendDirection === "BAIXA") {
      bearishScore += points;
      bearishReasons.push(`Confluência Multi-Timeframe com ${multiTimeframeResult.macroTimeframe} (+${points})`);
      scoringContributions.push({
        factor: "multiTimeframe",
        dimension: "MULTI_TIMEFRAME",
        rawScore: raw,
        weight: weights.multiTimeframe,
        finalScore: points,
        direction: "PUT",
        reason: `Confluência Multi-Timeframe com ${multiTimeframeResult.macroTimeframe} (+${points})`,
      });
    }
  } else if (multiTimeframeResult && multiTimeframeResult.isCounterTrend && multiTimeframeResult.scoreBonus < 0) {
    const penalty = Math.abs(Math.round(multiTimeframeResult.scoreBonus * weights.multiTimeframe));
    if (trendDirection === "ALTA") {
      bullishScore = Math.max(0, bullishScore - penalty);
    } else if (trendDirection === "BAIXA") {
      bearishScore = Math.max(0, bearishScore - penalty);
    }
  }

  // Zonas Institucionais SMC e Al Brooks (com verificação de proximidade real e recência em séries completas)
  const hasFullSeriesContext =
    typeof observationIndex === "number" &&
    observationIndex >= 14 &&
    headroom !== undefined &&
    headroom.currentPrice !== null &&
    headroom.atr > 0;

  const isZoneNearCurrentPrice = (top: number, bottom: number, maxAtr = 1.5) => {
    if (!hasFullSeriesContext || !headroom || headroom.currentPrice === null) return true;
    const price = headroom.currentPrice;
    if (price >= bottom && price <= top) return true;
    const dist = price < bottom ? bottom - price : price - top;
    return dist <= headroom.atr * maxAtr;
  };

  if (factors.institutional !== false && institutionalResult) {
    const instWeight = weights.institutional ?? 1.0;

    // Order Blocks (SMC / Wyckoff) — só pontua quando o preço está realmente testando/próximo da zona (ou em fixtures curtas)
    if (institutionalResult.activeUnmitigatedOB) {
      const ob = institutionalResult.activeUnmitigatedOB;
      const obAgeOk = !hasFullSeriesContext || (observationIndex! - ob.candleIndex <= 60);
      const obNear = isZoneNearCurrentPrice(ob.topPrice, ob.bottomPrice, 1.5);
      if (obAgeOk && obNear) {
        const raw = 16;
        const points = Math.round(raw * instWeight);
        if (ob.type === "BULLISH_OB") {
          bullishScore += points;
          bullishReasons.push(`Order Block comprador validado [SMC] (+${points})`);
          scoringContributions.push({
            factor: "institutional",
            dimension: "INSTITUTIONAL",
            rawScore: raw,
            weight: instWeight,
            finalScore: points,
            direction: "CALL",
            reason: `Order Block comprador validado [SMC] (+${points})`,
          });
        } else if (ob.type === "BEARISH_OB") {
          bearishScore += points;
          bearishReasons.push(`Order Block vendedor validado [SMC] (+${points})`);
          scoringContributions.push({
            factor: "institutional",
            dimension: "INSTITUTIONAL",
            rawScore: raw,
            weight: instWeight,
            finalScore: points,
            direction: "PUT",
            reason: `Order Block vendedor validado [SMC] (+${points})`,
          });
        }
      }
    }

    // Fair Value Gaps (Desequilíbrio de Liquidez / Imbalance)
    if (institutionalResult.activeUnmitigatedFVG) {
      const fvg = institutionalResult.activeUnmitigatedFVG;
      const fvgAgeOk = !hasFullSeriesContext || (observationIndex! - fvg.candleIndex <= 45);
      const fvgNear = isZoneNearCurrentPrice(fvg.topPrice, fvg.bottomPrice, 1.5);
      if (fvgAgeOk && fvgNear) {
        const raw = 14;
        const points = Math.round(raw * instWeight);
        if (fvg.type === "BULLISH_FVG") {
          bullishScore += points;
          bullishReasons.push(`Fair Value Gap de alta ativo [SMC] (+${points})`);
          scoringContributions.push({
            factor: "institutional",
            dimension: "INSTITUTIONAL",
            rawScore: raw,
            weight: instWeight,
            finalScore: points,
            direction: "CALL",
            reason: `Fair Value Gap de alta ativo [SMC] (+${points})`,
          });
        } else if (fvg.type === "BEARISH_FVG") {
          bearishScore += points;
          bearishReasons.push(`Fair Value Gap de baixa ativo [SMC] (+${points})`);
          scoringContributions.push({
            factor: "institutional",
            dimension: "INSTITUTIONAL",
            rawScore: raw,
            weight: instWeight,
            finalScore: points,
            direction: "PUT",
            reason: `Fair Value Gap de baixa ativo [SMC] (+${points})`,
          });
        }
      }
    }

    // Al Brooks Two-Legged Pullbacks (H2 / L2) — exige recência de até 3 velas
    if (institutionalResult.latestTwoLeggedPullback) {
      const pb = institutionalResult.latestTwoLeggedPullback;
      const pbRecent =
        typeof observationIndex !== "number" ||
        observationIndex - pb.triggerIndex <= 3;
      if (pbRecent) {
        const raw = 18;
        const points = Math.round(raw * instWeight);
        if (pb.type === "H2_BULL") {
          bullishScore += points;
          bullishReasons.push(`Gatilho H2 de Al Brooks (compra na 2ª perna) (+${points})`);
          scoringContributions.push({
            factor: "institutional",
            dimension: "INSTITUTIONAL",
            rawScore: raw,
            weight: instWeight,
            finalScore: points,
            direction: "CALL",
            reason: `Gatilho H2 de Al Brooks (compra na 2ª perna) (+${points})`,
          });
        } else if (pb.type === "L2_BEAR") {
          bearishScore += points;
          bearishReasons.push(`Gatilho L2 de Al Brooks (venda na 2ª perna) (+${points})`);
          scoringContributions.push({
            factor: "institutional",
            dimension: "INSTITUTIONAL",
            rawScore: raw,
            weight: instWeight,
            finalScore: points,
            direction: "PUT",
            reason: `Gatilho L2 de Al Brooks (venda na 2ª perna) (+${points})`,
          });
        }
      }
    }
  }

  // Pilar 2 & Pilar 4: Clusters Institucionais (DonForex SRZ/Diagonais + Admiral H1/H4/D1 + Girassol + Fibo + Volume POC/VAH/VAL)
  if (institutionalZones && hasFullSeriesContext) {
    const izWeight = weights.institutional ?? 1.0;
    if (institutionalZones.callClusterStrength >= 2) {
      const raw = institutionalZones.callClusterStrength >= 3 ? 18 : 14;
      const pts = Math.round(raw * izWeight);
      const reason = `Cluster Institucional ${institutionalZones.callClusterStrength}x (${institutionalZones.callZoneHits.slice(0, 3).join(" + ")}) (+${pts})`;
      bullishScore += pts;
      bullishReasons.push(reason);
      scoringContributions.push({
        factor: "institutionalZones",
        dimension: "INSTITUTIONAL_ZONE",
        rawScore: raw,
        weight: izWeight,
        finalScore: pts,
        direction: "CALL",
        reason,
      });
    } else if (institutionalZones.callClusterStrength === 1) {
      const raw = 6;
      const pts = Math.round(raw * izWeight);
      const reason = `Zona Institucional: ${institutionalZones.callZoneHits[0]} (+${pts})`;
      bullishScore += pts;
      bullishReasons.push(reason);
      scoringContributions.push({
        factor: "institutionalZones",
        dimension: "INSTITUTIONAL_ZONE",
        rawScore: raw,
        weight: izWeight,
        finalScore: pts,
        direction: "CALL",
        reason,
      });
    }

    if (institutionalZones.putClusterStrength >= 2) {
      const raw = institutionalZones.putClusterStrength >= 3 ? 18 : 14;
      const pts = Math.round(raw * izWeight);
      const reason = `Cluster Institucional ${institutionalZones.putClusterStrength}x (${institutionalZones.putZoneHits.slice(0, 3).join(" + ")}) (+${pts})`;
      bearishScore += pts;
      bearishReasons.push(reason);
      scoringContributions.push({
        factor: "institutionalZones",
        dimension: "INSTITUTIONAL_ZONE",
        rawScore: raw,
        weight: izWeight,
        finalScore: pts,
        direction: "PUT",
        reason,
      });
    } else if (institutionalZones.putClusterStrength === 1) {
      const raw = 6;
      const pts = Math.round(raw * izWeight);
      const reason = `Zona Institucional: ${institutionalZones.putZoneHits[0]} (+${pts})`;
      bearishScore += pts;
      bearishReasons.push(reason);
      scoringContributions.push({
        factor: "institutionalZones",
        dimension: "INSTITUTIONAL_ZONE",
        rawScore: raw,
        weight: izWeight,
        finalScore: pts,
        direction: "PUT",
        reason,
      });
    }

    // Gatilho de rejeição real defendendo zona institucional
    if (
      institutionalZones.triggerCandleQuality === "STRONG_REJECTION_CALL" &&
      institutionalZones.callClusterStrength >= 1
    ) {
      const pts = 6;
      const reason = `Vela de rejeição defendendo zona institucional (+${pts})`;
      bullishScore += pts;
      bullishReasons.push(reason);
      scoringContributions.push({
        factor: "triggerRejection",
        dimension: "PRICE_ACTION_TRIGGER",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "CALL",
        reason,
      });
    } else if (
      institutionalZones.triggerCandleQuality === "STRONG_REJECTION_PUT" &&
      institutionalZones.putClusterStrength >= 1
    ) {
      const pts = 6;
      const reason = `Vela de rejeição defendendo zona institucional (+${pts})`;
      bearishScore += pts;
      bearishReasons.push(reason);
      scoringContributions.push({
        factor: "triggerRejection",
        dimension: "PRICE_ACTION_TRIGGER",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "PUT",
        reason,
      });
    }
  }

  // Borda Institucional de Alta Eficácia: Liquidity Sweep + Bollinger Rejection + Absorção Real de Volume + Sessão High/Low
  if (institutionalEdge && hasFullSeriesContext) {
    if (institutionalEdge.liquiditySweep.type === "BULLISH_SWEEP") {
      const pts = 12;
      const reason = `${institutionalEdge.liquiditySweep.description || "Liquidity Sweep de Fundo"} (+${pts})`;
      bullishScore += pts;
      bullishReasons.push(reason);
      scoringContributions.push({
        factor: "liquiditySweep",
        dimension: "LIQUIDITY_SWEEP",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "CALL",
        reason,
      });
    } else if (institutionalEdge.liquiditySweep.type === "BEARISH_SWEEP") {
      const pts = 12;
      const reason = `${institutionalEdge.liquiditySweep.description || "Liquidity Sweep de Topo"} (+${pts})`;
      bearishScore += pts;
      bearishReasons.push(reason);
      scoringContributions.push({
        factor: "liquiditySweep",
        dimension: "LIQUIDITY_SWEEP",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "PUT",
        reason,
      });
    }

    if (institutionalEdge.bollinger.signal === "LOWER_BAND_REJECTION") {
      if (adxContextMode === "TREND") {
        silencedIndicators.push("Bollinger Reversão (silenciado em ADX >= 25)");
      } else {
        const pts = institutionalEdge.bollinger.isHorizontalBands ? 11 : 8;
        const reason = institutionalEdge.bollinger.isHorizontalBands
          ? `Rejeição na Banda Inferior de Bollinger horizontal (20, 2.0) (+${pts})`
          : `Rejeição na Banda Inferior de Bollinger (20, 2.0) (+${pts})`;
        bullishScore += pts;
        bullishReasons.push(reason);
        scoringContributions.push({
          factor: "bollingerBands",
          dimension: "BOLLINGER_TIMING",
          rawScore: pts,
          weight: 1.0,
          finalScore: pts,
          direction: "CALL",
          reason,
        });
      }
    } else if (institutionalEdge.bollinger.signal === "UPPER_BAND_REJECTION") {
      if (adxContextMode === "TREND") {
        silencedIndicators.push("Bollinger Reversão (silenciado em ADX >= 25)");
      } else {
        const pts = institutionalEdge.bollinger.isHorizontalBands ? 11 : 8;
        const reason = institutionalEdge.bollinger.isHorizontalBands
          ? `Rejeição na Banda Superior de Bollinger horizontal (20, 2.0) (+${pts})`
          : `Rejeição na Banda Superior de Bollinger (20, 2.0) (+${pts})`;
        bearishScore += pts;
        bearishReasons.push(reason);
        scoringContributions.push({
          factor: "bollingerBands",
          dimension: "BOLLINGER_TIMING",
          rawScore: pts,
          weight: 1.0,
          finalScore: pts,
          direction: "PUT",
          reason,
        });
      }
    }

    if (institutionalEdge.bollinger.squeezeBreakout === "BULLISH_BREAKOUT") {
      const pts = 7;
      const reason = `Explosão Pós-Compressão (Squeeze Breakout Alta BB/Keltner) (+${pts})`;
      bullishScore += pts;
      bullishReasons.push(reason);
      scoringContributions.push({
        factor: "squeezeBreakout",
        dimension: "VOLATILITY_BREAKOUT",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "CALL",
        reason,
      });
    } else if (institutionalEdge.bollinger.squeezeBreakout === "BEARISH_BREAKOUT") {
      const pts = 7;
      const reason = `Explosão Pós-Compressão (Squeeze Breakout Baixa BB/Keltner) (+${pts})`;
      bearishScore += pts;
      bearishReasons.push(reason);
      scoringContributions.push({
        factor: "squeezeBreakout",
        dimension: "VOLATILITY_BREAKOUT",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "PUT",
        reason,
      });
    }

    if (institutionalEdge.volumeAbsorption.type === "BULLISH_ABSORPTION") {
      const pts = 8;
      const reason = `${institutionalEdge.volumeAbsorption.description || "Absorção Compradora de Volume"} (+${pts})`;
      bullishScore += pts;
      bullishReasons.push(reason);
      scoringContributions.push({
        factor: "volumeAbsorption",
        dimension: "VOLUME_FLOW",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "CALL",
        reason,
      });
    } else if (institutionalEdge.volumeAbsorption.type === "BEARISH_ABSORPTION") {
      const pts = 8;
      const reason = `${institutionalEdge.volumeAbsorption.description || "Absorção Vendedora de Volume"} (+${pts})`;
      bearishScore += pts;
      bearishReasons.push(reason);
      scoringContributions.push({
        factor: "volumeAbsorption",
        dimension: "VOLUME_FLOW",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "PUT",
        reason,
      });
    }

    if (institutionalEdge.sessionLevels.callDefense) {
      if (adxContextMode === "TREND" && marketRegime?.trendDirection === "BAIXA") {
        silencedIndicators.push("Sessão PDL contra-tendência (silenciado em ADX >= 25)");
      } else {
        const pts = 6;
        const reason = `Defesa na Mínima de Sessão (PDL/24h) (+${pts})`;
        bullishScore += pts;
        bullishReasons.push(reason);
        scoringContributions.push({
          factor: "sessionLevels",
          dimension: "SESSION_LIQUIDITY",
          rawScore: pts,
          weight: 1.0,
          finalScore: pts,
          direction: "CALL",
          reason,
        });
      }
    } else if (institutionalEdge.sessionLevels.putDefense) {
      if (adxContextMode === "TREND" && marketRegime?.trendDirection === "ALTA") {
        silencedIndicators.push("Sessão PDH contra-tendência (silenciado em ADX >= 25)");
      } else {
        const pts = 6;
        const reason = `Rejeição na Máxima de Sessão (PDH/24h) (+${pts})`;
        bearishScore += pts;
        bearishReasons.push(reason);
        scoringContributions.push({
          factor: "sessionLevels",
          dimension: "SESSION_LIQUIDITY",
          rawScore: pts,
          weight: 1.0,
          finalScore: pts,
          direction: "PUT",
          reason,
        });
      }
    }

    if (adxContextMode !== "TREND") {
      if (institutionalEdge.pivotPoints?.callDefense) {
        const pts = 5;
        const reason = `Defesa em Pivot Point clássico (S1/S2/P) (+${pts})`;
        bullishScore += pts;
        bullishReasons.push(reason);
        scoringContributions.push({
          factor: "pivotPoints",
          dimension: "PIVOT_POINTS",
          rawScore: pts,
          weight: 1.0,
          finalScore: pts,
          direction: "CALL",
          reason,
        });
      } else if (institutionalEdge.pivotPoints?.putDefense) {
        const pts = 5;
        const reason = `Rejeição em Pivot Point clássico (R1/R2/P) (+${pts})`;
        bearishScore += pts;
        bearishReasons.push(reason);
        scoringContributions.push({
          factor: "pivotPoints",
          dimension: "PIVOT_POINTS",
          rawScore: pts,
          weight: 1.0,
          finalScore: pts,
          direction: "PUT",
          reason,
        });
      }
    }
  }

  // Confluência Quantitativa de Momentum (RSI/MACD/Divergência) e SuperTrend (com auditoria em scoringContributions)
  if (supertrend && supertrend.points.length > 0 && hasFullSeriesContext) {
    if (adxContextMode === "RANGE") {
      silencedIndicators.push("SuperTrend ATR (silenciado em ADX < 20)");
    } else if (supertrend.currentDirection === "UP") {
      const reason = "SuperTrend ATR alinhado em alta (+6)";
      bullishScore += 6;
      bullishReasons.push(reason);
      scoringContributions.push({
        factor: "supertrend",
        dimension: "SUPERTREND_ATR",
        rawScore: 6,
        weight: 1.0,
        finalScore: 6,
        direction: "CALL",
        reason,
      });
    } else if (supertrend.currentDirection === "DOWN") {
      const reason = "SuperTrend ATR alinhado em baixa (+6)";
      bearishScore += 6;
      bearishReasons.push(reason);
      scoringContributions.push({
        factor: "supertrend",
        dimension: "SUPERTREND_ATR",
        rawScore: 6,
        weight: 1.0,
        finalScore: 6,
        direction: "PUT",
        reason,
      });
    }
  }

  if (marketRegime && hasFullSeriesContext && adxContextMode !== "RANGE") {
    if (marketRegime.ema200Trend === "ABOVE") {
      const pts = 5;
      const reason = `Preço acima da EMA 200 macro (+${pts})`;
      bullishScore += pts;
      bullishReasons.push(reason);
      scoringContributions.push({
        factor: "ema200",
        dimension: "MACRO_EMA200",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "CALL",
        reason,
      });
    } else if (marketRegime.ema200Trend === "BELOW") {
      const pts = 5;
      const reason = `Preço abaixo da EMA 200 macro (+${pts})`;
      bearishScore += pts;
      bearishReasons.push(reason);
      scoringContributions.push({
        factor: "ema200",
        dimension: "MACRO_EMA200",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "PUT",
        reason,
      });
    }
  }

  if (momentum && hasFullSeriesContext) {
    if (momentum.macdMomentum === "BULLISH" && momentum.rsi >= 50 && momentum.rsi < 72) {
      const pts = momentum.macdAccelerating ? 7 : 5;
      const reason = `Momentum MACD/RSI favorável à alta (RSI ${momentum.rsi.toFixed(0)}) (+${pts})`;
      bullishScore += pts;
      bullishReasons.push(reason);
      scoringContributions.push({
        factor: "momentum",
        dimension: "MOMENTUM_RSI_MACD",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "CALL",
        reason,
      });
    } else if (momentum.macdMomentum === "BEARISH" && momentum.rsi <= 50 && momentum.rsi > 28) {
      const pts = momentum.macdAccelerating ? 7 : 5;
      const reason = `Momentum MACD/RSI favorável à baixa (RSI ${momentum.rsi.toFixed(0)}) (+${pts})`;
      bearishScore += pts;
      bearishReasons.push(reason);
      scoringContributions.push({
        factor: "momentum",
        dimension: "MOMENTUM_RSI_MACD",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "PUT",
        reason,
      });
    }

    if (adxContextMode !== "RANGE") {
      if (momentum.rsi50Pullback === "BULLISH_RESUME") {
        const pts = 6;
        const reason = `RSI retomando nível 50 a favor da tendência de alta (+${pts})`;
        bullishScore += pts;
        bullishReasons.push(reason);
        scoringContributions.push({
          factor: "rsi50Pullback",
          dimension: "RSI_50_PULLBACK",
          rawScore: pts,
          weight: 1.0,
          finalScore: pts,
          direction: "CALL",
          reason,
        });
      } else if (momentum.rsi50Pullback === "BEARISH_RESUME") {
        const pts = 6;
        const reason = `RSI retomando nível 50 a favor da tendência de baixa (+${pts})`;
        bearishScore += pts;
        bearishReasons.push(reason);
        scoringContributions.push({
          factor: "rsi50Pullback",
          dimension: "RSI_50_PULLBACK",
          rawScore: pts,
          weight: 1.0,
          finalScore: pts,
          direction: "PUT",
          reason,
        });
      }
    }

    if (momentum.divergence === "REGULAR_BULLISH" || momentum.divergence === "HIDDEN_BULLISH") {
      const reason =
        momentum.divergence === "REGULAR_BULLISH"
          ? "Divergência Regular de Alta no RSI (+8)"
          : "Divergência Oculta de Continuidade de Alta no RSI (+8)";
      bullishScore += 8;
      bullishReasons.push(reason);
      scoringContributions.push({
        factor: "rsiDivergence",
        dimension: "RSI_DIVERGENCE",
        rawScore: 8,
        weight: 1.0,
        finalScore: 8,
        direction: "CALL",
        reason,
      });
    } else if (momentum.divergence === "REGULAR_BEARISH" || momentum.divergence === "HIDDEN_BEARISH") {
      const reason =
        momentum.divergence === "REGULAR_BEARISH"
          ? "Divergência Regular de Baixa no RSI (+8)"
          : "Divergência Oculta de Continuidade de Baixa no RSI (+8)";
      bearishScore += 8;
      bearishReasons.push(reason);
      scoringContributions.push({
        factor: "rsiDivergence",
        dimension: "RSI_DIVERGENCE",
        rawScore: 8,
        weight: 1.0,
        finalScore: 8,
        direction: "PUT",
        reason,
      });
    }

    if (momentum.macdDivergence === "REGULAR_BULLISH") {
      const pts = 6;
      const reason = `Divergência Regular de Alta no MACD (+${pts})`;
      bullishScore += pts;
      bullishReasons.push(reason);
      scoringContributions.push({
        factor: "macdDivergence",
        dimension: "MACD_DIVERGENCE",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "CALL",
        reason,
      });
    } else if (momentum.macdDivergence === "REGULAR_BEARISH") {
      const pts = 6;
      const reason = `Divergência Regular de Baixa no MACD (+${pts})`;
      bearishScore += pts;
      bearishReasons.push(reason);
      scoringContributions.push({
        factor: "macdDivergence",
        dimension: "MACD_DIVERGENCE",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "PUT",
        reason,
      });
    }

    if (momentum.vwapTouchRejection === "BULLISH_REJECTION") {
      const pts = 6;
      const reason = `Toque na VWAP com rejeição compradora (+${pts})`;
      bullishScore += pts;
      bullishReasons.push(reason);
      scoringContributions.push({
        factor: "vwapTouch",
        dimension: "VWAP_REJECTION",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "CALL",
        reason,
      });
    } else if (momentum.vwapTouchRejection === "BEARISH_REJECTION") {
      const pts = 6;
      const reason = `Toque na VWAP com rejeição vendedora (+${pts})`;
      bearishScore += pts;
      bearishReasons.push(reason);
      scoringContributions.push({
        factor: "vwapTouch",
        dimension: "VWAP_REJECTION",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "PUT",
        reason,
      });
    } else if (momentum.priceVsVwap === "ABOVE" && (momentum.relativeVolume === null || momentum.relativeVolume >= 1.1)) {
      const reason = "Preço sustentado acima da VWAP com fluxo comprador (+4)";
      bullishScore += 4;
      bullishReasons.push(reason);
      scoringContributions.push({
        factor: "vwap",
        dimension: "VWAP_FLOW",
        rawScore: 4,
        weight: 1.0,
        finalScore: 4,
        direction: "CALL",
        reason,
      });
    } else if (momentum.priceVsVwap === "BELOW" && (momentum.relativeVolume === null || momentum.relativeVolume >= 1.1)) {
      const reason = "Preço sustentado abaixo da VWAP com fluxo vendedor (+4)";
      bearishScore += 4;
      bearishReasons.push(reason);
      scoringContributions.push({
        factor: "vwap",
        dimension: "VWAP_FLOW",
        rawScore: 4,
        weight: 1.0,
        finalScore: 4,
        direction: "PUT",
        reason,
      });
    }

    if (momentum.obvTrend === "ACCUMULATING") {
      const pts = 4;
      const reason = `OBV em acumulação compradora (+${pts})`;
      bullishScore += pts;
      bullishReasons.push(reason);
      scoringContributions.push({
        factor: "obvTrend",
        dimension: "OBV_FLOW",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "CALL",
        reason,
      });
    } else if (momentum.obvTrend === "DISTRIBUTING") {
      const pts = 4;
      const reason = `OBV em distribuição vendedora (+${pts})`;
      bearishScore += pts;
      bearishReasons.push(reason);
      scoringContributions.push({
        factor: "obvTrend",
        dimension: "OBV_FLOW",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "PUT",
        reason,
      });
    }

    if (momentum.obvDivergence === "BULLISH") {
      const pts = 5;
      const reason = `Divergência de Acumulação no OBV (+${pts})`;
      bullishScore += pts;
      bullishReasons.push(reason);
      scoringContributions.push({
        factor: "obvDivergence",
        dimension: "OBV_DIVERGENCE",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "CALL",
        reason,
      });
    } else if (momentum.obvDivergence === "BEARISH") {
      const pts = 5;
      const reason = `Divergência de Distribuição no OBV (+${pts})`;
      bearishScore += pts;
      bearishReasons.push(reason);
      scoringContributions.push({
        factor: "obvDivergence",
        dimension: "OBV_DIVERGENCE",
        rawScore: pts,
        weight: 1.0,
        finalScore: pts,
        direction: "PUT",
        reason,
      });
    }
  }

  // Volatilidade (Seções 12, 25 e 29): bônus direcional APENAS no lado dominante (elimina inflação bilateral)
  if (volatilityResult && factors.volatility && volatilityResult.regime === "EXPANSION") {
    const raw = 6;
    const points = Math.round(raw * weights.volatility);
    if (bullishScore > bearishScore) {
      bullishScore += points;
      bullishReasons.push(`Volatilidade em expansão favorável à alta (+${points})`);
      scoringContributions.push({
        factor: "volatility",
        dimension: "VOLATILITY",
        rawScore: raw,
        weight: weights.volatility,
        finalScore: points,
        direction: "CALL",
        reason: `Volatilidade em expansão favorável à alta (+${points})`,
      });
    } else if (bearishScore > bullishScore) {
      bearishScore += points;
      bearishReasons.push(`Volatilidade em expansão favorável à baixa (+${points})`);
      scoringContributions.push({
        factor: "volatility",
        dimension: "VOLATILITY",
        rawScore: raw,
        weight: weights.volatility,
        finalScore: points,
        direction: "PUT",
        reason: `Volatilidade em expansão favorável à baixa (+${points})`,
      });
    }
  }

  // Margem Líquida Anti-Ruído (Edge Ratio): evita que 1 ponto de tick mude o sinal sem matar pullbacks válidos
  const scoreDifferential = Math.abs(bullishScore - bearishScore);
  const minRequiredDifferential = weights.minRequiredDifferential ?? 10; // Diferencial líquido mínimo para definir direção sem travar 4/4.5 pilares

  const direction =
    bullishScore > bearishScore && scoreDifferential >= minRequiredDifferential
      ? "COMPRA"
      : bearishScore > bullishScore && scoreDifferential >= minRequiredDifferential
        ? "VENDA"
        : "NEUTRO";
  const score = Math.max(bullishScore, bearishScore);
  const reasons =
    direction === "COMPRA"
      ? bullishReasons
      : direction === "VENDA"
        ? bearishReasons
        : ["Mercado em equilíbrio de forças / sem margem direcional segura"];
  const totalScore = bullishScore + bearishScore;
  const conflicts: string[] = [];
  // Reversão só conflita quando o sinal está contra a direção do novo BOS de reversão
  if (
    factors.reversal &&
    marketStructureReversal &&
    ((marketStructureBOS === "ALTA" && bearishScore >= bullishScore) ||
      (marketStructureBOS === "BAIXA" && bullishScore >= bearishScore) ||
      marketStructureBOS === "NENHUM")
  ) {
    conflicts.push("Possível reversão contra a direção do setup exige confirmação adicional");
  }
  if (bullishTrend && bearishCandleConfirmed) conflicts.push("Candle vendedor contra a tendência de alta");
  if (bearishTrend && bullishCandleConfirmed) conflicts.push("Candle comprador contra a tendência de baixa");
  if (factors.trend && factors.marketStructure && trendDirection === "ALTA" && marketStructureDirection === "BAIXA") conflicts.push("Estrutura de baixa conflita com a tendência de alta");
  if (factors.trend && factors.marketStructure && trendDirection === "BAIXA" && marketStructureDirection === "ALTA") conflicts.push("Estrutura de alta conflita com a tendência de baixa");
  if (bullishTrendline && bearishTrend) conflicts.push("LTA contrária à tendência macro de baixa");
  if (bearishTrendline && bullishTrend) conflicts.push("LTB contrária à tendência macro de alta");
  if (bullishChartPattern && bearishTrend) conflicts.push("Padrão gráfico de alta contra tendência de baixa");
  if (bearishChartPattern && bullishTrend) conflicts.push("Padrão gráfico de baixa contra tendência de alta");
  if (
    factors.candlePatterns &&
    (!hasFullSeriesContext || !marketRegime?.isTrending) &&
    candlePatterns.some((pattern) => pattern.type === "NEUTRO" && pattern.name === "DOJI")
  ) {
    conflicts.push("Doji aumenta a incerteza");
  }
  if (volatilityResult && factors.volatility && !volatilityResult.isAdequateForTrading) {
    conflicts.push(`Volatilidade inadequada (${volatilityResult.regime}) para operações técnicas`);
  }
  if (multiTimeframeResult && multiTimeframeResult.isCounterTrend) {
    conflicts.push(`Contra-tendência macro detectada no timeframe ${multiTimeframeResult.macroTimeframe}`);
  }
  if (dataQualityReport && !dataQualityReport.isReliable) {
    conflicts.push(`Dados de mercado degradados ou inconsistentes (Health Score: ${dataQualityReport.healthScore}%)`);
  }
  if (bullishScore > 0 && bearishScore > 0 && scoreDifferential < minRequiredDifferential) {
    conflicts.push(`Disputa equilibrada entre touros (${bullishScore}) e ursos (${bearishScore})`);
  }
  // Order Block oposto só bloqueia se estiver efetivamente próximo/à frente do preço (<= 1.5x ATR)
  if (
    factors.institutional !== false &&
    institutionalResult?.activeUnmitigatedOB?.type === "BEARISH_OB" &&
    bullishScore > bearishScore &&
    isZoneNearCurrentPrice(
      institutionalResult.activeUnmitigatedOB.topPrice,
      institutionalResult.activeUnmitigatedOB.bottomPrice,
      1.5
    )
  ) {
    conflicts.push("Preço operando diretamente abaixo de Order Block vendedor ativo [SMC]");
  }
  if (
    factors.institutional !== false &&
    institutionalResult?.activeUnmitigatedOB?.type === "BULLISH_OB" &&
    bearishScore > bullishScore &&
    isZoneNearCurrentPrice(
      institutionalResult.activeUnmitigatedOB.topPrice,
      institutionalResult.activeUnmitigatedOB.bottomPrice,
      1.5
    )
  ) {
    conflicts.push("Preço operando diretamente acima de Order Block comprador ativo [SMC]");
  }
  if (
    factors.institutional !== false &&
    institutionalResult?.latestTwoLeggedPullback?.type === "H2_BULL" &&
    bearishTrend &&
    (typeof observationIndex !== "number" || observationIndex - institutionalResult.latestTwoLeggedPullback.triggerIndex <= 3)
  ) {
    conflicts.push("Gatilho H2 de contra-tendência sem confirmação macro");
  }
  if (
    factors.institutional !== false &&
    institutionalResult?.latestTwoLeggedPullback?.type === "L2_BEAR" &&
    bullishTrend &&
    (typeof observationIndex !== "number" || observationIndex - institutionalResult.latestTwoLeggedPullback.triggerIndex <= 3)
  ) {
    conflicts.push("Gatilho L2 de contra-tendência sem confirmação macro");
  }

  // === GATES QUANTITATIVOS DE ALTA ASSERTIVIDADE (Regime CHOP/ADX, Micro-Caixa, Contra-Impulso, Confirmação de Vela, Anti-Chasing, Headroom S/R) ===
  if (hasFullSeriesContext) {
    if (marketRegime) {
      const normalizedTf = String(timeframe || "").trim().toUpperCase();
      const normalizedAsset = String(asset || "").trim().toUpperCase();
      const isCrypto = normalizedAsset ? isCryptoAsset(normalizedAsset) : false;
      const isStrongTrendRegime =
        marketRegime.regime === "STRONG_TREND_UP" || marketRegime.regime === "STRONG_TREND_DOWN";
      const isModerateTrendRegime =
        marketRegime.regime === "MODERATE_TREND_UP" || marketRegime.regime === "MODERATE_TREND_DOWN";
      const isEmaAlignedWithSignal =
        (direction === "COMPRA" && marketRegime.emaAlignment === "BULLISH") ||
        (direction === "VENDA" && marketRegime.emaAlignment === "BEARISH");

      if (marketRegime.isChoppy) {
        conflicts.push(
          `[REGIME CHOP]: ${marketRegime.summary} — mercado lateral ruidoso bloqueado para evitar falsos rompimentos`
        );
      } else if (marketRegime.choppinessIndex >= 56) {
        conflicts.push(
          `[REGIME CHOP]: Índice de ruído elevado (CHOP ${marketRegime.choppinessIndex.toFixed(1)} ≥ 56) — mercado sujo bloqueado`
        );
      }
      if (marketRegime.isMicroChop) {
        conflicts.push(
          "[CAIXA LATERAL]: Últimas 6 velas alternando cor sem deslocamento líquido — bloqueado para evitar sequência de LOSS"
        );
      }
      const hasStrongReversalCluster =
        institutionalEdge?.liquiditySweep.type !== "NONE" &&
        ((direction === "COMPRA" && (institutionalZones?.callClusterStrength ?? 0) >= 2) ||
          (direction === "VENDA" && (institutionalZones?.putClusterStrength ?? 0) >= 2));
      const minAdxFloor = timeframe === "M1" ? 24 : 22;
      if ((marketRegime.isRanging || marketRegime.adx < minAdxFloor) && !hasStrongReversalCluster) {
        conflicts.push(
          `[CONSOLIDAÇÃO]: ${marketRegime.summary} — força direcional insuficiente (ADX ${marketRegime.adx.toFixed(1)} < ${minAdxFloor})`
        );
      }
      if (marketRegime.adx > 50) {
        conflicts.push(
          `[EXAUSTÃO ADX]: ADX extremo (${marketRegime.adx.toFixed(1)} > 50) indica esticamento tardio — aguarde correção`
        );
      } else if (
        marketRegime.adx >= 38 &&
        (!isStrongTrendRegime || marketRegime.choppinessIndex >= 45 || !isEmaAlignedWithSignal)
      ) {
        conflicts.push(
          `[EXAUSTÃO ADX]: ADX elevado (${marketRegime.adx.toFixed(1)} ≥ 38) sem tendência forte limpa e EMA alinhada`
        );
      }
      if (
        isModerateTrendRegime &&
        (marketRegime.choppinessIndex >= 48 || marketRegime.adx < 22 || marketRegime.adx >= 36)
      ) {
        conflicts.push(
          `[TENDÊNCIA MODERADA FRACA]: CHOP ${marketRegime.choppinessIndex.toFixed(1)} / ADX ${marketRegime.adx.toFixed(1)} fora da zona limpa`
        );
      }
      if (isCrypto) {
        if (marketRegime.choppinessIndex >= 45) {
          conflicts.push(
            `[CRIPTO CHOP]: ${normalizedAsset} exige mercado limpo (CHOP ${marketRegime.choppinessIndex.toFixed(1)} ≥ 45 bloqueado)`
          );
        }
        if (normalizedTf === "M1") {
          if (HIGH_NOISE_CRYPTO_ASSETS.has(normalizedAsset)) {
            conflicts.push(
              `[CRIPTO M1 RUIDOSO]: ${normalizedAsset} em M1 bloqueado por excesso de pavios/ruído — utilize M5/M15`
            );
          } else if (
            !isStrongTrendRegime ||
            marketRegime.choppinessIndex >= 45 ||
            !isEmaAlignedWithSignal ||
            marketRegime.efficiencyRatio < 0.30
          ) {
            conflicts.push(
              `[CRIPTO M1 SNIPER]: ${normalizedAsset} em M1 exige Tendência Forte limpa (CHOP < 45, ER ≥ 0.30 e EMA alinhada)`
            );
          }
        }
      }
      if (direction === "VENDA" && marketRegime.recentCounterImpulse === "BULLISH_IMPULSE") {
        conflicts.push(
          "[CONTRA IMPULSO]: Impulso comprador forte recente (risco de reversão em V contra PUT)"
        );
      } else if (direction === "COMPRA" && marketRegime.recentCounterImpulse === "BEARISH_IMPULSE") {
        conflicts.push(
          "[CONTRA IMPULSO]: Impulso vendedor forte recente (risco de queda contínua contra CALL)"
        );
      }
      // Anti-Perseguição Empírica (validada em velas reais Binance M1/M5):
      // - Em M1, permite 1 vela gatilho na direção e bloqueia perseguição após 2+ velas seguidas.
      // - Em M5+, bloqueia após 3+ velas consecutivas na mesma direção (risco de repique imediato).
      const maxAllowedStreak = timeframe === "M1" ? 1 : 2;
      if (direction === "VENDA" && marketRegime.bearStreak > maxAllowedStreak) {
        conflicts.push(
          `[ANTI-PERSEGUIÇÃO]: ${marketRegime.bearStreak} vela(s) vermelha(s) seguida(s) — aguarde pullback/pausa antes de PUT`
        );
      } else if (direction === "COMPRA" && marketRegime.bullStreak > maxAllowedStreak) {
        conflicts.push(
          `[ANTI-PERSEGUIÇÃO]: ${marketRegime.bullStreak} vela(s) verde(s) seguida(s) — aguarde pullback/pausa antes de CALL`
        );
      }
      // Pullback Controlado: permite entrada na vela de respiro/pullback (alta assertividade), mas bloqueia engolfo forte contra
      if (
        direction === "VENDA" &&
        marketRegime.lastCandleDirection === "BULL" &&
        marketRegime.lastCandleBodyToAtr > 0.9 &&
        marketRegime.lastCandleUpperWickRatio < 0.35
      ) {
        conflicts.push(
          "[ENGOLFO CONTRA]: Vela verde forte (> 0.9×ATR) sem rejeição superior — aguarde perda de força compradora"
        );
      } else if (
        direction === "COMPRA" &&
        marketRegime.lastCandleDirection === "BEAR" &&
        marketRegime.lastCandleBodyToAtr > 0.9 &&
        marketRegime.lastCandleLowerWickRatio < 0.35
      ) {
        conflicts.push(
          "[ENGOLFO CONTRA]: Vela vermelha forte (> 0.9×ATR) sem rejeição inferior — aguarde perda de força vendedora"
        );
      }
    }

    if (momentum) {
      if (direction === "COMPRA" && momentum.isOverextendedUp) {
        conflicts.push(
          `[ANTI-CHASING]: Preço esticado +${momentum.distanceFromEma21Atr}× ATR acima da EMA21 (RSI ${momentum.rsi.toFixed(0)}) — risco alto de correção`
        );
      } else if (direction === "VENDA" && momentum.isOverextendedDown) {
        conflicts.push(
          `[ANTI-CHASING]: Preço esticado ${momentum.distanceFromEma21Atr}× ATR abaixo da EMA21 (RSI ${momentum.rsi.toFixed(0)}) — risco alto de repique`
        );
      }

      if (direction === "COMPRA" && momentum.divergence === "REGULAR_BEARISH") {
        conflicts.push("Divergência Regular de Baixa no RSI alerta exaustão compradora");
      } else if (direction === "VENDA" && momentum.divergence === "REGULAR_BULLISH") {
        conflicts.push("Divergência Regular de Alta no RSI alerta exaustão vendedora");
      }

      if (direction === "COMPRA" && (momentum.triggerCandle.hasHeavyUpperRejection || momentum.triggerCandle.isClimaxBar)) {
        conflicts.push(
          momentum.triggerCandle.isClimaxBar
            ? `[CLÍMAX]: Vela gatilho excessiva (${momentum.triggerCandle.rangeToAtr}× ATR) com alto risco de exaustão`
            : `[REJEIÇÃO]: Pavio superior forte (${Math.round(momentum.triggerCandle.upperWickRatio * 100)}%) rejeitando a compra`
        );
      } else if (direction === "VENDA" && (momentum.triggerCandle.hasHeavyLowerRejection || momentum.triggerCandle.isClimaxBar)) {
        conflicts.push(
          momentum.triggerCandle.isClimaxBar
            ? `[CLÍMAX]: Vela gatilho excessiva (${momentum.triggerCandle.rangeToAtr}× ATR) com alto risco de exaustão`
            : `[REJEIÇÃO]: Pavio inferior forte (${Math.round(momentum.triggerCandle.lowerWickRatio * 100)}%) rejeitando a venda`
        );
      }
    }

    if (headroom) {
      if (direction === "COMPRA" && headroom.resistanceAtr !== null && headroom.resistanceAtr < 0.55) {
        conflicts.push(
          `[OBSTÁCULO S/R]: Resistência imediata a apenas ${headroom.resistanceAtr.toFixed(2)}× ATR acima — sem espaço técnico para CALL`
        );
      } else if (direction === "VENDA" && headroom.supportAtr !== null && headroom.supportAtr < 0.55) {
        conflicts.push(
          `[OBSTÁCULO S/R]: Suporte imediato a apenas ${headroom.supportAtr.toFixed(2)}× ATR abaixo — sem espaço técnico para PUT`
        );
      }
    }

    if (institutionalZones) {
      if (direction === "COMPRA" && institutionalZones.callWallObstacle) {
        conflicts.push(`[PAREDE INSTITUCIONAL]: ${institutionalZones.callWallObstacle}`);
      } else if (direction === "VENDA" && institutionalZones.putWallObstacle) {
        conflicts.push(`[PAREDE INSTITUCIONAL]: ${institutionalZones.putWallObstacle}`);
      }
      if (institutionalZones.triggerCandleQuality === "OVEREXTENDED") {
        conflicts.push("[VELA ESTICADA]: Corpo excessivo sem pavio de respiro — aguarde retração");
      }
    }

    if (institutionalEdge) {
      if (institutionalEdge.bollinger.isSqueeze && (!marketRegime || marketRegime.adx < 20)) {
        conflicts.push(
          "[BOLLINGER SQUEEZE]: Mercado em compressão lateral dentro de Keltner (ADX fraco) — aguarde rompimento real"
        );
      }
      if (direction === "COMPRA" && institutionalEdge.sessionLevels.callBlockedByHigh) {
        conflicts.push("[MÁXIMA DE SESSÃO]: Preço colado na máxima do período (< 0.5×ATR) — risco alto de rejeição em CALL");
      } else if (direction === "VENDA" && institutionalEdge.sessionLevels.putBlockedByLow) {
        conflicts.push("[MÍNIMA DE SESSÃO]: Preço colado na mínima do período (< 0.5×ATR) — risco alto de repique em PUT");
      }
    }
  }

  const rawDiffConfidence = totalScore
    ? Math.max(0, Math.min(100, Math.round((scoreDifferential / totalScore) * 100) - conflicts.length * 10))
    : 0;
  const callConfidence = totalScore
    ? Math.max(0, Math.min(100, Math.round((bullishScore / totalScore) * 100) - conflicts.length * 10))
    : 0;
  const putConfidence = totalScore
    ? Math.max(0, Math.min(100, Math.round((bearishScore / totalScore) * 100) - conflicts.length * 10))
    : 0;
  const confidence =
    direction === "COMPRA"
      ? callConfidence
      : direction === "VENDA"
      ? putConfidence
      : rawDiffConfidence;

  if (hasFullSeriesContext && marketRegime) {
    const gateConfidence =
      masterConsensusResult && masterConsensusResult.winProbability >= 0.65
        ? Math.max(confidence, Math.round(masterConsensusResult.winProbability * 100))
        : confidence;
    const isStrongTrendRegime =
      marketRegime.regime === "STRONG_TREND_UP" || marketRegime.regime === "STRONG_TREND_DOWN";
    const isModerateTrendRegime =
      marketRegime.regime === "MODERATE_TREND_UP" || marketRegime.regime === "MODERATE_TREND_DOWN";
    if (marketRegime.adx >= 38 && marketRegime.adx <= 50 && (!isStrongTrendRegime || gateConfidence < 80)) {
      conflicts.push(
        `[EXAUSTÃO ADX]: ADX ${marketRegime.adx.toFixed(1)} exige confiança mínima de 80% (${gateConfidence}%)`
      );
    }
    if (isModerateTrendRegime && gateConfidence < 76) {
      conflicts.push(
        `[TENDÊNCIA MODERADA]: Confiança ${gateConfidence}% abaixo do mínimo quantitativo (76%)`
      );
    }
  }

  // Em série real de mercado (gráfico ao vivo, backtest, screener e cron),
  // aplica piso Sniper mínimo para impedir sinais fracos/acumulados mesmo na estratégia padrão.
  const effectiveMinScore = hasFullSeriesContext
    ? Math.max(activeStrategy.minScore, 74)
    : activeStrategy.minScore;
  const effectiveMinConfidence = hasFullSeriesContext
    ? Math.max(activeStrategy.minConfidence, 64)
    : activeStrategy.minConfidence;
  const effectiveMinConfirmations = hasFullSeriesContext
    ? Math.max(activeStrategy.minConfirmations, 3)
    : activeStrategy.minConfirmations;

  const bullishCandidate =
    direction === "COMPRA" &&
    (!factors.marketStructure || bullishStructure) &&
    confluenceDirection === "COMPRA" &&
    confluenceFactors >= 2 &&
    bullishIndependentCount >= effectiveMinConfirmations;
  const bearishCandidate =
    direction === "VENDA" &&
    (!factors.marketStructure || bearishStructure) &&
    confluenceDirection === "VENDA" &&
    confluenceFactors >= 2 &&
    bearishIndependentCount >= effectiveMinConfirmations;
  const candidate = (bullishCandidate || bearishCandidate) && (!factors.trend || trendDirection !== "LATERAL");
  const independentCount =
    direction === "COMPRA" ? bullishIndependentCount : bearishIndependentCount;

  const diagnosticSide = (
    side: "call" | "put",
    sideScore: number,
    sideConfidence: number,
    sideTrend: boolean,
    sideStructure: boolean,
    sideConfluence: boolean,
    sideConfirmations: number,
    sideCandidate: boolean
  ): SignalDiagnosticSide => {
    const minReqScore = effectiveMinScore;
    const minReqConfirmations = effectiveMinConfirmations;
    const minReqConfidence = effectiveMinConfidence;

    const blockedReasons: string[] = [];
    if (!sideTrend && factors.trend) blockedReasons.push("tendência incompatível");
    if (!sideStructure && factors.marketStructure) blockedReasons.push("estrutura incompatível");
    if (!sideConfluence) blockedReasons.push("ausência de confluência direcional");
    if (sideScore < minReqScore) blockedReasons.push(`score insuficiente (< ${minReqScore})`);
    if (sideConfirmations < minReqConfirmations) blockedReasons.push(`confirmações insuficientes (< ${minReqConfirmations})`);
    if (sideConfidence < minReqConfidence) blockedReasons.push(`confiança insuficiente (< ${minReqConfidence}%)`);
    if (conflicts.length > 0) blockedReasons.push("conflito direcional");
    if (trendDirection === "LATERAL" && factors.trend) blockedReasons.push("mercado lateral");
    return {
      trendCompatible: sideTrend,
      structureCompatible: sideStructure,
      confluenceCompatible: sideConfluence,
      scoreSufficient: sideScore >= minReqScore,
      confirmationsSufficient: sideConfirmations >= minReqConfirmations,
      confidenceSufficient: sideConfidence >= minReqConfidence,
      candidate: sideCandidate,
      directionCompatible: side === "call" ? direction === "COMPRA" : direction === "VENDA",
      confluenceFactorsSufficient: confluenceFactors >= 2,
      nonLateral: !factors.trend || trendDirection !== "LATERAL",
      conflictFree: conflicts.length === 0,
      returnedSignal: false,
      blockedReasons: [...new Set(blockedReasons)],
    };
  };
  const callDiagnostic = diagnosticSide("call", bullishScore, callConfidence, bullishTrend, bullishStructure, confluenceDirection === "COMPRA", bullishIndependentCount, bullishCandidate);
  const putDiagnostic = diagnosticSide("put", bearishScore, putConfidence, bearishTrend, bearishStructure, confluenceDirection === "VENDA", bearishIndependentCount, bearishCandidate);

  // Gates Rigorosos de Qualidade da Estratégia:
  const meetsStrategyGates =
    candidate &&
    score >= effectiveMinScore &&
    confidence >= effectiveMinConfidence &&
    independentCount >= effectiveMinConfirmations &&
    conflicts.length === 0;

  const classification: SignalClassification =
    meetsStrategyGates &&
    score >= 75 &&
    confidence >= 60 &&
    independentCount >= Math.max(2, effectiveMinConfirmations) &&
    confluenceFactors >= 3
      ? "FORTE"
      : meetsStrategyGates
      ? "MODERADO"
      : "AGUARDAR";

  const baseSignal: "CALL" | "PUT" | "AGUARDAR" =
    meetsStrategyGates
      ? direction === "COMPRA"
        ? "CALL"
        : direction === "VENDA"
        ? "PUT"
        : "AGUARDAR"
      : "AGUARDAR";

  // Integração com o Master Consensus Filter (Filtro Mestre de Alta Assertividade >= 80%)
  // Respeita estritamente a estratégia selecionada e utiliza o Filtro Mestre como Veto Anti-Ruído e Booster de Confluência
  let finalClassification = classification;
  let finalSignal = baseSignal;

  if (masterConsensusResult) {
    // Só aplica veto do Filtro Mestre se ele disser respeito à mesma direção do baseSignal (ou se não houver baseSignal):
    // Ex.: um veto de CALL ("preço abaixo das EMA 9/21") NÃO deve cancelar um sinal de PUT a favor da tendência!
    const vetoReasonText = masterConsensusResult.vetoDetails?.reason ?? "";
    const vetoTargetsCallOnly =
      vetoReasonText.includes("Sinal de CALL anulado") ||
      vetoReasonText.includes("banda inferior de Bollinger com vela de força vendedora");
    const vetoTargetsPutOnly =
      vetoReasonText.includes("Sinal de PUT anulado") ||
      vetoReasonText.includes("banda superior de Bollinger com vela de força compradora");
    const isDonForexAdmiralDivergence = vetoReasonText.includes("Divergência direta entre DonForex");
    const vetoAppliesToBaseSignal =
      Boolean(masterConsensusResult.vetoDetails) &&
      !isDonForexAdmiralDivergence &&
      !(baseSignal === "PUT" && vetoTargetsCallOnly) &&
      !(baseSignal === "CALL" && vetoTargetsPutOnly);

    if (vetoAppliesToBaseSignal && masterConsensusResult.vetoDetails) {
      // VETO ABSOLUTO: divergência técnica grave detectada pelo Filtro Mestre (ex: operar contra EMA9/21 ou rompimento de Bollinger)
      finalSignal = "AGUARDAR";
      finalClassification = "AGUARDAR";
      conflicts.push(`[FILTRO MESTRE VETO]: ${masterConsensusResult.vetoDetails.reason}`);
      masterConsensusResult.consensusReasons.forEach((r) => {
        if (!reasons.includes(r)) reasons.push(r);
      });
    } else if (baseSignal !== "AGUARDAR") {
      // A estratégia ativa já passou por todos os gates Sniper (ADX, Anti-Chop, Anti-Perseguição, Obstáculo S/R, Score e Confiança):
      // 1. Bloqueia apenas se o Filtro Mestre apontar direção OPOSTA com convicção
      if (masterConsensusResult.direction !== "NEUTRO" && masterConsensusResult.direction !== baseSignal) {
        finalSignal = "AGUARDAR";
        finalClassification = "AGUARDAR";
        conflicts.push(`Divergência Direcional: Estratégia sugere ${baseSignal}, mas Filtro Mestre aponta ${masterConsensusResult.direction}`);
      } else if (masterConsensusResult.allowed) {
        // Confluência Mestre Máxima: P(Win) >= 80% e convergência triádica completa
        finalClassification = "FORTE";
        reasons.unshift(
          `★ [FILTRO MESTRE VALIDADO]: Assertividade P(Win) ${(masterConsensusResult.winProbability * 100).toFixed(1)}% | ${masterConsensusResult.triadicIntersection.toolCount} ferramentas em Convergência Triádica`
        );
        reasons.push(
          `Expiração recomendada: ${masterConsensusResult.expiration.label} (${masterConsensusResult.expiration.reasoning})`
        );
      } else if (
        masterConsensusResult.winProbability >= 0.65 &&
        masterConsensusResult.triadicIntersection.toolCount >= 2
      ) {
        // Aprovado com confluência sólida (P(Win) >= 65% e >= 2 ferramentas)
        finalClassification = score >= 85 && confidence >= 72 ? "FORTE" : "MODERADO";
        reasons.unshift(
          `[CONSENSO VALIDADO]: P(Win) ${(masterConsensusResult.winProbability * 100).toFixed(1)}% com ${masterConsensusResult.triadicIntersection.toolCount} ferramentas convergentes.`
        );
      } else {
        // Aprovado pelos gates Sniper completos (sem divergência no Filtro Mestre)
        finalClassification = score >= 85 && confidence >= 72 ? "FORTE" : "MODERADO";
        reasons.unshift(
          `[SNIPER VALIDADO]: Tendência + Estrutura + Regime limpo sem conflitos (${independentCount} confirmações independentes).`
        );
      }
    }
  }

  callDiagnostic.returnedSignal = finalSignal === "CALL";
  putDiagnostic.returnedSignal = finalSignal === "PUT";

  if (finalSignal === "AGUARDAR" && direction !== "NEUTRO") {
    reasons.push(
      `Filtro Mestre Anti-Ruído ativo: sinal aguardando confluência triádica perfeita e P(Win) >= 80%`
    );
  }

  // Harmonização rigorosa: A direção do sinal reflete com 100% de coerência a decisão operacional
  const effectiveDirection: "COMPRA" | "VENDA" | "NEUTRO" =
    finalSignal === "CALL"
      ? "COMPRA"
      : finalSignal === "PUT"
      ? "VENDA"
      : "NEUTRO";

  const marketBias =
    candleReading?.marketBias ??
    (trendDirection === "ALTA" ? "ALTA" : trendDirection === "BAIXA" ? "BAIXA" : "LATERAL");

  const tfMinutes =
    timeframe === "M1"
      ? 1
      : timeframe === "M5"
      ? 5
      : timeframe === "M15"
      ? 15
      : timeframe === "M30"
      ? 30
      : timeframe === "H1"
      ? 60
      : 1;

  const validityCandles =
    candleReading?.validityCandles ?? (finalSignal !== "AGUARDAR" ? 2 : 1);
  const validityMinutes =
    candleReading?.validityMinutes ?? validityCandles * tfMinutes;
  const validityText =
    candleReading?.validityText ??
    (finalSignal !== "AGUARDAR"
      ? `Válido para as próximas ${validityCandles} velas (${validityMinutes} min)`
      : `Aguardando fechamento da vela atual (${timeframe})`);

  const recommendedActionText =
    candleReading?.recommendedActionText ??
    (finalSignal === "CALL"
      ? `Entrada em COMPRA (CALL) na abertura da próxima vela • Expiração: ${validityMinutes} min`
      : finalSignal === "PUT"
      ? `Entrada em VENDA (PUT) na abertura da próxima vela • Expiração: ${validityMinutes} min`
      : marketBias === "BAIXA"
      ? "Aguardar pullback na média ou teste de resistência para entrada em PUT"
      : marketBias === "ALTA"
      ? "Aguardar retração no suporte para entrada em CALL"
      : "Aguardar definição de rompimento de consolidação");

  const clamp100 = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
  const masterAlignedWithSignal =
    Boolean(masterConsensusResult) &&
    (finalSignal === "CALL" || finalSignal === "PUT") &&
    masterConsensusResult!.direction === finalSignal;
  const finalConfidence = clamp100(
    masterAlignedWithSignal && masterConsensusResult!.winProbability >= 0.65
      ? Math.max(confidence, Math.round(masterConsensusResult!.winProbability * 100))
      : confidence
  );
  const finalScore = clamp100(
    masterAlignedWithSignal && masterConsensusResult!.allowed
      ? Math.max(score, Math.round(masterConsensusResult!.winProbability * 100))
      : score
  );

  // Camada 3: Placar Unificado de 4 Pilares (Direção, Localização +0.5 overlap, Momentum, Fluxo)
  const pillarSide: "CALL" | "PUT" =
    finalSignal === "CALL"
      ? "CALL"
      : finalSignal === "PUT"
        ? "PUT"
        : bullishScore >= bearishScore
          ? "CALL"
          : "PUT";
  const isBullPillar = pillarSide === "CALL";

  const dirEmaAligned = isBullPillar
    ? trendDirection === "ALTA" ||
      marketRegime?.emaAlignment === "BULLISH" ||
      marketRegime?.ema200Trend === "ABOVE"
    : trendDirection === "BAIXA" ||
      marketRegime?.emaAlignment === "BEARISH" ||
      marketRegime?.ema200Trend === "BELOW";
  const dirVwapAligned = isBullPillar
    ? momentum?.priceVsVwap === "ABOVE"
    : momentum?.priceVsVwap === "BELOW";
  const pillarDirection = dirEmaAligned || dirVwapAligned ? 1 : 0;

  const pillarZoneHits = isBullPillar
    ? institutionalZones?.callZoneHits ?? []
    : institutionalZones?.putZoneHits ?? [];
  const hasPocOrValueArea = pillarZoneHits.some((h) => /POC|VAH|VAL/i.test(h));
  const hasFiboZone = pillarZoneHits.some((h) => /Fibo|Fib/i.test(h));
  const hasStructuralLevel =
    pillarZoneHits.some((h) => /DonForex|SRZ|Admiral|Girassol/i.test(h)) ||
    (isBullPillar
      ? Boolean(
          institutionalEdge?.sessionLevels.callDefense ||
            institutionalEdge?.pivotPoints?.callDefense
        )
      : Boolean(
          institutionalEdge?.sessionLevels.putDefense ||
            institutionalEdge?.pivotPoints?.putDefense
        ));
  const hasBollingerRange =
    adxContextMode !== "TREND" &&
    (isBullPillar
      ? institutionalEdge?.bollinger.signal === "LOWER_BAND_REJECTION"
      : institutionalEdge?.bollinger.signal === "UPPER_BAND_REJECTION");
  const hasVwapTouch = isBullPillar
    ? momentum?.vwapTouchRejection === "BULLISH_REJECTION"
    : momentum?.vwapTouchRejection === "BEARISH_REJECTION";
  const locationCount = [
    hasPocOrValueArea,
    hasFiboZone,
    hasStructuralLevel,
    hasBollingerRange,
    hasVwapTouch,
  ].filter(Boolean).length;
  const pillarLocation = locationCount >= 2 ? 1.5 : locationCount === 1 ? 1 : 0;

  const hasMomentumPillar = Boolean(
    (momentum &&
      (isBullPillar
        ? (momentum.macdMomentum === "BULLISH" && momentum.rsi >= 50) ||
          momentum.rsi50Pullback === "BULLISH_RESUME" ||
          (adxContextMode === "RANGE" && momentum.rsi <= 35) ||
          momentum.divergence === "REGULAR_BULLISH" ||
          momentum.divergence === "HIDDEN_BULLISH" ||
          momentum.macdDivergence === "REGULAR_BULLISH"
        : (momentum.macdMomentum === "BEARISH" && momentum.rsi <= 50) ||
          momentum.rsi50Pullback === "BEARISH_RESUME" ||
          (adxContextMode === "RANGE" && momentum.rsi >= 65) ||
          momentum.divergence === "REGULAR_BEARISH" ||
          momentum.divergence === "HIDDEN_BEARISH" ||
          momentum.macdDivergence === "REGULAR_BEARISH")) ||
      (isBullPillar
        ? institutionalEdge?.bollinger.squeezeBreakout === "BULLISH_BREAKOUT"
        : institutionalEdge?.bollinger.squeezeBreakout === "BEARISH_BREAKOUT")
  );
  const pillarMomentum = hasMomentumPillar ? 1 : 0;

  const hasFlowPillar = Boolean(
    (isBullPillar
      ? institutionalEdge?.volumeAbsorption.type === "BULLISH_ABSORPTION"
      : institutionalEdge?.volumeAbsorption.type === "BEARISH_ABSORPTION") ||
      (momentum &&
        (isBullPillar
          ? momentum.obvTrend === "ACCUMULATING" || momentum.obvDivergence === "BULLISH"
          : momentum.obvTrend === "DISTRIBUTING" || momentum.obvDivergence === "BEARISH")) ||
      (momentum?.relativeVolume !== null &&
        momentum?.relativeVolume !== undefined &&
        momentum.relativeVolume >= 1.25)
  );
  const pillarFlow = hasFlowPillar ? 1 : 0;

  const pillarTotal = Number(
    (pillarDirection + pillarLocation + pillarMomentum + pillarFlow).toFixed(1)
  );
  const uniqueSilenced = Array.from(new Set(silencedIndicators));
  const adxLabel = marketRegime ? marketRegime.adx.toFixed(1) : "N/A";
  const resSpaceStr =
    headroom?.resistanceAtr !== null && headroom?.resistanceAtr !== undefined
      ? `+${headroom.resistanceAtr.toFixed(2)}×ATR`
      : "Livre";
  const supSpaceStr =
    headroom?.supportAtr !== null && headroom?.supportAtr !== undefined
      ? `-${headroom.supportAtr.toFixed(2)}×ATR`
      : "Livre";
  const headroomSummary = `Espaço Livre -> Resistência: ${resSpaceStr} | Suporte: ${supSpaceStr}`;
  const fourPillars = {
    contextMode: adxContextMode,
    direction: pillarDirection,
    location: pillarLocation,
    momentum: pillarMomentum,
    flow: pillarFlow,
    total: pillarTotal,
    silencedIndicators: uniqueSilenced,
    headroomSummary,
    summary:
      `Modo ${adxContextMode} (ADX ${adxLabel}) · Placar ${pillarTotal}/4.5 ` +
      `[Dir ${pillarDirection}/1 | Loc ${pillarLocation}/1.5 | Mom ${pillarMomentum}/1 | Fluxo ${pillarFlow}/1]` +
      (uniqueSilenced.length > 0 ? ` · Silenciados: ${uniqueSilenced.join("; ")}` : ""),
  };

  return {
    signal: finalSignal,
    classification: finalClassification,
    confidence: finalConfidence,
    score: finalScore,
    direction: effectiveDirection,
    reasons,
    callFactors: bullishReasons,
    putFactors: bearishReasons,
    conflicts,
    confirmations: independentCount,
    callScore: clamp100(bullishScore),
    putScore: clamp100(bearishScore),
    callConfidence: clamp100(callConfidence),
    putConfidence: clamp100(putConfidence),
    evidenceRegistry,
    evidences: evidenceRegistry?.evidences,
    strategyConfig: activeStrategy,
    scoringContributions,
    masterConsensus: masterConsensusResult,
    marketBias,
    validityCandles,
    validityMinutes,
    validityText,
    recommendedActionText,
    entryPrice: candleReading?.entryPrice,
    targetPrice: candleReading?.targetPrice,
    invalidationPrice: candleReading?.invalidationPrice,
    candleReading,
    fourPillars,
    diagnostics: {
      call: callDiagnostic,
      put: putDiagnostic,
      pointsEvaluated: 1,
      trend: trendDirection,
      structure: marketStructureDirection,
      direction: effectiveDirection,
      confluenceFactors,
      hasBullishCandle: bullishCandleConfirmed,
      hasBearishCandle: bearishCandleConfirmed,
      confluence: confluenceDirection,
      hasConflict: conflicts.length > 0,
      conflictReasons: conflicts,
      evidenceCount: evidenceRegistry?.evidences.length ?? 0,
      evidenceIds: evidenceRegistry?.evidences.map((e) => e.id) ?? [],
      evidenceRegistry,
      strategyId: activeStrategy.id,
      strategyName: activeStrategy.name,
      activeFactors: getActiveFactorNames(activeStrategy.factors),
      disabledFactors: getDisabledFactorNames(activeStrategy.factors),
      gatesPassed: meetsStrategyGates,
      independentDimensions: getIndependentDimensionNames(direction === "COMPRA" ? "BULLISH" : "BEARISH"),
      scoringContributions,
      weightsUsed: weights,
    },
  };
}
