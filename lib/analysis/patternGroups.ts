import type { analyzeMarketSnapshot } from "@/components/AnalysisPipeline";
import { isCryptoAsset } from "@/lib/analysis/cronQualityGate";

export type PatternEvaluationInput = ReturnType<typeof analyzeMarketSnapshot>;

export type PatternGroupId =
  | "CONFLUENCE_SNIPER"
  | "FIBO_POC"
  | "RSI_BOLLINGER"
  | "SMC_STRUCTURE";

export interface PatternGroupDefinition {
  id: PatternGroupId;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
  indicatorsLabel: string;
  priority: number;
}

export interface PatternGroupsConfig {
  enabledGroups: PatternGroupId[];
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
  enabledGroups: PatternGroupId[];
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

export const ALL_PATTERN_GROUP_IDS: PatternGroupId[] = PATTERN_GROUP_DEFINITIONS.map(
  (g) => g.id
);

export const DEFAULT_PATTERN_GROUPS_CONFIG: PatternGroupsConfig = {
  enabledGroups: ["CONFLUENCE_SNIPER", "RSI_BOLLINGER", "SMC_STRUCTURE"],
};

export function normalizePatternGroupsConfig(
  input: Partial<PatternGroupsConfig> | null | undefined
): PatternGroupsConfig {
  if (!input || typeof input !== "object" || !Array.isArray(input.enabledGroups)) {
    return {
      enabledGroups: [...DEFAULT_PATTERN_GROUPS_CONFIG.enabledGroups],
    };
  }

  const valid = new Set<PatternGroupId>(ALL_PATTERN_GROUP_IDS);
  const cleaned = Array.from(
    new Set(
      input.enabledGroups
        .map((id) => String(id).trim().toUpperCase() as PatternGroupId)
        .filter((id) => valid.has(id))
    )
  );

  return {
    enabledGroups:
      cleaned.length > 0
        ? cleaned
        : [...DEFAULT_PATTERN_GROUPS_CONFIG.enabledGroups],
    ...(typeof input.updatedAt === "string" ? { updatedAt: input.updatedAt } : {}),
  };
}

export function togglePatternGroupInConfig(
  current: PatternGroupsConfig,
  groupId: PatternGroupId
): PatternGroupsConfig {
  const normalized = normalizePatternGroupsConfig(current);
  const exists = normalized.enabledGroups.includes(groupId);
  if (exists && normalized.enabledGroups.length <= 1) {
    return normalized;
  }
  const next = exists
    ? normalized.enabledGroups.filter((id) => id !== groupId)
    : [...normalized.enabledGroups, groupId];

  return normalizePatternGroupsConfig({
    enabledGroups: next,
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

  const callMatches =
    callHasFibo &&
    callHasVpvr &&
    zones.triggerCandleQuality === "STRONG_REJECTION_CALL" &&
    mom.rsi <= 40 &&
    !zones.callWallObstacle &&
    !mom.isOverextendedUp;

  const putMatches =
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

export function evaluateSimultaneousPatternGroups(
  base: PatternEvaluationInput,
  enabledGroupsInput?: PatternGroupId[] | null,
  asset?: string
): SimultaneousPatternResult {
  const enabledGroups = normalizePatternGroupsConfig(
    enabledGroupsInput ? { enabledGroups: enabledGroupsInput } : undefined
  ).enabledGroups;
  const enabledSet = new Set<PatternGroupId>(enabledGroups);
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

  if (matches.length === 0) {
    return {
      enabledGroups,
      matches: [],
      bestMatch: null,
      combinedLabel: null,
    };
  }

  // Se grupos discordarem entre CALL e PUT na mesma vela, privilegia o de maior prioridade+score se não houver conflito direto com Sniper
  const sorted = [...matches].sort((a, b) => {
    const pa = getPatternGroupDefinition(a.groupId).priority;
    const pb = getPatternGroupDefinition(b.groupId).priority;
    const scoreA = a.score * 0.65 + a.confidence * 0.35 + pa * 0.25;
    const scoreB = b.score * 0.65 + b.confidence * 0.35 + pb * 0.25;
    return scoreB - scoreA;
  });

  const bestMatch = sorted[0];
  const agreeingMatches = sorted.filter((m) => m.signal === bestMatch.signal);
  const combinedLabel = agreeingMatches.map((m) => m.badge).join(" + ");

  return {
    enabledGroups,
    matches: agreeingMatches,
    bestMatch,
    combinedLabel,
  };
}
