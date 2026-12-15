/**
 * lib/analysis/semaforGirassol.ts
 *
 * 1) Indicador Girassol (3_Level_ZZ_Semafor — padrão MT4):
 *    - Nível 1 (Período 5): micro-pivôs de curto prazo.
 *    - Nível 2 (Período 13): swings intermediários relevantes.
 *    - Nível 3 (Período 34 — GIRASSOL 🌻): topos e fundos maiores de exaustão/ciclo.
 *    100% causal sobre velas fechadas (zero lookahead em backtest).
 *
 * 2) Admiral High-Low (Previous Bar Real — idêntico à configuração MT4):
 *    - Start at bar: Previous bar | Number of bars to include: 1
 *    - Calcula a máxima e mínima EXATA da vela fechada anterior de M15, H1, H4 e D1
 *      agrupando por timestamp real (permanece 100% estática durante todo o bloco atual).
 */

import type { Candle } from "@/components/AnalysisPipeline";

export type SemaforLevel = 1 | 2 | 3;

export interface SemaforPoint {
  candleIndex: number;
  datetime: string;
  price: number;
  type: "HIGH" | "LOW";
  level: SemaforLevel; // 1 = micro, 2 = médio, 3 = Girassol (sol maior)
}

export interface SemaforGirassolResult {
  points: SemaforPoint[];
  level3Points: SemaforPoint[];
  level2Points: SemaforPoint[];
  latestHigh3: SemaforPoint | null;
  latestLow3: SemaforPoint | null;
  latestHigh2: SemaforPoint | null;
  latestLow2: SemaforPoint | null;
  /** Sinal de reação recente quando um Girassol Nível 2 ou 3 marcou fundo/topo nos últimos candles fechados */
  recentBottomGirassol: { level: SemaforLevel; barsAgo: number; price: number } | null;
  recentTopGirassol: { level: SemaforLevel; barsAgo: number; price: number } | null;
}

export interface AdmiralPreviousBarLevels {
  m15: { high: number; low: number } | null;
  h1: { high: number; low: number } | null;
  h4: { high: number; low: number } | null;
  d1: { high: number; low: number } | null;
}

function findExtremesForPeriod(
  candles: Candle[],
  halfWindow: number
): { highs: Set<number>; lows: Set<number> } {
  const n = candles.length;
  const highs = new Set<number>();
  const lows = new Set<number>();
  if (n < halfWindow * 2 + 1) return { highs, lows };

  const hiArr = candles.map((c) => Number(c.high));
  const loArr = candles.map((c) => Number(c.low));

  let lastHighIdx = -999;
  let lastLowIdx = -999;
  const minSep = Math.max(2, Math.floor(halfWindow * 0.8));

  for (let i = halfWindow; i < n - Math.max(1, Math.floor(halfWindow / 2)); i++) {
    const h = hiArr[i];
    const l = loArr[i];
    const rightSpan = Math.min(halfWindow, n - 1 - i);

    let isH = true;
    let isL = true;
    for (let k = 1; k <= halfWindow; k++) {
      if (hiArr[i - k] > h) isH = false;
      if (loArr[i - k] < l) isL = false;
    }
    for (let k = 1; k <= rightSpan; k++) {
      if (hiArr[i + k] >= h) isH = false;
      if (loArr[i + k] <= l) isL = false;
    }

    if (isH) {
      if (i - lastHighIdx >= minSep) {
        highs.add(i);
        lastHighIdx = i;
      } else if (lastHighIdx >= 0 && h > hiArr[lastHighIdx]) {
        highs.delete(lastHighIdx);
        highs.add(i);
        lastHighIdx = i;
      }
    }
    if (isL) {
      if (i - lastLowIdx >= minSep) {
        lows.add(i);
        lastLowIdx = i;
      } else if (lastLowIdx >= 0 && l < loArr[lastLowIdx]) {
        lows.delete(lastLowIdx);
        lows.add(i);
        lastLowIdx = i;
      }
    }
  }

  return { highs, lows };
}

/**
 * Calcula o Indicador Girassol (3-Level ZZ Semafor: períodos 5 / 13 / 34).
 */
