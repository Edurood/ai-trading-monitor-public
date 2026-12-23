/**
 * marketRegime.ts
 *
 * Classificador Quantitativo de Regime de Mercado (100% Causal / Zero Lookahead).
 *
 * Indicadores implementados:
 * - Wilder ADX(14) + +DI / -DI: mede força direcional real independente da direção.
 * - Choppiness Index (CHOP 14): distingue tendências limpas (< 38.2) de consolidações ruidosas (> 61.8).
 * - Kaufman Efficiency Ratio (ER 14): razão entre deslocamento líquido e ruído total percorrido (0 a 1).
 * - Alinhamento e inclinação normalizada por ATR das EMAs 9, 21 e 50.
 */

import type { Candle } from "@/components/AnalysisPipeline";

export type MarketRegimeType =
  | "STRONG_TREND_UP"
  | "STRONG_TREND_DOWN"
  | "MODERATE_TREND_UP"
  | "MODERATE_TREND_DOWN"
  | "RANGING"
  | "CHOPPY_NOISE"
  | "VOLATILE_CHAOS";

export interface MarketRegimeResult {
  regime: MarketRegimeType;
  adx: number;
  plusDI: number;
  minusDI: number;
  choppinessIndex: number; // 0 a 100 (>61.8 = lateral/ruído, <38.2 = tendência limpa)
  efficiencyRatio: number; // 0 a 1 (>0.35 = direcional, <0.18 = ruído)
  ema9: number | null;
  ema21: number | null;
  ema50: number | null;
  ema200: number | null;
  ema200Trend: "ABOVE" | "BELOW" | "NEUTRAL";
  contextMode: "TREND" | "RANGE" | "TRANSITION";
  emaAlignment: "BULLISH" | "BEARISH" | "MIXED";
  ema21SlopeAtr: number; // inclinação da EMA21 em múltiplos de ATR
  atr: number;
  isTrending: boolean;
  isChoppy: boolean;
  isRanging: boolean;
  /** Detecta caixa lateral de curto prazo (últimas 6 velas alternando verde/vermelha sem deslocamento) */
  isMicroChop: boolean;
  /** Detecta impulso recente forte contrário (ex.: reversão em V logo após fundo/topo) */
  recentCounterImpulse: "BULLISH_IMPULSE" | "BEARISH_IMPULSE" | "NONE";
  /** Direção, pavios, corpo/ATR e sequência da última vela consolidada (anti-perseguição e pullback controlado) */
  lastCandleDirection: "BULL" | "BEAR" | "DOJI";
  lastCandleUpperWickRatio: number;
  lastCandleLowerWickRatio: number;
  lastCandleBodyToAtr: number;
  bullStreak: number;
  bearStreak: number;
  trendDirection: "ALTA" | "BAIXA" | "LATERAL";
  summary: string;
}

