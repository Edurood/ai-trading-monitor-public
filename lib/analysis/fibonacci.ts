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
  snapshotIndex?: number,
  options?: { atr?: number }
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

  // Janela recente de até 120 candles (alinhada ao gráfico visível atual, sem ficar presa centenas de velas atrás)
  const totalLength = analysisSlice.length;
  const lookbackWindow = Math.min(totalLength, 120);
  const offset = totalLength - lookbackWindow;
  const chartSlice = analysisSlice.slice(offset);

  const highs = chartSlice.map((c) => Number(c.high));
  const lows = chartSlice.map((c) => Number(c.low));
  const closes = chartSlice.map((c) => Number(c.close));

  // ATR(14) local para filtrar micro-ruído no ZigZag
  let atr = options?.atr && Number.isFinite(options.atr) && options.atr > 0 ? options.atr : 0;
  if (atr <= 0) {
    const p = Math.min(14, chartSlice.length - 1);
    let trSum = 0;
    for (let i = chartSlice.length - p; i < chartSlice.length; i++) {
      const prevC = i > 0 ? closes[i - 1] : closes[i];
      trSum += Math.max(
        highs[i] - lows[i],
        Math.abs(highs[i] - prevC),
        Math.abs(lows[i] - prevC)
      );
    }
    atr = p > 0 ? trSum / p : Math.max(1e-6, closes[closes.length - 1] * 0.0008);
  }

  const zigzagThreshold = Math.max(atr * 2.0, closes[closes.length - 1] * 0.0004);
  type ZPivot = { index: number; price: number; datetime: string; kind: "HIGH" | "LOW" };
  const zzPivots: ZPivot[] = [];

  let dir: 1 | -1 | 0 = 0;
  let extHighIdx = 0;
  let extHigh = highs[0];
  let extLowIdx = 0;
  let extLow = lows[0];

  for (let i = 1; i < chartSlice.length; i++) {
    const h = highs[i];
    const l = lows[i];
    if (!Number.isFinite(h) || !Number.isFinite(l)) continue;

    if (dir === 0) {
      if (h > extHigh) {
        extHigh = h;
        extHighIdx = i;
      }
      if (l < extLow) {
        extLow = l;
        extLowIdx = i;
      }
      if (extHigh - extLow >= zigzagThreshold) {
        if (extHighIdx > extLowIdx) {
          zzPivots.push({
            index: offset + extLowIdx,
            price: extLow,
            datetime: chartSlice[extLowIdx]?.datetime || "",
            kind: "LOW",
          });
          dir = 1;
        } else {
          zzPivots.push({
            index: offset + extHighIdx,
            price: extHigh,
            datetime: chartSlice[extHighIdx]?.datetime || "",
            kind: "HIGH",
          });
          dir = -1;
        }
      }
      continue;
    }

    if (dir === 1) {
      if (h >= extHigh) {
        extHigh = h;
        extHighIdx = i;
      } else if (extHigh - l >= zigzagThreshold && i - extHighIdx >= 2) {
        zzPivots.push({
          index: offset + extHighIdx,
          price: extHigh,
          datetime: chartSlice[extHighIdx]?.datetime || "",
          kind: "HIGH",
        });
        dir = -1;
        extLow = l;
        extLowIdx = i;
      }
    } else {
      if (l <= extLow) {
        extLow = l;
        extLowIdx = i;
      } else if (h - extLow >= zigzagThreshold && i - extLowIdx >= 2) {
        zzPivots.push({
          index: offset + extLowIdx,
          price: extLow,
          datetime: chartSlice[extLowIdx]?.datetime || "",
          kind: "LOW",
        });
        dir = 1;
        extHigh = h;
        extHighIdx = i;
      }
    }
  }

  // Inclui a perna impulsiva mais recente em desenvolvimento se ela já formou extremo >= 2.5x ATR e iniciou recuo mensurável
  const lastClose = closes[closes.length - 1];
  const candidateLegs: Array<{ p1: ZPivot; p2: ZPivot }> = [];
  if (zzPivots.length >= 1) {
    const lastConfirmed = zzPivots[zzPivots.length - 1];
    if (lastConfirmed.kind === "LOW" && dir === 1) {
      const span = extHigh - lastConfirmed.price;
      const retrace = extHigh - lastClose;
      if (span >= atr * 2.5 && offset + extHighIdx - lastConfirmed.index >= 4 && retrace >= span * 0.22) {
        candidateLegs.push({
          p1: lastConfirmed,
          p2: {
            index: offset + extHighIdx,
            price: extHigh,
            datetime: chartSlice[extHighIdx]?.datetime || "",
            kind: "HIGH",
          },
        });
      }
    } else if (lastConfirmed.kind === "HIGH" && dir === -1) {
      const span = lastConfirmed.price - extLow;
      const retrace = lastClose - extLow;
      if (span >= atr * 2.5 && offset + extLowIdx - lastConfirmed.index >= 4 && retrace >= span * 0.22) {
        candidateLegs.push({
          p1: lastConfirmed,
          p2: {
            index: offset + extLowIdx,
            price: extLow,
            datetime: chartSlice[extLowIdx]?.datetime || "",
            kind: "LOW",
          },
        });
      }
    }
  }

  // Percorre os pares consecutivos de ZigZag do mais recente para o anterior buscando pernada estrutural ainda não invalidada
  for (let idx = zzPivots.length - 1; idx >= 1; idx--) {
    candidateLegs.push({ p1: zzPivots[idx - 1], p2: zzPivots[idx] });
  }

  // Calcula extremos macro da janela para nunca ancorar em micro-caixinhas quando há uma pernada dominante clara
  let maxPrice = -Infinity;
  let maxIdxLocal = 0;
  let minPrice = Infinity;
  let minIdxLocal = 0;
  for (let i = 0; i < chartSlice.length; i++) {
    if (Number.isFinite(highs[i]) && highs[i] > maxPrice) {
      maxPrice = highs[i];
      maxIdxLocal = i;
    }
    if (Number.isFinite(lows[i]) && lows[i] < minPrice) {
      minPrice = lows[i];
      minIdxLocal = i;
    }
  }
  const macroSpan = Math.max(0, maxPrice - minPrice);

  // Entre todas as pernadas válidas do ZigZag, escolhe a mais expressiva (maior amplitude) para evitar micro-acumulações
  let selectedLeg: { p1: ZPivot; p2: ZPivot } | null = null;
  let bestLegSpan = 0;
  for (const leg of candidateLegs) {
    const legSpan = Math.abs(leg.p2.price - leg.p1.price);
    const legBars = Math.abs(leg.p2.index - leg.p1.index);
    if (legSpan < atr * 2.5 || legBars < 4) continue;
    const withinRange =
      leg.p1.kind === "LOW"
        ? lastClose >= leg.p1.price - atr * 0.35 && lastClose <= leg.p2.price + atr * 0.65
        : lastClose <= leg.p1.price + atr * 0.35 && lastClose >= leg.p2.price - atr * 0.65;
    if (withinRange && legSpan > bestLegSpan) {
      bestLegSpan = legSpan;
      selectedLeg = leg;
    }
  }

  // Se a maior perna ZigZag ainda cobrir menos de 45% da pernada macro visível, ancora na pernada macro real (Topo ↔ Fundo)
  if (macroSpan >= atr * 4 && (!selectedLeg || bestLegSpan < macroSpan * 0.45)) {
    selectedLeg = null;
  }

  const bestHigh = selectedLeg
    ? selectedLeg.p1.kind === "HIGH"
      ? selectedLeg.p1
      : selectedLeg.p2
    : { index: offset + maxIdxLocal, price: maxPrice, datetime: chartSlice[maxIdxLocal]?.datetime || "" };

  const bestLow = selectedLeg
    ? selectedLeg.p1.kind === "LOW"
      ? selectedLeg.p1
      : selectedLeg.p2
    : { index: offset + minIdxLocal, price: minPrice, datetime: chartSlice[minIdxLocal]?.datetime || "" };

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
      // Retração da alta: 0% no topo do swing, 100% no fundo; 161.8% expande ACIMA do topo
      price = item.ratio > 1 ? anchorHigh + span * (item.ratio - 1) : anchorHigh - span * item.ratio;
    } else {
      // Retração da baixa: 0% no fundo do swing, 100% no topo; 161.8% expande ABAIXO do fundo
      price = item.ratio > 1 ? anchorLow - span * (item.ratio - 1) : anchorLow + span * item.ratio;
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

  // Rejeição / pavio no nível com tolerância normalizada pelo ATR real
  let rejectionDetected = false;
  let direction: "COMPRA" | "VENDA" | "NEUTRO" = "NEUTRO";
  let confluenceScore = 0;

  const currentOpen = Number(currentCandle.open);
  const tolerance = Math.min(span * 0.05, Math.max(atr * 0.38, span * 0.02));
  if (isUpTrend) {
    // Em tendência de alta, retração na zona áurea gera oportunidade de COMPRA quando há pavio inferior ou candle comprador
    if (currentLow <= goldenMax + tolerance && currentClose >= goldenMin - tolerance) {
      const lowerWick = Math.min(currentClose, currentOpen) - currentLow;
      const body = Math.abs(currentClose - currentOpen);
      if (lowerWick > body * 0.6 || (isPriceInGoldenPocket && currentClose >= currentOpen)) {
        rejectionDetected = true;
        direction = "COMPRA";
        confluenceScore = isPriceInGoldenPocket ? 85 : 70;
      }
    }
  } else {
    // Em tendência de baixa, retração na zona áurea gera oportunidade de VENDA quando há pavio superior ou candle vendedor
    if (currentHigh >= goldenMin - tolerance && currentClose <= goldenMax + tolerance) {
      const upperWick = currentHigh - Math.max(currentClose, currentOpen);
      const body = Math.abs(currentClose - currentOpen);
      if (upperWick > body * 0.6 || (isPriceInGoldenPocket && currentClose <= currentOpen)) {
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
    (selectedLeg !== null || span >= atr * 4.0) &&
    (avgBarRange <= 0 || (span >= Math.max(atr * 2.5, avgBarRange * 3.0) && swingBars >= 4));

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
