/**
 * Motor de Detecção Analítica de Linhas Diagonais de Tendência (LTA e LTB)
 * Em total conformidade com as Seções 16 e 46 do Contrato Mestre:
 * - As trendlines são elementos analíticos reais (não apenas visuais).
 * - Produzem Evidence estruturada com direção, força, confiança e rastreabilidade dos pivôs.
 * - Respeitam estritamente a causalidade temporal (sem lookahead bias).
 */

import { Candle } from "@/components/AnalysisPipeline";
import { Evidence } from "./evidence";

export type TrendlineType = "LTA" | "LTB";
export type TrendlineStatus = "TESTING" | "RESPECTED" | "BROKEN";

export interface TrendlinePoint {
  index: number;
  price: number;
  datetime: string;
}

export interface Trendline {
  id: string;
  type: TrendlineType;
  direction: "BULLISH" | "BEARISH";
  pivot1: TrendlinePoint;
  pivot2: TrendlinePoint;
  slope: number;
  currentProjectedPrice: number;
  currentDistancePercent: number;
  touches: number;
  status: TrendlineStatus;
  strength: number;
  confidence: number;
}

export interface TrendlineAnalysisResult {
  lta: Trendline | null;
  ltb: Trendline | null;
  activeTrendline: Trendline | null;
  evidences: Evidence[];
}

/**
 * Encontra pivôs de máximas e mínimas confirmados no histórico.
 * Para garantir ausência de lookahead bias, um pivô no índice `p` com janela `w`
 * só é considerado confirmado no índice `p + w`. Portanto, em um snapshot com
 * `maxIndex`, apenas pivôs onde `p + w <= maxIndex` são acessíveis.
 */
function findConfirmedPivots(
  candles: Candle[],
  maxIndex: number,
  window = 2
): { highs: TrendlinePoint[]; lows: TrendlinePoint[] } {
  const highs: TrendlinePoint[] = [];
  const lows: TrendlinePoint[] = [];

  const limit = Math.min(maxIndex - window, candles.length - window - 1);

  for (let i = window; i <= limit; i++) {
    const high = Number(candles[i].high);
    const low = Number(candles[i].low);

    let isHigh = true;
    let isLow = true;

    for (let k = 1; k <= window; k++) {
      if (Number(candles[i - k].high) >= high || Number(candles[i + k].high) >= high) {
        isHigh = false;
      }
      if (Number(candles[i - k].low) <= low || Number(candles[i + k].low) <= low) {
        isLow = false;
      }
    }

    if (isHigh) {
      highs.push({
        index: i,
        price: high,
        datetime: candles[i].datetime,
      });
    }

    if (isLow) {
      lows.push({
        index: i,
        price: low,
        datetime: candles[i].datetime,
      });
    }
  }

  return { highs, lows };
}

/**
 * Analisa Linhas Diagonais de Tendência (LTA e LTB) no snapshot de candles.
 */
