/**
 * Motor de Reconhecimento de Padrões Gráficos de Price Action:
 * - Canais (Alta, Baixa e Lateral)
 * - Bandeiras (Bull Flag e Bear Flag)
 * - Triângulos (Ascendente, Descendente e Simétrico)
 */

import { Candle } from "@/components/CandlePatterns";
import { Evidence } from "./evidence";

export interface ChannelPattern {
  type: "CANAL_ALTA" | "CANAL_BAIXA" | "CANAL_LATERAL";
  upperLine: {
    start: { index: number; price: number };
    end: { index: number; price: number };
    slope: number;
  };
  lowerLine: {
    start: { index: number; price: number };
    end: { index: number; price: number };
    slope: number;
  };
  midLine: {
    start: { index: number; price: number };
    end: { index: number; price: number };
  };
  width: number;
  touchesUpper: number;
  touchesLower: number;
  currentPosition: "TOPO" | "FUNDO" | "MEIO";
  suggestedAction: "COMPRA" | "VENDA" | "AGUARDAR";
  confidence: number;
}

export interface FlagPattern {
  type: "BANDEIRA_ALTA" | "BANDEIRA_BAIXA";
  poleStart: { index: number; price: number };
  poleEnd: { index: number; price: number };
  flagStart: { index: number; price: number };
  flagEnd: { index: number; price: number };
  poleHeight: number;
  projectedTarget: number;
  breakoutLevel: number;
  isForming: boolean;
  isBroken: boolean;
  confidence: number;
  direction: "COMPRA" | "VENDA";
}

export interface TrianglePattern {
  type: "TRIANGULO_ASCENDENTE" | "TRIANGULO_DESCENDENTE" | "TRIANGULO_SIMETRICO";
  resistanceLine: {
    start: { index: number; price: number };
    end: { index: number; price: number };
    slope: number;
  };
  supportLine: {
    start: { index: number; price: number };
    end: { index: number; price: number };
    slope: number;
  };
  apexIndex: number;
  breakoutTarget: number;
  direction: "COMPRA" | "VENDA" | "NEUTRO";
  confidence: number;
}

export interface AccumulationPattern {
  startIndex: number;
  endIndex: number;
  highPrice: number;
  lowPrice: number;
  midPrice: number;
  height: number;
  touchesHigh: number;
  touchesLow: number;
  currentStatus: "TESTE_SUPORTE" | "TESTE_RESISTENCIA" | "MEIO_DO_RANGE" | "ROMPIMENTO_ALTA" | "ROMPIMENTO_BAIXA";
  suggestedAction: "COMPRA" | "VENDA" | "AGUARDAR";
  confidence: number;
  label: string;
}

export interface DoubleReversalPattern {
  type: "TOPO_DUPLO" | "FUNDO_DUPLO";
  firstPeakIndex: number;
  secondPeakIndex: number;
  levelPrice: number;
  necklinePrice: number;
  isNecklineBroken: boolean;
  direction: "COMPRA" | "VENDA";
  confidence: number;
}

export interface HeadAndShouldersPattern {
  type: "OCO" | "OCOI";
  leftShoulderIndex: number;
  headIndex: number;
  rightShoulderIndex: number;
  headPrice: number;
  necklinePrice: number;
  isNecklineBroken: boolean;
  direction: "COMPRA" | "VENDA";
  confidence: number;
}

export interface ChartPatternsResult {
  channel: ChannelPattern | null;
  accumulation: AccumulationPattern | null;
  flag: FlagPattern | null;
  triangle: TrianglePattern | null;
  doublePattern?: DoubleReversalPattern | null;
  headAndShoulders?: HeadAndShouldersPattern | null;
  evidences: Evidence[];
}

interface PivotPoint {
  index: number;
  price: number;
  high: number;
  low: number;
}

/**
 * Encontra pivôs locais no histórico respeitando janela temporal
 */
function findPivots(candles: Candle[], window = 2): { highs: PivotPoint[]; lows: PivotPoint[] } {
  const highs: PivotPoint[] = [];
  const lows: PivotPoint[] = [];

  for (let i = window; i < candles.length - window; i++) {
    const high = Number(candles[i].high);
    const low = Number(candles[i].low);

    let isHigh = true;
    let isLow = true;

    for (let k = 1; k <= window; k++) {
      if (Number(candles[i - k].high) >= high || Number(candles[i + k].high) >= high) {
        isHigh = false;
      }
      if (Number(candles[i - k].low) <= low || Number(candles[i + k].low) <= low) {
        isLow = false;
      }
    }

    if (isHigh) highs.push({ index: i, price: high, high, low });
    if (isLow) lows.push({ index: i, price: low, high, low });
  }

  return { highs, lows };
}

