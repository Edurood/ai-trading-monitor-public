import { describe, expect, it } from "vitest";
import { evaluateCronSignalQuality } from "@/lib/analysis/cronQualityGate";
import { evaluateSetupBayesianTrust } from "@/lib/analysis/bayesianLearning";
import { evaluateEconomicEventRisk } from "@/lib/analysis/economicCalendar";
import { analyzeInstitutionalEdge } from "@/lib/analysis/institutionalEdge";
import type { Candle } from "@/components/AnalysisPipeline";

function makeCandle(datetime: string, open: number, high: number, low: number, close: number, volume = 100): Candle {
  return {
    datetime,
    open: String(open),
    high: String(high),
    low: String(low),
    close: String(close),
    volume,
  };
}

describe("Auditoria Motor — Regressões P0/P1/P2", () => {
  it("P1: cronQualityGate não bloqueia Marubozu como vela de indecisão", () => {
    const res = evaluateCronSignalQuality({
      asset: "BTC/USDT",
      timeframe: "M5",
      confidence: 80,
      regimeLabel: "TENDÊNCIA",
      adxValue: 28,
      chopValue: 42,
      realMacroTrend: "ALTA",
      realMacroAligned: true,
      patternGroupId: "SQUEEZE_BREAKOUT",
      correlationAligned: true,
      liquidityTier: "HIGH",
      zoneExhausted: false,
      pattern: "Marubozu de Alta",
    });
    expect(res.allowed).toBe(true);

    const dojiRes = evaluateCronSignalQuality({
      asset: "BTC/USDT",
      timeframe: "M5",
      confidence: 80,
      regimeLabel: "TENDÊNCIA",
      adxValue: 28,
      chopValue: 42,
      realMacroTrend: "ALTA",
      realMacroAligned: true,
      patternGroupId: "SQUEEZE_BREAKOUT",
      correlationAligned: true,
      liquidityTier: "HIGH",
      zoneExhausted: false,
      pattern: "Doji de Indecisão",
    });
    expect(dojiRes.allowed).toBe(false);
    expect(dojiRes.reason).toBe("candle_indecisao_ou_marubozu");
  });

  it("P1: bayesianLearning não trava permanentemente por 6 LOSSes antigos (>24h)", () => {
    const oldTs = new Date(Date.now() - 48 * 3600_000).toISOString();
    const oldLosses = Array.from({ length: 6 }, (_, i) => ({
      asset: "BTC/USDT",
      timeframe: "M5",
      pattern: "SQUEEZE",
      timestamp: new Date(Date.parse(oldTs) + i * 60_000).toISOString(),
      result: "LOSS" as const,
      signal: "CALL" as const,
      score: 78,
    }));

    const oldEval = evaluateSetupBayesianTrust({
      samples: oldLosses,
      asset: "BTC/USDT",
      timeframe: "M5",
      pattern: "SQUEEZE",
    });
    expect(oldEval.shouldPenalizeOrBlock).toBe(false);

    const recentLosses = Array.from({ length: 6 }, (_, i) => ({
      asset: "BTC/USDT",
      timeframe: "M5",
      pattern: "SQUEEZE",
      timestamp: new Date(Date.now() - (i + 1) * 10 * 60_000).toISOString(),
      result: "LOSS" as const,
      signal: "CALL" as const,
      score: 78,
    }));
    const recentEval = evaluateSetupBayesianTrust({
      samples: recentLosses,
      asset: "BTC/USDT",
      timeframe: "M5",
      pattern: "SQUEEZE",
    });
    expect(recentEval.shouldPenalizeOrBlock).toBe(true);
  });

  it("P1: economicCalendar não dispara FOMC 3 touros em quarta-feira comum", () => {
    // 2026-12-23 é quarta-feira sem reunião FOMC oficial
    const risk = evaluateEconomicEventRisk("EUR/USD", new Date("2026-12-23T18:55:00Z"));
    expect(risk.activeEvent?.id).not.toBe("us-fomc");
    expect(risk.shouldBlockSignals).toBe(false);
  });

  it("P2: institutionalEdge detecta sweep em pivô estrutural intermediário (não só extremo de 60 velas)", () => {
    const candles: Candle[] = [];
    // Cria 30 velas com um fundo extremo bem mais baixo no início (90),
    // depois um pivô estrutural claro em 100 no meio, e a última vela varre 100 (low 99.2, close 100.4)
    for (let i = 0; i < 30; i++) {
      const dt = new Date(Date.UTC(2026, 11, 22, 10, i * 5)).toISOString();
      if (i === 4) {
        candles.push(makeCandle(dt, 95, 96, 90, 95));
      } else if (i === 18) {
        // Pivô de fundo estrutural em 100 (2 velas antes e depois têm low > 100)
        candles.push(makeCandle(dt, 101.2, 101.5, 100.0, 101.0));
      } else if (i === 16 || i === 17 || i === 19 || i === 20) {
        candles.push(makeCandle(dt, 101.5, 102.0, 100.8, 101.6));
      } else if (i === 29) {
        // Última vela varre o pivô 100.0 com pavio inferior forte e fecha acima
        candles.push(makeCandle(dt, 100.6, 100.8, 99.1, 100.5));
      } else {
        candles.push(makeCandle(dt, 101.5, 102.2, 101.0, 101.8));
      }
    }

    const edge = analyzeInstitutionalEdge(candles, 1.0);
    expect(edge.liquiditySweep.type).toBe("BULLISH_SWEEP");
    expect(edge.liquiditySweep.sweptLevel).toBe(100.0);
  });
});
