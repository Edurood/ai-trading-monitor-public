/**
 * Motor de Retração e Projeção de Fibonacci para Price Action
 * Identifica swings de alta e baixa e calcula os níveis áureos e de expansão.
 */

import { Candle } from "@/components/CandlePatterns";
import { Evidence } from "./evidence";

export interface FibonacciLevel {
  ratio: number; // 0, 0.236, 0.382, 0.5, 0.618, 0.786, 1.0, 1.618
  percentage: string; // "0.0%", "23.6%", "38.2%", "50.0%", "61.8%", "78.6%", "100.0%", "161.8%"
  price: number;
  label: string;
  isGoldenZone: boolean;
}

export interface FibonacciAnalysis {
  type: "ALTA" | "BAIXA" | "NEUTRO";
  isValidSwing?: boolean;
  swingHigh: { index: number; price: number; datetime: string };
  swingLow: { index: number; price: number; datetime: string };
  levels: FibonacciLevel[];
  goldenPocket: { min: number; max: number };
  nearestLevel: FibonacciLevel | null;
  distanceToNearest: number;
  isPriceInGoldenPocket: boolean;
  rejectionDetected: boolean;
  direction: "COMPRA" | "VENDA" | "NEUTRO";
  confluenceScore: number;
  evidence: Evidence | null;
}

const FIB_RATIOS = [
  { ratio: 0.0, label: "0.0%", isGolden: false },
  { ratio: 0.236, label: "23.6%", isGolden: false },
  { ratio: 0.382, label: "38.2%", isGolden: false },
  { ratio: 0.5, label: "50.0% (Equilíbrio)", isGolden: true },
  { ratio: 0.618, label: "61.8% (Áureo)", isGolden: true },
  { ratio: 0.786, label: "78.6%", isGolden: false },
  { ratio: 1.0, label: "100.0%", isGolden: false },
  { ratio: 1.618, label: "161.8% (Expansão)", isGolden: false },
];

