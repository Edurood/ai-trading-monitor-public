/**
 * Módulo de Simulação e Renderização das Zonas DonForex (DonForex PerfectZones)
 *
 * Implementado estritamente com base nos parâmetros do arquivo .tpl:
 * <inputs>
 * Max_Bars=5000
 * SRZ_Bars=1000
 * Sensitivity=1
 * Show_Sup_Res_Zones=true
 * Hide_Sup_Res_Price_Label=false
 * Show_Zone_Touches=true
 * Resistance_Line_Color=5737262
 * Support_Line_Color=1993170
 * Horizontal_Line_Color=6908265
 * Normal_Lines_Width=1
 * Normal_Line_Style=0
 * Broken_Line_Style=2
 * Horizontal_Line_Style=2
 * Overhang_Bars=15
 * Background=false
 * Make_Global_Variables=false
 * </inputs>
 *
 * Além dos objetos gerados no template:
 * - PERFZONES_SRZ (Faixas retangulares de Suporte e Resistência com Range em pts e Weight em toques)
 * - PERFZONES_SRZHL (Linha horizontal central de cada zona)
 * - PERFZONES_SRZTRL / SRZTT (Labels informativos: " 1. SRZ # R: X pts | W: Y")
 * - PERFZONES_SRZHLU / SRZHLL (Marcadores de toques de topos e fundos na zona)
 * - PERFZONES_SRZD (Distâncias entre zonas vizinhas: "D: X pts")
 * - PERFZONES_U e PERFZONES_L (Trendlines superiores e inferiores: "T: X | L: Y")
 */

import { Candle } from "@/components/AnalysisPipeline";

export interface DonForexTouch {
  candleIndex: number;
  price: number;
  type: "UPPER" | "LOWER"; // Topo que tocou a zona ou Fundo que tocou a zona
}

export interface DonForexZone {
  id: string;
  order: number; // 1, 2, 3...
  type: "RESISTANCE" | "SUPPORT" | "MID_ZONE";
  priceMin: number;
  priceMax: number;
  priceCenter: number;
  rangePts: number; // Ex: 6 pts
  weight: number; // Ex: W: 13 (toques acumulados)
  recentTouches?: number; // Toques recentes nas últimas 45 velas (>= 3 = risco de exaustão)
  isExhausted?: boolean;
  touches: DonForexTouch[];
  distanceToNextPts?: number; // Ex: D: 64 pts
  isBroken?: boolean;
}

export interface DonForexTrendLine {
  id: string;
  direction: "UPPER" | "LOWER"; // PERFZONES_U (SeaGreen LTB) ou PERFZONES_L (Chocolate LTA)
  startIndex: number;
  anchorEndIndex: number; // segundo pivô real que define a reta
  endIndex: number; // projeção futura (n - 1 + overhangBars)
  startPrice: number;
  endPrice: number; // preço projetado em endIndex usando slope real!
  currentPriceAtNow: number; // preço exato da linha na vela atual (n - 1)
  slope: number;
  touches: number; // T: toques reais validados ao longo da linha
  lengthBars: number; // L: comprimento total em barras
  isBroken: boolean; // false = Solid (intacta) | true = Dot (rompida)
  label: string; // Ex: "T:5 | L:543"
}

export interface DonForexResult {
  zones: DonForexZone[];
  upperTrendLines: DonForexTrendLine[];
  lowerTrendLines: DonForexTrendLine[];
  overhangBars: number;
  resistanceCount: number;
  supportCount: number;
  closestResistance: DonForexZone | null;
  closestSupport: DonForexZone | null;
}

export interface DonForexConfig {
  maxBars?: number; // Default: 5000 (ou até onde os candles carregados alcançarem)
  srzBars?: number; // Default: 1000
  sensitivity?: number; // Default: 1
  showSupResZones?: boolean; // Default: true
  showZoneTouches?: boolean; // Default: true
  overhangBars?: number; // Default: 15
}

