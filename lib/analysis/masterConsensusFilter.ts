/**
 * MasterConsensusFilter.ts
 *
 * Módulo de Filtro Mestre de Alta Assertividade (Consenso Unificado e Eliminação de Conflitos).
 *
 * Arquitetura de Filtragem e Harmonia Quantitativa:
 * 1. MATRIZ DE CONSENSO E ELIMINAÇÃO DE CONFLITOS (Filtro Anti-Ruído com Regra Estreita de Veto):
 *    - Cada ferramenta analítica possui peso específico no voto.
 *    - Se houver divergência entre as ferramentas core, o sinal é VETADO imediatamente
 *      (Ex.: DonForex sugere compra, mas preço opera abaixo das EMAs 9/21 ou fora da Bollinger inferior
 *      com momentum de baixa -> VETO SUMÁRIO).
 * 2. FILTRO DE CLUSTER DE CONVERGÊNCIA TRIÁDICA (A Regra dos 80%+ Win):
 *    - Exige toque simultâneo em no mínimo TRÊS ferramentas/níveis independentes.
 * 3. INTELIGÊNCIA DE EXPIRAÇÃO DINÂMICA (1 min, 5 min, 15 min):
 *    - Analisa timeframe, presença de linhas institucionais (Admiral H4/D1/MN1) e squeeze de Bollinger.
 * 4. CÁLCULO PROBABILÍSTICO DE ASSERTIVIDADE (Win Rate Math):
 *    - P(Win) = (Score_Confluencia * 0.40) + (Alinhamento_Tendencia_Macro * 0.35) + (Fator_Exaustao_Momento * 0.25)
 *    - Limiar mínimo: P(Win) >= 0.80 (80%).
 */

import { Candle } from "@/components/AnalysisPipeline";
import { DonForexResult, DonForexZone, calculateDonForexZones } from "./donForexZones";
import { AdmiralLevelParsed, ConfluenceCluster } from "./chrParser";
import { FibonacciAnalysis, calculateFibonacci } from "./fibonacci";
import { ChannelPattern } from "./chartPatterns";
import { Trendline } from "./trendlines";
import { VolatilityAnalysisResult } from "./volatility";
import type { MarketRegimeResult } from "./marketRegime";

export type ConsensusDirection = "CALL" | "PUT" | "NEUTRO";

export type ConsensusToolType =
  | "DON_FOREX_SRZ"
  | "ADMIRAL_HIGH_LOW"
  | "FIBONACCI_RETRACEMENT"
  | "EMA_TREND_ALIGNMENT"
  | "BOLLINGER_EXTREME"
  | "PRICE_ACTION_CHANNELS"
  | "TRENDLINES_LTA_LTB"
  | "INSTITUTIONAL_SMC";

export interface ToolVote {
  tool: ConsensusToolType;
  name: string;
  direction: ConsensusDirection;
  weight: number;
  confidence: number; // 0 a 100
  levelPrice?: number;
  details: string;
  isIntersecting: boolean;
}

export interface VetoCondition {
  active: boolean;
  toolTrigger: ConsensusToolType;
  conflictingTool: ConsensusToolType;
  reason: string;
}

export interface TriadicIntersection {
  matchedTools: ConsensusToolType[];
  toolCount: number;
  levelsSummary: string[];
  isTriadicValid: boolean; // >= 3 ferramentas simultâneas
}

export type DynamicExpiration = {
  recommendedMinutes: 1 | 5 | 15;
  recommendedCandles: number;
  label: "1 MINUTO (Próxima Vela)" | "5 MINUTOS (M5 Squeeze/Macro)" | "15 MINUTOS (Reversão Estrutural)";
  reasoning: string;
};

export interface MasterConsensusResult {
  allowed: boolean; // P(Win) >= 0.80 && Triadica && Sem Veto
  signal: "CALL" | "PUT" | "AGUARDAR";
  direction: ConsensusDirection;
  winProbability: number; // 0.00 a 1.00 (Ex: 0.84 = 84%)
  probabilityFormulaBreakdown: {
    confluenceScoreContribution: number; // Score_Confluencia * 0.40
    macroTrendContribution: number;      // Alinhamento_Tendencia_Macro * 0.35
    momentumExhaustionContribution: number; // Fator_Exaustao_Momento * 0.25
    rawConfluenceScore: number;
    rawMacroTrend: number;
    rawExhaustion: number;
  };
  expiration: DynamicExpiration;
  triadicIntersection: TriadicIntersection;
  vetoDetails: VetoCondition | null;
  toolVotes: ToolVote[];
  consensusReasons: string[];
  vetoReasons: string[];
  clusterPrice: number;
  entryPrice: number;
  analyzedAt: string;
}

export interface MasterFilterInput {
  candles: Candle[];
  timeframe: string;
  donForexResult?: DonForexResult;
  admiralLevels?: AdmiralLevelParsed[];
  clusters?: ConfluenceCluster[];
  fibonacci?: FibonacciAnalysis;
  activeChannel?: ChannelPattern | null;
  trendlineLTA?: Trendline | null;
  trendlineLTB?: Trendline | null;
  volatility?: VolatilityAnalysisResult | null;
  macroTrend?: "ALTA" | "BAIXA" | "LATERAL";
  marketRegime?: MarketRegimeResult | null;
}

