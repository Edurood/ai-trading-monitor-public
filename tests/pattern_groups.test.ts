import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const mockRunLiveMarketScreener = vi.fn();

vi.mock("@/lib/analysis/screenerService", () => ({
  runLiveMarketScreener: (...args: unknown[]) => mockRunLiveMarketScreener(...args),
}));

vi.mock("@/lib/persistence/analysisRepository", () => ({
  listAnalysisHistory: vi.fn().mockResolvedValue([]),
  createAnalysisRecord: vi.fn().mockResolvedValue({ id: "rec-1" }),
  auditAndSettleAnalyses: vi.fn().mockResolvedValue({ settledCount: 0 }),
}));

import { analyzeMarketSnapshot, type Candle } from "@/components/AnalysisPipeline";
import { analyzeSignal } from "@/components/SignalEngine";
import { analyzeSupportResistance } from "@/components/SupportResistance";
import { analyzeChartPatterns } from "@/lib/analysis/chartPatterns";
import { calculateDonForexZones } from "@/lib/analysis/donForexZones";
import { evaluateEconomicEventRisk } from "@/lib/analysis/economicCalendar";
import { calculateFibonacci } from "@/lib/analysis/fibonacci";
import {
  addCustomPatternGroupToConfig,
  DEFAULT_PATTERN_GROUPS_CONFIG,
  resolveRegimeAutoPatternGroups,
  evaluateSimultaneousPatternGroups,
  normalizePatternGroupsConfig,
  removeCustomPatternGroupFromConfig,
  togglePatternGroupInConfig,
  type PatternEvaluationInput,
} from "@/lib/analysis/patternGroups";
import {
  normalizeTimeframeFilterConfig,
  toggleTimeframeInConfig,
} from "@/lib/analysis/timeframeFilter";
import { evaluateCronSignalQuality } from "@/lib/analysis/cronQualityGate";
import {
  clearCloudBankrollMemory,
  hasCloudBankrollHistory,
  loadCloudBankrollState,
  loadCloudPatternGroups,
  loadCloudTimeframeFilter,
  saveCloudBankrollState,
  saveCloudPatternGroups,
  saveCloudTimeframeFilter,
  type CloudBankrollPayload,
} from "@/lib/persistence/bankrollCloudRepository";
import { GET } from "@/app/api/cron/signals/route";
import { buildActiveJudgePrompt } from "@/lib/ai/activeJudge";

function makeBaseMock(overrides?: Partial<{
  signal: "CALL" | "PUT" | "AGUARDAR";
  rsi: number;
  bbSignal: "LOWER_BAND_REJECTION" | "UPPER_BAND_REJECTION" | "NEUTRAL";
  sweepType: "BULLISH_SWEEP" | "BEARISH_SWEEP" | "NONE";
  chop: number;
  adx: number;
  callZoneHits: string[];
  triggerQuality: "STRONG_REJECTION_CALL" | "STRONG_REJECTION_PUT" | "NEUTRAL";
  macdAccelerating: boolean;
}>): PatternEvaluationInput {
  const opts = {
    signal: "AGUARDAR" as const,
    rsi: 50,
    bbSignal: "NEUTRAL" as const,
    sweepType: "NONE" as const,
    chop: 40,
    adx: 24,
    callZoneHits: [] as string[],
    triggerQuality: "NEUTRAL" as const,
    macdAccelerating: false,
    ...overrides,
  };

  const candles: Candle[] = Array.from({ length: 120 }, (_, i) => ({
    datetime: new Date(Date.UTC(2026, 11, 10) + i * 300_000)
      .toISOString()
      .replace("T", " ")
      .slice(0, 19),
    open: "100",
    high: "101",
    low: "99",
    close: "100.2",
    volume: 150,
  }));

  const snap = analyzeMarketSnapshot(candles, undefined, "M5", {
    candlesAlreadyClosed: true,
    lightweight: true,
    asset: "EUR/USD",
  });

  snap.signal = {
    ...snap.signal,
    signal: opts.signal,
    score: opts.signal === "AGUARDAR" ? 40 : 81,
    confidence: opts.signal === "AGUARDAR" ? 40 : 72,
    reasons: opts.signal === "AGUARDAR" ? [] : ["Confluência Sniper"],
  };
  snap.marketRegime = {
    ...snap.marketRegime,
    choppinessIndex: opts.chop,
    adx: opts.adx,
    emaAlignment: "MIXED",
    atr: 0.5,
  };
  snap.volatility = {
    ...snap.volatility,
    atr: 0.5,
  };
  snap.momentum = {
    ...snap.momentum,
    rsi: opts.rsi,
    divergence: "NONE",
    macdAccelerating: opts.macdAccelerating,
    isOverextendedUp: false,
    isOverextendedDown: false,
    triggerCandle: {
      ...snap.momentum.triggerCandle,
      lowerWickRatio: opts.triggerQuality === "STRONG_REJECTION_CALL" ? 0.48 : 0.35,
      upperWickRatio: opts.triggerQuality === "STRONG_REJECTION_PUT" ? 0.48 : 0.35,
      isClimaxBar: false,
      hasHeavyUpperRejection: false,
      hasHeavyLowerRejection: false,
    },
  };
  snap.institutionalEdge = {
    ...snap.institutionalEdge,
    bollinger: {
      ...snap.institutionalEdge.bollinger,
      upper: 102,
      middle: 100,
      lower: 98,
      percentB: opts.bbSignal === "LOWER_BAND_REJECTION" ? 0.08 : 0.5,
      bandwidthPct: 4,
      isSqueeze: false,
      signal: opts.bbSignal,
    },
    liquiditySweep: {
      type: opts.sweepType,
      sweptLevel: opts.sweepType === "NONE" ? null : 99.1,
      description: opts.sweepType === "NONE" ? null : "Liquidity Sweep de Fundo",
    },
  };
  snap.institutionalZones = {
    ...snap.institutionalZones,
    callZoneHits: opts.callZoneHits,
    callClusterStrength: opts.callZoneHits.length,
    callWallObstacle: null,
    putWallObstacle: null,
    triggerCandleQuality: opts.triggerQuality,
    levels: {
      ...snap.institutionalZones.levels,
      poc: 100.1,
      fiboGoldenMin: 99.9,
      fiboGoldenMax: 100.3,
    },
  };

  return snap;
}

