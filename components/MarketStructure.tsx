import {
  Evidence,
  EvidenceDirection,
} from "@/lib/analysis/evidence";

type Candle = {
  datetime: string;
  open: string;
  high: string;
  low: string;
  close: string;
};

export type StructurePoint = {
  index: number;
  price: number;
  type: "HH" | "HL" | "LH" | "LL";
  confirmedIndex: number;
};

export type MarketStructureResult = {
  direction: "ALTA" | "BAIXA" | "LATERAL";
  points: StructurePoint[];
  bos: "ALTA" | "BAIXA" | "NENHUM";
  reversal: boolean;
  evidences?: Evidence[];
};

type Pivot = {
  index: number;
  price: number;
  kind: "HIGH" | "LOW";
  confirmedIndex: number;
};

/**
 * Encontra pivôs de alta e baixa.
 * Um pivô é confirmado quando há 2 candles à direita que não superam sua máxima/mínima.
 */
function findPivots(candles: Candle[]): Pivot[] {
  const pivots: Pivot[] = [];

  for (let i = 2; i < candles.length - 2; i++) {
    const high = Number(candles[i].high);
    const low = Number(candles[i].low);

    if (!Number.isFinite(high) || !Number.isFinite(low)) continue;

    const isHigh =
      high >= Number(candles[i - 1].high) &&
      high >= Number(candles[i - 2].high) &&
      high >= Number(candles[i + 1].high) &&
      high >= Number(candles[i + 2].high);

    const isLow =
      low <= Number(candles[i - 1].low) &&
      low <= Number(candles[i - 2].low) &&
      low <= Number(candles[i + 1].low) &&
      low <= Number(candles[i + 2].low);

    const confirmedAt = i + 2;

    if (isHigh) {
      pivots.push({
        index: i,
        price: high,
        kind: "HIGH",
        confirmedIndex: confirmedAt,
      });
    }

    if (isLow) {
      pivots.push({
        index: i,
        price: low,
        kind: "LOW",
        confirmedIndex: confirmedAt,
      });
    }
  }

  return pivots.sort((a, b) => a.index - b.index);
}

