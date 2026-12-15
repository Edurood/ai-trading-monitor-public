/**
 * lib/analysis/institutionalEdge.ts
 *
 * Quatro ferramentas institucionais de alta validação matemática integradas
 * de forma ortogonal (sem conflitar com EMA/Tendência/ADX):
 * 1. Bandas de Bollinger (20, 2.0) + TTM Squeeze (Bollinger dentro de Keltner 20, 1.5×ATR)
 * 2. Liquidity Sweep / Stop Hunt (varredura de topo/fundo recente com fechamento de volta para dentro)
 * 3. Absorção Real de Volume (Spike de volume >= 1.6× média combinado com pavio de defesa)
 * 4. Níveis de Sessão / Máxima & Mínima do Range Amplo (PDH / PDL / High-Low 24h)
 */

import type { Candle } from "@/components/AnalysisPipeline";

export type BollingerSignalType =
  | "LOWER_BAND_REJECTION"
  | "UPPER_BAND_REJECTION"
  | "OUTSIDE_UPPER"
  | "OUTSIDE_LOWER"
  | "NEUTRAL";

export type LiquiditySweepType = "BULLISH_SWEEP" | "BEARISH_SWEEP" | "NONE";

export type VolumeAbsorptionType = "BULLISH_ABSORPTION" | "BEARISH_ABSORPTION" | "NONE";

export interface InstitutionalEdgeAnalysis {
  bollinger: {
    upper: number;
    middle: number;
    lower: number;
    percentB: number;
    bandwidthPct: number;
    isSqueeze: boolean;
    signal: BollingerSignalType;
  };
  liquiditySweep: {
    type: LiquiditySweepType;
    sweptLevel: number | null;
    description: string | null;
  };
  volumeAbsorption: {
    type: VolumeAbsorptionType;
    volumeRatio: number | null;
    description: string | null;
  };
  sessionLevels: {
    sessionHigh: number | null;
    sessionLow: number | null;
    callDefense: boolean;
    putDefense: boolean;
    callBlockedByHigh: boolean;
    putBlockedByLow: boolean;
  };
  summary: string;
}

