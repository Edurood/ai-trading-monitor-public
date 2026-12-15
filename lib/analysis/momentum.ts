/**
 * momentum.ts
 *
 * Motor Quantitativo de Momentum, Divergências, Sobre-extensão e Qualidade da Barra de Gatilho.
 * 100% Causal (usa apenas candles até o índice atual, sem lookahead).
 *
 * Indicadores:
 * - Wilder RSI(14) (tratamento seguro de flat markets -> 50)
 * - MACD(12, 26, 9) + direção e aceleração do histograma
 * - Detector causal de Divergência Regular e Oculta (Bullish/Bearish) em pivôs confirmados
 * - Filtro Anti-Chasing (distância da EMA21 em múltiplos de ATR + extremos de RSI)
 * - Auditoria de Qualidade do Candle Gatilho (pavio contrário, corpo mínimo, barra de clímax)
 */

import type { Candle } from "@/components/AnalysisPipeline";

export type DivergenceType =
  | "REGULAR_BULLISH"
  | "REGULAR_BEARISH"
  | "HIDDEN_BULLISH"
  | "HIDDEN_BEARISH"
  | "NONE";

export interface TriggerCandleQuality {
  bodyRatio: number; // 0..1
  upperWickRatio: number; // 0..1
  lowerWickRatio: number; // 0..1
  rangeToAtr: number;
  isClimaxBar: boolean; // barra extrema > 2.5x ATR (risco alto de exaustão)
  isIndecisionBar: boolean; // corpo < 18% do range
  hasHeavyUpperRejection: boolean; // pavio superior > 48% (perigo para CALL)
  hasHeavyLowerRejection: boolean; // pavio inferior > 48% (perigo para PUT)
  direction: "ALTA" | "BAIXA" | "DOJI";
}

export interface MomentumAnalysisResult {
  rsi: number;
  rsiZone: "OVERBOUGHT" | "OVERSOLD" | "BULLISH_ZONE" | "BEARISH_ZONE" | "NEUTRAL";
  macdLine: number;
  macdSignal: number;
  macdHistogram: number;
  macdMomentum: "BULLISH" | "BEARISH" | "NEUTRAL";
  macdAccelerating: boolean;
  divergence: DivergenceType;
  distanceFromEma21Atr: number; // positivo = acima da EMA21, negativo = abaixo
  isOverextendedUp: boolean; // risco de topo / chasing em CALL
  isOverextendedDown: boolean; // risco de fundo / chasing em PUT
  triggerCandle: TriggerCandleQuality;
  relativeVolume: number | null; // RVOL se volume real estiver disponível
  vwap: number | null;
  priceVsVwap: "ABOVE" | "BELOW" | "NEUTRAL";
}

