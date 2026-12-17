import type { analyzeMarketSnapshot } from "@/components/AnalysisPipeline";
import { isCryptoAsset } from "@/lib/analysis/cronQualityGate";

export type PatternEvaluationInput = ReturnType<typeof analyzeMarketSnapshot>;

export type BuiltinPatternGroupId =
  | "CONFLUENCE_SNIPER"
  | "FIBO_POC"
  | "RSI_BOLLINGER"
  | "SMC_STRUCTURE";

export type PatternGroupId = BuiltinPatternGroupId | (string & {});

export type SelectableIndicatorId =
  | "BOLLINGER_REJECTION"
  | "RSI_EXTREME"
  | "SMC_SWEEP"
  | "DONFOREX_ZONES"
  | "FIBO_GOLDEN"
  | "VOLUME_POC"
  | "SUPERTREND"
  | "TREND_ALIGNED"
  | "CANDLE_REJECTION"
  | "BOS_STRUCTURE";

export interface SelectableIndicatorMeta {
  id: SelectableIndicatorId;
  label: string;
  shortLabel: string;
  description: string;
}

export const SELECTABLE_INDICATORS: SelectableIndicatorMeta[] = [
  {
    id: "BOLLINGER_REJECTION",
    label: "Bandas de Bollinger (Rejeição)",
    shortLabel: "Bollinger",
    description: "Rejeição na banda inferior/superior (20, 2.0) com pavio de defesa",
  },
  {
    id: "RSI_EXTREME",
    label: "Wilder RSI(14) Extremo",
    shortLabel: "RSI ≤32/≥68",
    description: "RSI em sobrevenda (≤32), sobrecompra (≥68) ou divergência causal",
  },
  {
    id: "SMC_SWEEP",
    label: "Liquidity Sweep (Stop Hunt)",
    shortLabel: "Sweep",
    description: "Varredura de liquidez abaixo de fundo ou acima de topo com fechamento de volta",
  },
  {
    id: "DONFOREX_ZONES",
    label: "DonForex / Admiral Zonas",
    shortLabel: "DonForex/SR",
    description: "Regiões de suporte/resistência testadas (DonForex, LTA/LTB ou Admiral H1/H4/D1)",
  },
  {
    id: "FIBO_GOLDEN",
    label: "Fibonacci Golden Pocket",
    shortLabel: "Fibo 50–61.8%",
    description: "Preço tocando a zona áurea de retração (50% a 61.8%)",
  },
  {
    id: "VOLUME_POC",
    label: "Volume Profile (POC / VA)",
    shortLabel: "POC / VPVR",
    description: "Defesa compradora/vendedora no Point of Control (POC), VAH ou VAL",
  },
  {
    id: "SUPERTREND",
    label: "SuperTrend (10, 3.0)",
    shortLabel: "SuperTrend",
    description: "Direção do SuperTrend alinhada com a operação",
  },
  {
    id: "TREND_ALIGNED",
    label: "Tendência Principal",
    shortLabel: "Tendência",
    description: "Direção macro/local da tendência alinhada à entrada",
  },
  {
    id: "CANDLE_REJECTION",
    label: "Vela de Rejeição Forte",
    shortLabel: "Pavio Forte",
    description: "Candle gatilho com pavio de rejeição ≥ 42% ou corpo sólido sem exaustão",
  },
  {
    id: "BOS_STRUCTURE",
    label: "Break of Structure (BOS)",
    shortLabel: "BOS",
    description: "Rompimento de estrutura de mercado confirmado (HH/HL ou LH/LL)",
  },
];

export interface CustomPatternGroup {
  id: string;
  name: string;
  indicators: SelectableIndicatorId[];
  /** Quantos dos indicadores selecionados precisam concordar (omitted/0 = todos) */
  minMatch?: number;
  enabled: boolean;
}

export interface PatternGroupDefinition {
  id: BuiltinPatternGroupId;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
  indicatorsLabel: string;
  priority: number;
}

export interface PatternGroupsConfig {
  enabledGroups: BuiltinPatternGroupId[];
  customGroups?: CustomPatternGroup[];
  updatedAt?: string;
}

export interface PatternGroupMatch {
  groupId: PatternGroupId;
  label: string;
  shortLabel: string;
  badge: string;
  signal: "CALL" | "PUT";
  score: number;
  confidence: number;
  patternLabel: string;
  reasons: string[];
}

export interface SimultaneousPatternResult {
  enabledGroups: BuiltinPatternGroupId[];
  enabledCustomGroupIds: string[];
  matches: PatternGroupMatch[];
  bestMatch: PatternGroupMatch | null;
  combinedLabel: string | null;
}

