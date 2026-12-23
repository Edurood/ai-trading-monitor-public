/**
 * Motor de Análise Multi-Timeframe (MTF)
 * Em total conformidade com as Seções 47 e 72.6 do Contrato Mestre:
 * - Contratos de dados formais para alinhamento temporal entre timeframes (ex: H1, M15, M5, M1).
 * - Agregação temporal estritamente causal (sem lookahead bias).
 * - Identificação de alinhamento com a macro-tendência e detecção de risco de contra-tendência.
 * - Emissão de Evidence formal e suporte a gates de proteção multi-timeframe.
 */

import { Candle, sortCandles } from "@/components/AnalysisPipeline";
import { analyzeTrend, TrendDirection } from "@/components/TrendAnalysis";
import { analyzeMarketStructure } from "@/components/MarketStructure";
import { Evidence } from "./evidence";
import { parseCandleEpoch, getTimeframeMinutes } from "./dataQuality";

export type MultiTimeframeAlignment = "ALIGNED" | "CONFLICTING" | "NEUTRAL";

export interface MacroTimeframeState {
  timeframe: string;
  trendDirection: TrendDirection;
  trendStrength: number;
  marketStructureDirection: TrendDirection;
  marketStructureBOS: "ALTA" | "BAIXA" | "NENHUM";
}

export interface MultiTimeframeAnalysisResult {
  currentTimeframe: string;
  macroTimeframe: string;
  alignment: MultiTimeframeAlignment;
  isCounterTrend: boolean;
  scoreBonus: number; // positivo se confluente, negativo se contra a macro
  macroState: MacroTimeframeState;
  reasons: string[];
  evidences: Evidence[];
}

/**
 * Agrega candles de menor tempo gráfico (ex: M1) para um tempo gráfico maior (ex: M5 ou M15)
 * de forma matematicamente rigorosa e cronológica, sem lookahead bias.
 */
export function aggregateCandlesToTimeframe(
  baseCandles: Candle[],
  targetTimeframeMinutes: number
): Candle[] {
  if (baseCandles.length === 0) return [];
  const ordered = sortCandles(baseCandles);
  const blockMs = targetTimeframeMinutes * 60 * 1000;
  const aggregated: Candle[] = [];

  let currentBlockStart = 0;
  let blockCandles: Candle[] = [];

  for (const c of ordered) {
    const epoch = parseCandleEpoch(c.datetime);
    if (epoch === 0) continue;

    // Início do intervalo de bloco alinhado à época
    const blockIndex = Math.floor(epoch / blockMs) * blockMs;

    if (blockCandles.length === 0) {
      currentBlockStart = blockIndex;
      blockCandles.push(c);
    } else if (blockIndex === currentBlockStart) {
      blockCandles.push(c);
    } else {
      // Fecha o bloco anterior e sintetiza a vela
      aggregated.push(synthesizeCandle(blockCandles, currentBlockStart));
      currentBlockStart = blockIndex;
      blockCandles = [c];
    }
  }

  if (blockCandles.length > 0) {
    aggregated.push(synthesizeCandle(blockCandles, currentBlockStart));
  }

  return aggregated;
}

function synthesizeCandle(candles: Candle[], blockEpoch: number): Candle {
  const open = candles[0].open;
  const close = candles[candles.length - 1].close;
  let maxHigh = Number(candles[0].high);
  let minLow = Number(candles[0].low);

  for (const c of candles) {
    const h = Number(c.high);
    const l = Number(c.low);
    if (h > maxHigh) maxHigh = h;
    if (l < minLow) minLow = l;
  }

  return {
    datetime: new Date(blockEpoch).toISOString(),
    open,
    high: String(maxHigh),
    low: String(minLow),
    close,
  };
}

/**
 * Determina o timeframe macro recomendado a partir do timeframe operacional atual
 */
export function getRecommendedMacroTimeframe(currentTimeframe: string): string {
  const upper = currentTimeframe.toUpperCase().trim();
  switch (upper) {
    case "M1":
      return "M5";
    case "M5":
      return "M15";
    case "M15":
      return "H1";
    case "M30":
      return "H1";
    case "H1":
      return "H4";
    case "H4":
      return "D1";
    default:
      return "H1";
  }
}

/**
 * Analisa a harmonia e confluência entre o timeframe operacional e o contexto macro
 */
