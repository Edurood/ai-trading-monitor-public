/**
 * Motor de Análise de Padrões Institucionais & Literatura Canônica:
 * - Fair Value Gaps (FVG) / Imbalances (Smart Money Concepts)
 * - Order Blocks (OB) Institucionais (Wyckoff / SMC)
 * - Two-Legged Pullbacks (H2 / L2 de Al Brooks)
 *
 * Todos os cálculos são determinísticos, auditáveis e respeitam
 * a integridade temporal (sem lookahead bias).
 */

import { Candle } from "@/components/AnalysisPipeline";
import { Evidence } from "./evidence";

export interface FairValueGap {
  id: string;
  type: "BULLISH_FVG" | "BEARISH_FVG";
  topPrice: number;
  bottomPrice: number;
  gapSize: number;
  candleIndex: number;
  datetime: string;
  isMitigated: boolean;
  mitigationIndex?: number;
  mitigationPrice?: number;
  testedCount: number;
}

export interface OrderBlock {
  id: string;
  type: "BULLISH_OB" | "BEARISH_OB";
  topPrice: number;
  bottomPrice: number;
  candleIndex: number;
  datetime: string;
  isMitigated: boolean;
  mitigationIndex?: number;
  volumeRatio?: number;
  strength: number; // 0 - 100
}

export interface TwoLeggedPullback {
  id: string;
  type: "H2_BULL" | "L2_BEAR";
  triggerIndex: number;
  triggerPrice: number;
  leg1Index: number;
  leg2Index: number;
  datetime: string;
  confidence: number;
  description: string;
}

export interface InstitutionalAnalysisResult {
  fairValueGaps: FairValueGap[];
  orderBlocks: OrderBlock[];
  twoLeggedPullbacks: TwoLeggedPullback[];
  activeUnmitigatedFVG: FairValueGap | null;
  activeUnmitigatedOB: OrderBlock | null;
  latestTwoLeggedPullback: TwoLeggedPullback | null;
}

/**
 * Detecta Fair Value Gaps (FVGs) em uma série de candles até o observationIndex.
 * Bullish FVG: Candle[i-2].high < Candle[i].low (Candle[i-1] é forte vela de alta)
 * Bearish FVG: Candle[i-2].low > Candle[i].high (Candle[i-1] é forte vela de baixa)
 */
export function detectFairValueGaps(
  candles: Candle[],
  observationIndex: number = candles.length - 1,
  minGapPips: number = 0.0001
): FairValueGap[] {
  const fvgs: FairValueGap[] = [];
  const maxIdx = Math.min(observationIndex, candles.length - 1);

  if (maxIdx < 2) return fvgs;

  // Escala dinâmica por ATR em séries reais (>= 14 velas) para suportar Crypto/Gold/Forex
  let effectiveMinGap = minGapPips;
  if (maxIdx >= 14) {
    let sumRange = 0;
    const startAtr = Math.max(0, maxIdx - 13);
    for (let k = startAtr; k <= maxIdx; k++) {
      sumRange += Math.max(0, Number(candles[k].high) - Number(candles[k].low));
    }
    const localAtr = sumRange / (maxIdx - startAtr + 1);
    if (Number.isFinite(localAtr) && localAtr > 0) {
      effectiveMinGap = Math.max(minGapPips, localAtr * 0.2);
    }
  }

  // Analisa até maxIdx
  for (let i = 2; i <= maxIdx; i++) {
    const cPrev2 = candles[i - 2];
    const cImpulse = candles[i - 1];
    const cCurrent = candles[i];

    const prev2High = Number(cPrev2.high);
    const prev2Low = Number(cPrev2.low);
    const impulseClose = Number(cImpulse.close);
    const impulseOpen = Number(cImpulse.open);
    const currentLow = Number(cCurrent.low);
    const currentHigh = Number(cCurrent.high);

    // Bullish FVG: impulso de alta com gap entre prev2.high e current.low
    if (impulseClose > impulseOpen && currentLow > prev2High) {
      const gap = currentLow - prev2High;
      if (gap >= effectiveMinGap) {
        const fvg: FairValueGap = {
          id: `fvg-bull-${i - 1}-${cImpulse.datetime}`,
          type: "BULLISH_FVG",
          topPrice: currentLow,
          bottomPrice: prev2High,
          gapSize: gap,
          candleIndex: i - 1,
          datetime: cImpulse.datetime,
          isMitigated: false,
          testedCount: 0,
        };

        // Verifica mitigação posterior (até observationIndex)
        for (let j = i + 1; j <= maxIdx; j++) {
          const testLow = Number(candles[j].low);
          if (testLow <= fvg.topPrice) {
            fvg.testedCount++;
            if (testLow <= fvg.bottomPrice) {
              fvg.isMitigated = true;
              fvg.mitigationIndex = j;
              fvg.mitigationPrice = testLow;
              break;
            }
          }
        }

        fvgs.push(fvg);
      }
    }

    // Bearish FVG: impulso de baixa com gap entre prev2.low e current.high
    if (impulseClose < impulseOpen && currentHigh < prev2Low) {
      const gap = prev2Low - currentHigh;
      if (gap >= effectiveMinGap) {
        const fvg: FairValueGap = {
          id: `fvg-bear-${i - 1}-${cImpulse.datetime}`,
          type: "BEARISH_FVG",
          topPrice: prev2Low,
          bottomPrice: currentHigh,
          gapSize: gap,
          candleIndex: i - 1,
          datetime: cImpulse.datetime,
          isMitigated: false,
          testedCount: 0,
        };

        // Verifica mitigação posterior (até observationIndex)
        for (let j = i + 1; j <= maxIdx; j++) {
          const testHigh = Number(candles[j].high);
          if (testHigh >= fvg.bottomPrice) {
            fvg.testedCount++;
            if (testHigh >= fvg.topPrice) {
              fvg.isMitigated = true;
              fvg.mitigationIndex = j;
              fvg.mitigationPrice = testHigh;
              break;
            }
          }
        }

        fvgs.push(fvg);
      }
    }
  }

  return fvgs;
}