export const DEFAULT_DONFOREX_CONFIG: Required<DonForexConfig> = {
  maxBars: 5000,
  srzBars: 1000,
  sensitivity: 1,
  showSupResZones: true,
  showZoneTouches: true,
  overhangBars: 15,
};

/**
 * Calcula a pontuação e zonas do DonForex PerfectZones a partir do histórico de candles.
 */
export function calculateDonForexZones(
  candles: Candle[],
  config: DonForexConfig = DEFAULT_DONFOREX_CONFIG
): DonForexResult {
  const cfg = { ...DEFAULT_DONFOREX_CONFIG, ...config };

  if (!candles || candles.length < 15) {
    return {
      zones: [],
      upperTrendLines: [],
      lowerTrendLines: [],
      overhangBars: cfg.overhangBars,
      resistanceCount: 0,
      supportCount: 0,
      closestResistance: null,
      closestSupport: null,
    };
  }

  const n = candles.length;
  const analysisLookback = Math.min(n, cfg.srzBars, cfg.maxBars);
  const offset = n - analysisLookback;
  const activeCandles = candles.slice(offset);

  const currentPrice = Number(candles[n - 1].close);

  // Escala de pontos fiel ao MT4 (EUR/GBP 5 casas => 0.00001 = 1 pt; JPY 3 casas => 0.001 = 1 pt; Crypto/Ouro => 0.1 ou 1)
  const ptMultiplier =
    currentPrice >= 1000
      ? 1
      : currentPrice >= 20
      ? 100
      : currentPrice >= 0.5
      ? 10000
      : 100000;

  // 1. Identifica pivôs estruturais reais (fractais de 5 barras de cada lado, igual ao DonForex MT4 — elimina micro-ruídos!)
  const pivotWindow =
    analysisLookback < 80
      ? 3
      : cfg.sensitivity === 1
      ? 5
      : Math.max(3, cfg.sensitivity + 2);
  const rawPivots: { index: number; price: number; type: "HIGH" | "LOW" }[] = [];

  let globalMax = -Infinity;
  let globalMin = Infinity;
  for (let i = 0; i < activeCandles.length; i++) {
    const h = Number(activeCandles[i].high);
    const l = Number(activeCandles[i].low);
    if (h > globalMax) globalMax = h;
    if (l < globalMin) globalMin = l;
  }
  const totalPriceSpan = Math.max(globalMax - globalMin, currentPrice * 0.001);

  for (let i = pivotWindow; i < activeCandles.length - pivotWindow; i++) {
    const cHigh = Number(activeCandles[i].high);
    const cLow = Number(activeCandles[i].low);

    let isHigh = true;
    let isLow = true;

    for (let k = 1; k <= pivotWindow; k++) {
      if (Number(activeCandles[i - k].high) > cHigh || Number(activeCandles[i + k].high) > cHigh) {
        isHigh = false;
      }
      if (Number(activeCandles[i - k].low) < cLow || Number(activeCandles[i + k].low) < cLow) {
        isLow = false;
      }
    }

    if (isHigh) {
      rawPivots.push({ index: offset + i, price: cHigh, type: "HIGH" });
    }
    if (isLow) {
      rawPivots.push({ index: offset + i, price: cLow, type: "LOW" });
    }
  }

  // 2. Determina a largura fina da faixa SRZ (fiel ao DonForex MT4: ~1.5%–3% da amplitude total, ex.: R: 32 pts no BTC)
  const recentDiffs = activeCandles.slice(-50).map((c) => Number(c.high) - Number(c.low));
  const avgRange = recentDiffs.reduce((a, b) => a + b, 0) / (recentDiffs.length || 1);
  const clusterTolerance = Math.min(
    totalPriceSpan * 0.032,
    Math.max(avgRange * 0.55, currentPrice * 0.00025)
  );

  // 3. Agrupa pivôs em clusters (Zonas de Suporte e Resistência do DonForex)
  type Cluster = {
    sum: number;
    prices: number[];
    touches: DonForexTouch[];
  };

  const clusters: Cluster[] = [];

  for (const p of rawPivots) {
    let matched = false;
    for (const cl of clusters) {
      const clusterAvg = cl.sum / cl.prices.length;
      if (Math.abs(p.price - clusterAvg) <= clusterTolerance) {
        // Deduplica toques muito próximos no tempo (< 8 barras) para manter círculos limpos como no MT4
        const lastTouch = cl.touches[cl.touches.length - 1];
        if (!lastTouch || p.index - lastTouch.candleIndex >= 8) {
          cl.sum += p.price;
          cl.prices.push(p.price);
          cl.touches.push({
            candleIndex: p.index,
            price: p.price,
            type: p.type === "HIGH" ? "UPPER" : "LOWER",
          });
        }
        matched = true;
        break;
      }
    }

    if (!matched) {
      clusters.push({
        sum: p.price,
        prices: [p.price],
        touches: [
          {
            candleIndex: p.index,
            price: p.price,
            type: p.type === "HIGH" ? "UPPER" : "LOWER",
          },
        ],
      });
    }
  }

  // Filtra clusters significativos (peso mínimo de toques) ordenados por relevância (mais toques primeiro)
  const significantClusters = clusters
    .filter((cl) => cl.touches.length >= 2)
    .sort((a, b) => b.touches.length - a.touches.length);

  // Espaçamento vertical mínimo fiel ao DonForex MT4: impede 6–7 faixas cinzas grudadas no meio do gráfico!
  const minZoneSeparation = Math.max(
    totalPriceSpan * 0.145,
    avgRange * 3.8,
    clusterTolerance * 3.6
  );

  const spacedClusters: Cluster[] = [];
  for (const cl of significantClusters) {
    if (spacedClusters.length >= 5) break;
    const center = cl.sum / cl.prices.length;
    const tooClose = spacedClusters.some((existing) => {
      const existingCenter = existing.sum / existing.prices.length;
      return Math.abs(existingCenter - center) < minZoneSeparation;
    });
    if (!tooClose) {
      spacedClusters.push(cl);
    }
  }

  const sortedByPrice = spacedClusters
    .map((cl) => {
      const minP = Math.min(...cl.prices);
      const maxP = Math.max(...cl.prices);
      // Mantém espessura fina e limpa da faixa SRZ (máximo 1.4x clusterTolerance)
      const center = (minP + maxP) / 2;
      const halfWidth = Math.min(
        clusterTolerance * 0.85,
        Math.max((maxP - minP) / 2, clusterTolerance * 0.38)
      );
      const priceMin = center - halfWidth;
      const priceMax = center + halfWidth;
      const rangePts = Math.max(1, Math.round((priceMax - priceMin) * ptMultiplier));

      return {
        priceMin,
        priceMax,
        priceCenter: center,
        rangePts,
        weight: cl.touches.length,
        touches: cl.touches,
      };
    })
    .sort((a, b) => b.priceCenter - a.priceCenter);

  // Calcula distâncias consecutivas (PERFZONES_SRZD)
  const zones: DonForexZone[] = sortedByPrice.map((item, idx) => {
    const isAbove = item.priceCenter > currentPrice;
    const isBelow = item.priceCenter < currentPrice;
    const type: DonForexZone["type"] = isAbove
      ? "RESISTANCE"
      : isBelow
      ? "SUPPORT"
      : "MID_ZONE";

    let distanceToNextPts: number | undefined;
    if (idx < sortedByPrice.length - 1) {
      const nextCenter = sortedByPrice[idx + 1].priceCenter;
      distanceToNextPts = Math.round(Math.abs(item.priceCenter - nextCenter) * ptMultiplier);
    }

    const recentTouches = item.touches.filter((t) => n - 1 - t.candleIndex <= 45).length;
    const isExhausted = recentTouches >= 3;

    const breakMargin = Math.max((item.priceMax - item.priceMin) * 0.35, avgRange * 0.3);
    const isBroken =
      type === "RESISTANCE"
        ? currentPrice > item.priceMax + breakMargin
        : type === "SUPPORT"
        ? currentPrice < item.priceMin - breakMargin
        : false;

    return {
      id: `donforex-srz-${idx}`,
      order: idx + 1,
      type,
      priceMin: item.priceMin,
      priceMax: item.priceMax,
      priceCenter: item.priceCenter,
      rangePts: item.rangePts,
      weight: item.weight,
      recentTouches,
      isExhausted,
      touches: item.touches,
      distanceToNextPts,
      isBroken,
    };
  });

  // 4. Calcula as Linhas de Tendência Diagonais DonForex reais (PERFZONES_U SeaGreen & PERFZONES_L Chocolate)
  // Com projeção geométrica verdadeira (slope real), contagem exata de toques (T), comprimento (L) e detecção intacta vs rompida!
  const highs = rawPivots.filter((p) => p.type === "HIGH");
  const lows = rawPivots.filter((p) => p.type === "LOW");

  const lineTouchTol = Math.max(avgRange * 0.32, currentPrice * 0.00018);
  const lineBreakTol = Math.max(avgRange * 0.55, currentPrice * 0.0003);

  // Pré-converte OHLC uma única vez (O(N)) para acelerar avaliação de diagonais em 500–1000 velas
  const highsNum = new Float64Array(n);
  const lowsNum = new Float64Array(n);
  const closesNum = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    highsNum[i] = Number(candles[i].high);
    lowsNum[i] = Number(candles[i].low);
    closesNum[i] = Number(candles[i].close);
  }

  const buildDiagonalLines = (
    pivots: Array<{ index: number; price: number; type: "HIGH" | "LOW" }>,
    direction: "UPPER" | "LOWER"
  ): DonForexTrendLine[] => {
    if (pivots.length < 2) return [];
    // Combina pivôs recentes (diagonais curtas/médias L:15–120) com pivôs estruturais macro em toda a janela (L:150–1000)
    const sampledMap = new Map<number, { index: number; price: number; type: "HIGH" | "LOW" }>();
    for (const p of pivots.slice(-16)) {
      sampledMap.set(p.index, p);
    }
    if (pivots.length > 16) {
      const segments = 14;
      const segSpan = Math.max(1, Math.ceil(analysisLookback / segments));
      for (let s = 0; s < segments; s++) {
        const segStart = offset + s * segSpan;
        const segEnd = segStart + segSpan;
        let best: { index: number; price: number; type: "HIGH" | "LOW" } | null = null;
        for (const p of pivots) {
          if (p.index < segStart || p.index >= segEnd) continue;
          if (
            !best ||
            (direction === "UPPER" ? p.price > best.price : p.price < best.price)
          ) {
            best = p;
          }
        }
        if (best) sampledMap.set(best.index, best);
      }
    }
    const recentPivots = Array.from(sampledMap.values()).sort((a, b) => a.index - b.index);
    const candidates: Array<DonForexTrendLine & { quality: number }> = [];

    for (let i = 0; i < recentPivots.length - 1; i++) {
      for (let j = i + 1; j < recentPivots.length; j++) {
        const p1 = recentPivots[i];
        const p2 = recentPivots[j];
        const span = p2.index - p1.index;
        if (span < 6) continue;

        const slope = (p2.price - p1.price) / span;
        // UPPER (Resistência LTB) prefere linhas descendentes/planas; LOWER (Suporte LTA) prefere ascendentes/planas
        if (direction === "UPPER" && slope > avgRange * 0.15) continue;
        if (direction === "LOWER" && slope < -avgRange * 0.15) continue;

        // Conta toques reais e violações de corpo entre p1 e o presente
        let touches = 2;
        let lastTouchIdx = p1.index;
        let midViolations = 0;

        for (let k = p1.index + 1; k < n; k++) {
          if (k === p2.index) {
            lastTouchIdx = k;
            continue;
          }
          const lineY = p1.price + slope * (k - p1.index);
          const hi = highsNum[k];
          const lo = lowsNum[k];
          const cl = closesNum[k];

          if (direction === "UPPER") {
            if (cl > lineY + lineBreakTol && k < p2.index) {
              midViolations++;
              if (midViolations > 2) break;
            } else if (
              k - lastTouchIdx >= 3 &&
              hi >= lineY - lineTouchTol &&
              hi <= lineY + lineTouchTol * 1.15 &&
              cl <= lineY + lineTouchTol * 0.6
            ) {
              touches++;
              lastTouchIdx = k;
            }
          } else {
            if (cl < lineY - lineBreakTol && k < p2.index) {
              midViolations++;
              if (midViolations > 2) break;
            } else if (
              k - lastTouchIdx >= 3 &&
              lo <= lineY + lineTouchTol &&
              lo >= lineY - lineTouchTol * 1.15 &&
              cl >= lineY - lineTouchTol * 0.6
            ) {
              touches++;
              lastTouchIdx = k;
            }
          }
        }

        if (midViolations > 2) continue;

        const endIndex = n - 1 + cfg.overhangBars;
        const currentPriceAtNow = p1.price + slope * (n - 1 - p1.index);
        const endPrice = p1.price + slope * (endIndex - p1.index);
        if (!Number.isFinite(currentPriceAtNow) || currentPriceAtNow <= 0) continue;

        // Descarta linhas absurdas muito distantes do preço atual (> 14× amplitude média)
        if (Math.abs(currentPriceAtNow - currentPrice) > Math.max(avgRange * 14, currentPrice * 0.06)) {
          continue;
        }

        const isBroken =
          direction === "UPPER"
            ? currentPrice > currentPriceAtNow + lineBreakTol * 0.8
            : currentPrice < currentPriceAtNow - lineBreakTol * 0.8;

        const lengthBars = n - 1 - p1.index;
        const proximityBonus = Math.max(
          0,
          1 - Math.abs(currentPriceAtNow - currentPrice) / Math.max(avgRange * 8, 1e-9)
        );
        const quality =
          touches * 25 +
          Math.min(lengthBars, 600) * 0.08 +
          (isBroken ? 0 : 20) +
          proximityBonus * 18;

        candidates.push({
          id: `donforex-${direction === "UPPER" ? "u" : "l"}-${p1.index}-${p2.index}`,
          direction,
          startIndex: p1.index,
          anchorEndIndex: p2.index,
          endIndex,
          startPrice: p1.price,
          endPrice,
          currentPriceAtNow,
          slope,
          touches,
          lengthBars,
          isBroken,
          label: `T:${touches} | L:${lengthBars}`,
          quality,
        });
      }
    }

    candidates.sort((a, b) => b.quality - a.quality);
    const selected: DonForexTrendLine[] = [];
    let brokenCount = 0;
    for (const c of candidates) {
      if (selected.length >= 2) break;
      if (c.isBroken && brokenCount >= 1) continue;
      const tooSimilar = selected.some(
        (s) =>
          Math.abs(s.currentPriceAtNow - c.currentPriceAtNow) < lineTouchTol * 2.2 &&
          Math.abs(s.slope - c.slope) < Math.max(Math.abs(s.slope) * 0.45, 1e-6)
      );
      if (!tooSimilar) {
        const { quality: _q, ...line } = c;
        void _q;
        if (line.isBroken) brokenCount += 1;
        selected.push(line);
      }
    }
    return selected;
  };

  const upperTrendLines = buildDiagonalLines(highs, "UPPER");
  const lowerTrendLines = buildDiagonalLines(lows, "LOWER");

  const resistances = zones.filter((z) => z.type === "RESISTANCE");
  const supports = zones.filter((z) => z.type === "SUPPORT");

  const closestResistance =
    resistances.length > 0 ? resistances[resistances.length - 1] : null;
  const closestSupport = supports.length > 0 ? supports[0] : null;

  return {
    zones,
    upperTrendLines,
    lowerTrendLines,
    overhangBars: cfg.overhangBars,
    resistanceCount: resistances.length,
    supportCount: supports.length,
    closestResistance,
    closestSupport,
  };
}