export function analyzeMultiTimeframe(
  currentCandles: Candle[],
  currentTimeframe: string,
  macroCandles?: Candle[],
  customMacroTimeframe?: string
): MultiTimeframeAnalysisResult {
  const macroTimeframe = customMacroTimeframe || getRecommendedMacroTimeframe(currentTimeframe);
  const targetMacroMinutes = getTimeframeMinutes(macroTimeframe);

  // Se candles macro não forem fornecidos, sintetiza a partir do histórico operacional se houver candles suficientes
  let activeMacroCandles: Candle[] = [];
  if (macroCandles && macroCandles.length >= 5) {
    activeMacroCandles = sortCandles(macroCandles);
  } else if (currentCandles.length >= 20) {
    activeMacroCandles = aggregateCandlesToTimeframe(currentCandles, targetMacroMinutes);
  }

  const defaultMacroState: MacroTimeframeState = {
    timeframe: macroTimeframe,
    trendDirection: "LATERAL",
    trendStrength: 50,
    marketStructureDirection: "LATERAL",
    marketStructureBOS: "NENHUM",
  };

  if (activeMacroCandles.length < 5) {
    return {
      currentTimeframe,
      macroTimeframe,
      alignment: "NEUTRAL",
      isCounterTrend: false,
      scoreBonus: 0,
      macroState: defaultMacroState,
      reasons: ["Contexto macro insuficiente para confirmação multi-timeframe."],
      evidences: [],
    };
  }

  // Análise analítica isolada do timeframe macro (suporta fallback EMA/slope quando entre 8 e 19 velas agregadas)
  let macroTrend = analyzeTrend(activeMacroCandles);
  const macroStructure = analyzeMarketStructure(activeMacroCandles);

  if (macroTrend.direction === "LATERAL" && activeMacroCandles.length >= 8 && activeMacroCandles.length < 20) {
    const closes = activeMacroCandles.map((c) => Number(c.close)).filter(Number.isFinite);
    if (closes.length >= 8) {
      const emaFastPeriod = Math.min(5, closes.length);
      const emaSlowPeriod = Math.min(10, closes.length);
      const calcEma = (arr: number[], p: number) => {
        const k = 2 / (p + 1);
        let e = arr.slice(0, p).reduce((a, b) => a + b, 0) / p;
        for (let i = p; i < arr.length; i++) e = arr[i] * k + e * (1 - k);
        return e;
      };
      const emaFast = calcEma(closes, emaFastPeriod);
      const emaSlow = calcEma(closes, emaSlowPeriod);
      const last = closes[closes.length - 1];
      const first = closes[0];
      const avgRange =
        activeMacroCandles.reduce((s, c) => s + Math.max(0, Number(c.high) - Number(c.low)), 0) /
          activeMacroCandles.length || Math.abs(first) * 0.001;
      const moveInAtr = avgRange > 0 ? (last - first) / avgRange : 0;

      if (emaFast > emaSlow && last > emaSlow && moveInAtr >= 1.2) {
        macroTrend = {
          direction: "ALTA",
          strength: Math.min(85, Math.round(45 + Math.min(40, moveInAtr * 12))),
        };
      } else if (emaFast < emaSlow && last < emaSlow && moveInAtr <= -1.2) {
        macroTrend = {
          direction: "BAIXA",
          strength: Math.min(85, Math.round(45 + Math.min(40, Math.abs(moveInAtr) * 12))),
        };
      }
    }
  }

  const macroState: MacroTimeframeState = {
    timeframe: macroTimeframe,
    trendDirection: macroTrend.direction,
    trendStrength: macroTrend.strength,
    marketStructureDirection: macroStructure.direction,
    marketStructureBOS: macroStructure.bos,
  };

  // Análise do timeframe atual
  const currentTrend = analyzeTrend(currentCandles);

  const reasons: string[] = [];
  let alignment: MultiTimeframeAlignment = "NEUTRAL";
  let isCounterTrend = false;
  let scoreBonus = 0;

  const currentDir = currentTrend.direction;
  const macroDir = macroTrend.direction;

  if (currentDir === "ALTA" && macroDir === "ALTA") {
    alignment = "ALIGNED";
    scoreBonus = 12;
    reasons.push(`Macro-tendência ${macroTimeframe} confirma ALTA (+12 score)`);
  } else if (currentDir === "BAIXA" && macroDir === "BAIXA") {
    alignment = "ALIGNED";
    scoreBonus = 12;
    reasons.push(`Macro-tendência ${macroTimeframe} confirma BAIXA (+12 score)`);
  } else if (currentDir === "ALTA" && macroDir === "BAIXA" && macroTrend.strength >= 40) {
    alignment = "CONFLICTING";
    isCounterTrend = true;
    scoreBonus = -18;
    reasons.push(`ALERTA: Setup comprador contra a macro-tendência de ${macroTimeframe} (-18 score)`);
  } else if (currentDir === "BAIXA" && macroDir === "ALTA" && macroTrend.strength >= 40) {
    alignment = "CONFLICTING";
    isCounterTrend = true;
    scoreBonus = -18;
    reasons.push(`ALERTA: Setup vendedor contra a macro-tendência de ${macroTimeframe} (-18 score)`);
  } else {
    alignment = "NEUTRAL";
    scoreBonus = 0;
    reasons.push(`Contexto macro ${macroTimeframe} neutro ou em transição`);
  }

  // Criação de Evidence formal Multi-Timeframe
  const lastCurrentCandle = currentCandles[currentCandles.length - 1];
  const lastIndex = currentCandles.length - 1;

  const evidences: Evidence[] = [];
  if (lastCurrentCandle) {
    const evidenceDirection =
      alignment === "ALIGNED"
        ? currentDir === "ALTA"
          ? "BULLISH"
          : "BEARISH"
        : alignment === "CONFLICTING"
        ? currentDir === "ALTA"
          ? "BEARISH"
          : "BULLISH"
        : "NEUTRAL";

    const evidence: Evidence = {
      id: `ev-mtf-${currentTimeframe}-${macroTimeframe}-${lastCurrentCandle.datetime}`,
      type: "TREND",
      direction: evidenceDirection,
      strength: macroTrend.strength,
      confidence: alignment === "ALIGNED" ? 0.85 : 0.5,
      source: "trend_detector",
      occurrenceIndex: lastIndex,
      confirmationIndex: lastIndex,
      analysisRange: {
        startIndex: Math.max(0, lastIndex - 10),
        endIndex: lastIndex,
      },
      observableAt: lastCurrentCandle.datetime,
      isConfirmed: true,
      priceLevel: Number(lastCurrentCandle.close),
      independent: true,
      metadata: {
        currentTimeframe,
        macroTimeframe,
        alignment,
        isCounterTrend,
        macroTrendDirection: macroTrend.direction,
        macroStructureDirection: macroStructure.direction,
      },
    };
    evidences.push(evidence);
  }

  return {
    currentTimeframe,
    macroTimeframe,
    alignment,
    isCounterTrend,
    scoreBonus,
    macroState,
    reasons,
    evidences,
  };
}