export const PATTERN_GROUPS_STORAGE_KEY = "ai_trading_pattern_groups_v1";
export const PATTERN_GROUPS_EVENT = "trading:pattern-groups-changed";

export const PATTERN_GROUP_DEFINITIONS: PatternGroupDefinition[] = [
  {
    id: "CONFLUENCE_SNIPER",
    label: "Confluência Sniper (Padrão)",
    shortLabel: "Sniper",
    badge: "🎯 Sniper",
    description: "Motor principal multi-fatores (Tendência + Estrutura + S/R + Zonas + Candle)",
    indicatorsLabel: "Tendência • Estrutura • S/R • Zonas",
    priority: 100,
  },
  {
    id: "FIBO_POC",
    label: "Fibo + POC (Experimental)",
    shortLabel: "Fibo+POC",
    badge: "📐 Fibo+POC",
    description: "Golden Pocket (50%–61.8%) + POC/VA com rejeição forte e perda de aceleração (desligado por padrão; menor taxa em backtest M5)",
    indicatorsLabel: "Fibonacci 50–61.8% • POC • Exaustão",
    priority: 75,
  },
  {
    id: "RSI_BOLLINGER",
    label: "RSI + Bandas de Bollinger",
    shortLabel: "RSI+BB",
    badge: "📊 RSI+BB",
    description: "Rejeição real nas Bandas de Bollinger (20, 2.0) + RSI(14) extremo (≤32 / ≥68) ou divergência (68,2% WR em backtest M5)",
    indicatorsLabel: "Bollinger Rejeição • RSI ≤32/≥68",
    priority: 92,
  },
  {
    id: "SMC_STRUCTURE",
    label: "SMC / Liquidity Sweep",
    shortLabel: "SMC Sweep",
    badge: "🏛️ SMC Sweep",
    description: "Varredura de Liquidez (Stop Hunt) com pavio forte de defesa e CHOP limpo (60,0% WR em backtest M5)",
    indicatorsLabel: "Liquidity Sweep • Rejeição Forte",
    priority: 88,
  },
];

export const ALL_PATTERN_GROUP_IDS: BuiltinPatternGroupId[] = PATTERN_GROUP_DEFINITIONS.map(
  (g) => g.id
);

export const DEFAULT_PATTERN_GROUPS_CONFIG: PatternGroupsConfig = {
  enabledGroups: ["CONFLUENCE_SNIPER", "RSI_BOLLINGER", "SMC_STRUCTURE"],
  customGroups: [],
};

const VALID_INDICATOR_SET = new Set<SelectableIndicatorId>(
  SELECTABLE_INDICATORS.map((i) => i.id)
);

