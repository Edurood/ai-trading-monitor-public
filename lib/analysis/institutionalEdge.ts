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
    isHorizontalBands: boolean;
    squeezeBreakout: "BULLISH_BREAKOUT" | "BEARISH_BREAKOUT" | "NONE";
    signal: BollingerSignalType;
  };
  pivotPoints: {
    pivot: number | null;
    r1: number | null;
    r2: number | null;
    s1: number | null;
    s2: number | null;
    callDefense: boolean;
    putDefense: boolean;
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
      isHorizontalBands: false,
      squeezeBreakout: "NONE",
      signal: "NEUTRAL",
    },
    pivotPoints: {
      pivot: null,
      r1: null,
      r2: null,
      s1: null,
      s2: null,
      callDefense: false,
      putDefense: false,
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

  // Verifica se as bandas estão horizontais (inclinação da SMA20 nos últimos 5 candles <= 0.14×ATR/barra)
  let isHorizontalBands = false;
  let squeezeBreakout: InstitutionalEdgeAnalysis["bollinger"]["squeezeBreakout"] = "NONE";
  if (n >= 26) {
    const prevMidSlice = candles.slice(-26, -6).map((c) => Number(c.close));
    const prevMid = prevMidSlice.reduce((a, b) => a + b, 0) / prevMidSlice.length;
    const midSlopeAtr = Math.abs(middle - prevMid) / Math.max(safeAtr * 6, 1e-9);
    isHorizontalBands = midSlopeAtr <= 0.18;

    // Explosão Pós-Compressão: se havia squeeze recente (1 a 4 barras atrás) e o candle atual rompeu a banda com corpo forte
    let hadRecentSqueeze = false;
    for (let offset = 1; offset <= 4; offset++) {
      const end = n - offset;
      const start = Math.max(0, end - 20);
      if (end - start < 20) continue;
      const sl = candles.slice(start, end).map((c) => Number(c.close));
      const m = sl.reduce((a, b) => a + b, 0) / 20;
      const sd = Math.sqrt(sl.reduce((a, b) => a + (b - m) * (b - m), 0) / 20);
      if (m + 2 * sd < m + 1.5 * safeAtr && m - 2 * sd > m - 1.5 * safeAtr) {
        hadRecentSqueeze = true;
        break;
      }
    }
    const body = Math.abs(close - open);
    if (hadRecentSqueeze && body >= safeAtr * 0.75) {
      if (close > upper && close > open) squeezeBreakout = "BULLISH_BREAKOUT";
      else if (close < lower && close < open) squeezeBreakout = "BEARISH_BREAKOUT";
    }
  }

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

  // 2) LIQUIDITY SWEEP / STOP HUNT (Varredura de pivô estrutural confirmado — 2 velas de cada lado, entre 3 e 60 barras atrás)
  const lookbackStart = Math.max(2, n - 62);
  const lookbackEnd = n - 4;
  let swingHigh = -Infinity;
  let swingLow = Infinity;
  let nearestSwingHigh = -Infinity;
  let nearestSwingLow = Infinity;
  for (let i = lookbackStart; i < lookbackEnd; i++) {
    const ch = Number(candles[i].high);
    const cl = Number(candles[i].low);
    const isPivotHigh =
      ch >= Number(candles[i - 1].high) &&
      ch >= Number(candles[i - 2].high) &&
      ch >= Number(candles[i + 1].high) &&
      ch >= Number(candles[i + 2].high);
    const isPivotLow =
      cl <= Number(candles[i - 1].low) &&
      cl <= Number(candles[i - 2].low) &&
      cl <= Number(candles[i + 1].low) &&
      cl <= Number(candles[i + 2].low);
    if (isPivotHigh) {
      if (ch > swingHigh) swingHigh = ch;
      if (low < ch && ch > nearestSwingHigh) nearestSwingHigh = ch;
      if (high > ch - safeAtr * 0.2) nearestSwingHigh = Math.max(nearestSwingHigh, ch);
    }
    if (isPivotLow) {
      if (cl < swingLow) swingLow = cl;
      if (low < cl + safeAtr * 0.2) {
        if (!Number.isFinite(nearestSwingLow) || nearestSwingLow === Infinity || cl < nearestSwingLow) {
          nearestSwingLow = cl;
        }
      }
    }
  }
  const targetSweepHigh = swingHigh;
  const targetSweepLow = swingLow;

  let sweepType: LiquiditySweepType = "NONE";
  let sweptLevel: number | null = null;
  let sweepDesc: string | null = null;

  const minPenetration = safeAtr * 0.08;
  const maxPenetration = safeAtr * 1.4;

  // Varredura de Fundo (Bullish Sweep): pavio furou pivô estrutural de fundo, mas fechou de volta ACIMA
  if (
    Number.isFinite(targetSweepLow) &&
    targetSweepLow < Infinity &&
    low < targetSweepLow - minPenetration &&
    targetSweepLow - low <= maxPenetration &&
    close > targetSweepLow &&
    lowerWick / range >= 0.35
  ) {
    sweepType = "BULLISH_SWEEP";
    sweptLevel = targetSweepLow;
    sweepDesc = `Liquidity Sweep de Fundo estrutural (varreu ${targetSweepLow.toFixed(close < 1 ? 5 : 2)} e fechou acima)`;
  }
  // Varredura de Topo (Bearish Sweep): pavio furou pivô estrutural de topo, mas fechou de volta ABAIXO
  else if (
    Number.isFinite(targetSweepHigh) &&
    targetSweepHigh > -Infinity &&
    high > targetSweepHigh + minPenetration &&
    high - targetSweepHigh <= maxPenetration &&
    close < targetSweepHigh &&
    upperWick / range >= 0.35
  ) {
    sweepType = "BEARISH_SWEEP";
    sweptLevel = targetSweepHigh;
    sweepDesc = `Liquidity Sweep de Topo estrutural (varreu ${targetSweepHigh.toFixed(close < 1 ? 5 : 2)} e fechou abaixo)`;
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

  // 4) NÍVEIS DE SESSÃO (Máxima e Mínima do dia UTC atual quando disponível, ou últimas 288 barras)
  const currentDayPrefix = (last.datetime || "").slice(0, 10);
  const sameDaySlice =
    currentDayPrefix && /^\d{4}-\d{2}-\d{2}$/.test(currentDayPrefix)
      ? candles.slice(0, -1).filter((c) => (c.datetime || "").startsWith(currentDayPrefix))
      : [];
  const sessionSlice = sameDaySlice.length >= 16 ? sameDaySlice : candles.slice(-288, -1);
  let sessionHigh: number | null = null;
  let sessionLow: number | null = null;
  if (sessionSlice.length >= 16) {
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

  // 5) PIVOT POINTS CLÁSSICOS ESTÁTICOS (Dia UTC anterior completo, ou bloco H4 anterior fechado)
  let pivotPoints: InstitutionalEdgeAnalysis["pivotPoints"] = {
    pivot: null,
    r1: null,
    r2: null,
    s1: null,
    s2: null,
    callDefense: false,
    putDefense: false,
  };
  let pivotWindow: Candle[] = [];
  if (currentDayPrefix && /^\d{4}-\d{2}-\d{2}$/.test(currentDayPrefix)) {
    let prevDayPrefix: string | null = null;
    for (let i = n - 2; i >= 0; i--) {
      const day = (candles[i].datetime || "").slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day < currentDayPrefix) {
        prevDayPrefix = day;
        break;
      }
    }
    if (prevDayPrefix) {
      const prevDayBars = candles.filter((c) => (c.datetime || "").startsWith(prevDayPrefix!));
      if (prevDayBars.length >= 8) pivotWindow = prevDayBars;
    }
  }
  if (pivotWindow.length < 8) {
    // Fallback estático por bloco H4 fechado anterior
    const parseSec = (dt?: string) => {
      if (!dt) return NaN;
      const iso = dt.includes("T") ? dt : dt.replace(" ", "T") + "Z";
      return Math.floor(Date.parse(iso) / 1000);
    };
    const lastSec = parseSec(last.datetime);
    if (Number.isFinite(lastSec)) {
      const curH4 = Math.floor(lastSec / 14400);
      const prevH4Bars = candles.filter((c) => Math.floor(parseSec(c.datetime) / 14400) === curH4 - 1);
      if (prevH4Bars.length >= 8) pivotWindow = prevH4Bars;
    }
  }
  if (pivotWindow.length < 8 && candles.length >= 60) {
    pivotWindow = candles.slice(-60, -12);
  }
  if (pivotWindow.length >= 12) {
    let pHigh = -Infinity;
    let pLow = Infinity;
    for (const c of pivotWindow) {
      const ch = Number(c.high);
      const cl = Number(c.low);
      if (ch > pHigh) pHigh = ch;
      if (cl < pLow) pLow = cl;
    }
    const pClose = Number(pivotWindow[pivotWindow.length - 1].close);
    if (Number.isFinite(pHigh) && Number.isFinite(pLow) && Number.isFinite(pClose) && pHigh > pLow) {
      const p = (pHigh + pLow + pClose) / 3;
      const r1 = 2 * p - pLow;
      const s1 = 2 * p - pHigh;
      const r2 = p + (pHigh - pLow);
      const s2 = p - (pHigh - pLow);
      const pBand = safeAtr * 0.45;
      const touchesS =
        (low <= s1 + pBand && close >= s1 - pBand * 0.35) ||
        (low <= s2 + pBand && close >= s2 - pBand * 0.35);
      const touchesR =
        (high >= r1 - pBand && close <= r1 + pBand * 0.35) ||
        (high >= r2 - pBand && close <= r2 + pBand * 0.35);
      pivotPoints = {
        pivot: p,
        r1,
        r2,
        s1,
        s2,
        callDefense: touchesS && (lowerWick / range >= 0.25 || close > open),
        putDefense: touchesR && (upperWick / range >= 0.25 || close < open),
      };
    }
  }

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
      isHorizontalBands,
      squeezeBreakout,
      signal: bbSignal,
    },
    pivotPoints,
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