export function analyzeChartPatterns(
  candles: Candle[],
  snapshotIndex?: number
): ChartPatternsResult {
  const emptyResult: ChartPatternsResult = {
    channel: null,
    accumulation: null,
    flag: null,
    triangle: null,
    doublePattern: null,
    headAndShoulders: null,
    evidences: [],
  };

  if (!candles || candles.length < 20) return emptyResult;

  const maxIdx = snapshotIndex !== undefined ? Math.min(snapshotIndex, candles.length - 1) : candles.length - 1;
  const slice = candles.slice(0, maxIdx + 1);
  if (slice.length < 20) return emptyResult;

  const evidences: Evidence[] = [];
  const currentCandle = slice[slice.length - 1];
  const currentClose = Number(currentCandle.close);

  const { highs, lows } = findPivots(slice, 2);

  // 1. DETECÇÃO PRECISA DE ZONAS DE ACUMULAÇÃO E CONSOLIDAÇÃO (WYCKOFF / BOX DE PREÇO)
  let accumulation: AccumulationPattern | null = null;
  const minAccumCandles = 8;
  const maxAccumCandles = Math.min(36, slice.length);

  // Analisa janelas recentes para identificar compressão lateral e acumulação genuína
  for (let windowSize = Math.min(24, maxAccumCandles); windowSize >= minAccumCandles; windowSize--) {
    const startIdx = slice.length - windowSize;
    const endIdx = slice.length - 1;
    const windowSlice = slice.slice(startIdx);

    const windowHighs = windowSlice.map((c) => Number(c.high));
    const windowLows = windowSlice.map((c) => Number(c.low));
    const maxH = Math.max(...windowHighs);
    const minL = Math.min(...windowLows);
    const boxHeight = maxH - minL;
    if (boxHeight <= 0) continue;

    // Mede a inclinação (tendência vs lateralidade) da janela por regressão linear dos fechamentos
    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumX2 = 0;
    const n = windowSlice.length;
    for (let i = 0; i < n; i++) {
      const p = Number(windowSlice[i].close);
      sumX += i;
      sumY += p;
      sumXY += i * p;
      sumX2 += i * i;
    }
    const slope = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX);
    const totalTrendMove = Math.abs(slope * n);

    // Na acumulação, o movimento direcional total não pode dominar a altura do box (foco em lateralidade/compressão)
    if (totalTrendMove < boxHeight * 0.65) {
      // Conta testes no topo e no fundo
      const topThreshold = maxH - boxHeight * 0.18;
      const botThreshold = minL + boxHeight * 0.18;

      let touchesHigh = 0;
      let touchesLow = 0;
      windowSlice.forEach((c) => {
        if (Number(c.high) >= topThreshold) touchesHigh++;
        if (Number(c.low) <= botThreshold) touchesLow++;
      });

      // Precisa de pelo menos 2 toques no topo e 2 no fundo
      if (touchesHigh >= 2 && touchesLow >= 2) {
        const midPrice = (maxH + minL) / 2;
        let currentStatus: AccumulationPattern["currentStatus"] = "MEIO_DO_RANGE";
        let suggestedAction: AccumulationPattern["suggestedAction"] = "AGUARDAR";

        if (currentClose > maxH) {
          currentStatus = "ROMPIMENTO_ALTA";
          suggestedAction = "COMPRA";
        } else if (currentClose < minL) {
          currentStatus = "ROMPIMENTO_BAIXA";
          suggestedAction = "VENDA";
        } else if (currentClose <= minL + boxHeight * 0.22) {
          currentStatus = "TESTE_SUPORTE";
          suggestedAction = "COMPRA";
        } else if (currentClose >= maxH - boxHeight * 0.22) {
          currentStatus = "TESTE_RESISTENCIA";
          suggestedAction = "VENDA";
        }

        const label =
          currentStatus === "TESTE_SUPORTE"
            ? `Acumulação [Suporte ${minL.toFixed(2)}]`
            : currentStatus === "TESTE_RESISTENCIA"
            ? `Acumulação [Resistência ${maxH.toFixed(2)}]`
            : `Acumulação [${windowSize} Velas]`;

        accumulation = {
          startIndex: startIdx,
          endIndex: endIdx,
          highPrice: maxH,
          lowPrice: minL,
          midPrice,
          height: boxHeight,
          touchesHigh,
          touchesLow,
          currentStatus,
          suggestedAction,
          confidence: Math.min(94, 74 + (touchesHigh + touchesLow) * 2),
          label,
        };

        if (suggestedAction !== "AGUARDAR") {
          evidences.push({
            id: `accum-${slice.length - 1}-${suggestedAction.toLowerCase()}`,
            type: "CHART_PATTERN",
            direction: suggestedAction === "COMPRA" ? "BULLISH" : "BEARISH",
            strength: accumulation.confidence,
            confidence: accumulation.confidence / 100,
            source: "market_structure_detector",
            occurrenceIndex: slice.length - 1,
            confirmationIndex: slice.length - 1,
            analysisRange: { startIndex: startIdx, endIndex: endIdx },
            observableAt: currentCandle.datetime,
            isConfirmed: true,
            priceLevel: suggestedAction === "COMPRA" ? minL : maxH,
            independent: true,
            metadata: {
              pattern: "ACCUMULATION_ZONE",
              status: currentStatus,
              touchesHigh,
              touchesLow,
            },
          });
        }
        break;
      }
    }
  }

  // 2. DETECÇÃO ROBUSTA DE CANAIS DE PREÇO (ALTA, BAIXA OU LATERAL)
  let channel: ChannelPattern | null = null;

  // Analisa os últimos pivôs significativos para enquadrar canal de tendência com linhas paralelas
  if (highs.length >= 2 && lows.length >= 2) {
    const recentLows = lows.slice(-4);
    const recentHighs = highs.slice(-4);

    // Tenta Canal de Alta se os fundos forem ascendentes
    const l1 = recentLows[recentLows.length - 2];
    const l2 = recentLows[recentLows.length - 1];

    if (l1 && l2 && l2.index > l1.index && l2.price > l1.price) {
      const lowSlope = (l2.price - l1.price) / (l2.index - l1.index);
      const startIdx = l1.index;
      const endIdx = slice.length - 1;

      // Encontra a máxima distância superior entre as máximas dos candles e a linha inferior (LTA)
      let maxUpperOffset = 0;
      let touchesUpper = 0;
      for (let i = startIdx; i <= endIdx; i++) {
        const c = slice[i];
        if (!c) continue;
        const baselinePrice = l1.price + lowSlope * (i - l1.index);
        const diff = Number(c.high) - baselinePrice;
        if (diff > maxUpperOffset) maxUpperOffset = diff;
      }

      if (maxUpperOffset > 0 && lowSlope > 0) {
        const lowerStartPrice = l1.price;
        const lowerEndPrice = l1.price + lowSlope * (endIdx - l1.index);
        const upperStartPrice = lowerStartPrice + maxUpperOffset;
        const upperEndPrice = lowerEndPrice + maxUpperOffset;
        const channelHeight = maxUpperOffset;

        // Verifica toques na linha superior
        for (let i = startIdx; i <= endIdx; i++) {
          const c = slice[i];
          if (!c) continue;
          const uPrice = upperStartPrice + lowSlope * (i - startIdx);
          if (Math.abs(Number(c.high) - uPrice) <= channelHeight * 0.15) {
            touchesUpper++;
          }
        }

        const currentUpper = upperEndPrice;
        const currentLower = lowerEndPrice;
        let currentPosition: "TOPO" | "FUNDO" | "MEIO" = "MEIO";
        let suggestedAction: "COMPRA" | "VENDA" | "AGUARDAR" = "AGUARDAR";

        if (Math.abs(currentClose - currentLower) <= channelHeight * 0.28) {
          currentPosition = "FUNDO";
          suggestedAction = "COMPRA";
        } else if (Math.abs(currentClose - currentUpper) <= channelHeight * 0.28) {
          currentPosition = "TOPO";
          suggestedAction = "AGUARDAR"; // Em canal de alta, evitar venda de contra-tendência
        }

        channel = {
          type: "CANAL_ALTA",
          upperLine: {
            start: { index: startIdx, price: Number(upperStartPrice.toFixed(6)) },
            end: { index: endIdx, price: Number(upperEndPrice.toFixed(6)) },
            slope: lowSlope,
          },
          lowerLine: {
            start: { index: startIdx, price: Number(lowerStartPrice.toFixed(6)) },
            end: { index: endIdx, price: Number(lowerEndPrice.toFixed(6)) },
            slope: lowSlope,
          },
          midLine: {
            start: { index: startIdx, price: Number(((upperStartPrice + lowerStartPrice) / 2).toFixed(6)) },
            end: { index: endIdx, price: Number(((upperEndPrice + lowerEndPrice) / 2).toFixed(6)) },
          },
          width: channelHeight,
          touchesUpper: Math.max(1, touchesUpper),
          touchesLower: recentLows.length,
          currentPosition,
          suggestedAction,
          confidence: 86,
        };
      }
    }

    // Se não encontrou canal de alta, tenta Canal de Baixa se os topos forem descendentes
    if (!channel) {
      const h1 = recentHighs[recentHighs.length - 2];
      const h2 = recentHighs[recentHighs.length - 1];

      if (h1 && h2 && h2.index > h1.index && h2.price < h1.price) {
        const highSlope = (h2.price - h1.price) / (h2.index - h1.index);
        const startIdx = h1.index;
        const endIdx = slice.length - 1;

        // Encontra a máxima distância inferior entre a LTB e as mínimas dos candles
        let maxLowerOffset = 0;
        let touchesLower = 0;
        for (let i = startIdx; i <= endIdx; i++) {
          const c = slice[i];
          if (!c) continue;
          const baselinePrice = h1.price + highSlope * (i - h1.index);
          const diff = baselinePrice - Number(c.low);
          if (diff > maxLowerOffset) maxLowerOffset = diff;
        }

        if (maxLowerOffset > 0 && highSlope < 0) {
          const upperStartPrice = h1.price;
          const upperEndPrice = h1.price + highSlope * (endIdx - h1.index);
          const lowerStartPrice = upperStartPrice - maxLowerOffset;
          const lowerEndPrice = upperEndPrice - maxLowerOffset;
          const channelHeight = maxLowerOffset;

          // Verifica toques na linha inferior
          for (let i = startIdx; i <= endIdx; i++) {
            const c = slice[i];
            if (!c) continue;
            const lPrice = lowerStartPrice + highSlope * (i - startIdx);
            if (Math.abs(Number(c.low) - lPrice) <= channelHeight * 0.15) {
              touchesLower++;
            }
          }

          const currentUpper = upperEndPrice;
          const currentLower = lowerEndPrice;
          let currentPosition: "TOPO" | "FUNDO" | "MEIO" = "MEIO";
          let suggestedAction: "COMPRA" | "VENDA" | "AGUARDAR" = "AGUARDAR";

          if (Math.abs(currentClose - currentUpper) <= channelHeight * 0.28) {
            currentPosition = "TOPO";
            suggestedAction = "VENDA";
          } else if (Math.abs(currentClose - currentLower) <= channelHeight * 0.28) {
            currentPosition = "FUNDO";
            suggestedAction = "AGUARDAR"; // Em canal de baixa, evitar compra de contra-tendência
          }

          channel = {
            type: "CANAL_BAIXA",
            upperLine: {
              start: { index: startIdx, price: Number(upperStartPrice.toFixed(6)) },
              end: { index: endIdx, price: Number(upperEndPrice.toFixed(6)) },
              slope: highSlope,
            },
            lowerLine: {
              start: { index: startIdx, price: Number(lowerStartPrice.toFixed(6)) },
              end: { index: endIdx, price: Number(lowerEndPrice.toFixed(6)) },
              slope: highSlope,
            },
            midLine: {
              start: { index: startIdx, price: Number(((upperStartPrice + lowerStartPrice) / 2).toFixed(6)) },
              end: { index: endIdx, price: Number(((upperEndPrice + lowerEndPrice) / 2).toFixed(6)) },
            },
            width: channelHeight,
            touchesUpper: recentHighs.length,
            touchesLower: Math.max(1, touchesLower),
            currentPosition,
            suggestedAction,
            confidence: 86,
          };
        }
      }
    }
  }

  // Se não há canal direcional de alta ou baixa, mas há acumulação ativa, define Canal Lateral perfeito
  if (!channel && accumulation) {
    channel = {
      type: "CANAL_LATERAL",
      upperLine: {
        start: { index: accumulation.startIndex, price: accumulation.highPrice },
        end: { index: accumulation.endIndex, price: accumulation.highPrice },
        slope: 0,
      },
      lowerLine: {
        start: { index: accumulation.startIndex, price: accumulation.lowPrice },
        end: { index: accumulation.endIndex, price: accumulation.lowPrice },
        slope: 0,
      },
      midLine: {
        start: { index: accumulation.startIndex, price: accumulation.midPrice },
        end: { index: accumulation.endIndex, price: accumulation.midPrice },
      },
      width: accumulation.height,
      touchesUpper: accumulation.touchesHigh,
      touchesLower: accumulation.touchesLow,
      currentPosition:
        accumulation.currentStatus === "TESTE_SUPORTE"
          ? "FUNDO"
          : accumulation.currentStatus === "TESTE_RESISTENCIA"
          ? "TOPO"
          : "MEIO",
      suggestedAction: accumulation.suggestedAction,
      confidence: accumulation.confidence,
    };
  }

  if (channel && channel.suggestedAction !== "AGUARDAR") {
    evidences.push({
      id: `channel-${slice.length - 1}-${channel.suggestedAction.toLowerCase()}`,
      type: "CHANNEL",
      direction: channel.suggestedAction === "COMPRA" ? "BULLISH" : "BEARISH",
      strength: 82,
      confidence: 0.85,
      source: "market_structure_detector",
      occurrenceIndex: slice.length - 1,
      confirmationIndex: slice.length - 1,
      analysisRange: { startIndex: channel.upperLine.start.index, endIndex: channel.upperLine.end.index },
      observableAt: currentCandle.datetime,
      isConfirmed: true,
      priceLevel: channel.suggestedAction === "COMPRA" ? channel.lowerLine.end.price : channel.upperLine.end.price,
      independent: true,
      metadata: {
        channelType: channel.type,
        position: channel.currentPosition,
        channelWidth: channel.width,
      },
    });
  }

  // 2. DETECÇÃO DE BANDEIRA (FLAG PATTERN)
  let flag: FlagPattern | null = null;
  // Uma bandeira consiste em um mastro forte (4 a 10 velas na mesma direção com forte range)
  // seguido por uma consolidação estreita (4 a 8 velas) com inclinação levemente contrária.
  if (slice.length >= 18) {
    const testSlice = slice.slice(-16);
    const poleSlice = testSlice.slice(0, 8);
    const flagSlice = testSlice.slice(8);

    const poleOpen = Number(poleSlice[0].open);
    const poleClose = Number(poleSlice[poleSlice.length - 1].close);
    const poleMove = poleClose - poleOpen;
    const poleHeight = Math.abs(poleMove);

    const flagHigh = Math.max(...flagSlice.map((c) => Number(c.high)));
    const flagLow = Math.min(...flagSlice.map((c) => Number(c.low)));
    const flagRange = flagHigh - flagLow;

    // A consolidação da bandeira deve ter amplitude menor que 50% do mastro
    if (poleHeight > 0 && flagRange < poleHeight * 0.55) {
      if (poleMove > 0) {
        // Mastro de ALTA -> Bandeira de Alta (Bull Flag)
        const flagClose = Number(flagSlice[flagSlice.length - 1].close);
        const isBroken = flagClose >= flagHigh - flagRange * 0.15;
        const target = flagHigh + poleHeight;

        flag = {
          type: "BANDEIRA_ALTA",
          poleStart: { index: slice.length - 16, price: poleOpen },
          poleEnd: { index: slice.length - 8, price: poleClose },
          flagStart: { index: slice.length - 8, price: Number(flagSlice[0].close) },
          flagEnd: { index: slice.length - 1, price: flagClose },
          poleHeight,
          projectedTarget: Number(target.toFixed(6)),
          breakoutLevel: flagHigh,
          isForming: !isBroken,
          isBroken,
          confidence: 85,
          direction: "COMPRA",
        };

        evidences.push({
          id: `flag-bull-${slice.length - 1}`,
          type: "CHART_PATTERN",
          direction: "BULLISH",
          strength: 85,
          confidence: 0.85,
          source: "market_structure_detector",
          occurrenceIndex: slice.length - 1,
          confirmationIndex: slice.length - 1,
          analysisRange: { startIndex: slice.length - 16, endIndex: slice.length - 1 },
          observableAt: currentCandle.datetime,
          isConfirmed: isBroken,
          priceLevel: flagHigh,
          independent: true,
          metadata: {
            pattern: "BULL_FLAG",
            poleHeight,
            projectedTarget: target,
          },
        });
      } else if (poleMove < 0) {
        // Mastro de BAIXA -> Bandeira de Baixa (Bear Flag)
        const flagClose = Number(flagSlice[flagSlice.length - 1].close);
        const isBroken = flagClose <= flagLow + flagRange * 0.15;
        const target = flagLow - poleHeight;

        flag = {
          type: "BANDEIRA_BAIXA",
          poleStart: { index: slice.length - 16, price: poleOpen },
          poleEnd: { index: slice.length - 8, price: poleClose },
          flagStart: { index: slice.length - 8, price: Number(flagSlice[0].close) },
          flagEnd: { index: slice.length - 1, price: flagClose },
          poleHeight,
          projectedTarget: Number(target.toFixed(6)),
          breakoutLevel: flagLow,
          isForming: !isBroken,
          isBroken,
          confidence: 85,
          direction: "VENDA",
        };

        evidences.push({
          id: `flag-bear-${slice.length - 1}`,
          type: "CHART_PATTERN",
          direction: "BEARISH",
          strength: 85,
          confidence: 0.85,
          source: "market_structure_detector",
          occurrenceIndex: slice.length - 1,
          confirmationIndex: slice.length - 1,
          analysisRange: { startIndex: slice.length - 16, endIndex: slice.length - 1 },
          observableAt: currentCandle.datetime,
          isConfirmed: isBroken,
          priceLevel: flagLow,
          independent: true,
          metadata: {
            pattern: "BEAR_FLAG",
            poleHeight,
            projectedTarget: target,
          },
        });
      }
    }
  }

  // 3. DETECÇÃO DE TRIÂNGULO (TRIANGLE PATTERN)
  let triangle: TrianglePattern | null = null;
  if (highs.length >= 2 && lows.length >= 2 && !flag) {
    const h1 = highs[highs.length - 2];
    const h2 = highs[highs.length - 1];
    const l1 = lows[lows.length - 2];
    const l2 = lows[lows.length - 1];

    if (h1 && h2 && l1 && l2 && h2.index > h1.index && l2.index > l1.index) {
      const highSlope = (h2.price - h1.price) / (h2.index - h1.index);
      const lowSlope = (l2.price - l1.price) / (l2.index - l1.index);

      // Triângulo Ascendente: Topos no mesmo nível horizontal (highSlope ~ 0) e Fundos ascendentes (lowSlope > 0)
      const isTopFlat = Math.abs(h2.price - h1.price) <= Math.abs(h1.price - l1.price) * 0.12;
      const isBottomFlat = Math.abs(l2.price - l1.price) <= Math.abs(h1.price - l1.price) * 0.12;

      const baseHeight = Math.abs(h1.price - l1.price);
      const startIdx = Math.min(h1.index, l1.index);
      const endIdx = slice.length - 1;

      if (isTopFlat && lowSlope > 0.00004) {
        const target = h2.price + baseHeight;
        triangle = {
          type: "TRIANGULO_ASCENDENTE",
          resistanceLine: {
            start: { index: startIdx, price: h1.price },
            end: { index: endIdx, price: h2.price },
            slope: 0,
          },
          supportLine: {
            start: { index: l1.index, price: l1.price },
            end: { index: endIdx, price: l1.price + lowSlope * (endIdx - l1.index) },
            slope: lowSlope,
          },
          apexIndex: endIdx + 8,
          breakoutTarget: Number(target.toFixed(6)),
          direction: "COMPRA",
          confidence: 84,
        };

        evidences.push({
          id: `tri-asc-${slice.length - 1}`,
          type: "CHART_PATTERN",
          direction: "BULLISH",
          strength: 84,
          confidence: 0.84,
          source: "market_structure_detector",
          occurrenceIndex: slice.length - 1,
          confirmationIndex: slice.length - 1,
          analysisRange: { startIndex: startIdx, endIndex: slice.length - 1 },
          observableAt: currentCandle.datetime,
          isConfirmed: currentClose >= h2.price,
          priceLevel: h2.price,
          independent: true,
          metadata: { pattern: "ASCENDING_TRIANGLE", breakoutTarget: target },
        });
      } else if (isBottomFlat && highSlope < -0.00004) {
        // Triângulo Descendente: Fundos no mesmo nível horizontal e Topos descendentes
        const target = l2.price - baseHeight;
        triangle = {
          type: "TRIANGULO_DESCENDENTE",
          resistanceLine: {
            start: { index: h1.index, price: h1.price },
            end: { index: endIdx, price: h1.price + highSlope * (endIdx - h1.index) },
            slope: highSlope,
          },
          supportLine: {
            start: { index: startIdx, price: l1.price },
            end: { index: endIdx, price: l2.price },
            slope: 0,
          },
          apexIndex: endIdx + 8,
          breakoutTarget: Number(target.toFixed(6)),
          direction: "VENDA",
          confidence: 84,
        };

        evidences.push({
          id: `tri-desc-${slice.length - 1}`,
          type: "CHART_PATTERN",
          direction: "BEARISH",
          strength: 84,
          confidence: 0.84,
          source: "market_structure_detector",
          occurrenceIndex: slice.length - 1,
          confirmationIndex: slice.length - 1,
          analysisRange: { startIndex: startIdx, endIndex: slice.length - 1 },
          observableAt: currentCandle.datetime,
          isConfirmed: currentClose <= l2.price,
          priceLevel: l2.price,
          independent: true,
          metadata: { pattern: "DESCENDING_TRIANGLE", breakoutTarget: target },
        });
      } else if (highSlope < -0.00003 && lowSlope > 0.00003) {
        // Triângulo Simétrico: direção baseada no posicionamento do fechamento em relação ao eixo central do padrão
        const midAxis = (h2.price + l2.price) / 2;
        const dominantTrend = currentClose >= midAxis ? "COMPRA" : "VENDA";
        const target = dominantTrend === "COMPRA" ? h2.price + baseHeight * 0.7 : l2.price - baseHeight * 0.7;

        triangle = {
          type: "TRIANGULO_SIMETRICO",
          resistanceLine: {
            start: { index: h1.index, price: h1.price },
            end: { index: endIdx, price: h1.price + highSlope * (endIdx - h1.index) },
            slope: highSlope,
          },
          supportLine: {
            start: { index: l1.index, price: l1.price },
            end: { index: endIdx, price: l1.price + lowSlope * (endIdx - l1.index) },
            slope: lowSlope,
          },
          apexIndex: endIdx + 6,
          breakoutTarget: Number(target.toFixed(6)),
          direction: dominantTrend,
          confidence: 76,
        };
      }
    }
  }

  // 5. TOPO DUPLO / FUNDO DUPLO E OCO / OCOI (Causal sem lookahead)
  let doublePattern: DoubleReversalPattern | null = null;
  let headAndShoulders: HeadAndShouldersPattern | null = null;

  const last14 = slice.slice(-14);
  const localAtr =
    last14.reduce((sum, c) => sum + Math.max(0, Number(c.high) - Number(c.low)), 0) /
    (last14.length || 1);
  const safeAtr = localAtr > 0 ? localAtr : currentClose * 0.001;
  const openPrice = Number(currentCandle.open);
  const lastIdx = slice.length - 1;

  if (highs.length >= 2) {
    const h2 = highs[highs.length - 1];
    const h1 = highs[highs.length - 2];
    const barGap = h2.index - h1.index;
    const peakTolerance = Math.max(safeAtr * 0.48, h1.price * 0.0012);
    if (barGap >= 4 && lastIdx - h2.index <= 8 && Math.abs(h1.price - h2.price) <= peakTolerance) {
      let neckline = Infinity;
      for (let idx = h1.index; idx <= h2.index; idx++) {
        neckline = Math.min(neckline, Number(slice[idx].low));
      }
      const height = Math.max(h1.price, h2.price) - neckline;
      if (height >= safeAtr * 1.1) {
        const broken = currentClose <= neckline;
        const rejectingPeak = lastIdx - h2.index <= 3 && currentClose <= openPrice;
        if (broken || rejectingPeak) {
          doublePattern = {
            type: "TOPO_DUPLO",
            firstPeakIndex: h1.index,
            secondPeakIndex: h2.index,
            levelPrice: Number(((h1.price + h2.price) / 2).toFixed(6)),
            necklinePrice: Number(neckline.toFixed(6)),
            isNecklineBroken: broken,
            direction: "VENDA",
            confidence: broken ? 86 : 79,
          };
          evidences.push({
            id: `double-top-${lastIdx}`,
            type: "CHART_PATTERN",
            direction: "BEARISH",
            strength: broken ? 86 : 78,
            confidence: broken ? 0.86 : 0.78,
            source: "market_structure_detector",
            occurrenceIndex: h2.index,
            confirmationIndex: lastIdx,
            analysisRange: { startIndex: h1.index, endIndex: lastIdx },
            observableAt: currentCandle.datetime,
            isConfirmed: true,
            priceLevel: doublePattern.levelPrice,
            independent: true,
            metadata: { pattern: "Topo Duplo (Double Top)", neckline },
          });
        }
      }
    }
  }

  if (!doublePattern && lows.length >= 2) {
    const l2 = lows[lows.length - 1];
    const l1 = lows[lows.length - 2];
    const barGap = l2.index - l1.index;
    const bottomTolerance = Math.max(safeAtr * 0.48, l1.price * 0.0012);
    if (barGap >= 4 && lastIdx - l2.index <= 8 && Math.abs(l1.price - l2.price) <= bottomTolerance) {
      let neckline = -Infinity;
      for (let idx = l1.index; idx <= l2.index; idx++) {
        neckline = Math.max(neckline, Number(slice[idx].high));
      }
      const height = neckline - Math.min(l1.price, l2.price);
      if (height >= safeAtr * 1.1) {
        const broken = currentClose >= neckline;
        const rejectingBottom = lastIdx - l2.index <= 3 && currentClose >= openPrice;
        if (broken || rejectingBottom) {
          doublePattern = {
            type: "FUNDO_DUPLO",
            firstPeakIndex: l1.index,
            secondPeakIndex: l2.index,
            levelPrice: Number(((l1.price + l2.price) / 2).toFixed(6)),
            necklinePrice: Number(neckline.toFixed(6)),
            isNecklineBroken: broken,
            direction: "COMPRA",
            confidence: broken ? 86 : 79,
          };
          evidences.push({
            id: `double-bottom-${lastIdx}`,
            type: "CHART_PATTERN",
            direction: "BULLISH",
            strength: broken ? 86 : 78,
            confidence: broken ? 0.86 : 0.78,
            source: "market_structure_detector",
            occurrenceIndex: l2.index,
            confirmationIndex: lastIdx,
            analysisRange: { startIndex: l1.index, endIndex: lastIdx },
            observableAt: currentCandle.datetime,
            isConfirmed: true,
            priceLevel: doublePattern.levelPrice,
            independent: true,
            metadata: { pattern: "Fundo Duplo (Double Bottom)", neckline },
          });
        }
      }
    }
  }

  // OCO (Ombro-Cabeça-Ombro) e OCOI (OCO Invertido)
  if (highs.length >= 3) {
    const rs = highs[highs.length - 1];
    const head = highs[highs.length - 2];
    const ls = highs[highs.length - 3];
    const shoulderTol = Math.max(safeAtr * 0.75, head.price * 0.0025);
    if (
      lastIdx - rs.index <= 10 &&
      head.price > ls.price + safeAtr * 0.35 &&
      head.price > rs.price + safeAtr * 0.35 &&
      Math.abs(ls.price - rs.price) <= shoulderTol
    ) {
      let v1 = Infinity;
      let v2 = Infinity;
      for (let idx = ls.index; idx <= head.index; idx++) v1 = Math.min(v1, Number(slice[idx].low));
      for (let idx = head.index; idx <= rs.index; idx++) v2 = Math.min(v2, Number(slice[idx].low));
      const neckline = (v1 + v2) / 2;
      if (Number.isFinite(neckline) && head.price - neckline >= safeAtr * 1.2) {
        const broken = currentClose <= neckline;
        const rejectingRight = lastIdx - rs.index <= 3 && currentClose <= openPrice;
        if (broken || rejectingRight) {
          headAndShoulders = {
            type: "OCO",
            leftShoulderIndex: ls.index,
            headIndex: head.index,
            rightShoulderIndex: rs.index,
            headPrice: Number(head.price.toFixed(6)),
            necklinePrice: Number(neckline.toFixed(6)),
            isNecklineBroken: broken,
            direction: "VENDA",
            confidence: broken ? 87 : 79,
          };
          evidences.push({
            id: `oco-${lastIdx}`,
            type: "CHART_PATTERN",
            direction: "BEARISH",
            strength: broken ? 87 : 78,
            confidence: broken ? 0.87 : 0.78,
            source: "market_structure_detector",
            occurrenceIndex: rs.index,
            confirmationIndex: lastIdx,
            analysisRange: { startIndex: ls.index, endIndex: lastIdx },
            observableAt: currentCandle.datetime,
            isConfirmed: true,
            priceLevel: headAndShoulders.necklinePrice,
            independent: true,
            metadata: { pattern: "OCO (Ombro-Cabeça-Ombro)", neckline },
          });
        }
      }
    }
  }

  if (!headAndShoulders && lows.length >= 3) {
    const rs = lows[lows.length - 1];
    const head = lows[lows.length - 2];
    const ls = lows[lows.length - 3];
    const shoulderTol = Math.max(safeAtr * 0.75, head.price * 0.0025);
    if (
      lastIdx - rs.index <= 10 &&
      head.price < ls.price - safeAtr * 0.35 &&
      head.price < rs.price - safeAtr * 0.35 &&
      Math.abs(ls.price - rs.price) <= shoulderTol
    ) {
      let p1 = -Infinity;
      let p2 = -Infinity;
      for (let idx = ls.index; idx <= head.index; idx++) p1 = Math.max(p1, Number(slice[idx].high));
      for (let idx = head.index; idx <= rs.index; idx++) p2 = Math.max(p2, Number(slice[idx].high));
      const neckline = (p1 + p2) / 2;
      if (Number.isFinite(neckline) && neckline - head.price >= safeAtr * 1.2) {
        const broken = currentClose >= neckline;
        const rejectingRight = lastIdx - rs.index <= 3 && currentClose >= openPrice;
        if (broken || rejectingRight) {
          headAndShoulders = {
            type: "OCOI",
            leftShoulderIndex: ls.index,
            headIndex: head.index,
            rightShoulderIndex: rs.index,
            headPrice: Number(head.price.toFixed(6)),
            necklinePrice: Number(neckline.toFixed(6)),
            isNecklineBroken: broken,
            direction: "COMPRA",
            confidence: broken ? 87 : 79,
          };
          evidences.push({
            id: `ocoi-${lastIdx}`,
            type: "CHART_PATTERN",
            direction: "BULLISH",
            strength: broken ? 87 : 78,
            confidence: broken ? 0.87 : 0.78,
            source: "market_structure_detector",
            occurrenceIndex: rs.index,
            confirmationIndex: lastIdx,
            analysisRange: { startIndex: ls.index, endIndex: lastIdx },
            observableAt: currentCandle.datetime,
            isConfirmed: true,
            priceLevel: headAndShoulders.necklinePrice,
            independent: true,
            metadata: { pattern: "OCOI (Ombro-Cabeça-Ombro Invertido)", neckline },
          });
        }
      }
    }
  }

  return {
    channel,
    accumulation,
    flag,
    triangle,
    doublePattern,
    headAndShoulders,
    evidences,
  };
}
