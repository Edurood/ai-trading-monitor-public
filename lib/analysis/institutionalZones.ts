/**
 * lib/analysis/institutionalZones.ts
 *
 * Motor unificado de Zonas de Valor Institucional (Pilar 2 & Pilar 4):
 * Integra três motores antes apenas visuais diretamente na decisão do SignalEngine:
 * 1. DonForex PerfectZones (zonas de oferta/demanda com peso W de toques reais)
 * 2. Fibonacci Retracement (Golden Pocket 50.0% - 61.8%)
 * 3. Volume Profile Fixed Range (POC, VAH, VAL — memória de liquidez)
 *
 * Além disso:
 * - Detecta CLUSTERS (2 ou 3 famílias independentes coincidindo na mesma faixa)
 * - Detecta PAREDES OPOSTAS (POC ou DonForex forte W>=3 bloqueando o avanço < 0.75×ATR)
 * - Avalia a qualidade da vela de gatilho (rejeição real na zona vs vela esticada)
 */

import type { Candle } from "@/components/AnalysisPipeline";
import { calculateFibonacci, type FibonacciAnalysis } from "@/lib/analysis/fibonacci";
import { calculateVolumeProfile, type VolumeProfileResult } from "@/lib/analysis/volumeProfile";
import { calculateDonForexZones, type DonForexResult } from "@/lib/analysis/donForexZones";
import {
  calculateAdmiralPreviousBarLevels,
  calculateSemaforGirassol,
  type AdmiralPreviousBarLevels,
  type SemaforGirassolResult,
} from "@/lib/analysis/semaforGirassol";

export type TriggerCandleQuality =
  | "STRONG_REJECTION_CALL"
  | "STRONG_REJECTION_PUT"
  | "OVEREXTENDED"
  | "NEUTRAL";

export interface InstitutionalZoneConfluence {
  /** Famílias independentes apoiando COMPRA na região atual (máx. 3: DonForex, Fibo, VPVR) */
  callClusterStrength: number;
  /** Famílias independentes apoiando VENDA na região atual (máx. 3: DonForex, Fibo, VPVR) */
  putClusterStrength: number;
  /** Fatores textuais claros de suporte institucional para CALL */
  callZoneHits: string[];
  /** Fatores textuais claros de resistência institucional para PUT */
  putZoneHits: string[];
  /** Parede forte imediatamente ACIMA do preço que atrapalha CALL (< 0.75×ATR) */
  callWallObstacle: string | null;
  /** Parede forte imediatamente ABAIXO do preço que atrapalha PUT (< 0.75×ATR) */
  putWallObstacle: string | null;
  /** Zona de suporte/resistência exaurida por 3+ toques recentes consecutivos */
  callZoneExhausted?: boolean;
  putZoneExhausted?: boolean;
  nearestZoneTouches?: number;
  zoneExhaustionWarning?: string | null;
  /** Qualidade da última vela consolidada (pavio de defesa real vs corpo esticado) */
  triggerCandleQuality: TriggerCandleQuality;
  /** Resumo curto pronto para painel lateral, Telegram e IA Juíza */
  summary: string;
  /** Níveis brutos para auditoria pela IA Juíza */
  levels: {
    poc: number | null;
    vah: number | null;
    val: number | null;
    fiboGoldenMin: number | null;
    fiboGoldenMax: number | null;
    donForexSupport: { price: number; weight: number } | null;
    donForexResistance: { price: number; weight: number } | null;
  };
}

