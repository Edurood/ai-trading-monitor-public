/**
 * supertrend.ts
 *
 * Implementação matemática profissional do indicador SuperTrend baseado em ATR.
 *
 * Fórmula clássica:
 * - hl2 = (high + low) / 2
 * - ATR = Wilder's RMA do True Range sobre o período
 * - Upper Band = hl2 + (multiplier * ATR)
 * - Lower Band = hl2 - (multiplier * ATR)
 * - Trailing Ratchet Band:
 *   - Lower Band nunca decresce durante tendência de alta
 *   - Upper Band nunca cresce durante tendência de baixa
 * - Sinais de Inversão (BUY / SELL) quando o preço fecha além da banda trailing.
 */

import { Candle } from "@/components/AnalysisPipeline";

export interface SuperTrendPoint {
  index: number;
  datetime: string;
  value: number;
  direction: "UP" | "DOWN";
  upperBand: number;
  lowerBand: number;
}

export interface SuperTrendSignal {
  index: number;
  datetime: string;
  price: number;
  type: "BUY" | "SELL";
}

export interface SuperTrendResult {
  points: SuperTrendPoint[];
  currentDirection: "UP" | "DOWN";
  currentValue: number;
  signals: SuperTrendSignal[];
  atr: number;
  period: number;
  multiplier: number;
}

export function calculateSuperTrend(
  candles: Candle[],
  options: {
    period?: number;
    multiplier?: number;
  } = {}
): SuperTrendResult {
  const period = options.period ?? 10;
  const multiplier = options.multiplier ?? 3.0;

  if (!candles || candles.length === 0) {
    return {
      points: [],
      currentDirection: "UP",
      currentValue: 0,
      signals: [],
      atr: 0,
      period,
      multiplier,
    };
  }

  const n = candles.length;
  const highs = candles.map((c) => Number(c.high));
  const lows = candles.map((c) => Number(c.low));
  const closes = candles.map((c) => Number(c.close));

  // 1. Calcula True Range (TR)
  const tr: number[] = new Array(n);
  tr[0] = highs[0] - lows[0];
  for (let i = 1; i < n; i++) {
    const hl = highs[i] - lows[i];
    const hc = Math.abs(highs[i] - closes[i - 1]);
    const lc = Math.abs(lows[i] - closes[i - 1]);
    tr[i] = Math.max(hl, hc, lc);
  }

  // 2. Calcula ATR com suavização Wilder's RMA
  const atrArr: number[] = new Array(n);
  let trSum = 0;
  const initPeriod = Math.min(period, n);
  for (let i = 0; i < initPeriod; i++) {
    trSum += tr[i];
  }
  let currentAtr = trSum / (initPeriod || 1);
  atrArr[initPeriod - 1] = currentAtr;

  for (let i = 0; i < initPeriod - 1; i++) {
    atrArr[i] = currentAtr;
  }

  for (let i = initPeriod; i < n; i++) {
    currentAtr = (currentAtr * (period - 1) + tr[i]) / period;
    atrArr[i] = currentAtr;
  }

  // 3. Bandas básicas e trailing bands
  const basicUpper: number[] = new Array(n);
  const basicLower: number[] = new Array(n);
  const finalUpper: number[] = new Array(n);
  const finalLower: number[] = new Array(n);
  const superTrendArr: number[] = new Array(n);
  const directionArr: ("UP" | "DOWN")[] = new Array(n);
  const signals: SuperTrendSignal[] = [];

  for (let i = 0; i < n; i++) {
    const hl2 = (highs[i] + lows[i]) / 2;
    const bandAtr = atrArr[i] || (highs[i] - lows[i]);
    basicUpper[i] = hl2 + multiplier * bandAtr;
    basicLower[i] = hl2 - multiplier * bandAtr;

    if (i === 0) {
      finalUpper[i] = basicUpper[i];
      finalLower[i] = basicLower[i];
      directionArr[i] = closes[i] >= hl2 ? "UP" : "DOWN";
      superTrendArr[i] = directionArr[i] === "UP" ? finalLower[i] : finalUpper[i];
      continue;
    }

    // Trailing ratchet para a banda superior
    if (basicUpper[i] < finalUpper[i - 1] || closes[i - 1] > finalUpper[i - 1]) {
      finalUpper[i] = basicUpper[i];
    } else {
      finalUpper[i] = finalUpper[i - 1];
    }

    // Trailing ratchet para a banda inferior
    if (basicLower[i] > finalLower[i - 1] || closes[i - 1] < finalLower[i - 1]) {
      finalLower[i] = basicLower[i];
    } else {
      finalLower[i] = finalLower[i - 1];
    }

    // Determina direção e valor
    const prevDir = directionArr[i - 1];
    let curDir: "UP" | "DOWN" = prevDir;

    if (prevDir === "UP") {
      if (closes[i] < finalLower[i - 1]) {
        curDir = "DOWN";
        signals.push({
          index: i,
          datetime: candles[i].datetime,
          price: closes[i],
          type: "SELL",
        });
      } else {
        curDir = "UP";
      }
    } else {
      // prevDir === "DOWN"
      if (closes[i] > finalUpper[i - 1]) {
        curDir = "UP";
        signals.push({
          index: i,
          datetime: candles[i].datetime,
          price: closes[i],
          type: "BUY",
        });
      } else {
        curDir = "DOWN";
      }
    }

    directionArr[i] = curDir;
    superTrendArr[i] = curDir === "UP" ? finalLower[i] : finalUpper[i];
  }

  const points: SuperTrendPoint[] = candles.map((c, i) => ({
    index: i,
    datetime: c.datetime,
    value: Number(superTrendArr[i].toFixed(6)),
    direction: directionArr[i],
    upperBand: Number(finalUpper[i].toFixed(6)),
    lowerBand: Number(finalLower[i].toFixed(6)),
  }));

  const lastIdx = n - 1;
  const currentDirection = directionArr[lastIdx] ?? "UP";
  const currentValue = points[lastIdx]?.value ?? 0;
  const lastAtr = atrArr[lastIdx] ?? 0;

  return {
    points,
    currentDirection,
    currentValue,
    signals,
    atr: lastAtr,
    period,
    multiplier,
  };
}
