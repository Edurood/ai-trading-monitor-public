/**
 * lib/analysis/m15QuarterMicroEngine.ts
 *
 * CAMADA 3 ISOLADA — Motor de Micro-Quadrante M15 (15 velas M1 por bloco).
 *
 * Arquitetura 100% isolada dos motores principais M5 e M15:
 * - NÃO altera pesos, gates ou scores de M5 ou M15.
 * - Opera exclusivamente sobre velas M1 definitivamente fechadas (zero repintura).
 * - Lê a anatomia do bloco atual de 15 minutos (min 0..14) e avalia 3 setups cirúrgicos:
 *   • Setup A (QUADRANT_SWEEP_REVERSAL, min 1..4): varredura/rejeição em Admiral M15/H1 ou DonForex SRZ/Diagonal + Girassol/Bollinger.
 *   • Setup B (QUADRANT_EXPANSION_PULLBACK, min 3..11): micro-pullback limpo a favor da direção do quadrante M15 (EMA9/VWAP/POC/DonForex).
 *   • Setup C (QUADRANT_EXHAUSTION_RETRACE, min 11..13): exaustão esticada de fim de quadrante em Cluster Institucional >= 2 famílias.
 */

import type { Candle } from "@/components/AnalysisPipeline";
import { analyzeMarketRegime, type MarketRegimeResult } from "@/lib/analysis/marketRegime";
import { analyzeMomentum, type MomentumAnalysisResult } from "@/lib/analysis/momentum";
import {
  analyzeInstitutionalZones,
  type InstitutionalZoneConfluence,
} from "@/lib/analysis/institutionalZones";
import {
  analyzeInstitutionalEdge,
  type InstitutionalEdgeAnalysis,
} from "@/lib/analysis/institutionalEdge";

export type MicroQuadrantSetupId =
  | "QUADRANT_SWEEP_REVERSAL"
  | "QUADRANT_EXPANSION_PULLBACK"
  | "QUADRANT_EXHAUSTION_RETRACE";

/**
 * Setups validados empiricamente no backtest real (>12.000 velas M1 reais de Forex/Ouro/Cripto).
 * Apenas setups que comprovam Win Rate alto (>= 65%) entram ativos por padrão na Camada 3.
 */
export const PRODUCTION_ENABLED_MICRO_SETUPS: ReadonlySet<MicroQuadrantSetupId> = new Set<MicroQuadrantSetupId>([
  "QUADRANT_EXPANSION_PULLBACK",
]);

export interface M15QuarterContext {
  /** Minuto dentro do quadrante de 15m (0..14) da última vela M1 fechada */
  minuteOfQuarter: number;
  /** Preço de abertura exato da 1ª vela do quadrante M15 atual */
  quarterOpen: number;
  quarterHigh: number;
  quarterLow: number;
  /** Quantas velas M1 já fecharam dentro deste quadrante (1..15) */
  barsInQuarter: number;
  /** Direção líquida do quadrante M15 atual em relação à sua abertura */
  quarterBias: "ALTA" | "BAIXA" | "NEUTRO";
}

export interface M15QuarterMicroSignal {
  signal: "CALL" | "PUT";
  setupId: MicroQuadrantSetupId;
  setupLabel: string;
  score: number;
  confidence: number;
  expirationCandles: number;
  expirationLabel: string;
  quarterContext: M15QuarterContext;
  reasons: string[];
  institutionalSummary: string;
  clusterStrength: number;
}

export interface M15QuarterEvaluationInput {
  /** Série de velas M1 DEFINITIVAMENTE FECHADAS (ordem cronológica crescente) */
  closedM1Candles: Candle[];
  /** Tendência real de M15 (opcional, vinda do feed M15 real) */
  realM15Trend?: "ALTA" | "BAIXA" | "LATERAL";
  /** Contexto real de M5 (opcional, vindo do feed M5 real) */
  realM5Context?: {
    trend: "ALTA" | "BAIXA" | "LATERAL";
    zones: InstitutionalZoneConfluence;
  } | null;
  /** Opcionais pré-calculados para evitar recomputação no Screener */
  precomputedRegime?: MarketRegimeResult;
  precomputedMomentum?: MomentumAnalysisResult;
  precomputedZones?: InstitutionalZoneConfluence;
  precomputedEdge?: InstitutionalEdgeAnalysis;
  /** Permite filtrar quais setups estão habilitados em produção (calibrado por backtest real) */
  enabledSetups?: ReadonlySet<MicroQuadrantSetupId>;
}