export function analyzeInstitutionalZones(
  candles: Candle[],
  atr: number
): InstitutionalZoneConfluence {
  const empty: InstitutionalZoneConfluence = {
    callClusterStrength: 0,
    putClusterStrength: 0,
    callZoneHits: [],
    putZoneHits: [],
    callWallObstacle: null,
    putWallObstacle: null,
    callZoneExhausted: false,
    putZoneExhausted: false,
    nearestZoneTouches: 0,
    zoneExhaustionWarning: null,
    triggerCandleQuality: "NEUTRAL",
    summary: "Sem cluster institucional próximo",
    levels: {
      poc: null,
      vah: null,
      val: null,
      fiboGoldenMin: null,
      fiboGoldenMax: null,
      donForexSupport: null,
      donForexResistance: null,
    },
  };

  if (!candles || candles.length < 20) return empty;

  const last = candles[candles.length - 1];
  const close = Number(last.close);
  const open = Number(last.open);
  const high = Number(last.high);
  const low = Number(last.low);
  if (!Number.isFinite(close) || close <= 0) return empty;

  let safeAtr = Number.isFinite(atr) && atr > 0 ? atr : 0;
  if (safeAtr <= 0) {
    const p = Math.min(14, candles.length - 1);
    let trSum = 0;
    for (let i = candles.length - p; i < candles.length; i++) {
      const ch = Number(candles[i].high);
      const cl = Number(candles[i].low);
      const pc = Number(candles[i - 1].close);
      trSum += Math.max(ch - cl, Math.abs(ch - pc), Math.abs(cl - pc));
    }
    safeAtr = p > 0 && trSum > 0 ? trSum / p : Math.max(Math.abs(high - low), close * 0.0008);
  }

  const proximityBand = safeAtr * 0.7;
  const wallThreshold = safeAtr * 0.75;

  // Janela profunda (até 1.000 velas = padrão MT4 SRZ_Bars=1000) para DonForex, Admiral H1/H4/D1 e Girassol;
  // Fibonacci usa até 300 velas (ZigZag filtrado por ATR fica estático na perna até nova pernada/invalidação);
  // Volume Profile usa o dia UTC atual (ou últimas 288 velas / sessão fixa >= 40 velas), sem deslizar a cada barra M1.
  const deepWindow = candles.slice(-1000);
  const fiboWindow = candles.slice(-300);

  let vpStartIdx = Math.max(0, deepWindow.length - Math.min(288, deepWindow.length));
  const lastDayPrefix = (last.datetime || "").slice(0, 10);
  if (lastDayPrefix && /^\d{4}-\d{2}-\d{2}$/.test(lastDayPrefix)) {
    const firstSameDayIdx = deepWindow.findIndex((c) => (c.datetime || "").startsWith(lastDayPrefix));
    if (firstSameDayIdx >= 0 && deepWindow.length - firstSameDayIdx >= 36) {
      vpStartIdx = firstSameDayIdx;
    }
  }

  let fibo: FibonacciAnalysis | null = null;
  let vp: VolumeProfileResult | null = null;
  let df: DonForexResult | null = null;

  try {
    fibo = calculateFibonacci(fiboWindow, undefined, { atr: safeAtr });
  } catch {
    fibo = null;
  }
  try {
    vp = calculateVolumeProfile(deepWindow, {
      startIndex: vpStartIdx,
      endIndex: deepWindow.length - 1,
      rowsCount: 32,
    });
  } catch {
    vp = null;
  }
  try {
    df = calculateDonForexZones(deepWindow);
  } catch {
    df = null;
  }
  let girassol: SemaforGirassolResult | null = null;
  try {
    girassol = calculateSemaforGirassol(deepWindow);
  } catch {
    girassol = null;
  }
  let admiralPrev: AdmiralPreviousBarLevels | null = null;
  try {
    admiralPrev = calculateAdmiralPreviousBarLevels(deepWindow);
  } catch {
    admiralPrev = null;
  }

  const callFamilies = new Set<string>();
  const putFamilies = new Set<string>();
  const callZoneHits: string[] = [];
  const putZoneHits: string[] = [];
  let callWallObstacle: string | null = null;
  let putWallObstacle: string | null = null;
  let callZoneExhausted = false;
  let putZoneExhausted = false;
  let nearestZoneTouches = 0;
  let zoneExhaustionWarning: string | null = null;

  // 1) DONFOREX PERFECT ZONES (Oferta/Demanda testada com peso W + detecção de exaustão 3+ toques recentes)
  const dfSup = df?.closestSupport ?? null;
  const dfRes = df?.closestResistance ?? null;

  if (dfSup && dfSup.weight >= 2) {
    const insideOrTouchingSup =
      (low <= dfSup.priceMax + proximityBand * 0.45 && close >= dfSup.priceMin - proximityBand * 0.35) ||
      (close >= dfSup.priceCenter && close - dfSup.priceMax <= proximityBand);

    if (insideOrTouchingSup) {
      nearestZoneTouches = Math.max(nearestZoneTouches, dfSup.recentTouches ?? dfSup.weight);
      if (dfSup.isExhausted) {
        callZoneExhausted = true;
        zoneExhaustionWarning = `Suporte DonForex exaurido (${dfSup.recentTouches} toques recentes — risco de rompimento)`;
      } else {
        callFamilies.add("DONFOREX");
        callZoneHits.push(`DonForex Suporte (W:${dfSup.weight})`);
      }
    }
    // Se estamos vendendo (PUT) com um DonForex Suporte forte não-exaurido logo abaixo (< 0.75×ATR), é parede!
    const distBelow = close - dfSup.priceMax;
    if (!dfSup.isExhausted && dfSup.weight >= 3 && distBelow > 0 && distBelow < wallThreshold) {
      putWallObstacle = `DonForex Suporte forte (W:${dfSup.weight}) a ${(distBelow / safeAtr).toFixed(2)}×ATR abaixo`;
    }
  }

  if (dfRes && dfRes.weight >= 2) {
    const insideOrTouchingRes =
      (high >= dfRes.priceMin - proximityBand * 0.45 && close <= dfRes.priceMax + proximityBand * 0.35) ||
      (close <= dfRes.priceCenter && dfRes.priceMin - close <= proximityBand);

    if (insideOrTouchingRes) {
      nearestZoneTouches = Math.max(nearestZoneTouches, dfRes.recentTouches ?? dfRes.weight);
      if (dfRes.isExhausted) {
        putZoneExhausted = true;
        zoneExhaustionWarning = `Resistência DonForex exaurida (${dfRes.recentTouches} toques recentes — risco de rompimento)`;
      } else {
        putFamilies.add("DONFOREX");
        putZoneHits.push(`DonForex Resistência (W:${dfRes.weight})`);
      }
    }
    // Se estamos comprando (CALL) com um DonForex Resistência forte não-exaurida logo acima (< 0.75×ATR), é parede!
    const distAbove = dfRes.priceMin - close;
    if (!dfRes.isExhausted && dfRes.weight >= 3 && distAbove > 0 && distAbove < wallThreshold) {
      callWallObstacle = `DonForex Resistência forte (W:${dfRes.weight}) a ${(distAbove / safeAtr).toFixed(2)}×ATR acima`;
    }
  }

  // 1b) DONFOREX LINHAS DIAGONAIS REAIS (PERFZONES_U SeaGreen LTB / PERFZONES_L Chocolate LTA)
  if (df) {
    for (const lta of df.lowerTrendLines) {
      if (lta.isBroken || lta.touches < 2) continue;
      const lineP = lta.currentPriceAtNow;
      if (low <= lineP + proximityBand * 0.5 && close >= lineP - proximityBand * 0.25) {
        callFamilies.add("DONFOREX");
        callZoneHits.push(`DonForex LTA Diagonal (${lta.label})`);
        break;
      }
      const distBelowLta = close - lineP;
      if (!putWallObstacle && lta.touches >= 3 && distBelowLta > safeAtr * 0.1 && distBelowLta < wallThreshold * 0.85) {
        putWallObstacle = `DonForex LTA forte (${lta.label}) a ${(distBelowLta / safeAtr).toFixed(2)}×ATR abaixo`;
      }
    }
    for (const ltb of df.upperTrendLines) {
      if (ltb.isBroken || ltb.touches < 2) continue;
      const lineP = ltb.currentPriceAtNow;
      if (high >= lineP - proximityBand * 0.5 && close <= lineP + proximityBand * 0.25) {
        putFamilies.add("DONFOREX");
        putZoneHits.push(`DonForex LTB Diagonal (${ltb.label})`);
        break;
      }
      const distAboveLtb = lineP - close;
      if (!callWallObstacle && ltb.touches >= 3 && distAboveLtb > safeAtr * 0.1 && distAboveLtb < wallThreshold * 0.85) {
        callWallObstacle = `DonForex LTB forte (${ltb.label}) a ${(distAboveLtb / safeAtr).toFixed(2)}×ATR acima`;
      }
    }
  }

  // 1c) ADMIRAL HIGH-LOW PREVIOUS BAR REAL (H1 / H4 / D1 — padrão MT4)
  if (admiralPrev) {
    const admiralPairs: Array<{ tag: string; hl: { high: number; low: number } | null }> = [
      { tag: "D1", hl: admiralPrev.d1 },
      { tag: "H4", hl: admiralPrev.h4 },
      { tag: "H1", hl: admiralPrev.h1 },
    ];
    for (const item of admiralPairs) {
      if (!item.hl) continue;
      if (
        !callFamilies.has("ADMIRAL_HL") &&
        low <= item.hl.low + proximityBand * 0.4 &&
        close >= item.hl.low - proximityBand * 0.25
      ) {
        callFamilies.add("ADMIRAL_HL");
        callZoneHits.push(`Admiral ${item.tag} Low`);
      }
      if (
        !putFamilies.has("ADMIRAL_HL") &&
        high >= item.hl.high - proximityBand * 0.4 &&
        close <= item.hl.high + proximityBand * 0.25
      ) {
        putFamilies.add("ADMIRAL_HL");
        putZoneHits.push(`Admiral ${item.tag} High`);
      }
    }
  }

  // 1d) INDICADOR GIRASSOL (3-Level ZZ Semafor — exige preço atual próximo ao ponto real do Girassol!)
  if (girassol) {
    if (
      girassol.recentBottomGirassol &&
      callFamilies.size >= 1 &&
      Math.abs(low - girassol.recentBottomGirassol.price) <= proximityBand * 1.4 &&
      close >= girassol.recentBottomGirassol.price - proximityBand * 0.4
    ) {
      callFamilies.add("GIRASSOL");
      callZoneHits.push(`🌻 Girassol N${girassol.recentBottomGirassol.level} Fundo`);
    }
    if (
      girassol.recentTopGirassol &&
      putFamilies.size >= 1 &&
      Math.abs(high - girassol.recentTopGirassol.price) <= proximityBand * 1.4 &&
      close <= girassol.recentTopGirassol.price + proximityBand * 0.4
    ) {
      putFamilies.add("GIRASSOL");
      putZoneHits.push(`🌻 Girassol N${girassol.recentTopGirassol.level} Topo`);
    }
  }

  // 2) FIBONACCI GOLDEN POCKET (50% - 61.8%) — ancorado na pernada ZigZag válida (estática até romper 0%/100%)
  const hasFiboPocket =
    fibo &&
    fibo.goldenPocket.min > 0 &&
    fibo.goldenPocket.max > 0 &&
    fibo.goldenPocket.max > fibo.goldenPocket.min;

  if (fibo && hasFiboPocket && fibo.isValidSwing !== false) {
    const gpMin = fibo.goldenPocket.min;
    const gpMax = fibo.goldenPocket.max;
    const inOrTouchingPocket =
      (low <= gpMax + proximityBand * 0.35 && high >= gpMin - proximityBand * 0.35) ||
      fibo.isPriceInGoldenPocket;

    if (inOrTouchingPocket) {
      if ((fibo.type === "ALTA" || fibo.direction === "COMPRA") && close >= gpMin - proximityBand * 0.35) {
        callFamilies.add("FIBONACCI");
        callZoneHits.push(`Fibonacci Golden Pocket (50%–61.8%)`);
      } else if ((fibo.type === "BAIXA" || fibo.direction === "VENDA") && close <= gpMax + proximityBand * 0.35) {
        putFamilies.add("FIBONACCI");
        putZoneHits.push(`Fibonacci Golden Pocket (50%–61.8%)`);
      }
    }
  }

  // 3) VOLUME PROFILE DA SESSÃO (POC, VAH, VAL) — direcional pelo lado de aproximação (sem criar falso bloqueio local)
  const poc = vp && vp.poc > 0 ? vp.poc : null;
  const vah = vp && vp.vah > 0 ? vp.vah : null;
  const val = vp && vp.val > 0 ? vp.val : null;
  const prevClose = candles.length >= 2 ? Number(candles[candles.length - 2].close) : open;

  if (poc !== null) {
    const approachedFromAbove = prevClose >= poc - proximityBand * 0.1 || open >= poc;
    const approachedFromBelow = prevClose <= poc + proximityBand * 0.1 || open <= poc;
    // POC agindo como suporte para CALL (preço veio de cima, testou POC e segurou acima)
    if (approachedFromAbove && low <= poc + proximityBand * 0.4 && close >= poc - proximityBand * 0.2) {
      callFamilies.add("VPVR");
      callZoneHits.push(`Volume POC Sessão (Defesa Compradora)`);
    }
    // POC agindo como resistência para PUT (preço veio de baixo, testou POC e rejeitou abaixo)
    if (approachedFromBelow && high >= poc - proximityBand * 0.4 && close <= poc + proximityBand * 0.2) {
      putFamilies.add("VPVR");
      putZoneHits.push(`Volume POC Sessão (Defesa Vendedora)`);
    }
  }

  if (val !== null && !callFamilies.has("VPVR")) {
    if (low <= val + proximityBand * 0.45 && close >= val - proximityBand * 0.35) {
      callFamilies.add("VPVR");
      callZoneHits.push(`Volume Profile VAL (Borda Inferior de Valor)`);
    }
  }
  if (vah !== null && !putFamilies.has("VPVR")) {
    if (high >= vah - proximityBand * 0.45 && close <= vah + proximityBand * 0.35) {
      putFamilies.add("VPVR");
      putZoneHits.push(`Volume Profile VAH (Borda Superior de Valor)`);
    }
  }

  // 4) PILAR 4 — QUALIDADE DA VELA DE GATILHO (Pavio de rejeição real vs Vela esticada)
  const range = Math.max(high - low, 1e-9);
  const body = Math.abs(close - open);
  const upperWick = high - Math.max(open, close);
  const lowerWick = Math.min(open, close) - low;

  let triggerCandleQuality: TriggerCandleQuality = "NEUTRAL";
  if (body > safeAtr * 2.35 && Math.max(upperWick, lowerWick) / range < 0.22) {
    // Vela muito esticada sem pavio de respiro (alto risco de exaustão/correção imediata)
    triggerCandleQuality = "OVEREXTENDED";
  } else if (
    (lowerWick / range >= 0.42 && close >= open - range * 0.15) ||
    (close > open && body / range >= 0.55 && lowerWick >= upperWick)
  ) {
    triggerCandleQuality = "STRONG_REJECTION_CALL";
  } else if (
    (upperWick / range >= 0.42 && close <= open + range * 0.15) ||
    (close < open && body / range >= 0.55 && upperWick >= lowerWick)
  ) {
    triggerCandleQuality = "STRONG_REJECTION_PUT";
  }

  const callClusterStrength = callFamilies.size;
  const putClusterStrength = putFamilies.size;

  const summaryParts: string[] = [];
  if (callClusterStrength >= 2) {
    summaryParts.push(`Cluster Compra (${callZoneHits.join(" + ")})`);
  } else if (callClusterStrength === 1) {
    summaryParts.push(callZoneHits[0]);
  }
  if (putClusterStrength >= 2) {
    summaryParts.push(`Cluster Venda (${putZoneHits.join(" + ")})`);
  } else if (putClusterStrength === 1) {
    summaryParts.push(putZoneHits[0]);
  }

  return {
    callClusterStrength,
    putClusterStrength,
    callZoneHits,
    putZoneHits,
    callWallObstacle,
    putWallObstacle,
    callZoneExhausted,
    putZoneExhausted,
    nearestZoneTouches,
    zoneExhaustionWarning,
    triggerCandleQuality,
    summary: summaryParts.length > 0 ? summaryParts.join(" | ") : "Sem cluster institucional próximo",
    levels: {
      poc,
      vah,
      val,
      fiboGoldenMin: hasFiboPocket && fibo ? fibo.goldenPocket.min : null,
      fiboGoldenMax: hasFiboPocket && fibo ? fibo.goldenPocket.max : null,
      donForexSupport: dfSup ? { price: dfSup.priceCenter, weight: dfSup.weight } : null,
      donForexResistance: dfRes ? { price: dfRes.priceCenter, weight: dfRes.weight } : null,
    },
  };
}