/**
 * Detecta Order Blocks (OB) Institucionais baseados em velas de ignição
 * que provocaram quebra de máxima/mínima recente.
 */
export function detectOrderBlocks(
  candles: Candle[],
  observationIndex: number = candles.length - 1
): OrderBlock[] {
  const obs: OrderBlock[] = [];
  const maxIdx = Math.min(observationIndex, candles.length - 1);

  if (maxIdx < 3) return obs;

  // Percorre as velas procurando onde houve deslocamento e quebra
  for (let i = 2; i <= maxIdx - 1; i++) {
    const prev = candles[i - 1];
    const curr = candles[i];
    const next = candles[i + 1];

    const prevClose = Number(prev.close);
    const prevOpen = Number(prev.open);
    const currClose = Number(curr.close);
    const currOpen = Number(curr.open);
    const nextClose = Number(next.close);

    const prevHigh = Number(prev.high);
    const prevLow = Number(prev.low);

    // Bullish OB: vela i-1 foi de baixa (close < open), seguida por forte impulso em i e i+1
    // rompendo o topo da vela anterior com convicção
    if (
      prevClose < prevOpen &&
      currClose > currOpen &&
      nextClose > prevHigh &&
      currClose > prevHigh
    ) {
      const topPrice = Math.max(prevOpen, prevClose);
      const bottomPrice = prevLow;

      const ob: OrderBlock = {
        id: `ob-bull-${i - 1}-${prev.datetime}`,
        type: "BULLISH_OB",
        topPrice,
        bottomPrice,
        candleIndex: i - 1,
        datetime: prev.datetime,
        isMitigated: false,
        strength: 82,
      };

      // Verifica se o preço já mitigou (rompeu para baixo de bottomPrice)
      for (let j = i + 2; j <= maxIdx; j++) {
        const testLow = Number(candles[j].low);
        if (testLow < ob.bottomPrice) {
          ob.isMitigated = true;
          ob.mitigationIndex = j;
          break;
        }
      }

      obs.push(ob);
    }

    // Bearish OB: vela i-1 foi de alta (close > open), seguida por forte queda em i e i+1
    // rompendo o fundo da vela anterior
    if (
      prevClose > prevOpen &&
      currClose < currOpen &&
      nextClose < prevLow &&
      currClose < prevLow
    ) {
      const topPrice = prevHigh;
      const bottomPrice = Math.min(prevOpen, prevClose);

      const ob: OrderBlock = {
        id: `ob-bear-${i - 1}-${prev.datetime}`,
        type: "BEARISH_OB",
        topPrice,
        bottomPrice,
        candleIndex: i - 1,
        datetime: prev.datetime,
        isMitigated: false,
        strength: 82,
      };

      // Verifica se o preço já mitigou (rompeu para cima de topPrice)
      for (let j = i + 2; j <= maxIdx; j++) {
        const testHigh = Number(candles[j].high);
        if (testHigh > ob.topPrice) {
          ob.isMitigated = true;
          ob.mitigationIndex = j;
          break;
        }
      }

      obs.push(ob);
    }
  }

  return obs;
}

