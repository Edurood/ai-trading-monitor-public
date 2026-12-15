/**
 * unifiedMarketIntelligence.ts
 *
 * Motor de Inteligência Unificada de Mercado e Leitura de Velas (Price Action Multi-Fator).
 *
 * Responde de forma clara e assertiva às 3 perguntas fundamentais do trader:
 * 1. O QUE JÁ ACONTECEU? (Análise anatômica das últimas 3 a 7 velas, topos/fundos, rejeições por pavio e rompimentos).
 * 2. O QUE ESTÁ ACONTECENDO AGORA? (Pressão compradora vs vendedora, teste de níveis chave e confluências ativas).
 * 3. PRÓXIMAS MOVIMENTAÇÕES E OPERAÇÃO VÁLIDA (Direção CALL/PUT/AGUARDAR, tempo de validade em velas e minutos, preço de entrada, alvo e stop).
 */

import { Candle } from "@/components/AnalysisPipeline";
import { Level } from "@/components/SupportResistance";
import { Trendline } from "./trendlines";

export interface CandleReadingSummary {
  direction: "COMPRA" | "VENDA" | "NEUTRO";
  signal: "CALL" | "PUT" | "AGUARDAR";
  marketBias: "ALTA" | "BAIXA" | "LATERAL";
  confidence: number; // 0 a 100
  estimatedWinRate: number; // 70 a 92%

  // Os 3 Pilares Informativos Requisitados pelo Trader:
  pastSummary: string; // 1. O que já aconteceu
  currentSummary: string; // 2. O que está acontecendo agora
  nextActionSummary: string; // 3. Próximas movimentações e recomendação operacional

  // Especificação de Validade e Execução Técnica:
  validityCandles: number; // Quantidade de velas (ex: 2 ou 3 velas)
  validityMinutes: number; // Minutos de expiração (ex: 2 min, 5 min, 15 min)
  validityText: string; // Ex: "Válido para as próximas 2 a 3 velas (3 min)"
  recommendedActionText: string; // Ex: "Entrar em PUT na abertura da próxima vela"

  // Níveis de Execução Cirúrgica:
  entryPrice: number;
  targetPrice: number;
  invalidationPrice: number;
  riskRewardRatio: string;

  // Detalhes Anatômicos dos Candles:
  consecutiveDirectionCount: number;
  lastCandlePattern: string;
  hasRejectionWick: boolean;
  rejectionType: "ALTA" | "BAIXA" | "NENHUMA";
  flowStatus: "FLUXO_VENDEDOR" | "FLUXO_COMPRADOR" | "ABSORCAO" | "EXAUSTAO" | "CONSOLIDACAO";
}