export function calculateSemaforGirassol(
  candles: Candle[],
  periods: [number, number, number] = [5, 13, 34]
): SemaforGirassolResult {
  if (!candles || candles.length < 15) {
    return {
      points: [],
      level3Points: [],
      level2Points: [],
      latestHigh3: null,
      latestLow3: null,
      latestHigh2: null,
      latestLow2: null,
      recentBottomGirassol: null,
      recentTopGirassol: null,
    };
  }

  const n = candles.length;
  const p1 = Math.max(2, Math.floor(periods[0] / 2)); // ~2 barras cada lado
  const p2 = Math.max(4, Math.floor(periods[1] / 2)); // ~6 barras cada lado
  const p3 = Math.max(8, Math.floor(periods[2] / 2)); // ~17 barras cada lado (Girassol)

  const e1 = findExtremesForPeriod(candles, p1);
  const e2 = findExtremesForPeriod(candles, p2);
  const e3 = findExtremesForPeriod(candles, p3);

  const highMap = new Map<number, SemaforLevel>();
  const lowMap = new Map<number, SemaforLevel>();

  for (const idx of e1.highs) highMap.set(idx, 1);
  for (const idx of e2.highs) highMap.set(idx, 2);
  for (const idx of e3.highs) highMap.set(idx, 3);

  for (const idx of e1.lows) lowMap.set(idx, 1);
  for (const idx of e2.lows) lowMap.set(idx, 2);
  for (const idx of e3.lows) lowMap.set(idx, 3);

  const points: SemaforPoint[] = [];
  for (let i = 0; i < n; i++) {
    const hl = highMap.get(i);
    if (hl) {
      points.push({
        candleIndex: i,
        datetime: candles[i].datetime,
        price: Number(candles[i].high),
        type: "HIGH",
        level: hl,
      });
    }
    const ll = lowMap.get(i);
    if (ll) {
      points.push({
        candleIndex: i,
        datetime: candles[i].datetime,
        price: Number(candles[i].low),
        type: "LOW",
        level: ll,
      });
    }
  }

  const level3Points = points.filter((p) => p.level === 3);
  const level2Points = points.filter((p) => p.level === 2);

  const highs3 = level3Points.filter((p) => p.type === "HIGH");
  const lows3 = level3Points.filter((p) => p.type === "LOW");
  const highs2 = level2Points.filter((p) => p.type === "HIGH");
  const lows2 = level2Points.filter((p) => p.type === "LOW");

  const latestHigh3 = highs3.length > 0 ? highs3[highs3.length - 1] : null;
  const latestLow3 = lows3.length > 0 ? lows3[lows3.length - 1] : null;
  const latestHigh2 = highs2.length > 0 ? highs2[highs2.length - 1] : null;
  const latestLow2 = lows2.length > 0 ? lows2[lows2.length - 1] : null;

  // Detecta Girassol (Nível 3 ou 2) recente dentro das últimas 8 velas fechadas
  let recentBottomGirassol: SemaforGirassolResult["recentBottomGirassol"] = null;
  if (latestLow3 && n - 1 - latestLow3.candleIndex <= 10) {
    recentBottomGirassol = {
      level: 3,
      barsAgo: n - 1 - latestLow3.candleIndex,
      price: latestLow3.price,
    };
  } else if (latestLow2 && n - 1 - latestLow2.candleIndex <= 6) {
    recentBottomGirassol = {
      level: 2,
      barsAgo: n - 1 - latestLow2.candleIndex,
      price: latestLow2.price,
    };
  }

  let recentTopGirassol: SemaforGirassolResult["recentTopGirassol"] = null;
  if (latestHigh3 && n - 1 - latestHigh3.candleIndex <= 10) {
    recentTopGirassol = {
      level: 3,
      barsAgo: n - 1 - latestHigh3.candleIndex,
      price: latestHigh3.price,
    };
  } else if (latestHigh2 && n - 1 - latestHigh2.candleIndex <= 6) {
    recentTopGirassol = {
      level: 2,
      barsAgo: n - 1 - latestHigh2.candleIndex,
      price: latestHigh2.price,
    };
  }

  return {
    points,
    level3Points,
    level2Points,
    latestHigh3,
    latestLow3,
    latestHigh2,
    latestLow2,
    recentBottomGirassol,
    recentTopGirassol,
  };
}

function parseEpochSeconds(dt: string): number | null {
  if (!dt) return null;
  const normalized = dt.includes("T") ? dt : `${dt.replace(" ", "T")}Z`;
  const ms = Date.parse(normalized.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(normalized) ? normalized : `${normalized}Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/**
 * Replica 1:1 o indicador MT4 "Admiral High-Low" (Start at bar: Previous bar | Number of bars: 1):
 * Agrupa os candles reais por bloco de tempo oficial (M15, H1, H4, D1) e devolve
 * a máxima e mínima da VELA FECHADA ANTERIOR de cada timeframe maior.
 */
export function calculateAdmiralPreviousBarLevels(candles: Candle[]): AdmiralPreviousBarLevels {
  const empty: AdmiralPreviousBarLevels = { m15: null, h1: null, h4: null, d1: null };
  if (!candles || candles.length < 5) return empty;

  const parsed: Array<{ sec: number; high: number; low: number }> = [];
  for (const c of candles) {
    const sec = parseEpochSeconds(c.datetime);
    const high = Number(c.high);
    const low = Number(c.low);
    if (sec !== null && Number.isFinite(high) && Number.isFinite(low)) {
      parsed.push({ sec, high, low });
    }
  }
  if (parsed.length < 5) return empty;

  const latestSec = parsed[parsed.length - 1].sec;

  const getPreviousBucketHL = (periodSec: number): { high: number; low: number } | null => {
    const currentBucket = Math.floor(latestSec / periodSec);
    // Busca o bloco fechado mais recente estritamente anterior ao bloco atual
    let targetBucket = -1;
    for (let i = parsed.length - 1; i >= 0; i--) {
      const b = Math.floor(parsed[i].sec / periodSec);
      if (b < currentBucket) {
        targetBucket = b;
        break;
      }
    }
    if (targetBucket === -1) return null;

    let high = -Infinity;
    let low = Infinity;
    let count = 0;
    for (const p of parsed) {
      if (Math.floor(p.sec / periodSec) === targetBucket) {
        if (p.high > high) high = p.high;
        if (p.low < low) low = p.low;
        count++;
      }
    }
    return count > 0 && Number.isFinite(high) && Number.isFinite(low) ? { high, low } : null;
  };

  return {
    m15: getPreviousBucketHL(900),
    h1: getPreviousBucketHL(3600),
    h4: getPreviousBucketHL(14400),
    d1: getPreviousBucketHL(86400),
  };
}