/**
 * Detecta Two-Legged Pullback de Al Brooks (H2 / L2).
 * H2: Em tendência de alta, duas tentativas de queda (duas pernas) que falham e retomam alta.
 * L2: Em tendência de baixa, duas tentativas de alta (duas pernas) que falham e retomam queda.
 */
export function detectTwoLeggedPullbacks(
  candles: Candle[],
  observationIndex: number = candles.length - 1
): TwoLeggedPullback[] {
  const pullbacks: TwoLeggedPullback[] = [];
  const maxIdx = Math.min(observationIndex, candles.length - 1);

  if (maxIdx < 8) return pullbacks;

  // Analisamos uma janela recente (ex: últimos 30 candles)
  const windowStart = Math.max(4, maxIdx - 30);

  for (let i = windowStart; i <= maxIdx; i++) {
    const c0 = candles[i];
    const c1 = candles[i - 1];
    const c2 = candles[i - 2];
    const c3 = candles[i - 3];
    const c4 = candles[i - 4];

    const h0 = Number(c0.high);
    const l0 = Number(c0.low);
    const c0Close = Number(c0.close);
    const c0Open = Number(c0.open);

    const l1 = Number(c1.low);
    const h1 = Number(c1.high);
    const l2 = Number(c2.low);
    const h2 = Number(c2.high);
    const l3 = Number(c3.low);
    const h3 = Number(c3.high);
    const l4 = Number(c4.low);

    // H2 Setup (Alta):
    // Perna 1: queda de c4 para c3 (l3 < l4)
    // Pausa/Rally intermediário: c2 faz máxima acima de c3 (h2 > h3)
    // Perna 2: queda de c2 para c1 (l1 <= l2 ou testando fundo)
    // Gatilho c0: rompe a máxima de c1 (h0 > h1) e fecha positivo
    if (l3 < l4 && h2 > h3 && (l1 <= l2 || l1 < l3) && h0 > h1 && c0Close > c0Open) {
      pullbacks.push({
        id: `h2-${i}-${c0.datetime}`,
        type: "H2_BULL",
        triggerIndex: i,
        triggerPrice: c0Close,
        leg1Index: i - 3,
        leg2Index: i - 1,
        datetime: c0.datetime,
        confidence: 85,
        description: "Al Brooks Two-Legged Pullback (H2): Duas pernas de correção na tendência de alta com retomada compradora.",
      });
    }

    // L2 Setup (Baixa):
    // Perna 1: subida de c4 para c3 (h3 > h4)
    // Pausa intermediária: c2 faz mínima abaixo de c3 (l2 < l3)
    // Perna 2: subida de c2 para c1 (h1 >= h2 ou testando topo)
    // Gatilho c0: rompe a mínima de c1 (l0 < l1) e fecha negativo
    if (h3 > Number(c4.high) && l2 < l3 && (h1 >= h2 || h1 > h3) && l0 < l1 && c0Close < c0Open) {
      pullbacks.push({
        id: `l2-${i}-${c0.datetime}`,
        type: "L2_BEAR",
        triggerIndex: i,
        triggerPrice: c0Close,
        leg1Index: i - 3,
        leg2Index: i - 1,
        datetime: c0.datetime,
        confidence: 85,
        description: "Al Brooks Two-Legged Pullback (L2): Duas pernas de correção na tendência de baixa com retomada vendedora.",
      });
    }
  }

  return pullbacks;
}

/**
 * Executa análise completa e consolidada de padrões institucionais
 */