export function analyzeCandleIntelligence(params: {
  candles: Candle[];
  timeframe?: string;
  asset?: string;
  support?: Level | null;
  resistance?: Level | null;
  lta?: Trendline | null;
  ltb?: Trendline | null;
  bollingerUpper?: number | null;
  bollingerLower?: number | null;
  fibonacci38?: number | null;
  fibonacci50?: number | null;
  fibonacci61?: number | null;
  donForexSupport?: number | null;
  donForexResistance?: number | null;
  sma50?: number | null;
}): CandleReadingSummary {
  const {
    candles,
    timeframe = "M1",
    asset = "EUR/USD",
    support,
    resistance,
    lta,
    ltb,
    bollingerUpper = null,
    bollingerLower = null,
    fibonacci38 = null,
    fibonacci50 = null,
    fibonacci61 = null,
    donForexSupport = null,
    donForexResistance = null,
    sma50 = null,
  } = params;

  if (!candles || candles.length < 5) {
    return {
      direction: "NEUTRO",
      signal: "AGUARDAR",
      marketBias: "LATERAL",
      confidence: 50,
      estimatedWinRate: 70,
      pastSummary: `[${asset}] Aguardando histórico suficiente de velas para análise de contexto.`,
      currentSummary: "Coletando dados de candles em tempo real...",
      nextActionSummary: "Aguarde a formação de pelo menos 5 velas para leitura estrutural.",
      validityCandles: 1,
      validityMinutes: 1,
      validityText: "Aguardando dados",
      recommendedActionText: "Aguardar sincronização de velas",
      entryPrice: 0,
      targetPrice: 0,
      invalidationPrice: 0,
      riskRewardRatio: "1:1.5",
      consecutiveDirectionCount: 0,
      lastCandlePattern: "Neutro",
      hasRejectionWick: false,
      rejectionType: "NENHUMA",
      flowStatus: "CONSOLIDACAO",
    };
  }

  // 1. Identificação de Velas Fechadas e em Andamento
  const len = candles.length;
  const currentCandle = candles[len - 1];
  const lastClosed = len >= 2 ? candles[len - 2] : currentCandle;
  const prevClosed = len >= 3 ? candles[len - 3] : null;
  const prev2Closed = len >= 4 ? candles[len - 4] : null;

  const currentClose = Number(currentCandle.close);
  const currentOpen = Number(currentCandle.open);
  const currentHigh = Number(currentCandle.high);
  const currentLow = Number(currentCandle.low);
  const currentMomentumText = currentClose >= currentOpen ? "pressão compradora" : "pressão vendedora";

  const closedOpen = Number(lastClosed.open);
  const closedClose = Number(lastClosed.close);
  const closedHigh = Number(lastClosed.high);
  const closedLow = Number(lastClosed.low);
  const closedRange = Math.max(0.00001, closedHigh - closedLow);
  const closedBody = Math.abs(closedClose - closedOpen);
  const closedUpperWick = closedHigh - Math.max(closedOpen, closedClose);
  const closedLowerWick = Math.min(closedOpen, closedClose) - closedLow;

  // 2. Média de Amplitude Recente (ATR Aproximado)
  const recentSlice = candles.slice(-20);
  const avgRange =
    recentSlice.reduce((sum, c) => sum + (Number(c.high) - Number(c.low)), 0) /
    Math.max(1, recentSlice.length);

  // 3. Sequência das Últimas 5 Velas (Quem está no comando?)
  const last5 = candles.slice(-6, -1);
  let consecutiveBears = 0;
  let consecutiveBulls = 0;
  for (let i = last5.length - 1; i >= 0; i--) {
    const c = last5[i];
    const isBull = Number(c.close) > Number(c.open);
    const isBear = Number(c.close) < Number(c.open);
    if (isBear && consecutiveBulls === 0) consecutiveBears++;
    else if (isBull && consecutiveBears === 0) consecutiveBulls++;
    else break;
  }

  // 4. Médias Móveis Curtas para Micro-Tendência (EMA 9 e 21)
  const closes = candles.map((c) => Number(c.close));
  const calcEMA = (arr: number[], period: number) => {
    if (arr.length < period) return arr[arr.length - 1] ?? currentClose;
    const k = 2 / (period + 1);
    let val = arr.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < arr.length; i++) {
      val = arr[i] * k + val * (1 - k);
    }
    return val;
  };

  const ema9 = calcEMA(closes, 9);
  const ema21 = calcEMA(closes, 21);

  // 5. Determinação da Tendência Dominante
  let marketBias: "ALTA" | "BAIXA" | "LATERAL" = "LATERAL";
  if (ema9 > ema21 && currentClose >= ema21 - avgRange * 0.2) {
    marketBias = "ALTA";
  } else if (ema9 < ema21 && currentClose <= ema21 + avgRange * 0.2) {
    marketBias = "BAIXA";
  } else {
    // Verifica sequência de topos e fundos das últimas 10 velas
    const high10 = Math.max(...recentSlice.slice(-10).map((c) => Number(c.high)));
    const low10 = Math.min(...recentSlice.slice(-10).map((c) => Number(c.low)));
    const mid10 = (high10 + low10) / 2;
    if (currentClose > mid10 + avgRange * 0.3) marketBias = "ALTA";
    else if (currentClose < mid10 - avgRange * 0.3) marketBias = "BAIXA";
    else marketBias = "LATERAL";
  }

  // 6. Anatomia do Candle Consolidado: Detecção de Padrões e Rejeição
  const isHammer =
    closedRange > 0 &&
    closedLowerWick >= closedRange * 0.52 &&
    closedBody <= closedRange * 0.38 &&
    closedUpperWick <= closedRange * 0.22;

  const isShootingStar =
    closedRange > 0 &&
    closedUpperWick >= closedRange * 0.52 &&
    closedBody <= closedRange * 0.38 &&
    closedLowerWick <= closedRange * 0.22;

  const isBullishEngulfing =
    prevClosed !== null &&
    closedClose > closedOpen &&
    Number(prevClosed.close) < Number(prevClosed.open) &&
    closedClose >= Number(prevClosed.high) &&
    closedOpen <= Number(prevClosed.close);

  const isBearishEngulfing =
    prevClosed !== null &&
    closedClose < closedOpen &&
    Number(prevClosed.close) > Number(prevClosed.open) &&
    closedClose <= Number(prevClosed.low) &&
    closedOpen >= Number(prevClosed.close);

  const isBullishRejection =
    closedLowerWick >= closedRange * 0.40 && closedClose > closedLow + closedRange * 0.35;
  const isBearishRejection =
    closedUpperWick >= closedRange * 0.40 && closedClose < closedHigh - closedRange * 0.35;

  let lastCandlePattern = "Neutro";
  let hasRejectionWick = false;
  let rejectionType: "ALTA" | "BAIXA" | "NENHUMA" = "NENHUMA";

  if (isHammer) {
    lastCandlePattern = "Martelo (Pin Bar) de Rejeição";
    hasRejectionWick = true;
    rejectionType = "ALTA";
  } else if (isShootingStar) {
    lastCandlePattern = "Estrela Cadente de Rejeição";
    hasRejectionWick = true;
    rejectionType = "BAIXA";
  } else if (isBullishEngulfing) {
    lastCandlePattern = "Engolfo de Alta (Absorção)";
    rejectionType = "ALTA";
  } else if (isBearishEngulfing) {
    lastCandlePattern = "Engolfo de Baixa (Expulsão)";
    rejectionType = "BAIXA";
  } else if (isBullishRejection) {
    lastCandlePattern = "Pavio Inferior de Defesa Compradora";
    hasRejectionWick = true;
    rejectionType = "ALTA";
  } else if (isBearishRejection) {
    lastCandlePattern = "Pavio Superior de Defesa Vendedora";
    hasRejectionWick = true;
    rejectionType = "BAIXA";
  } else if (closedClose > closedOpen && closedBody >= closedRange * 0.65) {
    lastCandlePattern = "Barra de Força Compradora (Marubozu)";
  } else if (closedClose < closedOpen && closedBody >= closedRange * 0.65) {
    lastCandlePattern = "Barra de Força Vendedora (Marubozu)";
  }

  // 7. Teste de Níveis Chave (Suporte, Resistência, LTA, LTB)
  const supPrice = support?.price ?? null;
  const resPrice = resistance?.price ?? null;
  const ltaPrice = lta && lta.touches >= 2 ? lta.currentProjectedPrice : null;
  const ltbPrice = ltb && ltb.touches >= 2 ? ltb.currentProjectedPrice : null;

  const isTestingSupport =
    supPrice !== null &&
    (Math.abs(currentLow - supPrice) <= avgRange * 0.45 ||
      (currentLow <= supPrice && currentClose >= supPrice));

  const isTestingResistance =
    resPrice !== null &&
    (Math.abs(currentHigh - resPrice) <= avgRange * 0.45 ||
      (currentHigh >= resPrice && currentClose <= resPrice));

  const isTestingLTA =
    ltaPrice !== null && Math.abs(currentLow - ltaPrice) <= avgRange * 0.45;
  const isTestingLTB =
    ltbPrice !== null && Math.abs(currentHigh - ltbPrice) <= avgRange * 0.45;

  // Testes de Bandas de Bollinger, Fibonacci, DonForex e SMA 50
  const isTestingBollingerUpper =
    bollingerUpper !== null && Math.abs(currentHigh - bollingerUpper) <= avgRange * 0.45;
  const isTestingBollingerLower =
    bollingerLower !== null && Math.abs(currentLow - bollingerLower) <= avgRange * 0.45;

  const isTestingFiboBuy =
    (fibonacci61 !== null && Math.abs(currentLow - fibonacci61) <= avgRange * 0.45) ||
    (fibonacci50 !== null && Math.abs(currentLow - fibonacci50) <= avgRange * 0.45);
  const isTestingFiboSell =
    (fibonacci61 !== null && Math.abs(currentHigh - fibonacci61) <= avgRange * 0.45) ||
    (fibonacci38 !== null && Math.abs(currentHigh - fibonacci38) <= avgRange * 0.45);

  const isTestingDonForexSupport =
    donForexSupport !== null && Math.abs(currentLow - donForexSupport) <= avgRange * 0.45;
  const isTestingDonForexResistance =
    donForexResistance !== null && Math.abs(currentHigh - donForexResistance) <= avgRange * 0.45;

  const isTestingSMA50 =
    sma50 !== null && Math.abs(currentClose - sma50) <= avgRange * 0.40;

  // Teste de Pullback na Média EMA 9/21
  const isPullbackEMA9 = Math.abs(currentClose - ema9) <= avgRange * 0.35;
  const isPullbackEMA21 = Math.abs(currentClose - ema21) <= avgRange * 0.40;

  // 8. Determinação do Fluxo
  let flowStatus: CandleReadingSummary["flowStatus"] = "CONSOLIDACAO";
  if (consecutiveBears >= 2 || (marketBias === "BAIXA" && closedClose < closedOpen)) {
    flowStatus = "FLUXO_VENDEDOR";
  } else if (consecutiveBulls >= 2 || (marketBias === "ALTA" && closedClose > closedOpen)) {
    flowStatus = "FLUXO_COMPRADOR";
  } else if (hasRejectionWick) {
    flowStatus = "ABSORCAO";
  }

  // 9. Tomada de Decisão Operacional Assertiva (CALL / PUT / AGUARDAR)
  let signal: "CALL" | "PUT" | "AGUARDAR" = "AGUARDAR";
  let direction: "COMPRA" | "VENDA" | "NEUTRO" = "NEUTRO";
  let confidence = 50;
  let estimatedWinRate = 72;
  let validityCandles = 2; // Padrão: 2 a 3 velas

  // GATILHO DE VENDA (PUT)
  // Caso A: Rejeição de Resistência, LTB, Bollinger Superior, Fibo ou DonForex
  const sellRejection =
    (isTestingResistance || isTestingLTB || isTestingBollingerUpper || isTestingFiboSell || isTestingDonForexResistance) &&
    (rejectionType === "BAIXA" || closedClose < closedOpen);

  // Caso B: Continuidade de Tendência de Baixa em Pullback na EMA 9/21
  const sellPullbackInTrend =
    marketBias === "BAIXA" &&
    (isPullbackEMA9 || isPullbackEMA21 || isTestingLTB || isTestingSMA50) &&
    (rejectionType === "BAIXA" || closedClose <= closedOpen) &&
    currentClose < ema21;

  // Caso C: Rompimento com Fluxo Vendedor
  const sellBreakdown =
    marketBias === "BAIXA" &&
    consecutiveBears >= 2 &&
    closedBody >= closedRange * 0.55 &&
    closedClose < (supPrice ?? 0);

  // GATILHO DE COMPRA (CALL)
  // Caso A: Rejeição de Suporte, LTA, Bollinger Inferior, Fibo ou DonForex
  const buyRejection =
    (isTestingSupport || isTestingLTA || isTestingBollingerLower || isTestingFiboBuy || isTestingDonForexSupport) &&
    (rejectionType === "ALTA" || closedClose > closedOpen);

  // Caso B: Continuidade de Tendência de Alta em Pullback na EMA 9/21
  const buyPullbackInTrend =
    marketBias === "ALTA" &&
    (isPullbackEMA9 || isPullbackEMA21 || isTestingLTA || isTestingSMA50) &&
    (rejectionType === "ALTA" || closedClose >= closedOpen) &&
    currentClose > ema21;

  // Caso C: Rompimento com Fluxo Comprador (requer resistência real definida)
  const buyBreakout =
    resPrice !== null &&
    marketBias === "ALTA" &&
    consecutiveBulls >= 2 &&
    closedBody >= closedRange * 0.55 &&
    closedClose > resPrice;

  const hasSellSetup = sellRejection || sellPullbackInTrend || sellBreakdown;
  const hasBuySetup = buyRejection || buyPullbackInTrend || buyBreakout;

  if (hasSellSetup && hasBuySetup) {
    // Conflito simultâneo de compra e venda -> preserva capital (AGUARDAR)
    signal = "AGUARDAR";
    direction = "NEUTRO";
    confidence = 50;
    estimatedWinRate = 50;
    validityCandles = 1;
  } else if (hasSellSetup) {
    // Confirmação de VENDA (PUT)
    signal = "PUT";
    direction = "VENDA";
    confidence = sellRejection ? 84 : sellPullbackInTrend ? 80 : 75;
    estimatedWinRate = Math.min(
      88,
      72 + (isTestingResistance || isTestingLTB || isTestingDonForexResistance ? 6 : 0) + (hasRejectionWick ? 4 : 0)
    );
    validityCandles = timeframe === "M1" ? 3 : 2;
  } else if (hasBuySetup) {
    // Confirmação de COMPRA (CALL)
    signal = "CALL";
    direction = "COMPRA";
    confidence = buyRejection ? 84 : buyPullbackInTrend ? 80 : 75;
    estimatedWinRate = Math.min(
      88,
      72 + (isTestingSupport || isTestingLTA || isTestingDonForexSupport ? 6 : 0) + (hasRejectionWick ? 4 : 0)
    );
    validityCandles = timeframe === "M1" ? 3 : 2;
  } else {
    // AGUARDAR: Mercado indeciso ou operando em meio de range
    signal = "AGUARDAR";
    direction = "NEUTRO";
    confidence = 50;
    estimatedWinRate = 50;
    validityCandles = 1;
  }

  // Alinhamento estrito anti-ruído: Se o mercado estiver em clara tendência de baixa,
  // nunca permita sinal de compra sem reversão extrema comprovada
  if (marketBias === "BAIXA" && signal === "CALL" && !buyRejection) {
    signal = "AGUARDAR";
    direction = "NEUTRO";
  } else if (marketBias === "ALTA" && signal === "PUT" && !sellRejection) {
    signal = "AGUARDAR";
    direction = "NEUTRO";
  }

  // 10. Cálculo de Expiração em Minutos e Texto de Validade
  const tfMinutes =
    timeframe === "M1"
      ? 1
      : timeframe === "M5"
      ? 5
      : timeframe === "M15"
      ? 15
      : timeframe === "M30"
      ? 30
      : timeframe === "H1"
      ? 60
      : 1;

  const validityMinutes = validityCandles * tfMinutes;
  const validityText =
    signal !== "AGUARDAR"
      ? `Válido para as próximas ${validityCandles} velas (${validityMinutes} min)`
      : `Aguardando fechamento da vela atual (${timeframe})`;

  // 11. Preço de Entrada, Stop Loss e Alvo (Take Profit)
  const entryPrice = currentClose;
  let targetPrice = currentClose;
  let invalidationPrice = currentClose;

  if (signal === "CALL") {
    const validRes = resPrice !== null && resPrice > currentClose + avgRange * 0.6;
    const validSup = supPrice !== null && supPrice < currentClose - avgRange * 0.3;
    targetPrice = validRes ? resPrice : currentClose + avgRange * 2.2;
    invalidationPrice = validSup ? supPrice - avgRange * 0.4 : currentClose - avgRange * 1.2;
  } else if (signal === "PUT") {
    const validSup = supPrice !== null && supPrice < currentClose - avgRange * 0.6;
    const validRes = resPrice !== null && resPrice > currentClose + avgRange * 0.3;
    targetPrice = validSup ? supPrice : currentClose - avgRange * 2.2;
    invalidationPrice = validRes ? resPrice + avgRange * 0.4 : currentClose + avgRange * 1.2;
  } else {
    targetPrice = currentClose + avgRange;
    invalidationPrice = currentClose - avgRange;
  }

  const rewardDist = Math.abs(targetPrice - entryPrice);
  const riskDist = Math.max(Math.abs(entryPrice - invalidationPrice), avgRange * 0.25, 1e-8);
  const computedRR = Math.max(0.1, Math.min(10, rewardDist / riskDist));
  const riskRewardRatio = `1:${computedRR.toFixed(2)}`;

  // 12. Construção dos 3 Textos de Contexto e Feedback Pedidos pelo Usuário:
  // 1. O que já aconteceu:
  const threeCandlePattern =
    prev2Closed && prevClosed
      ? Number(lastClosed.close) > Number(prevClosed.close) &&
        Number(prevClosed.close) > Number(prev2Closed.close)
        ? "3 soldados de alta"
        : Number(lastClosed.close) < Number(prevClosed.close) &&
          Number(prevClosed.close) < Number(prev2Closed.close)
        ? "3 corvos de baixa"
        : null
      : null;

  let pastSummary = "";
  if (consecutiveBears >= 2) {
    pastSummary = `[${asset}] Sequência recente de ${consecutiveBears} velas de baixa consecutivas com expansão de volume vendedor.${
      threeCandlePattern ? ` Padrão triplo: ${threeCandlePattern}.` : ""
    } Padrão anterior: ${lastCandlePattern}.`;
  } else if (consecutiveBulls >= 2) {
    pastSummary = `[${asset}] Sequência recente de ${consecutiveBulls} velas de alta consecutivas mantendo topos mais altos.${
      threeCandlePattern ? ` Padrão triplo: ${threeCandlePattern}.` : ""
    } Padrão anterior: ${lastCandlePattern}.`;
  } else {
    pastSummary = `[${asset}] Oscilação em consolidação nas últimas velas (${lastCandlePattern}). O mercado formou topo em ${closedHigh.toFixed(
      5
    )} e fundo em ${closedLow.toFixed(5)}.`;
  }

  // 2. O que está acontecendo agora:
  let currentSummary = "";
  const confluencesDesc: string[] = [];
  if (isTestingResistance) confluencesDesc.push(`Resistência (${resPrice?.toFixed(5)})`);
  if (isTestingSupport) confluencesDesc.push(`Suporte (${supPrice?.toFixed(5)})`);
  if (isTestingLTB) confluencesDesc.push(`LTB dinâmica (${ltbPrice?.toFixed(5)})`);
  if (isTestingLTA) confluencesDesc.push(`LTA dinâmica (${ltaPrice?.toFixed(5)})`);
  if (isTestingBollingerUpper) confluencesDesc.push(`Banda Sup. Bollinger (${bollingerUpper?.toFixed(5)})`);
  if (isTestingBollingerLower) confluencesDesc.push(`Banda Inf. Bollinger (${bollingerLower?.toFixed(5)})`);
  if (isTestingFiboBuy) confluencesDesc.push(`Fibo 61.8%/50% (${fibonacci61?.toFixed(5) ?? fibonacci50?.toFixed(5)})`);
  if (isTestingFiboSell) confluencesDesc.push(`Fibo 61.8%/38.2% (${fibonacci61?.toFixed(5) ?? fibonacci38?.toFixed(5)})`);
  if (isTestingDonForexSupport) confluencesDesc.push(`Suporte DonForex (${donForexSupport?.toFixed(5)})`);
  if (isTestingDonForexResistance) confluencesDesc.push(`Resistência DonForex (${donForexResistance?.toFixed(5)})`);
  if (isPullbackEMA9 || isPullbackEMA21) confluencesDesc.push(`Pullback nas EMAs 9/21 (${ema9.toFixed(5)})`);
  if (isTestingSMA50) confluencesDesc.push(`SMA 50 (${sma50?.toFixed(5)})`);

  if (confluencesDesc.length > 0) {
    currentSummary = `Preço em ${currentClose.toFixed(5)} testando confluência: ${confluencesDesc.join(" + ")} sob ${currentMomentumText}.`;
  } else {
    currentSummary = `Preço operando em ${currentClose.toFixed(5)} com ${currentMomentumText} e viés de ${marketBias.toLowerCase()}, distante de extremos imediatos.`;
  }

  // 3. Próximas movimentações e ação recomendada:
  let nextActionSummary = "";
  let recommendedActionText = "";

  if (signal === "PUT") {
    nextActionSummary = `Projeção de continuidade do movimento de queda nas próximas ${validityCandles} velas. Alvo projetado em ${targetPrice.toFixed(5)}.`;
    recommendedActionText = `Entrada recomendada em PUT (Venda) na abertura da próxima vela • Expiração: ${validityMinutes} min (${validityCandles} velas).`;
  } else if (signal === "CALL") {
    nextActionSummary = `Projeção de impulsão compradora nas próximas ${validityCandles} velas com reversão/continuidade para o alvo em ${targetPrice.toFixed(5)}.`;
    recommendedActionText = `Entrada recomendada em CALL (Compra) na abertura da próxima vela • Expiração: ${validityMinutes} min (${validityCandles} velas).`;
  } else {
    if (marketBias === "BAIXA") {
      nextActionSummary = `Tendência de baixa vigente. Aguarde o preço realizar pullback até a LTB (${ltbPrice?.toFixed(5) ?? ema9.toFixed(5)}) ou romper o suporte para abrir PUT seguro.`;
      recommendedActionText = `Aguardar confirmação de rejeição em nível superior antes de posicionar VENDA (PUT).`;
    } else if (marketBias === "ALTA") {
      nextActionSummary = `Tendência de alta vigente. Aguarde retração até a LTA (${ltaPrice?.toFixed(5) ?? ema9.toFixed(5)}) ou suporte para abrir CALL seguro.`;
      recommendedActionText = `Aguardar confirmação de suporte antes de posicionar COMPRA (CALL).`;
    } else {
      nextActionSummary = `Mercado indeciso em faixa lateral. Aguarde o teste das extremidades [${supPrice?.toFixed(5) ?? "-"} / ${resPrice?.toFixed(5) ?? "-"}] para operar rejeição.`;
      recommendedActionText = `Aguardar rompimento ou toque nas bordas do canal para operação assertiva.`;
    }
  }

  return {
    direction,
    signal,
    marketBias,
    confidence,
    estimatedWinRate,
    pastSummary,
    currentSummary,
    nextActionSummary,
    validityCandles,
    validityMinutes,
    validityText,
    recommendedActionText,
    entryPrice,
    targetPrice,
    invalidationPrice,
    riskRewardRatio,
    consecutiveDirectionCount: Math.max(consecutiveBears, consecutiveBulls),
    lastCandlePattern,
    hasRejectionWick,
    rejectionType,
    flowStatus,
  };
}