export function analyzeMarketStructure(candles: Candle[]): MarketStructureResult {
  if (candles.length < 20) {
    return {
      direction: "LATERAL",
      points: [],
      bos: "NENHUM",
      reversal: false,
      evidences: [],
    };
  }

  const pivots = findPivots(candles);

  if (pivots.length < 4) {
    return {
      direction: "LATERAL",
      points: [],
      bos: "NENHUM",
      reversal: false,
      evidences: [],
    };
  }

  const evidences: Evidence[] = [];

  const highs = pivots.filter((p) => p.kind === "HIGH");
  const lows = pivots.filter((p) => p.kind === "LOW");
  const points: StructurePoint[] = [];

  // Identificação de HH/LH
  for (let i = 1; i < highs.length; i++) {
    const prev = highs[i - 1];
    const curr = highs[i];
    if (curr.price === prev.price) continue;
    const type = curr.price > prev.price ? "HH" : "LH";
    
    points.push({
      index: curr.index,
      price: curr.price,
      type,
      confirmedIndex: curr.confirmedIndex,
    });

    evidences.push(createPointEvidence(curr, type, candles[curr.confirmedIndex].datetime, candles.length - 1));
  }

  // Identificação de HL/LL
  for (let i = 1; i < lows.length; i++) {
    const prev = lows[i - 1];
    const curr = lows[i];
    if (curr.price === prev.price) continue;
    const type = curr.price > prev.price ? "HL" : "LL";

    points.push({
      index: curr.index,
      price: curr.price,
      type,
      confirmedIndex: curr.confirmedIndex,
    });

    evidences.push(createPointEvidence(curr, type, candles[curr.confirmedIndex].datetime, candles.length - 1));
  }

  points.sort((a, b) => a.index - b.index);

  const recent = points.slice(-8);
  const hh = recent.filter((p) => p.type === "HH").length;
  const hl = recent.filter((p) => p.type === "HL").length;
  const lh = recent.filter((p) => p.type === "LH").length;
  const ll = recent.filter((p) => p.type === "LL").length;

  let direction: "ALTA" | "BAIXA" | "LATERAL" = "LATERAL";
  const bullishStructureCount = hh + hl;
  const bearishStructureCount = lh + ll;

  if (bullishStructureCount >= 3 && bullishStructureCount > bearishStructureCount + 1) {
    direction = "ALTA";
  } else if (bearishStructureCount >= 3 && bearishStructureCount > bullishStructureCount + 1) {
    direction = "BAIXA";
  }

  // Evidência de Direção de Estrutura
  if (direction !== "LATERAL") {
    evidences.push({
      id: `structure_direction_${candles.length - 1}`,
      type: "TREND",
      direction: direction === "ALTA" ? "BULLISH" : "BEARISH",
      strength: Math.min(100, (direction === "ALTA" ? bullishStructureCount : bearishStructureCount) * 20),
      confidence: 0.8,
      source: "market_structure_detector",
      occurrenceIndex: recent.length > 0 ? recent[0].index : 0,
      confirmationIndex: candles.length - 1,
      analysisRange: { startIndex: 0, endIndex: candles.length - 1 },
      observableAt: candles[candles.length - 1].datetime,
      isConfirmed: true,
      independent: false,
      metadata: { hh, hl, lh, ll },
    });
  }

  const lastClose = Number(candles[candles.length - 1].close);
  const previousHigh = highs[highs.length - 1];
  const previousLow = lows[lows.length - 1];

  let bos: "ALTA" | "BAIXA" | "NENHUM" = "NENHUM";
  if (previousHigh && lastClose > previousHigh.price) bos = "ALTA";
  if (previousLow && lastClose < previousLow.price) bos = "BAIXA";

  // Evidência de BOS
  if (bos !== "NENHUM") {
    evidences.push({
      id: `bos_${bos}_${candles.length - 1}`,
      type: "BOS",
      direction: bos === "ALTA" ? "BULLISH" : "BEARISH",
      strength: 70,
      confidence: 0.85,
      source: "market_structure_detector",
      occurrenceIndex: candles.length - 1,
      confirmationIndex: candles.length - 1,
      analysisRange: {
        startIndex: bos === "ALTA" ? previousHigh.index : previousLow.index,
        endIndex: candles.length - 1
      },
      observableAt: candles[candles.length - 1].datetime,
      isConfirmed: true,
      priceLevel: lastClose,
      independent: true,
      metadata: { brokenLevel: bos === "ALTA" ? previousHigh.price : previousLow.price },
    });
  }

  const older = points.slice(-10, -2);
  const olderBullish = older.filter((p) => p.type === "HH" || p.type === "HL").length;
  const olderBearish = older.filter((p) => p.type === "LH" || p.type === "LL").length;

  let previousDirection: "ALTA" | "BAIXA" | "LATERAL" = "LATERAL";
  if (olderBullish > olderBearish + 1) previousDirection = "ALTA";
  else if (olderBearish > olderBullish + 1) previousDirection = "BAIXA";

  const reversal = (previousDirection === "BAIXA" && bos === "ALTA") || (previousDirection === "ALTA" && bos === "BAIXA");

  if (reversal) {
    evidences.push({
      id: `reversal_${candles.length - 1}`,
      type: "REVERSAL",
      direction: bos === "ALTA" ? "BULLISH" : "BEARISH",
      strength: 75,
      confidence: 0.7,
      source: "market_structure_detector",
      occurrenceIndex: candles.length - 1,
      confirmationIndex: candles.length - 1,
      analysisRange: { startIndex: Math.max(0, candles.length - 20), endIndex: candles.length - 1 },
      observableAt: candles[candles.length - 1].datetime,
      isConfirmed: true,
      independent: true,
      metadata: { previousDirection, currentBOS: bos },
    });
  }

  return { direction, points, bos, reversal, evidences };
}

function createPointEvidence(pivot: Pivot, type: "HH" | "HL" | "LH" | "LL", observableAt: string, lastIndex: number): Evidence {
  const direction: EvidenceDirection = (type === "HH" || type === "HL") ? "BULLISH" : "BEARISH";
  return {
    id: `point_${type}_${pivot.index}`,
    type: "STRUCTURE_POINT",
    direction,
    strength: 60,
    confidence: 0.9,
    source: "market_structure_detector",
    occurrenceIndex: pivot.index,
    confirmationIndex: pivot.confirmedIndex,
    analysisRange: {
      startIndex: pivot.index - 2,
      endIndex: Math.min(pivot.confirmedIndex, lastIndex)
    },
    observableAt,
    isConfirmed: true,
    priceLevel: pivot.price,
    independent: false,
    metadata: { pointType: type },
  };
}