describe("patternGroups — Grupos de Indicadores Simultâneos", () => {
  beforeEach(() => {
    clearCloudBankrollMemory();
  });

  afterEach(() => {
    clearCloudBankrollMemory();
  });

  it("normaliza e alterna grupos sem deixar lista vazia", () => {
    expect(DEFAULT_PATTERN_GROUPS_CONFIG.enabledGroups).toEqual([
      "CONFLUENCE_SNIPER",
      "RSI_BOLLINGER",
      "INSTITUTIONAL_DEFENSE",
    ]);

    const norm = normalizePatternGroupsConfig({ enabledGroups: ["FIBO_POC", "RSI_BOLLINGER"] });
    expect(norm.enabledGroups).toEqual(["FIBO_POC", "RSI_BOLLINGER"]);

    const toggled = togglePatternGroupInConfig(norm, "FIBO_POC");
    expect(toggled.enabledGroups).toEqual(["RSI_BOLLINGER"]);

    const cannotEmpty = togglePatternGroupInConfig(toggled, "RSI_BOLLINGER");
    expect(cannotEmpty.enabledGroups).toEqual(["RSI_BOLLINGER"]);
  });

  it("dispara RSI + Bollinger e SMC Sweep simultaneamente quando ambos confirmam CALL", () => {
    const mockSnap = makeBaseMock({
      signal: "AGUARDAR",
      rsi: 29.4,
      bbSignal: "LOWER_BAND_REJECTION",
      sweepType: "BULLISH_SWEEP",
      triggerQuality: "STRONG_REJECTION_CALL",
      chop: 41,
      adx: 20,
    });

    const evalRes = evaluateSimultaneousPatternGroups(
      mockSnap,
      ["CONFLUENCE_SNIPER", "RSI_BOLLINGER", "SMC_STRUCTURE"],
      "EUR/USD"
    );

    expect(evalRes.bestMatch?.signal).toBe("CALL");
    expect(evalRes.matches.map((m) => m.groupId)).toEqual([
      "RSI_BOLLINGER",
      "SMC_STRUCTURE",
    ]);
    expect(evalRes.combinedLabel).toContain("RSI+BB");
    expect(evalRes.combinedLabel).toContain("SMC Sweep");
    expect(evalRes.bestMatch?.patternLabel).toContain("Multi-Confluência (2 grupos)");

    const singleRsi = evaluateSimultaneousPatternGroups(mockSnap, ["RSI_BOLLINGER"], "EUR/USD");
    expect(evalRes.bestMatch!.score).toBeGreaterThan(singleRsi.bestMatch!.score);
    expect(evalRes.bestMatch!.confidence).toBeGreaterThan(singleRsi.bestMatch!.confidence);

    // Contradição zero: se CONFLUENCE_SNIPER apontar PUT enquanto RSI_BOLLINGER aponta CALL, anula o sinal
    const conflictSnap = makeBaseMock({
      signal: "PUT",
      rsi: 29.4,
      bbSignal: "LOWER_BAND_REJECTION",
      triggerQuality: "STRONG_REJECTION_CALL",
      chop: 41,
      adx: 20,
    });
    const conflictRes = evaluateSimultaneousPatternGroups(
      conflictSnap,
      ["CONFLUENCE_SNIPER", "RSI_BOLLINGER"],
      "EUR/USD"
    );
    expect(conflictRes.bestMatch).toBeNull();
    expect(conflictRes.matches).toEqual([]);
  });

  it("bloqueia RSI + Bollinger quando RSI não atingiu nível extremo calibrado (<=32 / >=68)", () => {
    const looseRsi = makeBaseMock({
      rsi: 36,
      bbSignal: "LOWER_BAND_REJECTION",
      triggerQuality: "STRONG_REJECTION_CALL",
    });

    const res = evaluateSimultaneousPatternGroups(looseRsi, ["RSI_BOLLINGER"], "BTC/USDT");
    expect(res.bestMatch).toBeNull();
  });

  it("avalia Fibo + POC somente com rejeição forte, RSI favorável e sem aceleração contrária", () => {
    const fiboPocSnap = makeBaseMock({
      rsi: 38,
      callZoneHits: ["Fibonacci Golden Pocket (50%–61.8%)", "Volume POC (Defesa Compradora)"],
      triggerQuality: "STRONG_REJECTION_CALL",
      macdAccelerating: false,
      chop: 42,
    });

    const hit = evaluateSimultaneousPatternGroups(fiboPocSnap, ["FIBO_POC"], "EUR/USD");
    expect(hit.bestMatch?.groupId).toBe("FIBO_POC");
    expect(hit.bestMatch?.signal).toBe("CALL");

    const acceleratingSnap = makeBaseMock({
      rsi: 38,
      callZoneHits: ["Fibonacci Golden Pocket (50%–61.8%)", "Volume POC (Defesa Compradora)"],
      triggerQuality: "STRONG_REJECTION_CALL",
      macdAccelerating: true,
    });
    const blocked = evaluateSimultaneousPatternGroups(acceleratingSnap, ["FIBO_POC"], "EUR/USD");
    expect(blocked.bestMatch).toBeNull();
  });

  it("mantém regras do cronQualityGate para RSI_BOLLINGER e SMC_STRUCTURE sem exigir tendência forte", () => {
    expect(
      evaluateCronSignalQuality({
        asset: "BTC/USDT",
        timeframe: "M5",
        confidence: 74,
        regimeLabel: "Tendência Moderada de Baixa",
        adxValue: 19,
        chopValue: 42,
        patternGroupId: "RSI_BOLLINGER",
      }).allowed
    ).toBe(true);

    expect(
      evaluateCronSignalQuality({
        asset: "BTC/USDT",
        timeframe: "M1",
        confidence: 85,
        regimeLabel: "Tendência Moderada",
        adxValue: 20,
        chopValue: 38,
        patternGroupId: "RSI_BOLLINGER",
      }).reason
    ).toBe("cripto_m1_bloqueado_ruido");

    expect(
      evaluateCronSignalQuality({
        asset: "EUR/USD",
        timeframe: "M5",
        confidence: 82,
        regimeLabel: "Consolidação",
        adxValue: 16,
        chopValue: 53,
        patternGroupId: "SMC_STRUCTURE",
      }).reason
    ).toBe("chop_elevado_mercado_sujo");
  });

  it("persiste grupos de padrões em memória quando Supabase não está configurado", async () => {
    const saved = await saveCloudPatternGroups({
      enabledGroups: ["RSI_BOLLINGER", "FIBO_POC"],
    });
    expect(saved.config.enabledGroups).toEqual(["RSI_BOLLINGER", "FIBO_POC"]);

    const loaded = await loadCloudPatternGroups();
    expect(loaded.config?.enabledGroups).toEqual(["RSI_BOLLINGER", "FIBO_POC"]);
    expect(loaded.isSupabaseActive).toBe(false);
  });

  it("cria, avalia e remove grupos personalizados combinando múltiplos indicadores escolhidos", () => {
    const cfg = addCustomPatternGroupToConfig(DEFAULT_PATTERN_GROUPS_CONFIG, {
      name: "BB+RSI+DonForex",
      indicators: ["BOLLINGER_REJECTION", "RSI_EXTREME", "DONFOREX_ZONES"],
    });
    expect(cfg.customGroups).toHaveLength(1);
    const created = cfg.customGroups![0];
    expect(created.enabled).toBe(true);

    const snap = makeBaseMock({
      rsi: 28.5,
      bbSignal: "LOWER_BAND_REJECTION",
      callZoneHits: ["DonForex Suporte (W:3)"],
      triggerQuality: "STRONG_REJECTION_CALL",
      chop: 40,
    });

    const evalRes = evaluateSimultaneousPatternGroups(
      snap,
      [],
      "EUR/USD",
      cfg.customGroups
    );
    expect(evalRes.bestMatch?.groupId).toBe(created.id);
    expect(evalRes.bestMatch?.signal).toBe("CALL");
    expect(evalRes.combinedLabel).toContain("BB+RSI+DonForex");

    const removed = removeCustomPatternGroupFromConfig(cfg, created.id);
    expect(removed.customGroups).toHaveLength(0);
  });

  it("normaliza, alterna e persiste filtro de timeframes (M1, M2, M5, M15)", async () => {
    const tfCfg = normalizeTimeframeFilterConfig({ enabledTimeframes: ["M5"] });
    expect(tfCfg.enabledTimeframes).toEqual(["M5"]);

    const cannotEmpty = toggleTimeframeInConfig(tfCfg, "M5");
    expect(cannotEmpty.enabledTimeframes).toEqual(["M5"]);

    const addedM2 = toggleTimeframeInConfig(tfCfg, "M2");
    expect(addedM2.enabledTimeframes).toEqual(["M2", "M5"]);

    await saveCloudTimeframeFilter({ enabledTimeframes: ["M2", "M5"] });
    const loadedTf = await loadCloudTimeframeFilter();
    expect(loadedTf.config?.enabledTimeframes).toEqual(["M2", "M5"]);
  });
});