export function calculateFibonacci(
  candles: Candle[],
  snapshotIndex?: number
): FibonacciAnalysis {
  const emptyResult: FibonacciAnalysis = {
    type: "NEUTRO",
    isValidSwing: false,
    swingHigh: { index: -1, price: 0, datetime: "" },
    swingLow: { index: -1, price: 0, datetime: "" },
    levels: [],
    goldenPocket: { min: 0, max: 0 },
    nearestLevel: null,
    distanceToNearest: 0,
    isPriceInGoldenPocket: false,
    rejectionDetected: false,
    direction: "NEUTRO",
    confluenceScore: 0,
    evidence: null,
  };

  if (!candles || candles.length < 15) return emptyResult;

  const maxIdx = snapshotIndex !== undefined ? Math.min(snapshotIndex, candles.length - 1) : candles.length - 1;
  const analysisSlice = candles.slice(0, maxIdx + 1);
  if (analysisSlice.length < 15) return emptyResult;

  // Analisa o histórico amplo (até todo o gráfico disponível, ex: 100 a 500 candles)
  // para encontrar os pontos estruturais verdadeiros de Price Action (Pivôs Estruturais)
  const totalLength = analysisSlice.length;
  const lookbackWindow = Math.min(totalLength, 500);
  const offset = totalLength - lookbackWindow;
  const chartSlice = analysisSlice.slice(offset);

  // Algoritmo de Detecção de Pivôs Estruturais (Major Swings) de Price Action
  // Raio adaptativo baseado na quantidade de velas para evitar ruído local
  const pivotRadius = lookbackWindow > 120 ? 5 : lookbackWindow > 50 ? 3 : 2;
  const candidateHighs: { index: number; price: number; datetime: string }[] = [];
  const candidateLows: { index: number; price: number; datetime: string }[] = [];

  for (let i = pivotRadius; i < chartSlice.length - pivotRadius; i++) {
    const currentHigh = Number(chartSlice[i].high);
    const currentLow = Number(chartSlice[i].low);

    let isHigh = true;
    let isLow = true;

    for (let r = 1; r <= pivotRadius; r++) {
      if (Number(chartSlice[i - r].high) > currentHigh || Number(chartSlice[i + r].high) > currentHigh) {
        isHigh = false;
      }
      if (Number(chartSlice[i - r].low) < currentLow || Number(chartSlice[i + r].low) < currentLow) {
        isLow = false;
      }
    }

    const globalIdx = offset + i;
    if (isHigh && Number.isFinite(currentHigh)) {
      candidateHighs.push({
        index: globalIdx,
        price: currentHigh,
        datetime: chartSlice[i].datetime || "",
      });
    }
    if (isLow && Number.isFinite(currentLow)) {
      candidateLows.push({
        index: globalIdx,
        price: currentLow,
        datetime: chartSlice[i].datetime || "",
      });
    }
  }

  // Se não encontrou pivôs suficientes com raio estrito, busca pelo maior topo e menor fundo do histórico
  let maxPrice = -Infinity;
  let maxIdxLocal = 0;
  let minPrice = Infinity;
  let minIdxLocal = 0;

  for (let i = 0; i < chartSlice.length; i++) {
    const h = Number(chartSlice[i].high);
    const l = Number(chartSlice[i].low);
    if (Number.isFinite(h) && h > maxPrice) {
      maxPrice = h;
      maxIdxLocal = i;
    }
    if (Number.isFinite(l) && l < minPrice) {
      minPrice = l;
      minIdxLocal = i;
    }
  }

  // Prioriza o Topo Estrutural Mais Relevante e o Fundo Estrutural Mais Relevante
  let bestHigh = candidateHighs.length > 0 
    ? candidateHighs.reduce((prev, curr) => curr.price > prev.price ? curr : prev, candidateHighs[0])
    : { index: offset + maxIdxLocal, price: maxPrice, datetime: chartSlice[maxIdxLocal]?.datetime || "" };

  let bestLow = candidateLows.length > 0
    ? candidateLows.reduce((prev, curr) => curr.price < prev.price ? curr : prev, candidateLows[0])
    : { index: offset + minIdxLocal, price: minPrice, datetime: chartSlice[minIdxLocal]?.datetime || "" };

  // Garante que o topo e o fundo representem o movimento dominante com amplitude real
  if (bestHigh.price === bestLow.price || Math.abs(bestHigh.index - bestLow.index) < 5) {
    bestHigh = { index: offset + maxIdxLocal, price: maxPrice, datetime: chartSlice[maxIdxLocal]?.datetime || "" };
    bestLow = { index: offset + minIdxLocal, price: minPrice, datetime: chartSlice[minIdxLocal]?.datetime || "" };
  }

  const swingHigh = bestHigh;
  const swingLow = bestLow;

  const anchorHigh = Math.max(swingHigh.price, swingLow.price);
  const anchorLow = Math.min(swingHigh.price, swingLow.price);
  const span = anchorHigh - anchorLow;
  if (span <= 0) return emptyResult;

  // Se o swing low ocorreu antes do swing high => Tendência de ALTA (retração mede da máxima para a mínima)
  // Se o swing high ocorreu antes do swing low => Tendência de BAIXA
  const isUpTrend = swingLow.index < swingHigh.index;
  const type = isUpTrend ? "ALTA" : "BAIXA";

  const levels: FibonacciLevel[] = FIB_RATIOS.map((item) => {
    let price: number;
    if (isUpTrend) {
      // Retração da alta: 0% no topo do swing, 100% no fundo do swing
      price = anchorHigh - span * item.ratio;
    } else {
      // Retração da baixa: 0% no fundo do swing, 100% no topo do swing
      price = anchorLow + span * item.ratio;
    }
    return {
      ratio: item.ratio,
      percentage: item.label,
      price: Number(price.toFixed(6)),
      label: item.label,
      isGoldenZone: item.isGolden,
    };
  });

  const currentCandle = analysisSlice[analysisSlice.length - 1];
  const currentClose = Number(currentCandle.close);
  const currentLow = Number(currentCandle.low);
  const currentHigh = Number(currentCandle.high);

  // Zona Áurea (Golden Pocket entre 50% e 61.8%)
  const lvl50 = levels.find((l) => l.ratio === 0.5)?.price || 0;
  const lvl618 = levels.find((l) => l.ratio === 0.618)?.price || 0;
  const goldenMin = Math.min(lvl50, lvl618);
  const goldenMax = Math.max(lvl50, lvl618);

  const isPriceInGoldenPocket = currentClose >= goldenMin && currentClose <= goldenMax;

  // Nível mais próximo
  let nearestLevel: FibonacciLevel | null = null;
  let minDiff = Infinity;
  for (const lvl of levels) {
    const diff = Math.abs(currentClose - lvl.price);
    if (diff < minDiff) {
      minDiff = diff;
      nearestLevel = lvl;
    }
  }

  // Rejeição / pavio no nível
  let rejectionDetected = false;
  let direction: "COMPRA" | "VENDA" | "NEUTRO" = "NEUTRO";
  let confluenceScore = 0;

  const tolerance = span * 0.04; // 4% do range do swing
  if (isUpTrend) {
    // Em tendência de alta, retração na zona áurea gera oportunidade de COMPRA
    if (currentLow <= goldenMax + tolerance && currentClose >= goldenMin - tolerance) {
      // Pavio inferior expressivo indica rejeição compradora
      const lowerWick = Math.min(currentClose, Number(currentCandle.open)) - currentLow;
      const body = Math.abs(currentClose - Number(currentCandle.open));
      if (lowerWick > body * 0.8 || isPriceInGoldenPocket) {
        rejectionDetected = true;
        direction = "COMPRA";
        confluenceScore = isPriceInGoldenPocket ? 85 : 70;
      }
    }
  } else {
    // Em tendência de baixa, retração na zona áurea gera oportunidade de VENDA
    if (currentHigh >= goldenMin - tolerance && currentClose <= goldenMax + tolerance) {
      const upperWick = currentHigh - Math.max(currentClose, Number(currentCandle.open));
      const body = Math.abs(currentClose - Number(currentCandle.open));
      if (upperWick > body * 0.8 || isPriceInGoldenPocket) {
        rejectionDetected = true;
        direction = "VENDA";
        confluenceScore = isPriceInGoldenPocket ? 85 : 70;
      }
    }
  }

  // Cria Evidence estruturada
  let evidence: Evidence | null = null;
  if (direction !== "NEUTRO" && nearestLevel) {
    evidence = {
      id: `fib-${analysisSlice.length - 1}-${direction.toLowerCase()}`,
      type: "CONFLUENCE",
      direction: direction === "COMPRA" ? "BULLISH" : "BEARISH",
      strength: confluenceScore,
      confidence: isPriceInGoldenPocket ? 0.88 : 0.75,
      source: "confluence_aggregator",
      occurrenceIndex: analysisSlice.length - 1,
      confirmationIndex: analysisSlice.length - 1,
      analysisRange: {
        startIndex: offset,
        endIndex: analysisSlice.length - 1,
      },
      observableAt: currentCandle.datetime,
      isConfirmed: true,
      priceLevel: nearestLevel.price,
      independent: true,
      metadata: {
        pattern: "FIBONACCI_RETRACEMENT",
        swingType: type,
        nearestRatio: nearestLevel.ratio,
        nearestPercentage: nearestLevel.percentage,
        isGoldenPocket: isPriceInGoldenPocket,
        rejection: rejectionDetected,
      },
    };
  }

  // Evita traçar Fibonacci dentro de lateralidade morta sem pernada real
  const avgBarRange =
    chartSlice.reduce((acc, c) => acc + Math.max(0, Number(c.high) - Number(c.low)), 0) /
    Math.max(1, chartSlice.length);
  const swingBars = Math.max(1, Math.abs(swingHigh.index - swingLow.index));
  const isValidSwing =
    avgBarRange <= 0 || (span >= avgBarRange * 3.0 && swingBars >= 6);

  return {
    type,
    isValidSwing,
    swingHigh,
    swingLow,
    levels,
    goldenPocket: { min: goldenMin, max: goldenMax },
    nearestLevel,
    distanceToNearest: minDiff,
    isPriceInGoldenPocket,
    rejectionDetected,
    direction,
    confluenceScore,
    evidence,
  };
}