function computeEMASeries(values: number[], period: number): number[] {
  if (values.length < period) return [];
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let ema = sum / period;
  const out = new Array<number>(values.length).fill(NaN);
  out[period - 1] = ema;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function analyzeMarketRegime(
  candles: Candle[],
  period = 14
): MarketRegimeResult {
  const n = candles.length;
  if (n < 15) {
    return {
      regime: "RANGING",
      adx: 15,
      plusDI: 15,
      minusDI: 15,
      choppinessIndex: 55,
      efficiencyRatio: 0.2,
      ema9: null,
      ema21: null,
      ema50: null,
      ema200: null,
      ema200Trend: "NEUTRAL",
      contextMode: "RANGE",
      emaAlignment: "MIXED",
      ema21SlopeAtr: 0,
      atr: 0,
      isTrending: false,
      isChoppy: false,
      isRanging: true,
      isMicroChop: false,
      recentCounterImpulse: "NONE",
      lastCandleDirection: "DOJI",
      lastCandleUpperWickRatio: 0,
      lastCandleLowerWickRatio: 0,
      lastCandleBodyToAtr: 0,
      bullStreak: 0,
      bearStreak: 0,
      trendDirection: "LATERAL",
      summary: "Histórico insuficiente para classificação de regime",
    };
  }

  const highs = new Array<number>(n);
  const lows = new Array<number>(n);
  const closes = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    highs[i] = Number(candles[i].high);
    lows[i] = Number(candles[i].low);
    closes[i] = Number(candles[i].close);
  }

  // 1. True Range, +DM, -DM
  const tr = new Array<number>(n).fill(0);
  const plusDM = new Array<number>(n).fill(0);
  const minusDM = new Array<number>(n).fill(0);

  tr[0] = Math.max(0, highs[0] - lows[0]);
  for (let i = 1; i < n; i++) {
    const hl = highs[i] - lows[i];
    const hc = Math.abs(highs[i] - closes[i - 1]);
    const lc = Math.abs(lows[i] - closes[i - 1]);
    tr[i] = Math.max(hl, hc, lc);

    const upMove = highs[i] - highs[i - 1];
    const downMove = lows[i - 1] - lows[i];
    plusDM[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDM[i] = downMove > upMove && downMove > 0 ? downMove : 0;
  }

  const effPeriod = Math.min(period, Math.max(5, n - 1));

  // 2. Wilder Smoothing (RMA) para ATR, +DI, -DI e ADX
  let smTR = 0;
  let smPlusDM = 0;
  let smMinusDM = 0;
  for (let i = 1; i <= effPeriod; i++) {
    smTR += tr[i];
    smPlusDM += plusDM[i];
    smMinusDM += minusDM[i];
  }

  const dxValues: number[] = [];
  let lastPlusDI = 0;
  let lastMinusDI = 0;

  const pushDX = () => {
    const pdi = smTR > 0 ? (100 * smPlusDM) / smTR : 0;
    const mdi = smTR > 0 ? (100 * smMinusDM) / smTR : 0;
    lastPlusDI = pdi;
    lastMinusDI = mdi;
    const diSum = pdi + mdi;
    const dx = diSum > 0 ? (100 * Math.abs(pdi - mdi)) / diSum : 0;
    dxValues.push(dx);
  };

  pushDX();
  for (let i = effPeriod + 1; i < n; i++) {
    smTR = smTR - smTR / effPeriod + tr[i];
    smPlusDM = smPlusDM - smPlusDM / effPeriod + plusDM[i];
    smMinusDM = smMinusDM - smMinusDM / effPeriod + minusDM[i];
    pushDX();
  }

  const atr = smTR / effPeriod;
  let adx = 0;
  if (dxValues.length >= effPeriod) {
    let sumDx = 0;
    for (let i = 0; i < effPeriod; i++) sumDx += dxValues[i];
    adx = sumDx / effPeriod;
    for (let i = effPeriod; i < dxValues.length; i++) {
      adx = (adx * (effPeriod - 1) + dxValues[i]) / effPeriod;
    }
  } else if (dxValues.length > 0) {
    adx = dxValues.reduce((acc, v) => acc + v, 0) / dxValues.length;
  }

  // 3. Choppiness Index (CHOP 14): 100 * LOG10(SUM(TR, N) / (MAX(H, N) - MIN(L, N))) / LOG10(N)
  const chopStart = Math.max(0, n - effPeriod);
  let sumTRChop = 0;
  let maxHighChop = -Infinity;
  let minLowChop = Infinity;
  for (let i = chopStart; i < n; i++) {
    sumTRChop += tr[i];
    if (highs[i] > maxHighChop) maxHighChop = highs[i];
    if (lows[i] < minLowChop) minLowChop = lows[i];
  }
  const chopSpan = maxHighChop - minLowChop;
  const chopCount = n - chopStart;
  let choppinessIndex = 50;
  if (chopSpan > 0 && sumTRChop > 0 && chopCount > 1) {
    choppinessIndex =
      (100 * Math.log10(sumTRChop / chopSpan)) / Math.log10(chopCount);
    choppinessIndex = Math.max(0, Math.min(100, choppinessIndex));
  } else {
    choppinessIndex = 80; // mercado completamente travado/plano
  }

  // 4. Kaufman Efficiency Ratio (ER 14)
  const erStart = Math.max(0, n - 1 - effPeriod);
  const netChange = Math.abs(closes[n - 1] - closes[erStart]);
  let pathLength = 0;
  for (let i = erStart + 1; i < n; i++) {
    pathLength += Math.abs(closes[i] - closes[i - 1]);
  }
  const efficiencyRatio = pathLength > 0 ? Math.min(1, netChange / pathLength) : 0;

  // 5. EMAs 9, 21, 50, 200 e inclinação da EMA21 normalizada pelo ATR
  const ema9Series = computeEMASeries(closes, 9);
  const ema21Series = computeEMASeries(closes, 21);
  const ema50Series = computeEMASeries(closes, 50);
  const ema200Series = computeEMASeries(closes, 200);

  const ema9 = ema9Series.length ? ema9Series[n - 1] : null;
  const ema21 = ema21Series.length ? ema21Series[n - 1] : null;
  const ema50 = ema50Series.length ? ema50Series[n - 1] : null;
  const ema200 = ema200Series.length && Number.isFinite(ema200Series[n - 1]) ? ema200Series[n - 1] : null;
  const ema200Trend: "ABOVE" | "BELOW" | "NEUTRAL" =
    ema200 === null
      ? "NEUTRAL"
      : closes[n - 1] > ema200
      ? "ABOVE"
      : closes[n - 1] < ema200
      ? "BELOW"
      : "NEUTRAL";

  let ema21SlopeAtr = 0;
  if (ema21 !== null && atr > 0 && n >= 26) {
    const prevEma21 = ema21Series[n - 6];
    if (Number.isFinite(prevEma21)) {
      ema21SlopeAtr = (ema21 - prevEma21) / (atr * 5);
    }
  }

  let emaAlignment: "BULLISH" | "BEARISH" | "MIXED" = "MIXED";
  const lastClose = closes[n - 1];
  if (ema9 !== null && ema21 !== null) {
    const bullStack = ema9 > ema21 && lastClose >= ema21 && (ema50 === null || ema21 >= ema50);
    const bearStack = ema9 < ema21 && lastClose <= ema21 && (ema50 === null || ema21 <= ema50);
    if (bullStack) emaAlignment = "BULLISH";
    else if (bearStack) emaAlignment = "BEARISH";
  }

  // 6. Verificação de caos de volatilidade (barras extremas recentes)
  const lastBarRange = highs[n - 1] - lows[n - 1];
  const isChaotic = atr > 0 && lastBarRange > atr * 3.2 && choppinessIndex > 55;

  // 7. Classificação consolidada do regime
  const bullDirectional = lastPlusDI > lastMinusDI || emaAlignment === "BULLISH";
  const bearDirectional = lastMinusDI > lastPlusDI || emaAlignment === "BEARISH";

  let regime: MarketRegimeType = "RANGING";
  let trendDirection: "ALTA" | "BAIXA" | "LATERAL" = "LATERAL";

  if (isChaotic) {
    regime = "VOLATILE_CHAOS";
    trendDirection = "LATERAL";
  } else if (choppinessIndex >= 61.8 && adx < 20 && efficiencyRatio < 0.25) {
    regime = "CHOPPY_NOISE";
    trendDirection = "LATERAL";
  } else if (adx >= 25 && choppinessIndex <= 50 && efficiencyRatio >= 0.30) {
    if (bullDirectional && !bearDirectional) {
      regime = "STRONG_TREND_UP";
      trendDirection = "ALTA";
    } else if (bearDirectional && !bullDirectional) {
      regime = "STRONG_TREND_DOWN";
      trendDirection = "BAIXA";
    } else if (lastPlusDI >= lastMinusDI) {
      regime = "STRONG_TREND_UP";
      trendDirection = "ALTA";
    } else {
      regime = "STRONG_TREND_DOWN";
      trendDirection = "BAIXA";
    }
  } else if (adx >= 18 && choppinessIndex < 58 && efficiencyRatio >= 0.20) {
    if (lastPlusDI > lastMinusDI && emaAlignment !== "BEARISH") {
      regime = "MODERATE_TREND_UP";
      trendDirection = "ALTA";
    } else if (lastMinusDI > lastPlusDI && emaAlignment !== "BULLISH") {
      regime = "MODERATE_TREND_DOWN";
      trendDirection = "BAIXA";
    } else {
      regime = "RANGING";
      trendDirection = "LATERAL";
    }
  } else {
    regime = choppinessIndex >= 61.8 ? "CHOPPY_NOISE" : "RANGING";
    trendDirection = "LATERAL";
  }

  // 6b. Detector de Caixa Lateral Curta (últimas 6 velas alternando cor sem deslocamento líquido)
  const shortLookback = Math.min(6, n - 1);
  let colorFlips6 = 0;
  let prevDir6 = 0;
  let shortPath = 0;
  for (let i = n - shortLookback; i < n; i++) {
    const o = Number(candles[i].open);
    const c = closes[i];
    const dir = c > o ? 1 : c < o ? -1 : 0;
    if (dir !== 0) {
      if (prevDir6 !== 0 && dir !== prevDir6) colorFlips6 += 1;
      prevDir6 = dir;
    }
    if (i > n - shortLookback) {
      shortPath += Math.abs(closes[i] - closes[i - 1]);
    }
  }
  const shortNet = Math.abs(closes[n - 1] - closes[n - shortLookback]);
  const shortER = shortPath > 0 ? Math.min(1, shortNet / shortPath) : 0;
  const isMicroChop =
    (colorFlips6 >= 3 && shortER < 0.28) ||
    (colorFlips6 >= 4 && shortER < 0.42 && !(adx >= 25 && choppinessIndex < 48));

  // 6c. Detector de Impulso Recente Contrário / Reversão em V (últimas 3 velas)
  const safeAtrVal = atr > 0 ? atr : Math.max(highs[n - 1] - lows[n - 1], closes[n - 1] * 0.0008);
  let recentCounterImpulse: "BULLISH_IMPULSE" | "BEARISH_IMPULSE" | "NONE" = "NONE";
  if (n >= 4 && safeAtrVal > 0) {
    let maxBullBody = 0;
    let maxBearBody = 0;
    for (let i = n - 3; i < n; i++) {
      const o = Number(candles[i].open);
      const c = closes[i];
      if (c > o) maxBullBody = Math.max(maxBullBody, c - o);
      else if (o > c) maxBearBody = Math.max(maxBearBody, o - c);
    }
    const net3 = closes[n - 1] - closes[n - 4];
    const bullTrig = maxBullBody >= safeAtrVal * 1.35 || net3 >= safeAtrVal * 1.25;
    const bearTrig = maxBearBody >= safeAtrVal * 1.35 || net3 <= -safeAtrVal * 1.25;
    if (bullTrig && bearTrig) {
      recentCounterImpulse = net3 >= 0 ? "BULLISH_IMPULSE" : "BEARISH_IMPULSE";
    } else if (bullTrig) {
      recentCounterImpulse = "BULLISH_IMPULSE";
    } else if (bearTrig) {
      recentCounterImpulse = "BEARISH_IMPULSE";
    }
  }

  // 6d. Direção, pavios, corpo/ATR e sequência de velas consecutivas (anti-perseguição)
  const lastO = Number(candles[n - 1].open);
  const lastC = closes[n - 1];
  const lastH = highs[n - 1];
  const lastL = lows[n - 1];
  const lastRange = Math.max(lastH - lastL, 1e-9);
  const lastBody = Math.abs(lastC - lastO);
  const lastCandleUpperWickRatio = (lastH - Math.max(lastO, lastC)) / lastRange;
  const lastCandleLowerWickRatio = (Math.min(lastO, lastC) - lastL) / lastRange;
  const lastCandleBodyToAtr = safeAtrVal > 0 ? lastBody / safeAtrVal : 0;
  const lastCandleDirection: "BULL" | "BEAR" | "DOJI" =
    lastBody <= lastRange * 0.12 ? "DOJI" : lastC > lastO ? "BULL" : "BEAR";

  let bullStreak = 0;
  for (let i = n - 1; i >= Math.max(0, n - 8); i--) {
    if (closes[i] > Number(candles[i].open)) bullStreak += 1;
    else break;
  }
  let bearStreak = 0;
  for (let i = n - 1; i >= Math.max(0, n - 8); i--) {
    if (closes[i] < Number(candles[i].open)) bearStreak += 1;
    else break;
  }

  const isTrending =
    regime === "STRONG_TREND_UP" ||
    regime === "STRONG_TREND_DOWN" ||
    regime === "MODERATE_TREND_UP" ||
    regime === "MODERATE_TREND_DOWN";
  const isChoppy = regime === "CHOPPY_NOISE" || regime === "VOLATILE_CHAOS";
  const isRanging = regime === "RANGING";
  const contextMode: "TREND" | "RANGE" | "TRANSITION" =
    adx >= 25 && !isChoppy ? "TREND" : adx < 20 ? "RANGE" : "TRANSITION";

  const summary =
    regime === "STRONG_TREND_UP"
      ? `Tendência Forte de Alta (ADX ${adx.toFixed(1)}, CHOP ${choppinessIndex.toFixed(1)}, ER ${(efficiencyRatio * 100).toFixed(0)}%)`
      : regime === "STRONG_TREND_DOWN"
      ? `Tendência Forte de Baixa (ADX ${adx.toFixed(1)}, CHOP ${choppinessIndex.toFixed(1)}, ER ${(efficiencyRatio * 100).toFixed(0)}%)`
      : regime === "MODERATE_TREND_UP"
      ? `Tendência Moderada de Alta (ADX ${adx.toFixed(1)}, CHOP ${choppinessIndex.toFixed(1)})`
      : regime === "MODERATE_TREND_DOWN"
      ? `Tendência Moderada de Baixa (ADX ${adx.toFixed(1)}, CHOP ${choppinessIndex.toFixed(1)})`
      : regime === "CHOPPY_NOISE"
      ? `Mercado Travado / Ruído (CHOP ${choppinessIndex.toFixed(1)} > 61.8, ADX ${adx.toFixed(1)})`
      : regime === "VOLATILE_CHAOS"
      ? `Volatilidade Caótica / Spike (Barra ${(lastBarRange / (atr || 1)).toFixed(1)}× ATR)`
      : `Consolidação / Range Estruturado (ADX ${adx.toFixed(1)}, CHOP ${choppinessIndex.toFixed(1)})`;

  return {
    regime,
    adx: Number(adx.toFixed(2)),
    plusDI: Number(lastPlusDI.toFixed(2)),
    minusDI: Number(lastMinusDI.toFixed(2)),
    choppinessIndex: Number(choppinessIndex.toFixed(2)),
    efficiencyRatio: Number(efficiencyRatio.toFixed(3)),
    ema9,
    ema21,
    ema50,
    ema200,
    ema200Trend,
    contextMode,
    emaAlignment,
    ema21SlopeAtr: Number(ema21SlopeAtr.toFixed(3)),
    atr,
    isTrending,
    isChoppy,
    isRanging,
    isMicroChop,
    recentCounterImpulse,
    lastCandleDirection,
    lastCandleUpperWickRatio: Number(lastCandleUpperWickRatio.toFixed(3)),
    lastCandleLowerWickRatio: Number(lastCandleLowerWickRatio.toFixed(3)),
    lastCandleBodyToAtr: Number(lastCandleBodyToAtr.toFixed(3)),
    bullStreak,
    bearStreak,
    trendDirection,
    summary,
  };
}