export function analyzeInstitutionalPatterns(
  candles: Candle[],
  observationIndex: number = candles.length - 1
): InstitutionalAnalysisResult {
  const fvgs = detectFairValueGaps(candles, observationIndex);
  const obs = detectOrderBlocks(candles, observationIndex);
  const pullbacks = detectTwoLeggedPullbacks(candles, observationIndex);

  // Encontra os FVGs e OBs ativos mais próximos do preço atual
  const unmitigatedFVGs = fvgs.filter((f) => !f.isMitigated);
  const unmitigatedOBs = obs.filter((o) => !o.isMitigated);

  const activeUnmitigatedFVG =
    unmitigatedFVGs.length > 0 ? unmitigatedFVGs[unmitigatedFVGs.length - 1] : null;

  const activeUnmitigatedOB =
    unmitigatedOBs.length > 0 ? unmitigatedOBs[unmitigatedOBs.length - 1] : null;

  const latestTwoLeggedPullback =
    pullbacks.length > 0 ? pullbacks[pullbacks.length - 1] : null;

  return {
    fairValueGaps: fvgs,
    orderBlocks: obs,
    twoLeggedPullbacks: pullbacks,
    activeUnmitigatedFVG,
    activeUnmitigatedOB,
    latestTwoLeggedPullback,
  };
}

/**
 * Converte padrões institucionais ativos em Evidências canônicas do sistema
 */
export function institutionalPatternsToEvidence(
  result: InstitutionalAnalysisResult,
  observationIndex: number
): Evidence[] {
  const evidences: Evidence[] = [];

  // FVG Ativo
  if (result.activeUnmitigatedFVG) {
    const fvg = result.activeUnmitigatedFVG;
    evidences.push({
      id: fvg.id,
      type: "INSTITUTIONAL",
      direction: fvg.type === "BULLISH_FVG" ? "BULLISH" : "BEARISH",
      strength: 78,
      confidence: 0.8,
      source: "institutional_detector",
      occurrenceIndex: fvg.candleIndex,
      confirmationIndex: fvg.candleIndex + 1,
      analysisRange: {
        startIndex: Math.max(0, fvg.candleIndex - 1),
        endIndex: fvg.candleIndex + 1,
      },
      observableAt: fvg.datetime || new Date().toISOString(),
      isConfirmed: true,
      priceLevel: (fvg.topPrice + fvg.bottomPrice) / 2,
      independent: true,
      metadata: {
        pattern: "FAIR_VALUE_GAP",
        institutionalType: "FAIR_VALUE_GAP",
        topPrice: fvg.topPrice,
        bottomPrice: fvg.bottomPrice,
        testedCount: fvg.testedCount,
        framework: "Smart Money Concepts",
      },
    });
  }

  // Order Block Ativo
  if (result.activeUnmitigatedOB) {
    const ob = result.activeUnmitigatedOB;
    evidences.push({
      id: ob.id,
      type: "INSTITUTIONAL",
      direction: ob.type === "BULLISH_OB" ? "BULLISH" : "BEARISH",
      strength: ob.strength,
      confidence: 0.82,
      source: "institutional_detector",
      occurrenceIndex: ob.candleIndex,
      confirmationIndex: ob.candleIndex + 1,
      analysisRange: {
        startIndex: Math.max(0, ob.candleIndex - 1),
        endIndex: ob.candleIndex + 1,
      },
      observableAt: ob.datetime || new Date().toISOString(),
      isConfirmed: true,
      priceLevel: (ob.topPrice + ob.bottomPrice) / 2,
      independent: true,
      metadata: {
        pattern: "ORDER_BLOCK",
        institutionalType: "ORDER_BLOCK",
        topPrice: ob.topPrice,
        bottomPrice: ob.bottomPrice,
        framework: "Wyckoff / SMC",
      },
    });
  }

  // Two-Legged Pullback recente
  if (
    result.latestTwoLeggedPullback &&
    observationIndex - result.latestTwoLeggedPullback.triggerIndex <= 3
  ) {
    const pb = result.latestTwoLeggedPullback;
    evidences.push({
      id: pb.id,
      type: "INSTITUTIONAL",
      direction: pb.type === "H2_BULL" ? "BULLISH" : "BEARISH",
      strength: 86,
      confidence: 0.85,
      source: "institutional_detector",
      occurrenceIndex: pb.triggerIndex,
      confirmationIndex: pb.triggerIndex,
      analysisRange: {
        startIndex: pb.leg1Index,
        endIndex: pb.triggerIndex,
      },
      observableAt: pb.datetime || new Date().toISOString(),
      isConfirmed: true,
      priceLevel: pb.triggerPrice,
      independent: true,
      metadata: {
        pattern: pb.type,
        framework: "Al Brooks Price Action",
        description: pb.description,
      },
    });
  }

  return evidences;
}