function parseUtcMs(dt: string): number | null {
  if (!dt) return null;
  const trimmed = dt.trim();
  let iso = trimmed.includes("T") ? trimmed : trimmed.replace(" ", "T");
  if (!iso.endsWith("Z") && !/[+-]\d{2}(?::?\d{2})?$/.test(iso)) iso += "Z";
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function computeQuarterContext(closedM1: Candle[], atr: number): M15QuarterContext | null {
  const last = closedM1[closedM1.length - 1];
  const lastMs = parseUtcMs(last.datetime);
  if (lastMs === null) return null;

  const quarterBucketMs = Math.floor(lastMs / 900_000) * 900_000;
  const minuteOfQuarter = Math.floor((lastMs - quarterBucketMs) / 60_000);

  let quarterOpen = Number(last.open);
  let quarterHigh = Number(last.high);
  let quarterLow = Number(last.low);
  let barsInQuarter = 0;

  for (let i = closedM1.length - 1; i >= Math.max(0, closedM1.length - 16); i--) {
    const c = closedM1[i];
    const ms = parseUtcMs(c.datetime);
    if (ms === null || ms < quarterBucketMs) break;
    barsInQuarter += 1;
    quarterOpen = Number(c.open);
    const hi = Number(c.high);
    const lo = Number(c.low);
    if (hi > quarterHigh) quarterHigh = hi;
    if (lo < quarterLow) quarterLow = lo;
  }

  if (barsInQuarter === 0 || !Number.isFinite(quarterOpen) || quarterOpen <= 0) {
    return null;
  }

  const lastClose = Number(last.close);
  const delta = lastClose - quarterOpen;
  const minBiasThreshold = Math.max(atr * 0.35, quarterOpen * 0.00012);
  const quarterBias: M15QuarterContext["quarterBias"] =
    delta >= minBiasThreshold ? "ALTA" : delta <= -minBiasThreshold ? "BAIXA" : "NEUTRO";

  return {
    minuteOfQuarter,
    quarterOpen,
    quarterHigh,
    quarterLow,
    barsInQuarter,
    quarterBias,
  };
}

function computeMicroExpiration(minuteOfQuarter: number, setupId: MicroQuadrantSetupId): {
  candles: number;
  label: string;
} {
  // Próxima vela a abrir é minuteOfQuarter + 1
  const nextMinInM5 = (minuteOfQuarter + 1) % 5;
  const remainingToM5Close = 5 - nextMinInM5; // 1..5

  if (setupId === "QUADRANT_EXHAUSTION_RETRACE") {
    const remToQ15Close = Math.max(1, Math.min(3, 15 - (minuteOfQuarter + 1)));
    const exp = remToQ15Close >= 2 ? remToQ15Close : 2;
    return { candles: exp, label: `${exp} min (fechamento quadrante M15)` };
  }

  if (remainingToM5Close >= 2 && remainingToM5Close <= 3) {
    return {
      candles: remainingToM5Close,
      label: `${remainingToM5Close} min (fim do bloco M5 / ${remainingToM5Close}v M1)`,
    };
  }
  return { candles: 2, label: "2 min (2 velas M1)" };
}

/**
 * Avalia os 3 setups cirúrgicos isolados do Micro-Quadrante M15 em velas M1 fechadas.
 * Retorna `null` na menor dúvida ou se qualquer trava de qualidade falhar.
 */
export function evaluateM15QuarterMicroSignal(
  input: M15QuarterEvaluationInput
): M15QuarterMicroSignal | null {
  const {
    closedM1Candles,
    realM15Trend = "LATERAL",
    realM5Context = null,
    enabledSetups,
  } = input;

  if (!closedM1Candles || closedM1Candles.length < 35) return null;

  const regime = input.precomputedRegime ?? analyzeMarketRegime(closedM1Candles, 14);
  const atr = regime.atr;
  if (!Number.isFinite(atr) || atr <= 0) return null;

  // Trava 1: Anti-Chop e Anti-Caos em M1
  if (regime.isMicroChop || regime.regime === "CHOPPY_NOISE" || regime.regime === "VOLATILE_CHAOS") {
    return null;
  }

  const last = closedM1Candles[closedM1Candles.length - 1];
  const prev = closedM1Candles[closedM1Candles.length - 2];
  const open = Number(last.open);
  const high = Number(last.high);
  const low = Number(last.low);
  const close = Number(last.close);
  const prevOpen = Number(prev.open);
  const prevHigh = Number(prev.high);
  const prevLow = Number(prev.low);
  const prevClose = Number(prev.close);

  const range = high - low;
  if (!Number.isFinite(range) || range <= 0) return null;

  // Trava 2: Liquidez mínima da vela de gatilho (descarta velas M1 "mortas" sem amplitude real)
  if (range < atr * 0.45 || range > atr * 3.1) return null;

  const body = Math.abs(close - open);
  const upperWick = high - Math.max(open, close);
  const lowerWick = Math.min(open, close) - low;
  const isBullBar = close > open;
  const isBearBar = close < open;
  const lowerWickRatio = lowerWick / range;
  const upperWickRatio = upperWick / range;
  const bodyRatio = body / range;

  const qCtx = computeQuarterContext(closedM1Candles, atr);
  if (!qCtx) return null;

  const momentum = input.precomputedMomentum ?? analyzeMomentum(closedM1Candles, atr);
  const zones = input.precomputedZones ?? analyzeInstitutionalZones(closedM1Candles, atr);
  const edge = input.precomputedEdge ?? analyzeInstitutionalEdge(closedM1Candles, atr);

  // Combina barreiras institucionais locais (M1) + M5 real
  const callWall = realM5Context?.zones.callWallObstacle || zones.callWallObstacle;
  const putWall = realM5Context?.zones.putWallObstacle || zones.putWallObstacle;
  const totalCallCluster = Math.max(
    zones.callClusterStrength,
    realM5Context?.zones.callClusterStrength ?? 0
  );
  const totalPutCluster = Math.max(
    zones.putClusterStrength,
    realM5Context?.zones.putClusterStrength ?? 0
  );
  const m15AllowsCall = realM15Trend !== "BAIXA";
  const m15AllowsPut = realM15Trend !== "ALTA";

  const isSetupEnabled = (id: MicroQuadrantSetupId) =>
    !enabledSetups || enabledSetups.has(id);

  // =========================================================================
  // SETUP A — VARREDURA DE ABERTURA / MANIPULAÇÃO DO QUADRANTE (min 1 a 4)
  // Exige alinhamento ESTRITO com Macro M15 + defesa institucional reforçada + fechamento a favor
  // =========================================================================
  if (
    isSetupEnabled("QUADRANT_SWEEP_REVERSAL") &&
    qCtx.minuteOfQuarter >= 1 &&
    qCtx.minuteOfQuarter <= 4 &&
    regime.choppinessIndex <= 56
  ) {
    // CALL: macro M15 ESTRITAMENTE ALTA + pavio inferior forte + fechamento comprador + confluência dupla
    const strongCallRejection =
      isBullBar &&
      lowerWickRatio >= 0.48 &&
      upperWickRatio <= 0.22;
    const callZoneOrSweep =
      totalCallCluster >= 2 ||
      (totalCallCluster >= 1 &&
        (edge.liquiditySweep.type === "BULLISH_SWEEP" ||
          edge.bollinger.signal === "LOWER_BAND_REJECTION"));

    if (
      strongCallRejection &&
      callZoneOrSweep &&
      realM15Trend === "ALTA" &&
      !callWall &&
      regime.bearStreak < 3 &&
      momentum.rsi >= 36 &&
      momentum.rsi <= 58 &&
      regime.recentCounterImpulse !== "BEARISH_IMPULSE"
    ) {
      const reasons: string[] = [
        `Quadrante M15 (min ${qCtx.minuteOfQuarter}/14): varredura/rejeição compradora (${Math.round(lowerWickRatio * 100)}% pavio)`,
      ];
      if (zones.callZoneHits.length > 0) reasons.push(zones.callZoneHits.slice(0, 2).join(" + "));
      if (edge.liquiditySweep.type === "BULLISH_SWEEP") reasons.push("Liquidity Sweep de Fundo");
      if (edge.bollinger.signal === "LOWER_BAND_REJECTION") reasons.push("Rejeição Banda Inferior Bollinger");
      reasons.push("Macro M15 ALTA alinhado");

      const score = Math.min(
        96,
        76 +
          totalCallCluster * 5 +
          (edge.liquiditySweep.type === "BULLISH_SWEEP" ? 6 : 0) +
          (edge.bollinger.signal === "LOWER_BAND_REJECTION" ? 5 : 0)
      );
      const confidence = Math.min(92, Math.round(score * 0.89));
      const exp = computeMicroExpiration(qCtx.minuteOfQuarter, "QUADRANT_SWEEP_REVERSAL");

      return {
        signal: "CALL",
        setupId: "QUADRANT_SWEEP_REVERSAL",
        setupLabel: "Setup A • Varredura de Abertura M15",
        score,
        confidence,
        expirationCandles: exp.candles,
        expirationLabel: exp.label,
        quarterContext: qCtx,
        reasons,
        institutionalSummary: zones.summary,
        clusterStrength: totalCallCluster,
      };
    }

    // PUT: macro M15 ESTRITAMENTE BAIXA + pavio superior forte + fechamento vendedor + confluência dupla
    const strongPutRejection =
      isBearBar &&
      upperWickRatio >= 0.48 &&
      lowerWickRatio <= 0.22;
    const putZoneOrSweep =
      totalPutCluster >= 2 ||
      (totalPutCluster >= 1 &&
        (edge.liquiditySweep.type === "BEARISH_SWEEP" ||
          edge.bollinger.signal === "UPPER_BAND_REJECTION"));

    if (
      strongPutRejection &&
      putZoneOrSweep &&
      realM15Trend === "BAIXA" &&
      !putWall &&
      regime.bullStreak < 3 &&
      momentum.rsi <= 64 &&
      momentum.rsi >= 42 &&
      regime.recentCounterImpulse !== "BULLISH_IMPULSE"
    ) {
      const reasons: string[] = [
        `Quadrante M15 (min ${qCtx.minuteOfQuarter}/14): varredura/rejeição vendedora (${Math.round(upperWickRatio * 100)}% pavio)`,
      ];
      if (zones.putZoneHits.length > 0) reasons.push(zones.putZoneHits.slice(0, 2).join(" + "));
      if (edge.liquiditySweep.type === "BEARISH_SWEEP") reasons.push("Liquidity Sweep de Topo");
      if (edge.bollinger.signal === "UPPER_BAND_REJECTION") reasons.push("Rejeição Banda Superior Bollinger");
      reasons.push("Macro M15 BAIXA alinhado");

      const score = Math.min(
        96,
        76 +
          totalPutCluster * 5 +
          (edge.liquiditySweep.type === "BEARISH_SWEEP" ? 6 : 0) +
          (edge.bollinger.signal === "UPPER_BAND_REJECTION" ? 5 : 0)
      );
      const confidence = Math.min(92, Math.round(score * 0.89));
      const exp = computeMicroExpiration(qCtx.minuteOfQuarter, "QUADRANT_SWEEP_REVERSAL");

      return {
        signal: "PUT",
        setupId: "QUADRANT_SWEEP_REVERSAL",
        setupLabel: "Setup A • Varredura de Abertura M15",
        score,
        confidence,
        expirationCandles: exp.candles,
        expirationLabel: exp.label,
        quarterContext: qCtx,
        reasons,
        institutionalSummary: zones.summary,
        clusterStrength: totalPutCluster,
      };
    }
  }

  // =========================================================================
  // SETUP B — PULLBACK DE EXPANSÃO NO MEIO DO QUADRANTE (min 2 a 12)
  // =========================================================================
  if (
    isSetupEnabled("QUADRANT_EXPANSION_PULLBACK") &&
    qCtx.minuteOfQuarter >= 2 &&
    qCtx.minuteOfQuarter <= 12 &&
    regime.choppinessIndex <= 56 &&
    regime.adx >= 16 &&
    regime.ema9 !== null &&
    regime.ema21 !== null
  ) {
    const ema9: number = regime.ema9;
    const ema21: number = regime.ema21;
    const prevMid = (prevHigh + prevLow) / 2;

    // CALL Pullback: quadrante em ALTA + EMAs alinhadas alta + vela anterior recuou + vela atual retomou acima do meio tocando EMA9/EMA21/Zona
    const bullishTouchPullback =
      (low <= ema9 + atr * 0.25 && close > ema9) ||
      (low <= ema21 + atr * 0.3 && close > ema21) ||
      totalCallCluster >= 1;
    const priorWasPullbackDown = prevClose < prevOpen || prevLow <= ema9 + atr * 0.2;
    const cleanBullResumption =
      isBullBar &&
      bodyRatio >= 0.42 &&
      upperWickRatio <= 0.3 &&
      close > prevMid &&
      close > qCtx.quarterOpen;

    if (
      qCtx.quarterBias === "ALTA" &&
      regime.emaAlignment === "BULLISH" &&
      m15AllowsCall &&
      (!realM5Context || realM5Context.trend !== "BAIXA") &&
      !callWall &&
      priorWasPullbackDown &&
      bullishTouchPullback &&
      cleanBullResumption &&
      regime.bullStreak <= 3 &&
      momentum.rsi >= 48 &&
      momentum.rsi <= 68 &&
      momentum.distanceFromEma21Atr <= 1.45 &&
      momentum.macdMomentum !== "BEARISH"
    ) {
      const reasons: string[] = [
        `Quadrante M15 em ALTA (min ${qCtx.minuteOfQuarter}/14 • acima da abertura ${qCtx.quarterOpen.toFixed(4)})`,
        `Micro-pullback limpo com retomada na EMA9/21 (ADX ${regime.adx.toFixed(0)}, CHOP ${regime.choppinessIndex.toFixed(0)})`,
      ];
      if (zones.callZoneHits.length > 0) reasons.push(zones.callZoneHits.slice(0, 2).join(" + "));
      if (realM15Trend === "ALTA") reasons.push("Macro M15 ALTA confirmado");

      const score = Math.min(
        95,
        75 +
          totalCallCluster * 5 +
          (realM15Trend === "ALTA" ? 6 : 0) +
          (regime.adx >= 24 ? 5 : 0) +
          (momentum.priceVsVwap === "ABOVE" ? 4 : 0)
      );
      const confidence = Math.min(90, Math.round(score * 0.87));
      const exp = computeMicroExpiration(qCtx.minuteOfQuarter, "QUADRANT_EXPANSION_PULLBACK");

      return {
        signal: "CALL",
        setupId: "QUADRANT_EXPANSION_PULLBACK",
        setupLabel: "Setup B • Pullback de Expansão M15",
        score,
        confidence,
        expirationCandles: exp.candles,
        expirationLabel: exp.label,
        quarterContext: qCtx,
        reasons,
        institutionalSummary: zones.summary,
        clusterStrength: totalCallCluster,
      };
    }

    // PUT Pullback: quadrante em BAIXA + EMAs alinhadas baixa + recuo + retomada vendedora
    const bearishTouchPullback =
      (high >= ema9 - atr * 0.25 && close < ema9) ||
      (high >= ema21 - atr * 0.3 && close < ema21) ||
      totalPutCluster >= 1;
    const priorWasPullbackUp = prevClose > prevOpen || prevHigh >= ema9 - atr * 0.2;
    const cleanBearResumption =
      isBearBar &&
      bodyRatio >= 0.42 &&
      lowerWickRatio <= 0.3 &&
      close < prevMid &&
      close < qCtx.quarterOpen;

    if (
      qCtx.quarterBias === "BAIXA" &&
      regime.emaAlignment === "BEARISH" &&
      m15AllowsPut &&
      (!realM5Context || realM5Context.trend !== "ALTA") &&
      !putWall &&
      priorWasPullbackUp &&
      bearishTouchPullback &&
      cleanBearResumption &&
      regime.bearStreak <= 3 &&
      momentum.rsi <= 52 &&
      momentum.rsi >= 32 &&
      Math.abs(momentum.distanceFromEma21Atr) <= 1.45 &&
      momentum.macdMomentum !== "BULLISH"
    ) {
      const reasons: string[] = [
        `Quadrante M15 em BAIXA (min ${qCtx.minuteOfQuarter}/14 • abaixo da abertura ${qCtx.quarterOpen.toFixed(4)})`,
        `Micro-pullback limpo com retomada na EMA9/21 (ADX ${regime.adx.toFixed(0)}, CHOP ${regime.choppinessIndex.toFixed(0)})`,
      ];
      if (zones.putZoneHits.length > 0) reasons.push(zones.putZoneHits.slice(0, 2).join(" + "));
      if (realM15Trend === "BAIXA") reasons.push("Macro M15 BAIXA confirmado");

      const score = Math.min(
        95,
        75 +
          totalPutCluster * 5 +
          (realM15Trend === "BAIXA" ? 6 : 0) +
          (regime.adx >= 24 ? 5 : 0) +
          (momentum.priceVsVwap === "BELOW" ? 4 : 0)
      );
      const confidence = Math.min(90, Math.round(score * 0.87));
      const exp = computeMicroExpiration(qCtx.minuteOfQuarter, "QUADRANT_EXPANSION_PULLBACK");

      return {
        signal: "PUT",
        setupId: "QUADRANT_EXPANSION_PULLBACK",
        setupLabel: "Setup B • Pullback de Expansão M15",
        score,
        confidence,
        expirationCandles: exp.candles,
        expirationLabel: exp.label,
        quarterContext: qCtx,
        reasons,
        institutionalSummary: zones.summary,
        clusterStrength: totalPutCluster,
      };
    }
  }

  // =========================================================================
  // SETUP C — EXAUSTÃO DE FIM DE QUADRANTE EM CLUSTER FORTE (min 10 a 13)
  // =========================================================================
  if (
    isSetupEnabled("QUADRANT_EXHAUSTION_RETRACE") &&
    qCtx.minuteOfQuarter >= 10 &&
    qCtx.minuteOfQuarter <= 13
  ) {
    // PUT de exaustão no topo do quadrante: esticado acima da EMA21 + RSI >= 68 + Cluster/Bollinger + rejeição
    const overextendedTop =
      momentum.rsi >= 68 &&
      momentum.distanceFromEma21Atr >= 1.25 &&
      (totalPutCluster >= 2 ||
        (totalPutCluster >= 1 && edge.bollinger.signal === "UPPER_BAND_REJECTION"));
    const topRejection =
      (upperWickRatio >= 0.42 && close <= open + range * 0.12) ||
      (isBearBar && bodyRatio >= 0.48 && close < prevOpen && prevClose > prevOpen);

    if (overextendedTop && topRejection && !putWall) {
      const reasons: string[] = [
        `Fim de Quadrante M15 (min ${qCtx.minuteOfQuarter}/14): exaustão de topo (RSI ${momentum.rsi.toFixed(0)}, +${momentum.distanceFromEma21Atr.toFixed(1)}×ATR)`,
        `Cluster Institucional ${totalPutCluster}x (${zones.putZoneHits.slice(0, 3).join(" + ")})`,
      ];
      const score = Math.min(96, 76 + totalPutCluster * 5 + (momentum.rsi >= 75 ? 5 : 0));
      const confidence = Math.min(91, Math.round(score * 0.88));
      const exp = computeMicroExpiration(qCtx.minuteOfQuarter, "QUADRANT_EXHAUSTION_RETRACE");

      return {
        signal: "PUT",
        setupId: "QUADRANT_EXHAUSTION_RETRACE",
        setupLabel: "Setup C • Exaustão Fim de Quadrante M15",
        score,
        confidence,
        expirationCandles: exp.candles,
        expirationLabel: exp.label,
        quarterContext: qCtx,
        reasons,
        institutionalSummary: zones.summary,
        clusterStrength: totalPutCluster,
      };
    }

    // CALL de exaustão no fundo do quadrante: esticado abaixo da EMA21 + RSI <= 32 + Cluster/Bollinger + rejeição
    const overextendedBottom =
      momentum.rsi <= 32 &&
      momentum.distanceFromEma21Atr <= -1.25 &&
      (totalCallCluster >= 2 ||
        (totalCallCluster >= 1 && edge.bollinger.signal === "LOWER_BAND_REJECTION"));
    const bottomRejection =
      (lowerWickRatio >= 0.42 && close >= open - range * 0.12) ||
      (isBullBar && bodyRatio >= 0.48 && close > prevOpen && prevClose < prevOpen);

    if (overextendedBottom && bottomRejection && !callWall) {
      const reasons: string[] = [
        `Fim de Quadrante M15 (min ${qCtx.minuteOfQuarter}/14): exaustão de fundo (RSI ${momentum.rsi.toFixed(0)}, ${momentum.distanceFromEma21Atr.toFixed(1)}×ATR)`,
        `Cluster Institucional ${totalCallCluster}x (${zones.callZoneHits.slice(0, 3).join(" + ")})`,
      ];
      const score = Math.min(96, 76 + totalCallCluster * 5 + (momentum.rsi <= 25 ? 5 : 0));
      const confidence = Math.min(91, Math.round(score * 0.88));
      const exp = computeMicroExpiration(qCtx.minuteOfQuarter, "QUADRANT_EXHAUSTION_RETRACE");

      return {
        signal: "CALL",
        setupId: "QUADRANT_EXHAUSTION_RETRACE",
        setupLabel: "Setup C • Exaustão Fim de Quadrante M15",
        score,
        confidence,
        expirationCandles: exp.candles,
        expirationLabel: exp.label,
        quarterContext: qCtx,
        reasons,
        institutionalSummary: zones.summary,
        clusterStrength: totalCallCluster,
      };
    }
  }

  return null;
}