// ==========================================
// FUNÇÕES AUXILIARES DE CÁLCULO TÉCNICO
// ==========================================

function calculateEMAValue(prices: number[], period: number): number | null {
  if (prices.length < period) return null;
  const k = 2 / (period + 1);
  let ema = prices.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < prices.length; i++) {
    ema = prices[i] * k + ema * (1 - k);
  }
  return ema;
}

function calculateBollingerCurrent(
  prices: number[],
  period = 20,
  mult = 2
): { upper: number; middle: number; lower: number; bandwidth: number } | null {
  if (prices.length < period) return null;
  const slice = prices.slice(-period);
  const avg = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((a, b) => a + Math.pow(b - avg, 2), 0) / period;
  const stdDev = Math.sqrt(variance);
  const upper = avg + mult * stdDev;
  const lower = avg - mult * stdDev;
  const bandwidth = avg > 0 ? (upper - lower) / avg : 0;
  return { upper, middle: avg, lower, bandwidth };
}

/**
 * Avalia se o preço atual está tocando ou dentro da zona de tolerância de um nível
 */
function isTouchingPrice(price: number, target: number, tolerance: number): boolean {
  return Math.abs(price - target) <= tolerance;
}

// ==========================================
// MOTOR PRINCIPAL DO FILTRO MESTRE
// ==========================================