export function normalizeCustomPatternGroups(
  input: unknown
): CustomPatternGroup[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: CustomPatternGroup[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Partial<CustomPatternGroup>;
    const rawName = String(item.name || "").trim();
    if (!rawName) continue;
    const indicators = Array.isArray(item.indicators)
      ? Array.from(
          new Set(
            item.indicators
              .map((ind) => String(ind).trim().toUpperCase() as SelectableIndicatorId)
              .filter((ind) => VALID_INDICATOR_SET.has(ind))
          )
        )
      : [];
    if (indicators.length < 2) continue;
    const id =
      typeof item.id === "string" && item.id.trim().startsWith("CUSTOM_")
        ? item.id.trim()
        : `CUSTOM_${rawName.toUpperCase().replace(/[^A-Z0-9]+/g, "_").slice(0, 24)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const minMatch =
      typeof item.minMatch === "number" &&
      Number.isFinite(item.minMatch) &&
      item.minMatch >= 2 &&
      item.minMatch <= indicators.length
        ? Math.round(item.minMatch)
        : indicators.length;
    out.push({
      id,
      name: rawName.slice(0, 42),
      indicators,
      minMatch,
      enabled: item.enabled !== false,
    });
    if (out.length >= 12) break;
  }
  return out;
}

export function normalizePatternGroupsConfig(
  input: Partial<PatternGroupsConfig> | null | undefined
): PatternGroupsConfig {
  if (!input || typeof input !== "object") {
    return {
      enabledGroups: [...DEFAULT_PATTERN_GROUPS_CONFIG.enabledGroups],
      customGroups: [],
    };
  }

  const valid = new Set<BuiltinPatternGroupId>(ALL_PATTERN_GROUP_IDS);
  const cleaned = Array.isArray(input.enabledGroups)
    ? Array.from(
        new Set(
          input.enabledGroups
            .map((id) => String(id).trim().toUpperCase() as BuiltinPatternGroupId)
            .filter((id) => valid.has(id))
        )
      )
    : [...DEFAULT_PATTERN_GROUPS_CONFIG.enabledGroups];

  const customGroups = normalizeCustomPatternGroups(input.customGroups);
  const hasAnyEnabledCustom = customGroups.some((g) => g.enabled);

  return {
    enabledGroups:
      cleaned.length > 0 || hasAnyEnabledCustom
        ? cleaned
        : [...DEFAULT_PATTERN_GROUPS_CONFIG.enabledGroups],
    customGroups,
    ...(typeof input.updatedAt === "string" ? { updatedAt: input.updatedAt } : {}),
  };
}

export function togglePatternGroupInConfig(
  current: PatternGroupsConfig,
  groupId: BuiltinPatternGroupId
): PatternGroupsConfig {
  const normalized = normalizePatternGroupsConfig(current);
  const exists = normalized.enabledGroups.includes(groupId);
  const activeCustomCount = (normalized.customGroups ?? []).filter((g) => g.enabled).length;
  if (exists && normalized.enabledGroups.length + activeCustomCount <= 1) {
    return normalized;
  }
  const next = exists
    ? normalized.enabledGroups.filter((id) => id !== groupId)
    : [...normalized.enabledGroups, groupId];

  return normalizePatternGroupsConfig({
    enabledGroups: next,
    customGroups: normalized.customGroups,
    updatedAt: new Date().toISOString(),
  });
}

export function toggleCustomPatternGroupInConfig(
  current: PatternGroupsConfig,
  customId: string
): PatternGroupsConfig {
  const normalized = normalizePatternGroupsConfig(current);
  const customs = normalized.customGroups ?? [];
  const target = customs.find((g) => g.id === customId);
  if (!target) return normalized;
  const activeCustomCount = customs.filter((g) => g.enabled).length;
  if (target.enabled && normalized.enabledGroups.length + activeCustomCount <= 1) {
    return normalized;
  }
  return normalizePatternGroupsConfig({
    enabledGroups: normalized.enabledGroups,
    customGroups: customs.map((g) =>
      g.id === customId ? { ...g, enabled: !g.enabled } : g
    ),
    updatedAt: new Date().toISOString(),
  });
}

export function addCustomPatternGroupToConfig(
  current: PatternGroupsConfig,
  draft: { name: string; indicators: SelectableIndicatorId[]; minMatch?: number }
): PatternGroupsConfig {
  const normalized = normalizePatternGroupsConfig(current);
  const newItem: CustomPatternGroup = {
    id: `CUSTOM_${Date.now()}`,
    name: draft.name.trim(),
    indicators: draft.indicators,
    minMatch: draft.minMatch ?? draft.indicators.length,
    enabled: true,
  };
  return normalizePatternGroupsConfig({
    enabledGroups: normalized.enabledGroups,
    customGroups: [...(normalized.customGroups ?? []), newItem],
    updatedAt: new Date().toISOString(),
  });
}

export function removeCustomPatternGroupFromConfig(
  current: PatternGroupsConfig,
  customId: string
): PatternGroupsConfig {
  const normalized = normalizePatternGroupsConfig(current);
  return normalizePatternGroupsConfig({
    enabledGroups: normalized.enabledGroups,
    customGroups: (normalized.customGroups ?? []).filter((g) => g.id !== customId),
    updatedAt: new Date().toISOString(),
  });
}

export function loadPatternGroupsConfig(): PatternGroupsConfig {
  if (typeof window === "undefined") {
    return { ...DEFAULT_PATTERN_GROUPS_CONFIG };
  }
  try {
    const raw = localStorage.getItem(PATTERN_GROUPS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PATTERN_GROUPS_CONFIG };
    return normalizePatternGroupsConfig(
      JSON.parse(raw) as Partial<PatternGroupsConfig>
    );
  } catch {
    return { ...DEFAULT_PATTERN_GROUPS_CONFIG };
  }
}

export function savePatternGroupsConfig(
  config: PatternGroupsConfig
): PatternGroupsConfig {
  const normalized = normalizePatternGroupsConfig({
    ...config,
    updatedAt: config.updatedAt || new Date().toISOString(),
  });
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(PATTERN_GROUPS_STORAGE_KEY, JSON.stringify(normalized));
      window.dispatchEvent(
        new CustomEvent(PATTERN_GROUPS_EVENT, { detail: normalized })
      );
    } catch {}
  }
  return normalized;
}

export function getPatternGroupDefinition(id: PatternGroupId): PatternGroupDefinition {
  return (
    PATTERN_GROUP_DEFINITIONS.find((g) => g.id === id) ??
    PATTERN_GROUP_DEFINITIONS[0]
  );
}

function clampScore(value: number, min = 50, max = 98): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function evaluateFiboPocGroup(
  base: PatternEvaluationInput,
  isCrypto: boolean
): PatternGroupMatch | null {
  const def = getPatternGroupDefinition("FIBO_POC");
  const zones = base.institutionalZones;
  const mom = base.momentum;
  const tc = mom.triggerCandle;
  const chop = base.marketRegime.choppinessIndex;
  const adx = base.marketRegime.adx;
  const maxChop = isCrypto ? 45 : 48;

  if (
    chop >= maxChop ||
    tc.isClimaxBar ||
    zones.triggerCandleQuality === "OVEREXTENDED" ||
    mom.macdAccelerating
  ) {
    return null;
  }

  const callHasFibo = zones.callZoneHits.some((h) => h.includes("Fibonacci"));
  const callHasVpvr = zones.callZoneHits.some(
    (h) => h.includes("Volume POC") || h.includes("Volume Profile VAL")
  );
  const putHasFibo = zones.putZoneHits.some((h) => h.includes("Fibonacci"));
  const putHasVpvr = zones.putZoneHits.some(
    (h) => h.includes("Volume POC") || h.includes("Volume Profile VAH")
  );

  const lv = zones.levels;
  const safeAtr =
    Number.isFinite(base.volatility.atr) && base.volatility.atr > 0
      ? base.volatility.atr
      : Number.isFinite(base.marketRegime.atr) && base.marketRegime.atr > 0
      ? base.marketRegime.atr
      : 0;
  const pocInsideGoldenPocket = Boolean(
    lv?.poc &&
      lv?.fiboGoldenMin &&
      lv?.fiboGoldenMax &&
      lv.poc >= lv.fiboGoldenMin - safeAtr * 0.65 &&
      lv.poc <= lv.fiboGoldenMax + safeAtr * 0.65
  );
  const emaAlign = base.marketRegime.emaAlignment;

  const callMatches =
    pocInsideGoldenPocket &&
    emaAlign !== "BEARISH" &&
    callHasFibo &&
    callHasVpvr &&
    zones.triggerCandleQuality === "STRONG_REJECTION_CALL" &&
    mom.rsi <= 40 &&
    !zones.callWallObstacle &&
    !mom.isOverextendedUp;

  const putMatches =
    pocInsideGoldenPocket &&
    emaAlign !== "BULLISH" &&
    putHasFibo &&
    putHasVpvr &&
    zones.triggerCandleQuality === "STRONG_REJECTION_PUT" &&
    mom.rsi >= 60 &&
    !zones.putWallObstacle &&
    !mom.isOverextendedDown;

  if (callMatches && !putMatches) {
    const extraFamilies = Math.max(0, zones.callClusterStrength - 2);
    const trendAligned = base.trend.direction === "ALTA" ? 4 : base.trend.direction === "LATERAL" ? 1 : 0;
    const adxHealthy = adx >= 18 && adx <= 36 ? 3 : 0;
    const score = clampScore(76 + extraFamilies * 4 + trendAligned + adxHealthy, 75, 95);
    const confidence = clampScore(68 + extraFamilies * 4 + trendAligned, 66, 92);
    const vpHit = zones.callZoneHits.find((h) => h.includes("Volume")) || "Volume POC";

    return {
      groupId: "FIBO_POC",
      label: def.label,
      shortLabel: def.shortLabel,
      badge: def.badge,
      signal: "CALL",
      score,
      confidence,
      patternLabel: `Fibo 50–61.8% + ${vpHit}`,
      reasons: [
        "Fibonacci Golden Pocket (50%–61.8%)",
        vpHit,
        `Rejeição forte + desaceleração (RSI ${mom.rsi.toFixed(1)}, CHOP ${chop.toFixed(1)})`,
        ...(trendAligned >= 4 ? ["A favor da tendência principal (ALTA)"] : []),
      ],
    };
  }

  if (putMatches && !callMatches) {
    const extraFamilies = Math.max(0, zones.putClusterStrength - 2);
    const trendAligned = base.trend.direction === "BAIXA" ? 4 : base.trend.direction === "LATERAL" ? 1 : 0;
    const adxHealthy = adx >= 18 && adx <= 36 ? 3 : 0;
    const score = clampScore(76 + extraFamilies * 4 + trendAligned + adxHealthy, 75, 95);
    const confidence = clampScore(68 + extraFamilies * 4 + trendAligned, 66, 92);
    const vpHit = zones.putZoneHits.find((h) => h.includes("Volume")) || "Volume POC";

    return {
      groupId: "FIBO_POC",
      label: def.label,
      shortLabel: def.shortLabel,
      badge: def.badge,
      signal: "PUT",
      score,
      confidence,
      patternLabel: `Fibo 50–61.8% + ${vpHit}`,
      reasons: [
        "Fibonacci Golden Pocket (50%–61.8%)",
        vpHit,
        `Rejeição forte + desaceleração (RSI ${mom.rsi.toFixed(1)}, CHOP ${chop.toFixed(1)})`,
        ...(trendAligned >= 4 ? ["A favor da tendência principal (BAIXA)"] : []),
      ],
    };
  }

  return null;
}

function evaluateRsiBollingerGroup(
  base: PatternEvaluationInput,
  isCrypto: boolean
): PatternGroupMatch | null {
  const def = getPatternGroupDefinition("RSI_BOLLINGER");
  const bb = base.institutionalEdge.bollinger;
  const mom = base.momentum;
  const tc = mom.triggerCandle;
  const zones = base.institutionalZones;
  const chop = base.marketRegime.choppinessIndex;

  if (
    bb.upper <= bb.lower ||
    base.volatility.regime === "CHAOTIC" ||
    tc.isClimaxBar ||
    zones.triggerCandleQuality === "OVEREXTENDED"
  ) {
    return null;
  }

  // Calibrado em candles reais (68,2% WR em 1 vela): CHOP limpo + rejeição estrita na banda + RSI extremo
  if (isCrypto && chop >= 46) {
    return null;
  }
  if (!isCrypto && chop >= 52) {
    return null;
  }

  const bullishDiv =
    mom.divergence === "REGULAR_BULLISH" || mom.divergence === "HIDDEN_BULLISH";
  const bearishDiv =
    mom.divergence === "REGULAR_BEARISH" || mom.divergence === "HIDDEN_BEARISH";

  const bbLowerHit = bb.signal === "LOWER_BAND_REJECTION" && tc.lowerWickRatio >= 0.3;
  const bbUpperHit = bb.signal === "UPPER_BAND_REJECTION" && tc.upperWickRatio >= 0.3;

  const rsiOversoldOk = mom.rsi <= 32 || (mom.rsi <= 38 && bullishDiv);
  const rsiOverboughtOk = mom.rsi >= 68 || (mom.rsi >= 62 && bearishDiv);

  const callValid = bbLowerHit && rsiOversoldOk && !zones.callWallObstacle;
  const putValid = bbUpperHit && rsiOverboughtOk && !zones.putWallObstacle;

  if (callValid && !putValid) {
    const extremityBonus = mom.rsi <= 26 ? 6 : mom.rsi <= 30 ? 4 : 2;
    const divBonus = bullishDiv ? 5 : 0;
    const zoneBonus = zones.callClusterStrength >= 1 ? 4 : 0;
    const score = clampScore(77 + extremityBonus + divBonus + zoneBonus, 76, 96);
    const confidence = clampScore(70 + extremityBonus + divBonus + zoneBonus, 68, 94);

    return {
      groupId: "RSI_BOLLINGER",
      label: def.label,
      shortLabel: def.shortLabel,
      badge: def.badge,
      signal: "CALL",
      score,
      confidence,
      patternLabel: `RSI(${mom.rsi.toFixed(0)}) + Rejeição Banda Inferior`,
      reasons: [
        `Rejeição com pavio na Banda Inferior de Bollinger (%B ${(bb.percentB * 100).toFixed(0)}%)`,
        `Wilder RSI(14) em ${mom.rsi.toFixed(1)}${bullishDiv ? ` + Divergência ${mom.divergence}` : ""}`,
        ...(zones.callClusterStrength >= 1 ? [zones.callZoneHits[0]] : []),
      ],
    };
  }

  if (putValid && !callValid) {
    const extremityBonus = mom.rsi >= 74 ? 6 : mom.rsi >= 70 ? 4 : 2;
    const divBonus = bearishDiv ? 5 : 0;
    const zoneBonus = zones.putClusterStrength >= 1 ? 4 : 0;
    const score = clampScore(77 + extremityBonus + divBonus + zoneBonus, 76, 96);
    const confidence = clampScore(70 + extremityBonus + divBonus + zoneBonus, 68, 94);

    return {
      groupId: "RSI_BOLLINGER",
      label: def.label,
      shortLabel: def.shortLabel,
      badge: def.badge,
      signal: "PUT",
      score,
      confidence,
      patternLabel: `RSI(${mom.rsi.toFixed(0)}) + Rejeição Banda Superior`,
      reasons: [
        `Rejeição com pavio na Banda Superior de Bollinger (%B ${(bb.percentB * 100).toFixed(0)}%)`,
        `Wilder RSI(14) em ${mom.rsi.toFixed(1)}${bearishDiv ? ` + Divergência ${mom.divergence}` : ""}`,
        ...(zones.putClusterStrength >= 1 ? [zones.putZoneHits[0]] : []),
      ],
    };
  }

  return null;
}

function evaluateSmcStructureGroup(
  base: PatternEvaluationInput,
  isCrypto: boolean
): PatternGroupMatch | null {
  const def = getPatternGroupDefinition("SMC_STRUCTURE");
  const edge = base.institutionalEdge;
  const zones = base.institutionalZones;
  const tc = base.momentum.triggerCandle;
  const chop = base.marketRegime.choppinessIndex;
  const adx = base.marketRegime.adx;
  const maxChop = isCrypto ? 46 : 48;

  if (
    chop >= maxChop ||
    adx < 18 ||
    tc.isClimaxBar ||
    zones.triggerCandleQuality === "OVEREXTENDED"
  ) {
    return null;
  }

  // Calibrado em candles reais (60,0% WR): apenas Liquidity Sweep + Rejeição Forte (sem perseguir BOS)
  const bullSweep = edge.liquiditySweep.type === "BULLISH_SWEEP";
  const bearSweep = edge.liquiditySweep.type === "BEARISH_SWEEP";
  const bullAbsorb = edge.volumeAbsorption.type === "BULLISH_ABSORPTION";
  const bearAbsorb = edge.volumeAbsorption.type === "BEARISH_ABSORPTION";

  const callValid =
    bullSweep &&
    zones.triggerCandleQuality === "STRONG_REJECTION_CALL" &&
    !zones.callWallObstacle &&
    !base.momentum.isOverextendedUp;

  const putValid =
    bearSweep &&
    zones.triggerCandleQuality === "STRONG_REJECTION_PUT" &&
    !zones.putWallObstacle &&
    !base.momentum.isOverextendedDown;

  if (callValid && !putValid) {
    const score = clampScore(
      78 + (bullAbsorb ? 5 : 0) + Math.min(2, zones.callClusterStrength) * 3,
      76,
      95
    );
    const confidence = clampScore(
      70 + (bullAbsorb ? 5 : 0) + Math.min(2, zones.callClusterStrength) * 3,
      68,
      92
    );

    return {
      groupId: "SMC_STRUCTURE",
      label: def.label,
      shortLabel: def.shortLabel,
      badge: def.badge,
      signal: "CALL",
      score,
      confidence,
      patternLabel: "Liquidity Sweep de Fundo + Rejeição",
      reasons: [
        edge.liquiditySweep.description || "Liquidity Sweep de Fundo (Stop Hunt)",
        ...(bullAbsorb && edge.volumeAbsorption.description ? [edge.volumeAbsorption.description] : []),
        ...(zones.callClusterStrength >= 1 ? [zones.callZoneHits[0]] : []),
      ],
    };
  }

  if (putValid && !callValid) {
    const score = clampScore(
      78 + (bearAbsorb ? 5 : 0) + Math.min(2, zones.putClusterStrength) * 3,
      76,
      95
    );
    const confidence = clampScore(
      70 + (bearAbsorb ? 5 : 0) + Math.min(2, zones.putClusterStrength) * 3,
      68,
      92
    );

    return {
      groupId: "SMC_STRUCTURE",
      label: def.label,
      shortLabel: def.shortLabel,
      badge: def.badge,
      signal: "PUT",
      score,
      confidence,
      patternLabel: "Liquidity Sweep de Topo + Rejeição",
      reasons: [
        edge.liquiditySweep.description || "Liquidity Sweep de Topo (Stop Hunt)",
        ...(bearAbsorb && edge.volumeAbsorption.description ? [edge.volumeAbsorption.description] : []),
        ...(zones.putClusterStrength >= 1 ? [zones.putZoneHits[0]] : []),
      ],
    };
  }

  return null;
}

function checkIndicatorDirection(
  base: PatternEvaluationInput,
  ind: SelectableIndicatorId
): { callReason: string | null; putReason: string | null } {
  const bb = base.institutionalEdge.bollinger;
  const mom = base.momentum;
  const tc = mom.triggerCandle;
  const zones = base.institutionalZones;
  const sweep = base.institutionalEdge.liquiditySweep;

  switch (ind) {
    case "BOLLINGER_REJECTION":
      return {
        callReason:
          bb.signal === "LOWER_BAND_REJECTION" && tc.lowerWickRatio >= 0.25
            ? `Rejeição Banda Inferior BB (%B ${(bb.percentB * 100).toFixed(0)}%)`
            : null,
        putReason:
          bb.signal === "UPPER_BAND_REJECTION" && tc.upperWickRatio >= 0.25
            ? `Rejeição Banda Superior BB (%B ${(bb.percentB * 100).toFixed(0)}%)`
            : null,
      };
    case "RSI_EXTREME": {
      const bullDiv =
        mom.divergence === "REGULAR_BULLISH" || mom.divergence === "HIDDEN_BULLISH";
      const bearDiv =
        mom.divergence === "REGULAR_BEARISH" || mom.divergence === "HIDDEN_BEARISH";
      return {
        callReason:
          mom.rsi <= 32 || (mom.rsi <= 38 && bullDiv)
            ? `RSI(14) sobrevendido (${mom.rsi.toFixed(1)})`
            : null,
        putReason:
          mom.rsi >= 68 || (mom.rsi >= 62 && bearDiv)
            ? `RSI(14) sobrecomprado (${mom.rsi.toFixed(1)})`
            : null,
      };
    }
    case "SMC_SWEEP":
      return {
        callReason:
          sweep.type === "BULLISH_SWEEP"
            ? sweep.description || "Liquidity Sweep de Fundo"
            : null,
        putReason:
          sweep.type === "BEARISH_SWEEP"
            ? sweep.description || "Liquidity Sweep de Topo"
            : null,
      };
    case "DONFOREX_ZONES":
      return {
        callReason:
          zones.callZoneHits.find((h) => h.includes("DonForex") || h.includes("Admiral")) ??
          null,
        putReason:
          zones.putZoneHits.find((h) => h.includes("DonForex") || h.includes("Admiral")) ??
          null,
      };
    case "FIBO_GOLDEN":
      return {
        callReason:
          zones.callZoneHits.find((h) => h.includes("Fibonacci")) ?? null,
        putReason:
          zones.putZoneHits.find((h) => h.includes("Fibonacci")) ?? null,
      };
    case "VOLUME_POC":
      return {
        callReason:
          zones.callZoneHits.find((h) => h.includes("Volume")) ?? null,
        putReason:
          zones.putZoneHits.find((h) => h.includes("Volume")) ?? null,
      };
    case "SUPERTREND":
      return {
        callReason: base.supertrend.currentDirection === "UP" ? "SuperTrend em ALTA" : null,
        putReason: base.supertrend.currentDirection === "DOWN" ? "SuperTrend em BAIXA" : null,
      };
    case "TREND_ALIGNED":
      return {
        callReason: base.trend.direction === "ALTA" ? "Tendência Principal ALTA" : null,
        putReason: base.trend.direction === "BAIXA" ? "Tendência Principal BAIXA" : null,
      };
    case "CANDLE_REJECTION":
      return {
        callReason:
          zones.triggerCandleQuality === "STRONG_REJECTION_CALL" ||
          (tc.lowerWickRatio >= 0.35 && !tc.hasHeavyUpperRejection)
            ? "Pavio forte de defesa compradora"
            : null,
        putReason:
          zones.triggerCandleQuality === "STRONG_REJECTION_PUT" ||
          (tc.upperWickRatio >= 0.35 && !tc.hasHeavyLowerRejection)
            ? "Pavio forte de rejeição vendedora"
            : null,
      };
    case "BOS_STRUCTURE":
      return {
        callReason: base.marketStructure.bos === "ALTA" ? "BOS de Alta confirmado" : null,
        putReason: base.marketStructure.bos === "BAIXA" ? "BOS de Baixa confirmado" : null,
      };
  }
}

function evaluateCustomPatternGroup(
  base: PatternEvaluationInput,
  group: CustomPatternGroup,
  isCrypto: boolean
): PatternGroupMatch | null {
  if (!group.enabled || group.indicators.length < 2) return null;
  const zones = base.institutionalZones;
  const tc = base.momentum.triggerCandle;
  const chop = base.marketRegime.choppinessIndex;
  const maxChop = isCrypto ? 46 : 52;

  if (chop >= maxChop || tc.isClimaxBar || zones.triggerCandleQuality === "OVEREXTENDED") {
    return null;
  }

  const callReasons: string[] = [];
  const putReasons: string[] = [];
  for (const ind of group.indicators) {
    const res = checkIndicatorDirection(base, ind);
    if (res.callReason) callReasons.push(res.callReason);
    if (res.putReason) putReasons.push(res.putReason);
  }

  const required = Math.max(
    2,
    Math.min(group.indicators.length, group.minMatch ?? group.indicators.length)
  );
  const callOk = callReasons.length >= required && !zones.callWallObstacle;
  const putOk = putReasons.length >= required && !zones.putWallObstacle;

  if (callOk && !putOk) {
    const score = clampScore(75 + callReasons.length * 3, 75, 96);
    const confidence = clampScore(66 + callReasons.length * 3, 66, 94);
    return {
      groupId: group.id,
      label: group.name,
      shortLabel: group.name,
      badge: `🧩 ${group.name}`,
      signal: "CALL",
      score,
      confidence,
      patternLabel: `${group.name} (${callReasons.length}/${group.indicators.length})`,
      reasons: callReasons.slice(0, 4),
    };
  }

  if (putOk && !callOk) {
    const score = clampScore(75 + putReasons.length * 3, 75, 96);
    const confidence = clampScore(66 + putReasons.length * 3, 66, 94);
    return {
      groupId: group.id,
      label: group.name,
      shortLabel: group.name,
      badge: `🧩 ${group.name}`,
      signal: "PUT",
      score,
      confidence,
      patternLabel: `${group.name} (${putReasons.length}/${group.indicators.length})`,
      reasons: putReasons.slice(0, 4),
    };
  }

  return null;
}

export function evaluateSimultaneousPatternGroups(
  base: PatternEvaluationInput,
  enabledGroupsInput?: PatternGroupId[] | null,
  asset?: string,
  customGroupsInput?: CustomPatternGroup[] | null
): SimultaneousPatternResult {
  const normalized = normalizePatternGroupsConfig({
    enabledGroups: (enabledGroupsInput ?? DEFAULT_PATTERN_GROUPS_CONFIG.enabledGroups) as BuiltinPatternGroupId[],
    customGroups: customGroupsInput ?? [],
  });
  const enabledGroups = normalized.enabledGroups;
  const customGroups = (normalized.customGroups ?? []).filter((g) => g.enabled);
  const enabledSet = new Set<BuiltinPatternGroupId>(enabledGroups);
  const crypto = isCryptoAsset(asset || "");
  const matches: PatternGroupMatch[] = [];

  if (
    enabledSet.has("CONFLUENCE_SNIPER") &&
    (base.signal.signal === "CALL" || base.signal.signal === "PUT")
  ) {
    const def = getPatternGroupDefinition("CONFLUENCE_SNIPER");
    matches.push({
      groupId: "CONFLUENCE_SNIPER",
      label: def.label,
      shortLabel: def.shortLabel,
      badge: def.badge,
      signal: base.signal.signal,
      score: clampScore(base.signal.score, 0, 100),
      confidence: clampScore(base.signal.confidence, 0, 100),
      patternLabel:
        base.candlePatterns?.[0]?.name ||
        base.confluences.factors?.[0] ||
        "Confluência Quantitativa",
      reasons: (base.signal.reasons || []).slice(0, 4),
    });
  }

  if (enabledSet.has("FIBO_POC")) {
    const m = evaluateFiboPocGroup(base, crypto);
    if (m) matches.push(m);
  }

  if (enabledSet.has("RSI_BOLLINGER")) {
    const m = evaluateRsiBollingerGroup(base, crypto);
    if (m) matches.push(m);
  }

  if (enabledSet.has("SMC_STRUCTURE")) {
    const m = evaluateSmcStructureGroup(base, crypto);
    if (m) matches.push(m);
  }

  for (const cg of customGroups) {
    const m = evaluateCustomPatternGroup(base, cg, crypto);
    if (m) matches.push(m);
  }

  if (matches.length === 0) {
    return {
      enabledGroups,
      enabledCustomGroupIds: customGroups.map((g) => g.id),
      matches: [],
      bestMatch: null,
      combinedLabel: null,
    };
  }

  const priorityFor = (id: PatternGroupId) =>
    PATTERN_GROUP_DEFINITIONS.find((g) => g.id === id)?.priority ?? 86;

  // Se grupos discordarem entre CALL e PUT na mesma vela, privilegia o de maior prioridade+score
  const sorted = [...matches].sort((a, b) => {
    const pa = priorityFor(a.groupId);
    const pb = priorityFor(b.groupId);
    const scoreA = a.score * 0.65 + a.confidence * 0.35 + pa * 0.25;
    const scoreB = b.score * 0.65 + b.confidence * 0.35 + pb * 0.25;
    return scoreB - scoreA;
  });

  const bestMatch = sorted[0];
  const agreeingMatches = sorted.filter((m) => m.signal === bestMatch.signal);
  const combinedLabel = agreeingMatches.map((m) => m.badge).join(" + ");

  return {
    enabledGroups,
    enabledCustomGroupIds: customGroups.map((g) => g.id),
    matches: agreeingMatches,
    bestMatch,
    combinedLabel,
  };
}