describe("API /api/cron/signals com patternGroups", () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    clearCloudBankrollMemory();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    mockRunLiveMarketScreener.mockResolvedValue({
      timeframe: "M5",
      scannedAt: "2026-12-17T04:00:00.000Z",
      totalRequested: 3,
      realAssetsCount: 3,
      isRealMarketData: true,
      fromCache: false,
      topPick: null,
      results: [],
    });
  });

  afterEach(() => {
    process.env = { ...origEnv };
    clearCloudBankrollMemory();
  });

  it("encaminha ?groups= para runLiveMarketScreener e retorna patternGroups no payload", async () => {
    process.env.CRON_SECRET = "groups-secret";
    process.env.CRON_TIMEFRAMES = "M5";

    const req = new NextRequest(
      "http://localhost:3000/api/cron/signals?dryRun=1&groups=RSI_BOLLINGER,SMC_STRUCTURE",
      { headers: { Authorization: "Bearer groups-secret" } }
    );
    const res = await GET(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.patternGroups).toEqual(["RSI_BOLLINGER", "SMC_STRUCTURE"]);
    expect(mockRunLiveMarketScreener).toHaveBeenCalledWith(
      expect.objectContaining({
        patternGroups: ["RSI_BOLLINGER", "SMC_STRUCTURE"],
      })
    );
  });
});