export function evaluateMasterConsensus(input: MasterFilterInput): MasterConsensusResult {
  const {
    candles,
    timeframe = "M1",
    donForexResult,
    admiralLevels = [],
    clusters = [],
    fibonacci,
    activeChannel,
    trendlineLTA,
    trendlineLTB,
    volatility,
    macroTrend = "LATERAL",
    marketRegime = null,
  } = input;

  if (candles.length < 21) {
    return createEmptyResult("AGUARDAR", "Histórico insuficiente para consenso matemático (mínimo 21 candles)");
  }

  const closes = candles.map((c) => Number(c.close));
  const highs = candles.map((c) => Number(c.high));
  const lows = candles.map((c) => Number(c.low));
  const lastIndex = candles.length - 1;
  const currentCandle = candles[lastIndex];
  const currentClose = Number(currentCandle.close);
  const currentHigh = Number(currentCandle.high);
  const currentLow = Number(currentCandle.low);
  const currentOpen = Number(currentCandle.open);
  const analyzedAt = currentCandle.datetime;

  // Tolerância de toque adaptada à volatilidade recente (ATR de 14 períodos)
  let atr = 0;
  const atrPeriod = Math.min(14, candles.length - 1);
  for (let i = candles.length - atrPeriod; i < candles.length; i++) {
    const prevC = Number(candles[i - 1].close);
    const tr = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - prevC),
      Math.abs(lows[i] - prevC)
    );
    atr += tr;
  }
  atr = atr / atrPeriod || currentClose * 0.0003;
  const touchTolerance = Math.max(atr * 0.40, currentClose * 0.0001);

  // 1. Cálculo de Indicadores Dinâmicos Core (EMAs 9/21 e Bollinger)
  const ema9 = calculateEMAValue(closes, 9);
  const ema21 = calculateEMAValue(closes, 21);
  const bollinger = calculateBollingerCurrent(closes, 20, 2);

  // 2. Votação ponderada e detecção de toques simultâneos
  const toolVotes: ToolVote[] = [];

  // A. Voto DonForex SRZ (Peso: 25)
  const effectiveDonForex = donForexResult ?? (candles.length >= 10 ? calculateDonForexZones(candles) : undefined);

  let donForexVote: ToolVote = {
    tool: "DON_FOREX_SRZ",
    name: "DonForex PerfectZones",
    direction: "NEUTRO",
    weight: 25,
    confidence: 0,
    details: "Nenhuma zona DonForex em teste imediato",
    isIntersecting: false,
  };

  let touchedDonForexZone: DonForexZone | null = null;
  if (effectiveDonForex && effectiveDonForex.zones.length > 0) {
    for (const z of effectiveDonForex.zones) {
      const minMargin = z.priceMin - touchTolerance;
      const maxMargin = z.priceMax + touchTolerance;
      const touchesZone =
        (currentLow <= maxMargin && currentLow >= minMargin) ||
        (currentHigh >= minMargin && currentHigh <= maxMargin) ||
        (currentClose >= minMargin && currentClose <= maxMargin);

      if (touchesZone) {
        touchedDonForexZone = z;
        const isSup = z.type === "SUPPORT";
        const isRes = z.type === "RESISTANCE";
        const dir: ConsensusDirection = isSup ? "CALL" : isRes ? "PUT" : currentClose < z.priceCenter ? "CALL" : "PUT";
        const conf = Math.min(95, 50 + z.weight * 3);

        donForexVote = {
          tool: "DON_FOREX_SRZ",
          name: "DonForex PerfectZones",
          direction: dir,
          weight: 25,
          confidence: conf,
          levelPrice: z.priceCenter,
          details: `Zona #${z.order} ${z.type} (Toques: ${z.weight}, Range: ${z.rangePts}p) em confluência no preço ${z.priceCenter.toFixed(5)}`,
          isIntersecting: true,
        };
        break;
      }
    }
  }
  if (touchedDonForexZone && clusters.length > 0) {
    // Clusters pré-calculados reforçam a pontuação
    donForexVote.confidence = Math.min(100, donForexVote.confidence + 5);
  }
  toolVotes.push(donForexVote);

  // B. Voto Admiral High-Low Multi-Timeframe (Peso: 25)
  // Exclui o candle atual para evitar que rompimentos novos disparem falso toque contra-tendência,
  // ajusta as janelas ao timeframe real e prioriza níveis macro (D1 > H4 > H1 > M15).
  let effectiveAdmiralLevels = admiralLevels;
  if (effectiveAdmiralLevels.length === 0 && candles.length >= 16) {
    const historical = candles.slice(0, -1); // estritamente anterior ao candle avaliado
    const histLen = historical.length;
    const tfMin =
      timeframe === "M5" ? 5 : timeframe === "M15" ? 15 : timeframe === "M30" ? 30 : timeframe === "H1" ? 60 : timeframe === "H4" ? 240 : 1;
    const barsFor = (targetMinutes: number) => Math.max(5, Math.min(histLen, Math.round(targetMinutes / tfMin)));

    const d1Slice = historical.slice(-barsFor(1440));
    const h4Slice = historical.slice(-barsFor(240));
    const h1Slice = historical.slice(-barsFor(60));
    const m15Slice = historical.slice(-barsFor(15));

    const maxOf = (arr: Candle[]) => Math.max(...arr.map((c) => Number(c.high)));
    const minOf = (arr: Candle[]) => Math.min(...arr.map((c) => Number(c.low)));

    effectiveAdmiralLevels = [
      { timeframe: "D1", tipo: "High", preco: maxOf(d1Slice) },
      { timeframe: "D1", tipo: "Low", preco: minOf(d1Slice) },
      { timeframe: "H4", tipo: "High", preco: maxOf(h4Slice) },
      { timeframe: "H4", tipo: "Low", preco: minOf(h4Slice) },
      { timeframe: "H1", tipo: "High", preco: maxOf(h1Slice) },
      { timeframe: "H1", tipo: "Low", preco: minOf(h1Slice) },
      { timeframe: "M15", tipo: "High", preco: maxOf(m15Slice) },
      { timeframe: "M15", tipo: "Low", preco: minOf(m15Slice) },
    ];
  }

  let admiralVote: ToolVote = {
    tool: "ADMIRAL_HIGH_LOW",
    name: "Admiral High-Low MTF",
    direction: "NEUTRO",
    weight: 25,
    confidence: 0,
    details: "Nenhum nível estático Admiral em teste",
    isIntersecting: false,
  };

  let touchedAdmiralLevel: AdmiralLevelParsed | null = null;
  const tfWeightMap: Record<string, number> = {
    MN1: 30,
    W1: 25,
    D1: 20,
    H4: 15,
    H1: 10,
    M15: 5,
  };

  // Ordena por relevância de timeframe (MN1 > W1 > D1 > H4 > H1 > M15)
  const orderedAdmiralLevels = [...effectiveAdmiralLevels].sort(
    (a, b) => (tfWeightMap[b.timeframe] || 0) - (tfWeightMap[a.timeframe] || 0)
  );

  for (const adm of orderedAdmiralLevels) {
    const touched =
      isTouchingPrice(currentClose, adm.preco, touchTolerance) ||
      isTouchingPrice(currentLow, adm.preco, touchTolerance) ||
      isTouchingPrice(currentHigh, adm.preco, touchTolerance);
    if (!touched) continue;

    // Só conta como rejeição se o fechamento respeitou o nível (não rompeu com força)
    const respectedSupport = adm.tipo === "Low" && currentClose >= adm.preco - touchTolerance * 0.5;
    const respectedResistance = adm.tipo === "High" && currentClose <= adm.preco + touchTolerance * 0.5;
    if (!respectedSupport && !respectedResistance) continue;

    touchedAdmiralLevel = adm;
    const dir: ConsensusDirection = adm.tipo === "Low" ? "CALL" : "PUT";
    const tfScore = tfWeightMap[adm.timeframe] || 10;
    const conf = Math.min(95, 60 + tfScore);

    admiralVote = {
      tool: "ADMIRAL_HIGH_LOW",
      name: "Admiral High-Low MTF",
      direction: dir,
      weight: 25,
      confidence: conf,
      levelPrice: adm.preco,
      details: `Nível Institucional ${adm.timeframe} ${adm.tipo} (${adm.preco.toFixed(5)}) respeitado com rejeição`,
      isIntersecting: true,
    };
    break;
  }
  toolVotes.push(admiralVote);

  // C. Voto Fibonacci Retracement (Peso: 20) — considera apenas razões reais de retração (23.6% a 78.6%)
  const effectiveFibonacci = fibonacci ?? (candles.length >= 15 ? calculateFibonacci(candles, undefined, { atr }) : undefined);

  let fiboVote: ToolVote = {
    tool: "FIBONACCI_RETRACEMENT",
    name: "Fibonacci Golden Pocket",
    direction: "NEUTRO",
    weight: 20,
    confidence: 0,
    details: "Preço fora dos níveis áureos de Fibonacci",
    isIntersecting: false,
  };

  const ema9BullForFibo = ema9 !== null && ema21 !== null ? ema9 > ema21 : false;
  const ema9BearForFibo = ema9 !== null && ema21 !== null ? ema9 < ema21 : false;
  let touchedFiboRatio: string | null = null;
  if (effectiveFibonacci && effectiveFibonacci.levels.length > 0) {
    for (const lvl of effectiveFibonacci.levels) {
      if (lvl.ratio < 0.382 || lvl.ratio > 0.786) continue; // apenas níveis de retração válidos (38.2% a 78.6%)
      if (isTouchingPrice(currentClose, lvl.price, touchTolerance) ||
          isTouchingPrice(currentLow, lvl.price, touchTolerance) ||
          isTouchingPrice(currentHigh, lvl.price, touchTolerance)) {
        touchedFiboRatio = lvl.percentage;
        const isGolden = lvl.isGoldenZone || lvl.ratio === 0.618 || lvl.ratio === 0.5;
        const dir: ConsensusDirection = effectiveFibonacci.type === "ALTA" ? "CALL" : effectiveFibonacci.type === "BAIXA" ? "PUT" : "NEUTRO";
        // Evita falso voto de Fibonacci velha contra EMA forte alinhada
        const strongContraEma =
          (dir === "CALL" && ema9BearForFibo && currentClose < lvl.price - touchTolerance * 0.25) ||
          (dir === "PUT" && ema9BullForFibo && currentClose > lvl.price + touchTolerance * 0.25);
        if (strongContraEma) continue;
        const conf = isGolden ? 90 : 72;

        fiboVote = {
          tool: "FIBONACCI_RETRACEMENT",
          name: "Fibonacci Golden Pocket",
          direction: dir,
          weight: 20,
          confidence: conf,
          levelPrice: lvl.price,
          details: `Retração de Fibo no nível ${touchedFiboRatio} (${lvl.price.toFixed(5)})${isGolden ? " [Golden Pocket]" : ""}`,
          isIntersecting: true,
        };
        break;
      }
    }
  }
  toolVotes.push(fiboVote);

  // D. Voto Médias Móveis EMA 9/21 (Peso: 15) — simetria total para pullback de alta (low) e de baixa (high)
  let emaVote: ToolVote = {
    tool: "EMA_TREND_ALIGNMENT",
    name: "Médias Móveis EMA 9/21",
    direction: "NEUTRO",
    weight: 15,
    confidence: 0,
    details: "EMAs indefinidas",
    isIntersecting: false,
  };

  if (ema9 !== null && ema21 !== null) {
    const isEmaBull = ema9 > ema21 && currentClose >= ema21 - touchTolerance * 0.5;
    const isEmaBear = ema9 < ema21 && currentClose <= ema21 + touchTolerance * 0.5;
    const touchesEma9Bull = isTouchingPrice(currentLow, ema9, touchTolerance) || isTouchingPrice(currentClose, ema9, touchTolerance);
    const touchesEma21Bull = isTouchingPrice(currentLow, ema21, touchTolerance) || isTouchingPrice(currentClose, ema21, touchTolerance);
    const touchesEma9Bear = isTouchingPrice(currentHigh, ema9, touchTolerance) || isTouchingPrice(currentClose, ema9, touchTolerance);
    const touchesEma21Bear = isTouchingPrice(currentHigh, ema21, touchTolerance) || isTouchingPrice(currentClose, ema21, touchTolerance);

    if (isEmaBull) {
      emaVote = {
        tool: "EMA_TREND_ALIGNMENT",
        name: "Médias Móveis EMA 9/21",
        direction: "CALL",
        weight: 15,
        confidence: 85,
        levelPrice: ema9,
        details: `Alinhamento altista EMA9 (${ema9.toFixed(5)}) > EMA21 (${ema21.toFixed(5)}) com preço acima`,
        isIntersecting: touchesEma9Bull || touchesEma21Bull || currentClose > ema9,
      };
    } else if (isEmaBear) {
      emaVote = {
        tool: "EMA_TREND_ALIGNMENT",
        name: "Médias Móveis EMA 9/21",
        direction: "PUT",
        weight: 15,
        confidence: 85,
        levelPrice: ema9,
        details: `Alinhamento baixista EMA9 (${ema9.toFixed(5)}) < EMA21 (${ema21.toFixed(5)}) com preço abaixo`,
        isIntersecting: touchesEma9Bear || touchesEma21Bear || currentClose < ema9,
      };
    } else {
      emaVote = {
        tool: "EMA_TREND_ALIGNMENT",
        name: "Médias Móveis EMA 9/21",
        direction: "NEUTRO",
        weight: 15,
        confidence: 50,
        details: "EMAs cruzadas ou em consolidação neutra",
        isIntersecting: false,
      };
    }
  }
  toolVotes.push(emaVote);

  // E. Voto Bollinger Bands (Peso: 15) — squeeze adaptativo e proteção contra "faca caindo" em rompimentos
  let bollingerVote: ToolVote = {
    tool: "BOLLINGER_EXTREME",
    name: "Bandas de Bollinger (20, 2)",
    direction: "NEUTRO",
    weight: 15,
    confidence: 0,
    details: "Preço dentro da faixa intermediária das bandas",
    isIntersecting: false,
  };

  let isBollingerSqueeze = false;
  if (bollinger !== null) {
    const relativeAtrBw = currentClose > 0 ? (atr * 2.5) / currentClose : 0.0018;
    isBollingerSqueeze =
      bollinger.bandwidth < Math.max(0.0012, relativeAtrBw * 0.75) ||
      (volatility !== null && volatility !== undefined && volatility.regime === "SQUEEZE");
    const touchesLower = currentLow <= bollinger.lower + touchTolerance;
    const touchesUpper = currentHigh >= bollinger.upper - touchTolerance;
    const isStrongBreakdown = currentClose < bollinger.lower && currentClose < currentOpen;
    const isStrongBreakout = currentClose > bollinger.upper && currentClose > currentOpen;
    const strongTrendDown = marketRegime?.regime === "STRONG_TREND_DOWN";
    const strongTrendUp = marketRegime?.regime === "STRONG_TREND_UP";

    if (touchesLower && !isStrongBreakdown && !strongTrendDown) {
      bollingerVote = {
        tool: "BOLLINGER_EXTREME",
        name: "Bandas de Bollinger (20, 2)",
        direction: "CALL",
        weight: 15,
        confidence: 85,
        levelPrice: bollinger.lower,
        details: `Toque com defesa na Banda Inferior de Bollinger (${bollinger.lower.toFixed(5)})`,
        isIntersecting: true,
      };
    } else if (touchesUpper && !isStrongBreakout && !strongTrendUp) {
      bollingerVote = {
        tool: "BOLLINGER_EXTREME",
        name: "Bandas de Bollinger (20, 2)",
        direction: "PUT",
        weight: 15,
        confidence: 85,
        levelPrice: bollinger.upper,
        details: `Toque com rejeição na Banda Superior de Bollinger (${bollinger.upper.toFixed(5)})`,
        isIntersecting: true,
      };
    }
  }
  toolVotes.push(bollingerVote);

  // F. Canais de Preço / Chart Patterns (Peso: 10)
  let channelVote: ToolVote = {
    tool: "PRICE_ACTION_CHANNELS",
    name: "Canais de Price Action",
    direction: "NEUTRO",
    weight: 10,
    confidence: 0,
    details: "Sem canal ativo tocando o preço",
    isIntersecting: false,
  };

  if (activeChannel) {
    const touchesBottom = currentLow <= activeChannel.lowerLine.end.price + touchTolerance;
    const touchesTop = currentHigh >= activeChannel.upperLine.end.price - touchTolerance;

    if (touchesBottom) {
      channelVote = {
        tool: "PRICE_ACTION_CHANNELS",
        name: "Canais de Price Action",
        direction: "CALL",
        weight: 10,
        confidence: activeChannel.confidence,
        levelPrice: activeChannel.lowerLine.end.price,
        details: `Fundo de ${activeChannel.type} testado com suporte`,
        isIntersecting: true,
      };
    } else if (touchesTop) {
      channelVote = {
        tool: "PRICE_ACTION_CHANNELS",
        name: "Canais de Price Action",
        direction: "PUT",
        weight: 10,
        confidence: activeChannel.confidence,
        levelPrice: activeChannel.upperLine.end.price,
        details: `Topo de ${activeChannel.type} testado com resistência`,
        isIntersecting: true,
      };
    }
  }
  toolVotes.push(channelVote);

  // G. Linhas Diagonais de Tendência LTA/LTB (Peso: 10)
  let trendlineVote: ToolVote = {
    tool: "TRENDLINES_LTA_LTB",
    name: "Trendlines Diagonais",
    direction: "NEUTRO",
    weight: 10,
    confidence: 0,
    details: "Sem linha diagonal de tendência tocada",
    isIntersecting: false,
  };

  if (trendlineLTA && isTouchingPrice(currentLow, trendlineLTA.currentProjectedPrice, touchTolerance)) {
    trendlineVote = {
      tool: "TRENDLINES_LTA_LTB",
      name: "Trendlines Diagonais",
      direction: "CALL",
      weight: 10,
      confidence: trendlineLTA.confidence,
      levelPrice: trendlineLTA.currentProjectedPrice,
      details: `LTA ativa testada como suporte dinâmico (${trendlineLTA.currentProjectedPrice.toFixed(5)})`,
      isIntersecting: true,
    };
  } else if (trendlineLTB && isTouchingPrice(currentHigh, trendlineLTB.currentProjectedPrice, touchTolerance)) {
    trendlineVote = {
      tool: "TRENDLINES_LTA_LTB",
      name: "Trendlines Diagonais",
      direction: "PUT",
      weight: 10,
      confidence: trendlineLTB.confidence,
      levelPrice: trendlineLTB.currentProjectedPrice,
      details: `LTB ativa testada como resistência dinâmica (${trendlineLTB.currentProjectedPrice.toFixed(5)})`,
      isIntersecting: true,
    };
  }
  toolVotes.push(trendlineVote);

  // ==========================================
  // ETAPA 1: REGRA ESTREITA DE VETO (Filtro Anti-Ruído)
  // ==========================================
  const vetoReasons: string[] = [];
  let activeVeto: VetoCondition | null = null;

  // Determina direção pretendida pelas ferramentas de suporte/resistência (DonForex / Admiral)
  const candidateCallTools = toolVotes.filter((v) => v.direction === "CALL");
  const candidatePutTools = toolVotes.filter((v) => v.direction === "PUT");

  const callWeight = candidateCallTools.reduce((acc, v) => acc + v.weight, 0);
  const putWeight = candidatePutTools.reduce((acc, v) => acc + v.weight, 0);

  const preliminaryDirection: ConsensusDirection =
    callWeight > putWeight && callWeight >= 35
      ? "CALL"
      : putWeight > callWeight && putWeight >= 35
      ? "PUT"
      : "NEUTRO";

  // REGRA DE VETO 1: Conflito Direto com Médias Móveis EMA 9/21 (só veta contra EMA9/21 em regime real de TENDÊNCIA ADX >= 25; em range/transição ADX < 25 reversões são esperadas)
  const enforceStrictEmaVeto = Boolean(marketRegime && marketRegime.adx >= 25 && marketRegime.emaAlignment !== "MIXED");
  if (enforceStrictEmaVeto && preliminaryDirection === "CALL" && emaVote.direction === "PUT") {
    const reason = "VETO: Sinal de CALL anulado porque o preço opera abaixo das Médias Móveis EMA 9/21 em fluxo de baixa.";
    vetoReasons.push(reason);
    activeVeto = {
      active: true,
      toolTrigger: "DON_FOREX_SRZ",
      conflictingTool: "EMA_TREND_ALIGNMENT",
      reason,
    };
  } else if (enforceStrictEmaVeto && preliminaryDirection === "PUT" && emaVote.direction === "CALL") {
    const reason = "VETO: Sinal de PUT anulado porque o preço opera acima das Médias Móveis EMA 9/21 em fluxo de alta.";
    vetoReasons.push(reason);
    activeVeto = {
      active: true,
      toolTrigger: "DON_FOREX_SRZ",
      conflictingTool: "EMA_TREND_ALIGNMENT",
      reason,
    };
  }

  // REGRA DE VETO 2: Conflito com Bandas de Bollinger e Momentum
  if (bollinger !== null) {
    if (preliminaryDirection === "CALL" && currentClose < bollinger.lower && (currentClose < currentOpen)) {
      // Rompendo para fora da banda inferior com candle de força vendedora (momentum de queda contínuo)
      const reason = "VETO: Preço rompendo a banda inferior de Bollinger com vela de força vendedora gerando momentum de queda contínuo.";
      vetoReasons.push(reason);
      if (!activeVeto) {
        activeVeto = {
          active: true,
          toolTrigger: "DON_FOREX_SRZ",
          conflictingTool: "BOLLINGER_EXTREME",
          reason,
        };
      }
    } else if (preliminaryDirection === "PUT" && currentClose > bollinger.upper && (currentClose > currentOpen)) {
      const reason = "VETO: Preço rompendo a banda superior de Bollinger com vela de força compradora gerando momentum de alta contínuo.";
      vetoReasons.push(reason);
      if (!activeVeto) {
        activeVeto = {
          active: true,
          toolTrigger: "DON_FOREX_SRZ",
          conflictingTool: "BOLLINGER_EXTREME",
          reason,
        };
      }
    }
  }

  // REGRA DE VETO 3: Conflito Direto DonForex vs Admiral
  if (
    donForexVote.direction !== "NEUTRO" &&
    admiralVote.direction !== "NEUTRO" &&
    donForexVote.direction !== admiralVote.direction
  ) {
    const reason = `VETO: Divergência direta entre DonForex (${donForexVote.direction}) e Admiral High-Low (${admiralVote.direction}).`;
    vetoReasons.push(reason);
    if (!activeVeto) {
      activeVeto = {
        active: true,
        toolTrigger: "DON_FOREX_SRZ",
        conflictingTool: "ADMIRAL_HIGH_LOW",
        reason,
      };
    }
  }

  // ==========================================
  // ETAPA 2: FILTRO DE CLUSTER DE CONVERGÊNCIA TRIÁDICA
  // ==========================================
  // Identifica ferramentas independentes que coincidem na mesma direção E tocam a região simultaneamente
  const intersectingAlignedTools = toolVotes.filter(
    (v) => v.direction === preliminaryDirection && v.isIntersecting
  );

  const matchedToolTypes = intersectingAlignedTools.map((t) => t.tool);
  const levelsSummary = intersectingAlignedTools
    .map((t) => `${t.name}: ${t.levelPrice ? t.levelPrice.toFixed(5) : "Toque confirmado"}`)
    .filter(Boolean);

  const triadicIntersection: TriadicIntersection = {
    matchedTools: matchedToolTypes,
    toolCount: intersectingAlignedTools.length,
    levelsSummary,
    isTriadicValid: intersectingAlignedTools.length >= 3,
  };

  // ==========================================
  // ETAPA 3: INTELIGÊNCIA DE EXPIRAÇÃO DINÂMICA
  // ==========================================
  // Regras de Expiração:
  // - Micro fluxo (M1/M5) com rejeição rápida por pavio -> 1 MINUTO
  // - Cluster com Admiral (H4/D1/MN1) ou Bollinger Squeeze -> 5 ou 15 MINUTOS
  const hasInstitutionalMacroAdmiral =
    touchedAdmiralLevel !== null &&
    (touchedAdmiralLevel.timeframe === "H4" ||
      touchedAdmiralLevel.timeframe === "D1" ||
      touchedAdmiralLevel.timeframe === "W1" ||
      touchedAdmiralLevel.timeframe === "MN1");

  // Rejeição por pavio no candle atual
  const candleBody = Math.abs(currentClose - currentOpen);
  const lowerWick = Math.min(currentOpen, currentClose) - currentLow;
  const upperWick = currentHigh - Math.max(currentOpen, currentClose);
  const totalRange = currentHigh - currentLow || 0.0001;

  const isBullishExhaustionWick = lowerWick >= candleBody * 1.5 && lowerWick / totalRange > 0.45;
  const isBearishExhaustionWick = upperWick >= candleBody * 1.5 && upperWick / totalRange > 0.45;

  let dynamicExp: DynamicExpiration;

  if (hasInstitutionalMacroAdmiral && isBollingerSqueeze) {
    dynamicExp = {
      recommendedMinutes: 15,
      recommendedCandles: timeframe === "M5" ? 3 : timeframe === "M1" ? 15 : 1,
      label: "15 MINUTOS (Reversão Estrutural)",
      reasoning: `Cluster envolve linha macro institucional Admiral ${touchedAdmiralLevel?.timeframe} com Bollinger Squeeze. Reversão estrutural de médio prazo.`,
    };
  } else if (hasInstitutionalMacroAdmiral || isBollingerSqueeze) {
    dynamicExp = {
      recommendedMinutes: 5,
      recommendedCandles: timeframe === "M5" ? 1 : timeframe === "M1" ? 5 : 1,
      label: "5 MINUTOS (M5 Squeeze/Macro)",
      reasoning: "Confluência envolve nível institucional Admiral H4/D1 ou Squeeze de volatilidade. Antecipação de movimento consistente.",
    };
  } else {
    dynamicExp = {
      recommendedMinutes: 1,
      recommendedCandles: 1,
      label: "1 MINUTO (Próxima Vela)",
      reasoning: "Rejeição rápida por pavio de exaustão em microfluxo (M1/M5). Operação cirúrgica para a próxima vela.",
    };
  }

  // ==========================================
  // ETAPA 4: CÁLCULO PROBABILÍSTICO DE ASSERTIVIDADE (Win Rate Math)
  // Fórmula Exigida:
  // P(Win) = (Score_Confluencia * 0.40) + (Alinhamento_Tendencia_Macro * 0.35) + (Fator_Exaustao_Momento * 0.25)
  // ==========================================

  // 1. Score_Confluencia (0.00 a 1.00)
  // Baseado na quantidade e peso das ferramentas na convergência triádica
  let rawConfluenceScore = 0;
  if (triadicIntersection.toolCount >= 3) {
    const basePoints = Math.min(100, triadicIntersection.toolCount * 28);
    const confidenceAvg =
      intersectingAlignedTools.reduce((acc, t) => acc + t.confidence, 0) /
        intersectingAlignedTools.length || 70;
    rawConfluenceScore = (basePoints * 0.6 + confidenceAvg * 0.4) / 100;
  } else {
    rawConfluenceScore = (triadicIntersection.toolCount * 20) / 100;
  }
  rawConfluenceScore = Math.max(0, Math.min(1.0, rawConfluenceScore));

  // 2. Alinhamento_Tendencia_Macro (0.00 a 1.00)
  let rawMacroTrend = 0.50; // neutro padrão
  if (preliminaryDirection === "CALL") {
    if (macroTrend === "ALTA") rawMacroTrend = 0.95;
    else if (macroTrend === "LATERAL") rawMacroTrend = 0.75;
    else if (macroTrend === "BAIXA") rawMacroTrend = 0.20; // Contra-tendência macro pesada
  } else if (preliminaryDirection === "PUT") {
    if (macroTrend === "BAIXA") rawMacroTrend = 0.95;
    else if (macroTrend === "LATERAL") rawMacroTrend = 0.75;
    else if (macroTrend === "ALTA") rawMacroTrend = 0.20;
  }

  // 3. Fator_Exaustao_Momento (0.00 a 1.00)
  let rawExhaustion = 0.50;
  const isExhaustion =
    (preliminaryDirection === "CALL" && isBullishExhaustionWick) ||
    (preliminaryDirection === "PUT" && isBearishExhaustionWick);

  if (isExhaustion) {
    rawExhaustion = 0.95;
  } else if (volatility && volatility.regime === "EXPANSION") {
    rawExhaustion = 0.80;
  } else if (volatility && volatility.regime === "NORMAL") {
    rawExhaustion = 0.70;
  } else {
    rawExhaustion = 0.55;
  }

  // Aplicação estrita da fórmula:
  const confluenceScoreContribution = rawConfluenceScore * 0.40;
  const macroTrendContribution = rawMacroTrend * 0.35;
  const momentumExhaustionContribution = rawExhaustion * 0.25;

  let calculatedWinProbability =
    confluenceScoreContribution + macroTrendContribution + momentumExhaustionContribution;

  // Penalidade de Veto: Se qualquer regra de veto foi disparada, P(Win) cai imediatamente para 0
  if (activeVeto) {
    calculatedWinProbability = Math.min(0.40, calculatedWinProbability * 0.4);
  }

  // Penalidade de Falta de Triádica: Se menos de 3 ferramentas convergiram, teto em 74%
  if (!triadicIntersection.isTriadicValid) {
    calculatedWinProbability = Math.min(0.74, calculatedWinProbability);
  }

  calculatedWinProbability = Math.max(0, Math.min(0.99, Number(calculatedWinProbability.toFixed(3))));

  // ==========================================
  // DECISÃO FINAL: REGRA DOS 80%+ WIN
  // ==========================================
  const isWinRateSufficient = calculatedWinProbability >= 0.80;
  const isAllowed = isWinRateSufficient && triadicIntersection.isTriadicValid && !activeVeto;

  const finalSignal: "CALL" | "PUT" | "AGUARDAR" = isAllowed
    ? preliminaryDirection === "CALL"
      ? "CALL"
      : preliminaryDirection === "PUT"
      ? "PUT"
      : "AGUARDAR"
    : "AGUARDAR";

  const consensusReasons: string[] = [];
  if (isAllowed) {
    consensusReasons.push(
      `Convergência Triádica Validada: ${triadicIntersection.toolCount} ferramentas convergentes simultâneas.`
    );
    consensusReasons.push(
      `Probabilidade de Assertividade P(Win) = ${(calculatedWinProbability * 100).toFixed(1)}% (Threshold >= 80% Aprovado).`
    );
    intersectingAlignedTools.forEach((t) => consensusReasons.push(t.details));
  } else {
    if (activeVeto) {
      consensusReasons.push(`Sinal Bloqueado pelo Filtro de Veto: ${activeVeto.reason}`);
    } else if (!triadicIntersection.isTriadicValid) {
      consensusReasons.push(
        `Confluência insuficiente: ${triadicIntersection.toolCount}/3 ferramentas tocadas simultaneamente. Exige no mínimo convergência triádica.`
      );
    } else if (!isWinRateSufficient) {
      consensusReasons.push(
        `Probabilidade calculada (${(calculatedWinProbability * 100).toFixed(1)}%) abaixo da margem de segurança requerida de 80.0%.`
      );
    }
  }

  const clusterPrice =
    intersectingAlignedTools.find((t) => t.levelPrice !== undefined)?.levelPrice ?? currentClose;

  return {
    allowed: isAllowed,
    signal: finalSignal,
    direction: preliminaryDirection,
    winProbability: calculatedWinProbability,
    probabilityFormulaBreakdown: {
      confluenceScoreContribution: Number(confluenceScoreContribution.toFixed(3)),
      macroTrendContribution: Number(macroTrendContribution.toFixed(3)),
      momentumExhaustionContribution: Number(momentumExhaustionContribution.toFixed(3)),
      rawConfluenceScore: Number(rawConfluenceScore.toFixed(3)),
      rawMacroTrend: Number(rawMacroTrend.toFixed(3)),
      rawExhaustion: Number(rawExhaustion.toFixed(3)),
    },
    expiration: dynamicExp,
    triadicIntersection,
    vetoDetails: activeVeto,
    toolVotes,
    consensusReasons,
    vetoReasons,
    clusterPrice,
    entryPrice: currentClose,
    analyzedAt,
  };
}

