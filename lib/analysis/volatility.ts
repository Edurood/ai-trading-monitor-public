/**
 * Motor de Análise de Volatilidade de Mercado
 * Em total conformidade com as Seções 12, 25 e 29 do Contrato Mestre:
 * - Medição objetiva de volatilidade via ATR (Average True Range) e Amplitude Relativa.
 * - Identificação de regimes: SQUEEZE (compressão), NORMAL, EXPANSION e CHAOTIC.
 * - Emissão de Evidence formal de tipo "VOLATILITY" no EvidenceRegistry.
 * - Respeita estritamente a causalidade temporal (sem lookahead bias).
 * - Suporte ao Gate de Volatilidade do SignalEngine.
 */

import { Candle } from "@/components/AnalysisPipeline";
import { Evidence } from "./evidence";

export type VolatilityRegime = "SQUEEZE" | "NORMAL" | "EXPANSION" | "CHAOTIC";

export interface VolatilityAnalysisResult {
  atr: number;
  atrPercent: number;
  relativeVolatility: number; // proporção em relação à média histórica (1.0 = neutro)
  regime: VolatilityRegime;
  isAdequateForTrading: boolean;
  score: number; // 0 a 100
  evidences: Evidence[];
}

/**
 * Calcula o True Range de um candle em relação ao fechamento anterior
 */
function calculateTrueRange(current: Candle, previous?: Candle): number {
  const high = Number(current.high);
  const low = Number(current.low);
  if (!previous) {
    return Math.max(0, high - low);
  }
  const prevClose = Number(previous.close);
  return Math.max(
    high - low,
    Math.abs(high - prevClose),
    Math.abs(low - prevClose)
  );
}

/**
 * Analisa a volatilidade do mercado em um snapshot temporal até `maxIndex`
 */
export function analyzeVolatility(
  candles: Candle[],
  period = 14,
  snapshotIndex?: number
): VolatilityAnalysisResult {
  const total = candles.length;
  const endIndex = snapshotIndex !== undefined ? Math.min(snapshotIndex, total - 1) : total - 1;

  if (endIndex < 2) {
    return {
      atr: 0,
      atrPercent: 0,
      relativeVolatility: 1,
      regime: "NORMAL",
      isAdequateForTrading: true,
      score: 50,
      evidences: [],
    };
  }

  // 1. Calcula vetor de True Range respeitando estritamente até endIndex
  const trValues: number[] = [];
  for (let i = 0; i <= endIndex; i++) {
    const tr = calculateTrueRange(candles[i], i > 0 ? candles[i - 1] : undefined);
    trValues.push(tr);
  }

  // 2. Calcula ATR recente (média móvel simples do TR nos últimos N candles)
  const actualPeriod = Math.min(period, trValues.length);
  const recentSlice = trValues.slice(-actualPeriod);
  const sumRecent = recentSlice.reduce((acc, val) => acc + val, 0);
  const atr = actualPeriod > 0 ? sumRecent / actualPeriod : 0;

  // 3. Calcula ATR histórico de referência excluindo a janela recente (evita o próprio pico se diluir)
  const histEnd = trValues.length > actualPeriod + 10 ? trValues.length - actualPeriod : trValues.length;
  const baselineSlice = trValues.slice(Math.max(0, histEnd - 50), histEnd);
  const sumBaseline = baselineSlice.reduce((acc, val) => acc + val, 0);
  const baselineAtr = baselineSlice.length > 0 ? sumBaseline / baselineSlice.length : atr;

  const rawClose = Number(candles[endIndex].close);
  const currentPrice = Number.isFinite(rawClose) && rawClose > 0 ? rawClose : 1;
  const atrPercent = Number.isFinite(atr) ? (atr / currentPrice) * 100 : 0;
  const relativeVolatility =
    Number.isFinite(atr) && Number.isFinite(baselineAtr) && baselineAtr > 0
      ? atr / baselineAtr
      : 1.0;

  // 4. Classificação de Regime
  let regime: VolatilityRegime = "NORMAL";
  let isAdequateForTrading = true;
  let score = 70;

  if (relativeVolatility < 0.45) {
    // Mercado extremamente comprimido / parado (baixo volume ou sem liquidez)
    regime = "SQUEEZE";
    isAdequateForTrading = false; // perigoso para opções com expiração curta por falta de deslocamento
    score = 30;
  } else if (relativeVolatility > 2.6) {
    // Mercado caótico (anomalia, notícias de altíssimo impacto ou gap violento)
    regime = "CHAOTIC";
    isAdequateForTrading = false;
    score = 25;
  } else if (relativeVolatility >= 1.25) {
    // Expansão saudável de amplitude (bom para rompimento e continuidade de tendência)
    regime = "EXPANSION";
    isAdequateForTrading = true;
    score = 85;
  } else {
    // Volatilidade padrão / saudável
    regime = "NORMAL";
    isAdequateForTrading = true;
    score = 75;
  }

  // 5. Emissão de Evidence formal
  const lastCandle = candles[endIndex];
  const evidenceId = `ev-volatility-${lastCandle.datetime}-${endIndex}`;

  const evidence: Evidence = {
    id: evidenceId,
    type: "VOLATILITY",
    direction: "NEUTRAL",
    strength: score,
    confidence: isAdequateForTrading ? 0.85 : 0.4,
    source: "trend_detector",
    occurrenceIndex: endIndex,
    confirmationIndex: endIndex,
    analysisRange: {
      startIndex: Math.max(0, endIndex - actualPeriod + 1),
      endIndex,
    },
    observableAt: lastCandle.datetime,
    isConfirmed: true,
    priceLevel: atr,
    independent: true,
    metadata: {
      atr,
      atrPercent,
      relativeVolatility,
      regime,
      isAdequateForTrading,
      period: actualPeriod,
    },
  };

  return {
    atr,
    atrPercent,
    relativeVolatility,
    regime,
    isAdequateForTrading,
    score,
    evidences: [evidence],
  };
}