/**
 * Calcula níveis de Fibonacci a partir de dois pontos definidos manualmente pelo usuário (Fibonacci Móvel / Interativa).
 * P1 = Ponto inicial (Origem da onda / Swing A)
 * P2 = Ponto final (Extremo da onda / Swing B)
 */
export function calculateFibonacciFromCustomPoints(
  p1: { price: number; index?: number; datetime?: string },
  p2: { price: number; index?: number; datetime?: string }
): FibonacciAnalysis {
  const isUpTrend = p2.price >= p1.price;
  const maxPrice = Math.max(p1.price, p2.price);
  const minPrice = Math.min(p1.price, p2.price);
  const span = Math.max(0.000001, maxPrice - minPrice);
  const type = isUpTrend ? "ALTA" : "BAIXA";

  const levels: FibonacciLevel[] = FIB_RATIOS.map((item) => {
    let price: number;
    if (isUpTrend) {
      // Onda de alta de P1 para P2: 0.0% no topo (P2), 100.0% na base (P1)
      price = maxPrice - span * item.ratio;
    } else {
      // Onda de baixa de P1 para P2: 0.0% no fundo (P2), 100.0% no topo (P1)
      price = minPrice + span * item.ratio;
    }
    return {
      ratio: item.ratio,
      percentage: item.label,
      price: Number(price.toFixed(6)),
      label: item.label,
      isGoldenZone: item.isGolden,
    };
  });

  const lvl50 = levels.find((l) => l.ratio === 0.5)?.price || 0;
  const lvl618 = levels.find((l) => l.ratio === 0.618)?.price || 0;
  const goldenMin = Math.min(lvl50, lvl618);
  const goldenMax = Math.max(lvl50, lvl618);

  return {
    type,
    swingHigh: {
      index: isUpTrend ? (p2.index ?? 0) : (p1.index ?? 0),
      price: maxPrice,
      datetime: isUpTrend ? (p2.datetime ?? "") : (p1.datetime ?? ""),
    },
    swingLow: {
      index: isUpTrend ? (p1.index ?? 0) : (p2.index ?? 0),
      price: minPrice,
      datetime: isUpTrend ? (p1.datetime ?? "") : (p2.datetime ?? ""),
    },
    levels,
    goldenPocket: { min: goldenMin, max: goldenMax },
    nearestLevel: levels[4] || null, // 61.8%
    distanceToNearest: 0,
    isPriceInGoldenPocket: false,
    rejectionDetected: false,
    direction: "NEUTRO",
    confluenceScore: 80,
    evidence: null,
  };
}
