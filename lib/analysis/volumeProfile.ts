/**
 * volumeProfile.ts
 *
 * Implementação matemática profissional do Volume Profile Fixed Range (VPVR).
 *
 * Características essenciais:
 * 1. Divide o intervalo de preços das velas selecionadas em níveis horizontais (bins).
 * 2. Distribui o volume (ou volume sintético ponderado por amplitude e tick) em compra e venda.
 * 3. Identifica o Point of Control (POC) - nível de preço com maior volume negociado.
 * 4. Calcula a Value Area (VA) contendo 70% do volume total negociado:
 *    - Value Area High (VAH)
 *    - Value Area Low (VAL)
 */

import { Candle } from "@/components/AnalysisPipeline";

export interface VolumeProfileBin {
  priceLow: number;
  priceHigh: number;
  priceMid: number;
  buyVolume: number;
  sellVolume: number;
  totalVolume: number;
  volumePercent: number; // % em relação ao maior bin para escala gráfica
  isInValueArea: boolean;
  isPOC: boolean;
  isHVN?: boolean;
}

export interface VolumeProfileHVN {
  price: number;
  volumePercent: number; // % em relação ao POC principal (0-100)
  totalVolume: number;
  rank: number; // 1 = HVN secundário mais forte, 2 = segundo, 3 = terceiro
  bias: "COMPRA" | "VENDA" | "EQUILIBRIO";
}

export interface VolumeProfileResult {
  bins: VolumeProfileBin[];
  poc: number; // Point of Control
  hvns: VolumeProfileHVN[]; // High Volume Nodes secundários (máx. 3 nós bem separados)
  vah: number; // Value Area High (70%)
  val: number; // Value Area Low (70%)
  totalVolume: number;
  startIndex: number;
  endIndex: number;
  maxBinVolume: number;
}

