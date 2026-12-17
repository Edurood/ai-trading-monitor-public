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
import {
  addCustomPatternGroupToConfig,
  DEFAULT_PATTERN_GROUPS_CONFIG,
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
  loadCloudPatternGroups,
  loadCloudTimeframeFilter,
  saveCloudPatternGroups,
  saveCloudTimeframeFilter,
} from "@/lib/persistence/bankrollCloudRepository";
import { GET } from "@/app/api/cron/signals/route";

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
      "SMC_STRUCTURE",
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