function emaSeries(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let ema = sum / period;
  out[period - 1] = ema;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function calculateWilderRSISeries(closes: number[], period = 14): number[] {
  const n = closes.length;
  const out = new Array<number>(n).fill(NaN);
  if (n <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gainSum += diff;
    else lossSum -= diff;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  const toRsi = (g: number, l: number) => {
    if (g === 0 && l === 0) return 50;
    if (l === 0) return 100;
    if (g === 0) return 0;
    const rs = g / l;
    return 100 - 100 / (1 + rs);
  };

  out[period] = toRsi(avgGain, avgLoss);
  for (let i = period + 1; i < n; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = toRsi(avgGain, avgLoss);
  }
  return out;
}

function detectCausalDivergence(
  highs: number[],
  lows: number[],
  rsiSeries: number[],
  lookback = 35
): DivergenceType {
  const n = highs.length;
  if (n < 20) return "NONE";
  const start = Math.max(2, n - lookback);
  // Pivôs estritamente confirmados (pelo menos 2 candles à direita até n-1)
  const pivotLows: { idx: number; price: number; rsi: number }[] = [];
  const pivotHighs: { idx: number; price: number; rsi: number }[] = [];

  for (let i = start; i <= n - 3; i++) {
    const r = rsiSeries[i];
    if (!Number.isFinite(r)) continue;
    const isLow =
      lows[i] <= lows[i - 1] &&
      lows[i] <= lows[i - 2] &&
      lows[i] <= lows[i + 1] &&
      lows[i] <= lows[i + 2];
    const isHigh =
      highs[i] >= highs[i - 1] &&
      highs[i] >= highs[i - 2] &&
      highs[i] >= highs[i + 1] &&
      highs[i] >= highs[i + 2];

    if (isLow) pivotLows.push({ idx: i, price: lows[i], rsi: r });
    if (isHigh) pivotHighs.push({ idx: i, price: highs[i], rsi: r });
  }

  // Checa somente divergência recente (último pivô dentro dos últimos 10 candles)
  if (pivotLows.length >= 2) {
    const prev = pivotLows[pivotLows.length - 2];
    const curr = pivotLows[pivotLows.length - 1];
    if (n - 1 - curr.idx <= 10 && curr.idx - prev.idx >= 3) {
      // Regular Bullish: Preço faz fundo mais baixo, RSI faz fundo mais alto (em região <= 45)
      if (curr.price < prev.price && curr.rsi > prev.rsi + 2.5 && prev.rsi <= 45) {
        return "REGULAR_BULLISH";
      }
      // Hidden Bullish: Preço faz fundo mais alto, RSI faz fundo mais baixo (continuação de alta)
      if (curr.price > prev.price && curr.rsi < prev.rsi - 2.5 && curr.rsi <= 55) {
        return "HIDDEN_BULLISH";
      }
    }
  }

  if (pivotHighs.length >= 2) {
    const prev = pivotHighs[pivotHighs.length - 2];
    const curr = pivotHighs[pivotHighs.length - 1];
    if (n - 1 - curr.idx <= 10 && curr.idx - prev.idx >= 3) {
      // Regular Bearish: Preço faz topo mais alto, RSI faz topo mais baixo (em região >= 55)
      if (curr.price > prev.price && curr.rsi < prev.rsi - 2.5 && prev.rsi >= 55) {
        return "REGULAR_BEARISH";
      }
      // Hidden Bearish: Preço faz topo mais baixo, RSI faz topo mais alto (continuação de baixa)
      if (curr.price < prev.price && curr.rsi > prev.rsi + 2.5 && curr.rsi >= 45) {
        return "HIDDEN_BEARISH";
      }
    }
  }

  return "NONE";
}

export function analyzeMomentum(
  candles: Candle[],
  atrOverride?: number
): MomentumAnalysisResult {
  const n = candles.length;
  const emptyTrigger: TriggerCandleQuality = {
    bodyRatio: 0.5,
    upperWickRatio: 0.25,
    lowerWickRatio: 0.25,
    rangeToAtr: 1,
    isClimaxBar: false,
    isIndecisionBar: false,
    hasHeavyUpperRejection: false,
    hasHeavyLowerRejection: false,
    direction: "DOJI",
  };

  if (n < 15) {
    return {
      rsi: 50,
      rsiZone: "NEUTRAL",
      macdLine: 0,
      macdSignal: 0,
      macdHistogram: 0,
      macdMomentum: "NEUTRAL",
      macdAccelerating: false,
      divergence: "NONE",
      distanceFromEma21Atr: 0,
      isOverextendedUp: false,
      isOverextendedDown: false,
      triggerCandle: emptyTrigger,
      relativeVolume: null,
      vwap: null,
      priceVsVwap: "NEUTRAL",
    };
  }

  const opens = new Array<number>(n);
  const highs = new Array<number>(n);
  const lows = new Array<number>(n);
  const closes = new Array<number>(n);
  const volumes = new Array<number>(n);
  let hasRealVolume = true;

  for (let i = 0; i < n; i++) {
    opens[i] = Number(candles[i].open);
    highs[i] = Number(candles[i].high);
    lows[i] = Number(candles[i].low);
    closes[i] = Number(candles[i].close);
    const v = candles[i].volume !== undefined ? Number(candles[i].volume) : NaN;
    if (Number.isFinite(v) && v > 0) {
      volumes[i] = v;
    } else {
      volumes[i] = 0;
      if (i >= n - 14) hasRealVolume = false;
    }
  }

  // ATR local se não fornecido
  let atr = atrOverride ?? 0;
  if (!Number.isFinite(atr) || atr <= 0) {
    const p = Math.min(14, n - 1);
    let sumTr = 0;
    for (let i = n - p; i < n; i++) {
      sumTr += Math.max(
        highs[i] - lows[i],
        Math.abs(highs[i] - closes[i - 1]),
        Math.abs(lows[i] - closes[i - 1])
      );
    }
    atr = p > 0 ? sumTr / p : Math.max(1e-6, closes[n - 1] * 0.001);
  }

  // 1. Wilder RSI(14)
  const rsiSeries = calculateWilderRSISeries(closes, 14);
  const rawRsi = rsiSeries[n - 1];
  const rsi = Number.isFinite(rawRsi) ? Number(rawRsi.toFixed(2)) : 50;
  const rsiZone: MomentumAnalysisResult["rsiZone"] =
    rsi >= 70
      ? "OVERBOUGHT"
      : rsi <= 30
      ? "OVERSOLD"
      : rsi >= 54
      ? "BULLISH_ZONE"
      : rsi <= 46
      ? "BEARISH_ZONE"
      : "NEUTRAL";

  // 2. MACD (12, 26, 9)
  const ema12 = emaSeries(closes, 12);
  const ema26 = emaSeries(closes, 26);
  const macdArr: number[] = [];
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(ema12[i]) && Number.isFinite(ema26[i])) {
      macdArr.push(ema12[i] - ema26[i]);
    }
  }
  const signalArr = emaSeries(macdArr, 9);
  const macdLine = macdArr.length ? macdArr[macdArr.length - 1] : 0;
  const macdSignal =
    signalArr.length && Number.isFinite(signalArr[signalArr.length - 1])
      ? signalArr[signalArr.length - 1]
      : macdLine;
  const macdHistogram = macdLine - macdSignal;
  const prevHistogram =
    macdArr.length >= 2 &&
    signalArr.length >= 2 &&
    Number.isFinite(signalArr[signalArr.length - 2])
      ? macdArr[macdArr.length - 2] - signalArr[signalArr.length - 2]
      : macdHistogram;

  const macdMomentum: MomentumAnalysisResult["macdMomentum"] =
    macdHistogram > 0 && macdLine >= macdSignal
      ? "BULLISH"
      : macdHistogram < 0 && macdLine <= macdSignal
      ? "BEARISH"
      : "NEUTRAL";
  const macdAccelerating =
    (macdHistogram > 0 && macdHistogram > prevHistogram) ||
    (macdHistogram < 0 && macdHistogram < prevHistogram);

  // 3. Divergência causal em pivôs
  const divergence = detectCausalDivergence(highs, lows, rsiSeries);

  // 4. Distância da EMA21 em ATR (Anti-Chasing)
  const ema21 = emaSeries(closes, Math.min(21, n));
  const lastEma21 = ema21[n - 1];
  const distanceFromEma21Atr =
    Number.isFinite(lastEma21) && atr > 0
      ? Number(((closes[n - 1] - lastEma21) / atr).toFixed(2))
      : 0;

  const isOverextendedUp =
    (distanceFromEma21Atr >= 2.2 && rsi >= 68) || rsi >= 78;
  const isOverextendedDown =
    (distanceFromEma21Atr <= -2.2 && rsi <= 32) || rsi <= 22;

  // 5. Qualidade da barra de gatilho (última vela fechada)
  const o = opens[n - 1];
  const h = highs[n - 1];
  const l = lows[n - 1];
  const c = closes[n - 1];
  const range = Math.max(h - l, 1e-9);
  const body = Math.abs(c - o);
  const upperWick = h - Math.max(o, c);
  const lowerWick = Math.min(o, c) - l;
  const bodyRatio = Number((body / range).toFixed(3));
  const upperWickRatio = Number((upperWick / range).toFixed(3));
  const lowerWickRatio = Number((lowerWick / range).toFixed(3));
  const rangeToAtr = atr > 0 ? Number((range / atr).toFixed(2)) : 1;

  const triggerCandle: TriggerCandleQuality = {
    bodyRatio,
    upperWickRatio,
    lowerWickRatio,
    rangeToAtr,
    isClimaxBar: rangeToAtr >= 2.5,
    isIndecisionBar: bodyRatio < 0.18 && upperWickRatio > 0.3 && lowerWickRatio > 0.3,
    hasHeavyUpperRejection: upperWickRatio >= 0.48 && upperWick > body * 1.15,
    hasHeavyLowerRejection: lowerWickRatio >= 0.48 && lowerWick > body * 1.15,
    direction: c > o ? "ALTA" : c < o ? "BAIXA" : "DOJI",
  };

  // 6. RVOL e VWAP de sessão (quando volume real estiver presente nos candles)
  let relativeVolume: number | null = null;
  let vwap: number | null = null;
  let priceVsVwap: "ABOVE" | "BELOW" | "NEUTRAL" = "NEUTRAL";

  if (hasRealVolume) {
    const volWindow = Math.min(20, n - 1);
    let avgVol = 0;
    for (let i = n - 1 - volWindow; i < n - 1; i++) avgVol += volumes[i];
    avgVol /= Math.max(1, volWindow);
    if (avgVol > 0) {
      relativeVolume = Number((volumes[n - 1] / avgVol).toFixed(2));
    }

    // VWAP da sessão atual (mesmo dia UTC do último candle ou últimos 48 candles)
    const lastDatePrefix = (candles[n - 1].datetime || "").slice(0, 10);
    let cumPV = 0;
    let cumV = 0;
    const vwapStart = Math.max(0, n - 60);
    for (let i = vwapStart; i < n; i++) {
      if (lastDatePrefix && candles[i].datetime && !candles[i].datetime.startsWith(lastDatePrefix)) {
        continue;
      }
      const tp = (highs[i] + lows[i] + closes[i]) / 3;
      cumPV += tp * volumes[i];
      cumV += volumes[i];
    }
    if (cumV > 0) {
      vwap = cumPV / cumV;
      const vwapBand = atr * 0.15;
      if (c > vwap + vwapBand) priceVsVwap = "ABOVE";
      else if (c < vwap - vwapBand) priceVsVwap = "BELOW";
    }
  }

  return {
    rsi,
    rsiZone,
    macdLine,
    macdSignal,
    macdHistogram,
    macdMomentum,
    macdAccelerating,
    divergence,
    distanceFromEma21Atr,
    isOverextendedUp,
    isOverextendedDown,
    triggerCandle,
    relativeVolume,
    vwap,
    priceVsVwap,
  };
}