export function calculateVolumeProfile(
  candles: Candle[],
  options: {
    startIndex?: number;
    endIndex?: number;
    rowsCount?: number;
    valueAreaPct?: number;
  } = {}
): VolumeProfileResult {
  const rowsCount = options.rowsCount ?? 32;
  const valueAreaPct = options.valueAreaPct ?? 0.7; // 70% padrão institucional

  if (!candles || candles.length === 0) {
    return {
      bins: [],
      poc: 0,
      hvns: [],
      vah: 0,
      val: 0,
      totalVolume: 0,
      startIndex: 0,
      endIndex: 0,
      maxBinVolume: 0,
    };
  }

  const start = Math.max(0, options.startIndex ?? 0);
  const end = Math.min(candles.length - 1, options.endIndex ?? candles.length - 1);

  if (start > end) {
    return {
      bins: [],
      poc: 0,
      hvns: [],
      vah: 0,
      val: 0,
      totalVolume: 0,
      startIndex: start,
      endIndex: end,
      maxBinVolume: 0,
    };
  }

  const slice = candles.slice(start, end + 1);
  if (slice.length === 0) {
    return {
      bins: [],
      poc: 0,
      hvns: [],
      vah: 0,
      val: 0,
      totalVolume: 0,
      startIndex: start,
      endIndex: end,
      maxBinVolume: 0,
    };
  }

  // 1. Encontra extremos de preço do intervalo
  let minPrice = Infinity;
  let maxPrice = -Infinity;

  slice.forEach((c) => {
    const h = Number(c.high);
    const l = Number(c.low);
    if (h > maxPrice) maxPrice = h;
    if (l < minPrice) minPrice = l;
  });

  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice) || maxPrice <= minPrice) {
    const singlePrice = Number(slice[0].close) || 1.0;
    minPrice = singlePrice * 0.999;
    maxPrice = singlePrice * 1.001;
  }

  // Grade de preços quantizada e estável: evita que 1 centavo de variação nos extremos
  // desloque todos os bins e faça o POC pular artificialmente entre níveis vizinhos.
  const rawSpan = Math.max(1e-9, maxPrice - minPrice);
  const effectiveRows = Math.max(8, Math.min(64, rowsCount));
  const rawBinSize = rawSpan / effectiveRows;
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(rawBinSize, 1e-9))));
  const norm = rawBinSize / mag;
  const niceMult = norm <= 1.2 ? 1 : norm <= 2.2 ? 2 : norm <= 3.5 ? 2.5 : norm <= 7 ? 5 : 10;
  const binSize = Math.max(1e-9, niceMult * mag);
  const gridMin = Math.floor(minPrice / binSize) * binSize;
  const gridMax = Math.ceil(maxPrice / binSize) * binSize;
  const gridRows = Math.max(8, Math.min(64, Math.ceil((gridMax - gridMin) / binSize)));
  const finalBinSize = gridRows === 64 && gridMax - gridMin > binSize * 64 ? (gridMax - gridMin) / 64 : binSize;

  // 2. Inicializa os bins horizontais ancorados na grade fixa
  const bins: VolumeProfileBin[] = [];
  for (let i = 0; i < gridRows; i++) {
    const pLow = gridMin + i * finalBinSize;
    const pHigh = gridMin + (i + 1) * finalBinSize;
    const pMid = (pLow + pHigh) / 2;
    bins.push({
      priceLow: pLow,
      priceHigh: pHigh,
      priceMid: pMid,
      buyVolume: 0,
      sellVolume: 0,
      totalVolume: 0,
      volumePercent: 0,
      isInValueArea: false,
      isPOC: false,
    });
  }

  // 3. Distribui o volume de cada candle nos bins
  let grandTotalVolume = 0;

  slice.forEach((c) => {
    const open = Number(c.open);
    const close = Number(c.close);
    const high = Number(c.high);
    const low = Number(c.low);

    if (!Number.isFinite(open) || !Number.isFinite(high) || !Number.isFinite(low) || !Number.isFinite(close)) {
      return;
    }
    const candleSpan = Math.max(0, high - low);
    const isBull = close >= open;

    // Volume do candle: usa volume real quando disponível (Crypto/Exchange);
    // em Forex (sem volume centralizado), aplica TPO (Time-Price Opportunity = peso uniforme por tempo/candle).
    const rawVol = (c as unknown as { volume?: number | string }).volume;
    const candleVol =
      rawVol !== undefined && Number(rawVol) > 0
        ? Number(rawVol)
        : 100;

    grandTotalVolume += candleVol;

    // Proporção de compra vs venda baseada na anatomia do candle
    const bodyRatio = candleSpan > 0 ? Math.min(1, Math.abs(close - open) / candleSpan) : 0;
    const buyRatio = isBull ? 0.5 + bodyRatio * 0.35 : 0.5 - bodyRatio * 0.35;
    const sellRatio = 1 - buyRatio;

    if (candleSpan <= 1e-12) {
      const idx = Math.max(0, Math.min(bins.length - 1, Math.floor((close - gridMin) / finalBinSize)));
      const b = bins[idx];
      if (b) {
        b.buyVolume += candleVol * buyRatio;
        b.sellVolume += candleVol * sellRatio;
        b.totalVolume += candleVol;
      }
      return;
    }

    // O(1) slice de bins sobrepostos
    const startIdx = Math.max(0, Math.floor((low - gridMin) / finalBinSize));
    const endIdx = Math.min(bins.length - 1, Math.floor((high - gridMin) / finalBinSize));
    for (let bi = startIdx; bi <= endIdx; bi++) {
      const bin = bins[bi];
      const overlapLow = Math.max(low, bin.priceLow);
      const overlapHigh = Math.min(high, bin.priceHigh);
      if (overlapHigh > overlapLow) {
        const overlapRatio = (overlapHigh - overlapLow) / candleSpan;
        const binVolume = candleVol * overlapRatio;
        bin.buyVolume += binVolume * buyRatio;
        bin.sellVolume += binVolume * sellRatio;
        bin.totalVolume += binVolume;
      }
    }
  });

  // 4. Localiza o POC (Point of Control)
  let maxVolume = 0;
  let pocIdx = 0;

  bins.forEach((bin, idx) => {
    if (bin.totalVolume > maxVolume) {
      maxVolume = bin.totalVolume;
      pocIdx = idx;
    }
  });

  if (bins[pocIdx]) {
    bins[pocIdx].isPOC = true;
  }

  // 5. Calcula a Value Area (70% do volume centrado no POC)
  const targetVAVolume = grandTotalVolume * valueAreaPct;
  let accumulatedVAVolume = bins[pocIdx]?.totalVolume || 0;
  if (bins[pocIdx]) {
    bins[pocIdx].isInValueArea = true;
  }

  let upPointer = pocIdx + 1;
  let downPointer = pocIdx - 1;

  while (
    accumulatedVAVolume < targetVAVolume &&
    (upPointer < bins.length || downPointer >= 0)
  ) {
    const upVol = upPointer < bins.length ? bins[upPointer].totalVolume : -1;
    const downVol = downPointer >= 0 ? bins[downPointer].totalVolume : -1;

    if (upVol >= downVol && upPointer < bins.length) {
      accumulatedVAVolume += bins[upPointer].totalVolume;
      bins[upPointer].isInValueArea = true;
      upPointer++;
    } else if (downPointer >= 0) {
      accumulatedVAVolume += bins[downPointer].totalVolume;
      bins[downPointer].isInValueArea = true;
      downPointer--;
    } else if (upPointer < bins.length) {
      accumulatedVAVolume += bins[upPointer].totalVolume;
      bins[upPointer].isInValueArea = true;
      upPointer++;
    } else {
      break;
    }
  }

  // Encontra VAH e VAL
  let vah = maxPrice;
  let val = minPrice;
  const vaBins = bins.filter((b) => b.isInValueArea);
  if (vaBins.length > 0) {
    val = vaBins[0].priceLow;
    vah = vaBins[vaBins.length - 1].priceHigh;
  }

  // Normaliza percentual de volume para plotagem de barras
  bins.forEach((b) => {
    b.volumePercent = maxVolume > 0 ? (b.totalVolume / maxVolume) * 100 : 0;
  });

  // 6. Detecta HVNs secundários (High Volume Nodes = picos locais de volume >= 48% do POC,
  //    separados por pelo menos 2 bins do POC e entre si para evitar poluição visual)
  const minBinSeparation = Math.max(2, Math.round(bins.length * 0.08));
  const candidatePeaks: Array<{ idx: number; bin: VolumeProfileBin }> = [];
  for (let i = 0; i < bins.length; i++) {
    const cur = bins[i];
    if (cur.isPOC || cur.volumePercent < 48) continue;
    const prevVol = i > 0 ? bins[i - 1].totalVolume : -1;
    const nextVol = i < bins.length - 1 ? bins[i + 1].totalVolume : -1;
    if (cur.totalVolume >= prevVol && cur.totalVolume >= nextVol) {
      candidatePeaks.push({ idx: i, bin: cur });
    }
  }
  candidatePeaks.sort((a, b) => b.bin.totalVolume - a.bin.totalVolume);

  const selectedIndices: number[] = [pocIdx];
  const hvns: VolumeProfileHVN[] = [];
  for (const cand of candidatePeaks) {
    if (hvns.length >= 3) break;
    const tooClose = selectedIndices.some((used) => Math.abs(cand.idx - used) < minBinSeparation);
    if (tooClose) continue;
    selectedIndices.push(cand.idx);
    cand.bin.isHVN = true;
    const buyShare = cand.bin.totalVolume > 0 ? cand.bin.buyVolume / cand.bin.totalVolume : 0.5;
    const bias: VolumeProfileHVN["bias"] =
      buyShare >= 0.56 ? "COMPRA" : buyShare <= 0.44 ? "VENDA" : "EQUILIBRIO";
    hvns.push({
      price: Number(cand.bin.priceMid.toFixed(6)),
      volumePercent: Math.round(cand.bin.volumePercent),
      totalVolume: Math.round(cand.bin.totalVolume),
      rank: hvns.length + 1,
      bias,
    });
  }

  const pocPrice = bins[pocIdx]?.priceMid ?? (maxPrice + minPrice) / 2;

  return {
    bins,
    poc: Number(pocPrice.toFixed(6)),
    hvns,
    vah: Number(vah.toFixed(6)),
    val: Number(val.toFixed(6)),
    totalVolume: Math.round(grandTotalVolume),
    startIndex: start,
    endIndex: end,
    maxBinVolume: Math.round(maxVolume),
  };
}