export function analyzeTrendlines(
  candles: Candle[],
  snapshotIndex?: number
): TrendlineAnalysisResult {
  const maxIdx =
    snapshotIndex !== undefined
      ? Math.min(snapshotIndex, candles.length - 1)
      : candles.length - 1;

  if (candles.length < 8 || maxIdx < 5) {
    return { lta: null, ltb: null, activeTrendline: null, evidences: [] };
  }

  const currentCandle = candles[maxIdx];
  const currentPrice = Number(currentCandle.close);
  const currentLow = Number(currentCandle.low);
  const currentHigh = Number(currentCandle.high);

  const { highs, lows } = findConfirmedPivots(candles, maxIdx, 2);
  const evidences: Evidence[] = [];

  let lta: Trendline | null = null;
  let ltb: Trendline | null = null;

  // 1. ANÁLISE DE LTA (Linha de Tendência de Alta - conecta fundos ascendentes)
  if (lows.length >= 2) {
    const p1 = lows[lows.length - 2];
    const p2 = lows[lows.length - 1];

    if (p2.price > p1.price && p2.index > p1.index) {
      const slope = (p2.price - p1.price) / (p2.index - p1.index);
      const projected = p2.price + slope * (maxIdx - p2.index);
      const tolerance = Math.max(0.0001, (p2.price - p1.price) * 0.15);
      const distancePercent = Math.abs(currentPrice - projected) / (projected || 1);

      let status: TrendlineStatus = "TESTING";
      if (currentLow <= projected + tolerance && currentPrice >= projected - tolerance * 0.5) {
        status = currentPrice > Number(currentCandle.open) ? "RESPECTED" : "TESTING";
      } else if (currentPrice < projected - tolerance * 1.5) {
        status = "BROKEN";
      }

      // Conta toques adicionais entre p1 e o candle atual
      let touches = 2;
      for (let i = p1.index + 1; i < maxIdx; i++) {
        if (i === p2.index) continue;
        const lineVal = p1.price + slope * (i - p1.index);
        const candleLow = Number(candles[i].low);
        if (Math.abs(candleLow - lineVal) <= tolerance) {
          touches++;
        }
      }

      const strength = Math.min(
        100,
        Math.round(50 + touches * 12 + (status === "RESPECTED" ? 20 : 0) - distancePercent * 200)
      );

      lta = {
        id: `lta-${p1.index}-${p2.index}`,
        type: "LTA",
        direction: "BULLISH",
        pivot1: p1,
        pivot2: p2,
        slope,
        currentProjectedPrice: Number(projected.toFixed(6)),
        currentDistancePercent: Number(distancePercent.toFixed(4)),
        touches,
        status,
        strength: Math.max(40, strength),
        confidence: status === "RESPECTED" ? 0.85 : status === "TESTING" ? 0.75 : 0.5,
      };

      if (status === "RESPECTED" || (status === "TESTING" && distancePercent <= 0.008)) {
        evidences.push({
          id: `trendline-lta-${maxIdx}`,
          type: "TRENDLINE",
          direction: "BULLISH",
          strength: lta.strength,
          confidence: lta.confidence,
          source: "trendline_detector",
          occurrenceIndex: p2.index,
          confirmationIndex: p2.index + 2,
          analysisRange: { startIndex: p1.index, endIndex: maxIdx },
          observableAt: currentCandle.datetime,
          isConfirmed: status === "RESPECTED",
          priceLevel: lta.currentProjectedPrice,
          independent: true,
          metadata: {
            lineType: "LTA",
            slope,
            touches,
            status,
            distancePercent,
            pivot1: { index: p1.index, price: p1.price },
            pivot2: { index: p2.index, price: p2.price },
          },
        });
      }
    }
  }

  // 2. ANÁLISE DE LTB (Linha de Tendência de Baixa - conecta topos descendentes)
  if (highs.length >= 2) {
    const p1 = highs[highs.length - 2];
    const p2 = highs[highs.length - 1];

    if (p2.price < p1.price && p2.index > p1.index) {
      const slope = (p2.price - p1.price) / (p2.index - p1.index);
      const projected = p2.price + slope * (maxIdx - p2.index);
      const tolerance = Math.max(0.0001, (p1.price - p2.price) * 0.15);
      const distancePercent = Math.abs(currentPrice - projected) / (projected || 1);

      let status: TrendlineStatus = "TESTING";
      if (currentHigh >= projected - tolerance && currentPrice <= projected + tolerance * 0.5) {
        status = currentPrice < Number(currentCandle.open) ? "RESPECTED" : "TESTING";
      } else if (currentPrice > projected + tolerance * 1.5) {
        status = "BROKEN";
      }

      let touches = 2;
      for (let i = p1.index + 1; i < maxIdx; i++) {
        if (i === p2.index) continue;
        const lineVal = p1.price + slope * (i - p1.index);
        const candleHigh = Number(candles[i].high);
        if (Math.abs(candleHigh - lineVal) <= tolerance) {
          touches++;
        }
      }

      const strength = Math.min(
        100,
        Math.round(50 + touches * 12 + (status === "RESPECTED" ? 20 : 0) - distancePercent * 200)
      );

      ltb = {
        id: `ltb-${p1.index}-${p2.index}`,
        type: "LTB",
        direction: "BEARISH",
        pivot1: p1,
        pivot2: p2,
        slope,
        currentProjectedPrice: Number(projected.toFixed(6)),
        currentDistancePercent: Number(distancePercent.toFixed(4)),
        touches,
        status,
        strength: Math.max(40, strength),
        confidence: status === "RESPECTED" ? 0.85 : status === "TESTING" ? 0.75 : 0.5,
      };

      if (status === "RESPECTED" || (status === "TESTING" && distancePercent <= 0.008)) {
        evidences.push({
          id: `trendline-ltb-${maxIdx}`,
          type: "TRENDLINE",
          direction: "BEARISH",
          strength: ltb.strength,
          confidence: ltb.confidence,
          source: "trendline_detector",
          occurrenceIndex: p2.index,
          confirmationIndex: p2.index + 2,
          analysisRange: { startIndex: p1.index, endIndex: maxIdx },
          observableAt: currentCandle.datetime,
          isConfirmed: status === "RESPECTED",
          priceLevel: ltb.currentProjectedPrice,
          independent: true,
          metadata: {
            lineType: "LTB",
            slope,
            touches,
            status,
            distancePercent,
            pivot1: { index: p1.index, price: p1.price },
            pivot2: { index: p2.index, price: p2.price },
          },
        });
      }
    }
  }

  // Determina a trendline mais ativa/relevante
  let activeTrendline: Trendline | null = null;
  if (lta && ltb) {
    activeTrendline = lta.strength >= ltb.strength ? lta : ltb;
  } else {
    activeTrendline = lta || ltb;
  }

  return {
    lta,
    ltb,
    activeTrendline,
    evidences,
  };
}
