import { Evidence } from "@/lib/analysis/evidence";

type Candle = {
  datetime: string;
  open: string;
  high: string;
  low: string;
  close: string;
};

export type TrendDirection = "ALTA" | "BAIXA" | "LATERAL";

export type TrendResult = {
  direction: TrendDirection;
  strength: number;
  evidences?: Evidence[];
};

export function analyzeTrend(
  candles: Candle[]
): TrendResult {
  if (candles.length < 20) {
    return {
      direction: "LATERAL",
      strength: 0,
    };
  }

  const validCandles = candles
    .map((candle) => ({
      open: Number(candle.open),
      high: Number(candle.high),
      low: Number(candle.low),
      close: Number(candle.close),
    }))
    .filter(
      (candle) =>
        Number.isFinite(candle.open) &&
        Number.isFinite(candle.high) &&
        Number.isFinite(candle.low) &&
        Number.isFinite(candle.close)
    );

  if (validCandles.length < 20) {
    return {
      direction: "LATERAL",
      strength: 0,
    };
  }

  const recent =
    validCandles.slice(-30);

  const closes =
    recent.map(
      (candle) =>
        candle.close
    );

  const first =
    closes[0];

  const last =
    closes[closes.length - 1];

  if (
    !Number.isFinite(first) ||
    !Number.isFinite(last) ||
    first <= 0
  ) {
    return {
      direction: "LATERAL",
      strength: 0,
    };
  }

  /*
   * ============================================================
   * MOVIMENTO
   * ============================================================
   */

  const midpointIndex =
    Math.floor(
      closes.length / 2
    );

  const midpointCloses =
    closes.slice(
      midpointIndex
    );

  const midpoint =
    midpointCloses.reduce(
      (sum, value) =>
        sum + value,
      0
    ) /
    midpointCloses.length;

  const average =
    closes.reduce(
      (sum, value) =>
        sum + value,
      0
    ) /
    closes.length;

  const movementPercent =
    ((last - first) /
      first) *
    100;

  const recentMovementPercent =
    ((last - midpoint) /
      midpoint) *
    100;

  const distanceFromAveragePercent =
    ((last - average) /
      average) *
    100;

  /*
   * ============================================================
   * CONSISTÊNCIA
   * ============================================================
   */

  let bullishMovements = 0;
  let bearishMovements = 0;

  for (
    let i = 1;
    i < closes.length;
    i++
  ) {
    if (
      closes[i] >
      closes[i - 1]
    ) {
      bullishMovements++;
    } else if (
      closes[i] <
      closes[i - 1]
    ) {
      bearishMovements++;
    }
  }

  const totalMovements =
    bullishMovements +
    bearishMovements;

  const bullishConsistency =
    totalMovements > 0
      ? bullishMovements /
        totalMovements
      : 0.5;

  const bearishConsistency =
    totalMovements > 0
      ? bearishMovements /
        totalMovements
      : 0.5;

  const consistencyDifference =
    Math.abs(
      bullishConsistency -
        bearishConsistency
    );

  /*
   * ============================================================
   * FORÇA (NORMALIZADA POR ATR + ALINHAMENTO EMA 9/21)
   * Evita saturação em ativos voláteis (Cripto/Ouro) e ruído em Forex.
   * ============================================================
   */

  const avgBarRange =
    recent.reduce((sum, c) => sum + Math.max(0, c.high - c.low), 0) /
      recent.length || Math.abs(first) * 0.0005;
  const netMoveInAtr = avgBarRange > 0 ? Math.abs(last - first) / avgBarRange : 0;
  const recentMoveInAtr = avgBarRange > 0 ? Math.abs(last - midpoint) / avgBarRange : 0;
  const distAvgInAtr = avgBarRange > 0 ? Math.abs(last - average) / avgBarRange : 0;

  // EMAs 9 e 21 rápidas para validação estrutural de direção
  const calcEma = (arr: number[], period: number) => {
    const p = Math.min(period, arr.length);
    const k = 2 / (p + 1);
    let ema = arr.slice(0, p).reduce((a, b) => a + b, 0) / p;
    for (let i = p; i < arr.length; i++) ema = arr[i] * k + ema * (1 - k);
    return ema;
  };
  const ema9 = calcEma(closes, 9);
  const ema21 = calcEma(closes, 21);
  const emaBullAligned = ema9 > ema21 && last >= ema21;
  const emaBearAligned = ema9 < ema21 && last <= ema21;

  // Combina deslocamento normalizado por ATR (não satura em cripto) com deslocamento percentual mínimo
  const movementScore = Math.min(35, Math.min(netMoveInAtr * 7, Math.abs(movementPercent) * 100));
  const recentScore = Math.min(25, Math.min(recentMoveInAtr * 8, Math.abs(recentMovementPercent) * 140));
  const averageScore = Math.min(15, Math.min(distAvgInAtr * 7, Math.abs(distanceFromAveragePercent) * 100));
  const consistencyScore = consistencyDifference * 25;
  const emaBonus =
    (movementPercent > 0 && emaBullAligned) || (movementPercent < 0 && emaBearAligned) ? 8 : 0;

  const rawStrength =
    movementScore +
    recentScore +
    averageScore +
    consistencyScore +
    emaBonus;

  /*
   * ============================================================
   * FILTRO DE MERCADO LATERAL
   * Exige movimento real tanto percentual quanto em múltiplos de ATR.
   * ============================================================
   */

  const minimumMovement =
    0.008;

  const minimumRecentMovement =
    0.003;

  const minimumConsistency =
    0.08;

  const sufficientAtrDisplacement = netMoveInAtr >= 1.1 || recentMoveInAtr >= 0.75;

  const bullishMovement =
    movementPercent > minimumMovement && sufficientAtrDisplacement;

  const bearishMovement =
    movementPercent < -minimumMovement && sufficientAtrDisplacement;

  const bullishRecent =
    recentMovementPercent > minimumRecentMovement && recentMoveInAtr >= 0.65;

  const bearishRecent =
    recentMovementPercent < -minimumRecentMovement && recentMoveInAtr >= 0.65;

  const bullishConsistencyValid =
    bullishConsistency >=
    0.5 +
      minimumConsistency;

  const bearishConsistencyValid =
    bearishConsistency >=
    0.5 +
      minimumConsistency;

  /*
   * ============================================================
   * DIREÇÃO
   * ============================================================
   */

  let direction:
    | "ALTA"
    | "BAIXA"
    | "LATERAL" =
    "LATERAL";

  const bullishEvidence =
    (
      bullishMovement &&
      bullishConsistencyValid
    ) ||
    (
      bullishRecent &&
      bullishConsistencyValid
    );

  const bearishEvidence =
    (
      bearishMovement &&
      bearishConsistencyValid
    ) ||
    (
      bearishRecent &&
      bearishConsistencyValid
    );

  if (
    bullishEvidence &&
    !bearishEvidence
  ) {
    direction =
      "ALTA";
  } else if (
    bearishEvidence &&
    !bullishEvidence
  ) {
    direction =
      "BAIXA";
  }

  /*
   * ============================================================
   * CONFLITO DE DIREÇÃO
   *
   * Se o movimento geral aponta para um lado, mas o movimento
   * recente aponta fortemente para o outro, evitamos classificar
   * como tendência forte.
   * ============================================================
   */

  const conflictingMovement =
    (
      movementPercent >
        minimumMovement &&
      recentMovementPercent <
        -minimumRecentMovement
    ) ||
    (
      movementPercent <
        -minimumMovement &&
      recentMovementPercent >
        minimumRecentMovement
    );

  if (
    conflictingMovement &&
    consistencyDifference <
      0.16
  ) {
    direction =
      "LATERAL";
  }

  /*
   * ============================================================
   * MERCADO SEM MOVIMENTO SUFICIENTE
   * ============================================================
   */

  if (
    Math.abs(
      movementPercent
    ) <
      minimumMovement &&
    Math.abs(
      recentMovementPercent
    ) <
      minimumRecentMovement
  ) {
    direction =
      "LATERAL";
  }

  /*
   * ============================================================
   * CONFIANÇA DA TENDÊNCIA
   * ============================================================
   */

  let strength =
    Math.min(
      100,
      Math.round(
        rawStrength
      )
    );

  /*
   * Tendência lateral nunca recebe força de tendência alta.
   */

  if (
    direction ===
    "LATERAL"
  ) {
    strength =
      Math.min(
        strength,
        35
      );
  }

  /*
   * Se a consistência for muito próxima de 50/50, reduzimos
   * a força mesmo que o movimento percentual seja significativo.
   */

  if (
    consistencyDifference <
    0.08
  ) {
    strength =
      Math.min(
        strength,
        45
      );
  }

  /*
   * Se existe movimento recente contrário ao movimento geral,
   * reduzimos a força da tendência.
   */

  if (
    conflictingMovement
  ) {
    strength =
      Math.min(
        strength,
        50
      );
  }

  const lastIndex = candles.length - 1;
  const evidences: Evidence[] = [];
  if (direction !== "LATERAL" && strength >= 30 && lastIndex >= 0) {
    evidences.push({
      id: `trend_${lastIndex}_${direction}`,
      type: "TREND",
      direction: direction === "ALTA" ? "BULLISH" : "BEARISH",
      strength,
      confidence: Math.min(1.0, Math.max(0.3, strength / 100)),
      source: "trend_detector",
      occurrenceIndex: Math.max(0, lastIndex - 20),
      confirmationIndex: lastIndex,
      analysisRange: {
        startIndex: Math.max(0, lastIndex - 30),
        endIndex: lastIndex,
      },
      observableAt: candles[lastIndex].datetime,
      isConfirmed: true,
      independent: true,
      metadata: {
        movementPercent: Number(movementPercent.toFixed(4)),
        recentMovementPercent: Number(recentMovementPercent.toFixed(4)),
        bullishConsistency: Number(bullishConsistency.toFixed(3)),
        bearishConsistency: Number(bearishConsistency.toFixed(3)),
      },
    });
  }

  return {
    direction,
    strength,
    evidences,
  };
}