describe("Arquitetura de 3 Camadas, 4 Pilares e Novos Combos Sinérgicos", () => {
  it("calcula EMA 200, OBV, Pivot Points, Fibonacci isValidSwing e Dossiê de 4 Pilares em série real", () => {
    const candles: Candle[] = Array.from({ length: 230 }, (_, i) => {
      const wave = Math.sin(i * 0.25) * 0.45;
      const baseClose = 100 + i * 0.14 + wave;
      const open = baseClose - 0.12;
      return {
        datetime: new Date(Date.UTC(2026, 11, 10) + i * 300_000)
          .toISOString()
          .replace("T", " ")
          .slice(0, 19),
        open: open.toFixed(4),
        high: (Math.max(open, baseClose) + 0.28).toFixed(4),
        low: (Math.min(open, baseClose) - 0.3).toFixed(4),
        close: baseClose.toFixed(4),
        volume: 150 + (i % 7) * 20,
      };
    });

    const snap = analyzeMarketSnapshot(candles, undefined, "M5", {
      candlesAlreadyClosed: true,
      lightweight: true,
      asset: "BTC/USDT",
    });

    expect(snap.marketRegime.ema200).not.toBeNull();
    expect(snap.marketRegime.ema200Trend).toBe("ABOVE");
    expect(snap.momentum.obv).not.toBeNull();
    expect(snap.institutionalEdge.pivotPoints.pivot).not.toBeNull();
    expect(typeof calculateFibonacci(candles).isValidSwing).toBe("boolean");
    expect(snap.signal.fourPillars).toBeDefined();
    expect(snap.signal.fourPillars?.total).toBeGreaterThanOrEqual(0);
    expect(snap.signal.fourPillars?.total).toBeLessThanOrEqual(4.5);
    expect(snap.signal.fourPillars?.summary).toContain("Placar");
  });

  it("aplica Camada 2 por ADX: silencia Bollinger em TREND (ADX>=25) e silencia SuperTrend em RANGE (ADX<20)", () => {
    const base = makeBaseMock({
      signal: "AGUARDAR",
      rsi: 54,
      bbSignal: "LOWER_BAND_REJECTION",
      callZoneHits: ["Fibonacci Golden Pocket (50%–61.8%)", "Volume POC (Defesa)"],
      chop: 38,
      adx: 28,
    });

    const trendSig = analyzeSignal({
      trendDirection: "ALTA",
      trendStrength: 75,
      pullbackDirection: "COMPRA",
      pullbackStrength: 60,
      candlePatterns: [],
      confluenceDirection: "COMPRA",
      confluenceScore: 70,
      confluenceFactors: 3,
      marketStructureDirection: "ALTA",
      marketStructureBOS: "ALTA",
      marketStructureReversal: false,
      marketStructurePoints: [{ type: "HH" }, { type: "HL" }],
      marketRegime: {
        ...base.marketRegime,
        adx: 28,
        contextMode: "TREND",
        emaAlignment: "BULLISH",
        ema200Trend: "ABOVE",
        trendDirection: "ALTA",
      },
      momentum: {
        ...base.momentum,
        rsi: 55,
        rsi50Pullback: "BULLISH_RESUME",
        macdMomentum: "BULLISH",
        obvTrend: "ACCUMULATING",
        priceVsVwap: "ABOVE",
        relativeVolume: 1.4,
      },
      supertrend: { ...base.supertrend, currentDirection: "UP" },
      institutionalEdge: base.institutionalEdge,
      institutionalZones: base.institutionalZones,
      headroom: { supportAtr: 0.2, resistanceAtr: 3.0, currentPrice: 100.1, atr: 0.5 },
      observationIndex: 50,
      timeframe: "M5",
      asset: "EUR/USD",
    });

    expect(trendSig.fourPillars?.contextMode).toBe("TREND");
    expect(trendSig.fourPillars?.silencedIndicators.some((s) => s.includes("Bollinger"))).toBe(true);
    expect(trendSig.fourPillars?.location).toBe(1.5);
    expect(trendSig.fourPillars?.total).toBe(4.5);

    const rangeSig = analyzeSignal({
      trendDirection: "ALTA",
      trendStrength: 55,
      pullbackDirection: "COMPRA",
      pullbackStrength: 40,
      candlePatterns: [],
      confluenceDirection: "COMPRA",
      confluenceScore: 55,
      confluenceFactors: 2,
      marketStructureDirection: "ALTA",
      marketStructureBOS: "NENHUM",
      marketStructureReversal: false,
      marketStructurePoints: [],
      marketRegime: {
        ...base.marketRegime,
        adx: 16,
        contextMode: "RANGE",
        emaAlignment: "MIXED",
      },
      momentum: {
        ...base.momentum,
        rsi: 29,
        rsi50Pullback: "NONE",
      },
      supertrend: { ...base.supertrend, currentDirection: "UP" },
      institutionalEdge: {
        ...base.institutionalEdge,
        bollinger: {
          ...base.institutionalEdge.bollinger,
          isHorizontalBands: true,
          signal: "LOWER_BAND_REJECTION",
        },
        pivotPoints: {
          pivot: 100.2,
          r1: 101,
          r2: 102,
          s1: 99.8,
          s2: 99.0,
          callDefense: true,
          putDefense: false,
        },
      },
      institutionalZones: base.institutionalZones,
      headroom: { supportAtr: 0.2, resistanceAtr: 2.5, currentPrice: 99.85, atr: 0.5 },
      observationIndex: 50,
      timeframe: "M5",
      asset: "EUR/USD",
    });

    expect(rangeSig.fourPillars?.contextMode).toBe("RANGE");
    expect(rangeSig.fourPillars?.silencedIndicators.some((s) => s.includes("SuperTrend"))).toBe(true);
    expect(rangeSig.scoringContributions?.some((c) => c.factor === "bollingerBands")).toBe(true);
    expect(rangeSig.scoringContributions?.some((c) => c.factor === "pivotPoints")).toBe(true);
  });

  it("avalia combos TREND_PULLBACK_PRO, INSTITUTIONAL_DEFENSE, SQUEEZE_BREAKOUT e novos indicadores no construtor", () => {
    const trendPullbackSnap = makeBaseMock({
      rsi: 54,
      callZoneHits: ["Fibonacci Golden Pocket (50%–61.8%)"],
      chop: 38,
      adx: 26,
    });
    trendPullbackSnap.trend = { ...trendPullbackSnap.trend, direction: "ALTA" };
    trendPullbackSnap.marketRegime = {
      ...trendPullbackSnap.marketRegime,
      emaAlignment: "BULLISH",
      ema200Trend: "ABOVE",
    };
    trendPullbackSnap.momentum = {
      ...trendPullbackSnap.momentum,
      rsi50Pullback: "BULLISH_RESUME",
      triggerCandle: {
        ...trendPullbackSnap.momentum.triggerCandle,
        upperWickRatio: 0.12,
      },
    };
    const resTrend = evaluateSimultaneousPatternGroups(
      trendPullbackSnap,
      ["TREND_PULLBACK_PRO"],
      "EUR/USD"
    );
    expect(resTrend.bestMatch?.groupId).toBe("TREND_PULLBACK_PRO");
    expect(resTrend.bestMatch?.signal).toBe("CALL");

    const instDefSnap = makeBaseMock({
      rsi: 34,
      callZoneHits: ["Volume POC (Defesa)"],
      triggerQuality: "STRONG_REJECTION_CALL",
      chop: 40,
    });
    instDefSnap.marketRegime = {
      ...instDefSnap.marketRegime,
      efficiencyRatio: 0.35,
      adx: 24,
    };
    instDefSnap.momentum = {
      ...instDefSnap.momentum,
      macdDivergence: "REGULAR_BULLISH",
      vwapTouchRejection: "NONE",
    };
    instDefSnap.institutionalZones = {
      ...instDefSnap.institutionalZones,
      putZoneHits: [],
    };
    instDefSnap.institutionalEdge = {
      ...instDefSnap.institutionalEdge,
      pivotPoints: {
        ...instDefSnap.institutionalEdge.pivotPoints,
        callDefense: false,
        putDefense: false,
      },
    };
    const resInst = evaluateSimultaneousPatternGroups(
      instDefSnap,
      ["INSTITUTIONAL_DEFENSE"],
      "BTC/USDT"
    );
    expect(resInst.bestMatch?.groupId).toBe("INSTITUTIONAL_DEFENSE");
    expect(resInst.bestMatch?.signal).toBe("CALL");
    expect(
      evaluateCronSignalQuality({
        asset: "BTC/USDT",
        timeframe: "M5",
        confidence: 74,
        regimeLabel: "Consolidação",
        adxValue: 18,
        chopValue: 41,
        patternGroupId: "INSTITUTIONAL_DEFENSE",
      }).allowed
    ).toBe(true);

    const squeezeSnap = makeBaseMock({ rsi: 58, chop: 40, adx: 24 });
    squeezeSnap.trend = { ...squeezeSnap.trend, direction: "ALTA" };
    squeezeSnap.marketRegime = { ...squeezeSnap.marketRegime, emaAlignment: "BULLISH" };
    squeezeSnap.momentum = {
      ...squeezeSnap.momentum,
      obvTrend: "ACCUMULATING",
      vwapTouchRejection: "BULLISH_REJECTION",
      rsi50Pullback: "BULLISH_RESUME",
    };
    squeezeSnap.institutionalEdge = {
      ...squeezeSnap.institutionalEdge,
      bollinger: {
        ...squeezeSnap.institutionalEdge.bollinger,
        squeezeBreakout: "BULLISH_BREAKOUT",
      },
      pivotPoints: {
        pivot: 100.1,
        r1: 101,
        r2: 102,
        s1: 99.5,
        s2: 99,
        callDefense: true,
        putDefense: false,
      },
    };
    const resSqueeze = evaluateSimultaneousPatternGroups(
      squeezeSnap,
      ["SQUEEZE_BREAKOUT"],
      "EUR/USD"
    );
    expect(resSqueeze.bestMatch?.groupId).toBe("SQUEEZE_BREAKOUT");
    expect(resSqueeze.bestMatch?.signal).toBe("CALL");

    const customCfg = addCustomPatternGroupToConfig(DEFAULT_PATTERN_GROUPS_CONFIG, {
      name: "Macro VWAP OBV",
      indicators: ["EMA_200", "VWAP_REJECTION", "OBV_FLOW", "PIVOT_POINTS"],
      minMatch: 3,
    });
    const customEval = evaluateSimultaneousPatternGroups(
      {
        ...squeezeSnap,
        marketRegime: { ...squeezeSnap.marketRegime, ema200Trend: "ABOVE" },
      },
      [],
      "EUR/USD",
      customCfg.customGroups
    );
    expect(customEval.bestMatch?.signal).toBe("CALL");
    expect(customEval.bestMatch?.reasons.length).toBe(4);
  });

  it("injeta o Dossiê dos 6 Blocos completo (Ambiente, Correlação, Zona/Toques, 4 Pilares, Assimetria, Memória) no prompt da IA Juíza", () => {
    const prompt = buildActiveJudgePrompt({
      asset: "BTC/USDT",
      timeframe: "M5",
      direction: "CALL",
      stage: "CONFIRMED",
      candleTime: "2026-12-17 01:00:00",
      price: 92500,
      decimals: 2,
      score: 84,
      confidence: 76,
      realMacroTimeframe: "M15",
      realMacroTrend: "ALTA",
      realMacroAligned: true,
      pillarsSummary: "Modo TREND (ADX 28.0) · Placar 3.5/4.5 [Dir 1/1 | Loc 1.5/1.5 | Mom 1/1 | Fluxo 0/1]",
      regimeSummary: "Tendência Forte de Alta",
      sessionLiquiditySummary: "Liquidez Alta (Overlap Londres / Nova York)",
      correlationSummary: "Ativo líder Cripto (ALTA)",
      headroomSummary: "Espaço Livre -> Resistência: +2.40×ATR | Suporte: -0.45×ATR",
      zoneHealthSummary: "Suporte DonForex testado (2 toques)",
      topConfluences: ["Fibo 61.8% + POC", "RSI retomando 50"],
    });

    expect(prompt).toContain("[1. AMBIENTE");
    expect(prompt).toContain("[2. CORRELAÇÃO EXTERNA");
    expect(prompt).toContain("[3. ESTRUTURA & ZONA");
    expect(prompt).toContain("[4. CONFLUÊNCIA TÉCNICA");
    expect(prompt).toContain("[5. ASSIMETRIA");
    expect(prompt).toContain("[6. GATILHO FECHADO & MEMÓRIA REAL]");
    expect(prompt).toContain("Dossiê 4 Pilares");
    expect(prompt).toContain("Modo TREND (ADX 28.0)");
    expect(prompt).toContain("Placar 3.5/4.5");
    expect(prompt).toContain("Tendência Forte de Alta");
    expect(prompt).toContain("Espaço Livre -> Resistência: +2.40×ATR");
  });

  it("detecta exaustão por múltiplos toques recentes, Topo Duplo, OCO e liquidez por sessão", async () => {
    // 1. Série oscilando com 4 retestes recentes no topo 102.0 (>= 3 em <= 45 barras -> exaustão)
    const prices = [
      100, 100.5, 101.2, 102.0, 101.0, 100.2, 99.8, 100.4, 101.1, 101.98,
      101.1, 100.3, 99.9, 100.6, 101.4, 102.02, 101.2, 100.4, 100.0, 100.8,
      101.5, 102.0, 101.1, 100.5, 100.1, 100.7, 101.6, 102.01, 101.4, 100.9,
      101.2, 101.6, 102.0, 101.5, 101.2, 101.8, 102.0, 101.7,
    ];
    // Pad with 16 early bars so window > 50 and pivotWindow=5 works cleanly
    const padded = [...Array(16).fill(100.5), ...prices];
    const touchCandles: Candle[] = padded.map((c, idx) => ({
      datetime: new Date(Date.UTC(2026, 11, 17, 10, 0) + idx * 300_000)
        .toISOString()
        .replace("T", " ")
        .slice(0, 19),
      open: (c - 0.1).toFixed(2),
      high: (c + 0.15).toFixed(2),
      low: (c - 0.2).toFixed(2),
      close: c.toFixed(2),
      volume: 100,
    }));

    const sr = analyzeSupportResistance(touchCandles);
    expect(sr.resistance?.isExhausted).toBe(true);
    expect(sr.resistance?.recentTouches).toBeGreaterThanOrEqual(3);

    const df = calculateDonForexZones(touchCandles);
    expect(df.zones.some((z) => z.isExhausted)).toBe(true);

    // 2. Topo Duplo (highs nos índices 8 e 16 em ~104.0, neckline em 100.0, rompe em 21)
    const dtCloses = [
      99, 99.5, 100, 101, 102, 102.8, 103.5, 103.8, 104.0, 103.0,
      101.5, 100.2, 100.0, 100.8, 102.2, 103.3, 103.95, 102.5, 101.0, 100.2,
      99.4,
    ];
    const dtCandles: Candle[] = dtCloses.map((c, i) => ({
      datetime: new Date(Date.UTC(2026, 11, 17, 12, 0) + i * 300_000)
        .toISOString()
        .replace("T", " ")
        .slice(0, 19),
      open: c.toFixed(2),
      high: (c + 0.2).toFixed(2),
      low: (c - 0.2).toFixed(2),
      close: c.toFixed(2),
      volume: 100,
    }));
    const dtRes = analyzeChartPatterns(dtCandles);
    expect(dtRes.doublePattern?.type).toBe("TOPO_DUPLO");
    expect(dtRes.doublePattern?.isNecklineBroken).toBe(true);

    // 3. OCO (ombro esquerdo 102.5, cabeça 105.0, ombro direito 102.6, neckline 100, rompe < 100)
    const ocoCloses = [
      99, 99.5, 100, 101, 102.0, 102.5, 101.5, 100.5, 100.0, 101.0,
      102.5, 104.0, 105.0, 103.5, 101.8, 100.2, 100.1, 101.2, 102.2, 102.6,
      101.4, 100.3, 99.2,
    ];
    const ocoCandles: Candle[] = ocoCloses.map((c, i) => ({
      datetime: new Date(Date.UTC(2026, 11, 17, 13, 0) + i * 300_000)
        .toISOString()
        .replace("T", " ")
        .slice(0, 19),
      open: c.toFixed(2),
      high: (c + 0.2).toFixed(2),
      low: (c - 0.2).toFixed(2),
      close: c.toFixed(2),
      volume: 100,
    }));
    const ocoRes = analyzeChartPatterns(ocoCandles);
    expect(ocoRes.headAndShoulders?.type).toBe("OCO");
    expect(ocoRes.headAndShoulders?.direction).toBe("VENDA");

    // 4. Sessão & Liquidez (Overlap 13:00 UTC -> HIGH vs Domingo BTC -> LOW)
    const overlap = evaluateEconomicEventRisk("EUR/USD", new Date("2026-12-17T13:10:00Z"));
    expect(overlap.liquidityTier).toBe("HIGH");

    const sundayCrypto = evaluateEconomicEventRisk("BTC/USDT", new Date("2026-12-20T15:00:00Z"));
    expect(sundayCrypto.liquidityTier).toBe("LOW");

    // 5. Camada 2 no RSI_BOLLINGER: bloqueia reversão em banda quando ADX >= 25 / TREND
    const trendRsiBb = makeBaseMock({
      rsi: 28,
      bbSignal: "LOWER_BAND_REJECTION",
      triggerQuality: "STRONG_REJECTION_CALL",
      chop: 38,
      adx: 29.4,
    });
    trendRsiBb.marketRegime = {
      ...trendRsiBb.marketRegime,
      contextMode: "TREND",
      efficiencyRatio: 0.61,
    };
    expect(
      evaluateSimultaneousPatternGroups(trendRsiBb, ["RSI_BOLLINGER"], "EUR/JPY").bestMatch
    ).toBeNull();

    // 6. Blindagem Anti-Apagamento da Banca (hasCloudBankrollHistory)
    const emptyPayload = {
      version: 1,
      updatedAt: "2026-12-17T10:00:00.000Z",
      activeCurrency: "USD",
      settingsBRL: {} as CloudBankrollPayload["settingsBRL"],
      settingsUSD: {} as CloudBankrollPayload["settingsUSD"],
      gerenBRL: { dailyEntries: {}, monthlyBalance: [] } as unknown as CloudBankrollPayload["gerenBRL"],
      gerenUSD: { dailyEntries: {}, monthlyBalance: [] } as unknown as CloudBankrollPayload["gerenUSD"],
      tradesBRL: [],
      tradesUSD: [],
      stakeMode: "standard",
    } as CloudBankrollPayload;
    const populatedPayload: CloudBankrollPayload = {
      ...emptyPayload,
      gerenBRL: {
        dailyEntries: { 1: { finalBankroll: 1250 } },
        monthlyBalance: [],
      } as unknown as CloudBankrollPayload["gerenBRL"],
    };
    expect(hasCloudBankrollHistory(emptyPayload)).toBe(false);
    expect(hasCloudBankrollHistory(populatedPayload)).toBe(true);
    await saveCloudBankrollState(populatedPayload);
    const loadedBank = await loadCloudBankrollState();
    expect(hasCloudBankrollHistory(loadedBank.state)).toBe(true);
  });

  it("resolveRegimeAutoPatternGroups evita zonas mortas em todos os regimes (Tendência forte ADX>38, CHOP 48-55, Range, SMC e Squeeze)", () => {
    // 1. Crypto em tendência forte com ADX 52 e CHOP 50 (antes caía na zona morta!)
    const cryptoStrongTrend = makeBaseMock({
      adx: 52,
      chop: 50,
      rsi: 54,
      callZoneHits: ["Fibonacci Golden Pocket (50%–61.8%)"],
      triggerQuality: "STRONG_REJECTION_CALL",
    });
    cryptoStrongTrend.trend = { direction: "ALTA", strength: 80 };
    cryptoStrongTrend.marketRegime = {
      ...cryptoStrongTrend.marketRegime,
      emaAlignment: "BULLISH",
      ema200Trend: "ABOVE",
      efficiencyRatio: 0.25,
    };
    cryptoStrongTrend.momentum = {
      ...cryptoStrongTrend.momentum,
      rsi50Pullback: "BULLISH_RESUME",
      triggerCandle: {
        ...cryptoStrongTrend.momentum.triggerCandle,
        upperWickRatio: 0.1,
      },
    };
    const g1 = resolveRegimeAutoPatternGroups(cryptoStrongTrend, "BTC/USDT");
    expect(g1).toContain("TREND_PULLBACK_PRO");
    expect(g1).toContain("CONFLUENCE_SNIPER");
    const r1 = evaluateSimultaneousPatternGroups(cryptoStrongTrend, g1, "BTC/USDT");
    expect(r1.bestMatch?.signal).toBe("CALL");

    // 2. Range lateral Crypto com ADX 14 e CHOP 58 (antes RSI+Bollinger travava em CHOP >= 50!)
    const cryptoRange = makeBaseMock({
      adx: 14,
      chop: 58,
      rsi: 27,
      bbSignal: "LOWER_BAND_REJECTION",
      triggerQuality: "STRONG_REJECTION_CALL",
    });
    cryptoRange.trend = { direction: "LATERAL", strength: 20 };
    const g2 = resolveRegimeAutoPatternGroups(cryptoRange, "ETH/USDT");
    expect(g2).toContain("RSI_BOLLINGER");
    const r2 = evaluateSimultaneousPatternGroups(cryptoRange, g2, "ETH/USDT");
    expect(r2.bestMatch?.groupId).toBe("RSI_BOLLINGER");
    expect(r2.bestMatch?.signal).toBe("CALL");

    // 3. Defesa Institucional em Range (ADX 15, CHOP 52 — antes travava em ADX < 19 e CHOP >= 45!)
    const instRange = makeBaseMock({
      adx: 15,
      chop: 52,
      rsi: 38,
      callZoneHits: ["Volume POC Sessão (Defesa Compradora)"],
      triggerQuality: "STRONG_REJECTION_CALL",
    });
    instRange.trend = { direction: "LATERAL", strength: 25 };
    instRange.marketRegime = {
      ...instRange.marketRegime,
      efficiencyRatio: 0.25,
    };
    instRange.momentum = {
      ...instRange.momentum,
      divergence: "REGULAR_BULLISH",
      triggerCandle: {
        ...instRange.momentum.triggerCandle,
        rangeToAtr: 0.7,
        bodyRatio: 0.4,
      },
    };
    instRange.institutionalZones = {
      ...instRange.institutionalZones,
      putZoneHits: [],
    };
    instRange.institutionalEdge = {
      ...instRange.institutionalEdge,
      pivotPoints: {
        ...instRange.institutionalEdge.pivotPoints,
        putDefense: false,
      },
    };
    const g3 = resolveRegimeAutoPatternGroups(instRange, "BTC/USDT");
    expect(g3).toContain("INSTITUTIONAL_DEFENSE");
    const r3 = evaluateSimultaneousPatternGroups(instRange, g3, "BTC/USDT");
    expect(r3.bestMatch?.signal).toBe("CALL");

    // 4. Liquidity Sweep SMC em Range (ADX 15, CHOP 52 — antes travava em ADX < 18 e CHOP >= 46!)
    const smcRange = makeBaseMock({
      adx: 15,
      chop: 52,
      rsi: 35,
      callZoneHits: ["DonForex Suporte (W:4)"],
      triggerQuality: "STRONG_REJECTION_CALL",
    });
    smcRange.trend = { direction: "LATERAL", strength: 20 };
    smcRange.institutionalEdge = {
      ...smcRange.institutionalEdge,
      liquiditySweep: { type: "BULLISH_SWEEP", label: "Sweep Fundo", strength: 85 } as unknown as typeof smcRange.institutionalEdge.liquiditySweep,
    };
    const g4 = resolveRegimeAutoPatternGroups(smcRange, "SOL/USDT");
    expect(g4).toContain("SMC_STRUCTURE");
    const r4 = evaluateSimultaneousPatternGroups(smcRange, g4, "SOL/USDT");
    expect(r4.bestMatch?.signal).toBe("CALL");

    // 5. Squeeze Breakout com Volume
    const squeezeSnap = makeBaseMock({
      adx: 21,
      chop: 49,
      rsi: 60,
      triggerQuality: "STRONG_REJECTION_CALL",
    });
    squeezeSnap.trend = { direction: "ALTA", strength: 75 };
    squeezeSnap.institutionalEdge = {
      ...squeezeSnap.institutionalEdge,
      bollinger: {
        ...squeezeSnap.institutionalEdge.bollinger,
        squeezeBreakout: "BULLISH_BREAKOUT",
      },
    };
    squeezeSnap.momentum = {
      ...squeezeSnap.momentum,
      obvTrend: "ACCUMULATING",
    };
    const g5 = resolveRegimeAutoPatternGroups(squeezeSnap, "BTC/USDT");
    expect(g5).toContain("SQUEEZE_BREAKOUT");
    const r5 = evaluateSimultaneousPatternGroups(squeezeSnap, g5, "BTC/USDT");
    expect(r5.bestMatch?.signal).toBe("CALL");
  });
});