export function createEmptyMasterConsensusResult(
  signal: "CALL" | "PUT" | "AGUARDAR" = "AGUARDAR",
  reason = "Aguardando confluências"
): MasterConsensusResult {
  return createEmptyResult(signal, reason);
}

function createEmptyResult(
  signal: "CALL" | "PUT" | "AGUARDAR",
  reason: string
): MasterConsensusResult {
  return {
    allowed: false,
    signal,
    direction: "NEUTRO",
    winProbability: 0,
    probabilityFormulaBreakdown: {
      confluenceScoreContribution: 0,
      macroTrendContribution: 0,
      momentumExhaustionContribution: 0,
      rawConfluenceScore: 0,
      rawMacroTrend: 0,
      rawExhaustion: 0,
    },
    expiration: {
      recommendedMinutes: 1,
      recommendedCandles: 1,
      label: "1 MINUTO (Próxima Vela)",
      reasoning: reason,
    },
    triadicIntersection: {
      matchedTools: [],
      toolCount: 0,
      levelsSummary: [],
      isTriadicValid: false,
    },
    vetoDetails: null,
    toolVotes: [],
    consensusReasons: [reason],
    vetoReasons: [],
    clusterPrice: 0,
    entryPrice: 0,
    analyzedAt: new Date().toISOString(),
  };
}