export function analyzeInstitutionalEdge(
  candles: Candle[],
  atr: number
): InstitutionalEdgeAnalysis {
  const empty: InstitutionalEdgeAnalysis = {
    bollinger: {
      upper: 0,
      middle: 0,
      lower: 0,
      percentB: 0.5,
      bandwidthPct: 0,
      isSqueeze: false,
      signal: "NEUTRAL",
    },
    liquiditySweep: { type: "NONE", sweptLevel: null, description: null },
    volumeAbsorption: { type: "NONE", volumeRatio: null, description: null },
    sessionLevels: {
      sessionHigh: null,
      sessionLow: null,
      callDefense: false,
      putDefense: false,
      callBlockedByHigh: false,
      putBlockedByLow: false,
    },
    summary: "Sem gatilho extra de borda institucional",
  };

  if (!candles || candles.length < 22) return empty;

  const n = candles.length;
  const last = candles[n - 1];
  const open = Number(last.open);
  const high = Number(last.high);
  const low = Number(last.low);
  const close = Number(last.close);
  if (!Number.isFinite(close) || close <= 0) return empty;

  const safeAtr =
    Number.isFinite(atr) && atr > 0
      ? atr
      : Math.max(Math.abs(high - low), close * 0.0008);
  const range = Math.max(high - low, 1e-9);
  const upperWick = high - Math.max(open, close);
  const lowerWick = Math.min(open, close) - low;

  // 1) BANDAS DE BOLLINGER (20, 2.0) + TTM SQUEEZE (vs Canal de Keltner 20, 1.5×ATR)
  const bbSlice = candles.slice(-20);
  const closes20 = bbSlice.map((c) => Number(c.close));
  const middle = closes20.reduce((acc, v) => acc + v, 0) / closes20.length;
  const variance =
    closes20.reduce((acc, v) => acc + (v - middle) * (v - middle), 0) / closes20.length;
  const stdDev = Math.sqrt(Math.max(0, variance));
  const upper = middle + 2.0 * stdDev;
  const lower = middle - 2.0 * stdDev;
  const bbWidth = Math.max(upper - lower, 1e-9);
  const percentB = (close - lower) / bbWidth;
  const bandwidthPct = middle > 0 ? (bbWidth / middle) * 100 : 0;

  // Keltner Channel (EMA/SMA20 ± 1.5×ATR): Squeeze real quando BB está inteira dentro de Keltner
  const keltnerUpper = middle + 1.5 * safeAtr;
  const keltnerLower = middle - 1.5 * safeAtr;
  const isSqueeze = upper < keltnerUpper && lower > keltnerLower;

  let bbSignal: BollingerSignalType = "NEUTRAL";
  if (low <= lower && close > lower && (lowerWick / range >= 0.3 || close > open)) {
    bbSignal = "LOWER_BAND_REJECTION";
  } else if (high >= upper && close < upper && (upperWick / range >= 0.3 || close < open)) {
    bbSignal = "UPPER_BAND_REJECTION";
  } else if (close > upper) {
    bbSignal = "OUTSIDE_UPPER";
  } else if (close < lower) {
    bbSignal = "OUTSIDE_LOWER";
  }

  // 2) LIQUIDITY SWEEP / STOP HUNT (Varredura de topo/fundo dos últimos 18 candles com retorno para dentro)
  const lookbackStart = Math.max(0, n - 21);
  const lookbackEnd = n - 2; // exclui os últimos 2 candles para testar rompimento sobre pivôs reais anteriores
  let swingHigh = -Infinity;
  let swingLow = Infinity;
  for (let i = lookbackStart; i < lookbackEnd; i++) {
    const ch = Number(candles[i].high);
    const cl = Number(candles[i].low);
    if (ch > swingHigh) swingHigh = ch;
    if (cl < swingLow) swingLow = cl;
  }

  let sweepType: LiquiditySweepType = "NONE";
  let sweptLevel: number | null = null;
  let sweepDesc: string | null = null;

  const minPenetration = safeAtr * 0.08;
  const maxPenetration = safeAtr * 1.4;

  // Varredura de Fundo (Bullish Sweep): pavio furou swingLow, mas fechou de volta ACIMA de swingLow
  if (
    Number.isFinite(swingLow) &&
    low < swingLow - minPenetration &&
    swingLow - low <= maxPenetration &&
    close > swingLow &&
    lowerWick / range >= 0.32
  ) {
    sweepType = "BULLISH_SWEEP";
    sweptLevel = swingLow;
    sweepDesc = `Liquidity Sweep de Fundo (varreu liquidez abaixo de ${swingLow.toFixed(close < 1 ? 5 : 2)} e fechou acima)`;
  }
  // Varredura de Topo (Bearish Sweep): pavio furou swingHigh, mas fechou de volta ABAIXO de swingHigh
  else if (
    Number.isFinite(swingHigh) &&
    high > swingHigh + minPenetration &&
    high - swingHigh <= maxPenetration &&
    close < swingHigh &&
    upperWick / range >= 0.32
  ) {
    sweepType = "BEARISH_SWEEP";
    sweptLevel = swingHigh;
    sweepDesc = `Liquidity Sweep de Topo (varreu liquidez acima de ${swingHigh.toFixed(close < 1 ? 5 : 2)} e fechou abaixo)`;
  }

  // 3) ABSORÇÃO REAL DE VOLUME (Volume >= 1.6× média dos últimos 20 candles + pavio real de defesa)
  const vols = candles
    .slice(-21, -1)
    .map((c) => Number(c.volume ?? 0))
    .filter((v) => Number.isFinite(v) && v > 0);
  const currentVol = Number(last.volume ?? 0);
  let volumeRatio: number | null = null;
  let volType: VolumeAbsorptionType = "NONE";
  let volDesc: string | null = null;

  if (vols.length >= 10 && Number.isFinite(currentVol) && currentVol > 0) {
    const avgVol = vols.reduce((a, b) => a + b, 0) / vols.length;
    if (avgVol > 0) {
      volumeRatio = Number((currentVol / avgVol).toFixed(2));
      if (volumeRatio >= 1.6) {
        if (lowerWick / range >= 0.38 && close >= open - range * 0.15) {
          volType = "BULLISH_ABSORPTION";
          volDesc = `Absorção Compradora de Volume (${volumeRatio}× média com pavio de defesa)`;
        } else if (upperWick / range >= 0.38 && close <= open + range * 0.15) {
          volType = "BEARISH_ABSORPTION";
          volDesc = `Absorção Vendedora de Volume (${volumeRatio}× média com pavio de rejeição)`;
        }
      }
    }
  }

  // 4) NÍVEIS DE SESSÃO (Máxima e Mínima do range amplo disponível — até 120 candles)
  const sessionSlice = candles.slice(-120, -1);
  let sessionHigh: number | null = null;
  let sessionLow: number | null = null;
  if (sessionSlice.length >= 20) {
    let sh = -Infinity;
    let sl = Infinity;
    for (const c of sessionSlice) {
      const ch = Number(c.high);
      const cl = Number(c.low);
      if (ch > sh) sh = ch;
      if (cl < sl) sl = cl;
    }
    if (Number.isFinite(sh) && Number.isFinite(sl) && sh > sl) {
      sessionHigh = sh;
      sessionLow = sl;
    }
  }

  const callDefense =
    sessionLow !== null &&
    low <= sessionLow + safeAtr * 0.45 &&
    close > sessionLow &&
    lowerWick / range >= 0.3;
  const putDefense =
    sessionHigh !== null &&
    high >= sessionHigh - safeAtr * 0.45 &&
    close < sessionHigh &&
    upperWick / range >= 0.3;
  const callBlockedByHigh =
    sessionHigh !== null &&
    sessionHigh > close &&
    sessionHigh - close < safeAtr * 0.5;
  const putBlockedByLow =
    sessionLow !== null &&
    close > sessionLow &&
    close - sessionLow < safeAtr * 0.5;

  const summaryParts: string[] = [];
  if (sweepDesc) summaryParts.push(sweepType === "BULLISH_SWEEP" ? "Liquidity Sweep Compra" : "Liquidity Sweep Venda");
  if (bbSignal === "LOWER_BAND_REJECTION") summaryParts.push("Rejeição Bollinger Inferior");
  if (bbSignal === "UPPER_BAND_REJECTION") summaryParts.push("Rejeição Bollinger Superior");
  if (isSqueeze) summaryParts.push("Bollinger Squeeze (Compressão)");
  if (volDesc) summaryParts.push(`Volume ${volumeRatio}× Absorção`);
  if (callDefense) summaryParts.push("Defesa Mínima de Sessão");
  if (putDefense) summaryParts.push("Defesa Máxima de Sessão");

  return {
    bollinger: {
      upper,
      middle,
      lower,
      percentB: Number(percentB.toFixed(3)),
      bandwidthPct: Number(bandwidthPct.toFixed(3)),
      isSqueeze,
      signal: bbSignal,
    },
    liquiditySweep: {
      type: sweepType,
      sweptLevel,
      description: sweepDesc,
    },
    volumeAbsorption: {
      type: volType,
      volumeRatio,
      description: volDesc,
    },
    sessionLevels: {
      sessionHigh,
      sessionLow,
      callDefense,
      putDefense,
      callBlockedByHigh,
      putBlockedByLow,
    },
    summary:
      summaryParts.length > 0
        ? summaryParts.join(" • ")
        : "Sem gatilho extra de borda institucional",
  };
}
