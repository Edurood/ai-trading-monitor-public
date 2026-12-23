import type { analyzeMarketSnapshot } from "@/components/AnalysisPipeline";
import { isCryptoAsset } from "@/lib/analysis/cronQualityGate";

export type PatternEvaluationInput = ReturnType<typeof analyzeMarketSnapshot>;

export type BuiltinPatternGroupId =
  | "CONFLUENCE_SNIPER"
  | "FIBO_POC"
  | "RSI_BOLLINGER"
  | "SMC_STRUCTURE"
  | "TREND_PULLBACK_PRO"
  | "INSTITUTIONAL_DEFENSE"
  | "SQUEEZE_BREAKOUT";

export type PatternGroupId = BuiltinPatternGroupId | (string & {});

export type SelectableIndicatorId =
  | "BOLLINGER_REJECTION"
  | "RSI_EXTREME"
  | "RSI_50_PULLBACK"
  | "SMC_SWEEP"
  | "DONFOREX_ZONES"
  | "FIBO_GOLDEN"
  | "VOLUME_POC"
  | "PIVOT_POINTS"
  | "SUPERTREND"
  | "TREND_ALIGNED"
  | "EMA_200"
  | "VWAP_REJECTION"
  | "OBV_FLOW"
  | "SQUEEZE_BREAKOUT"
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
    id: "RSI_50_PULLBACK",
    label: "RSI Nível 50 (Retomada)",
    shortLabel: "RSI 50",
    description: "Recuo do RSI até a região de 40–60 e retomada a favor da tendência",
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
    description: "Preço tocando a zona áurea de retração (50% a 61.8%) após pernada válida",
  },
  {
    id: "VOLUME_POC",
    label: "Volume Profile (POC / VA)",
    shortLabel: "POC / VPVR",
    description: "Defesa compradora/vendedora no Point of Control (POC), VAH ou VAL",
  },
  {
    id: "PIVOT_POINTS",
    label: "Pivot Points (P / S1 / R1)",
    shortLabel: "Pivot Points",
    description: "Suporte (S1/S2/P) ou resistência (R1/R2/P) matemáticos do período anterior",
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
    id: "EMA_200",
    label: "EMA 200 Macro",
    shortLabel: "EMA 200",
    description: "Preço acima da EMA 200 para compras ou abaixo para vendas",
  },
  {
    id: "VWAP_REJECTION",
    label: "VWAP (Toque + Rejeição)",
    shortLabel: "VWAP Defesa",
    description: "Preço testando a VWAP com pavio de rejeição a favor do viés",
  },
  {
    id: "OBV_FLOW",
    label: "Fluxo OBV (On-Balance Volume)",
    shortLabel: "OBV Fluxo",
    description: "Acumulação/distribuição no OBV ou divergência de volume real",
  },
  {
    id: "SQUEEZE_BREAKOUT",
    label: "Squeeze Breakout (BB/Keltner)",
    shortLabel: "Squeeze BB",
    description: "Explosão direcional após compressão Bollinger dentro dos Canais de Keltner",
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
  {
    id: "TREND_PULLBACK_PRO",
    label: "Combo Tendência (Pullback Pro)",
    shortLabel: "Tendência Pro",
    badge: "📈 Tendência Pro",
    description: "Tendência com ADX ≥ 20 + EMAs/EMA200 + recuo em Fibo/VWAP/Zona + RSI nível 50/MACD retomando",
    indicatorsLabel: "EMAs/200 • Fibo/VWAP • RSI 50",
    priority: 90,
  },
  {
    id: "INSTITUTIONAL_DEFENSE",
    label: "Combo Defesa Institucional",
    shortLabel: "Defesa Inst.",
    badge: "🛡️ Defesa Inst.",
    description: "Preço em POC/Pivot/VWAP com rejeição forte + divergência RSI/MACD/OBV ou absorção real de volume (62,5% WR em backtest M5)",
    indicatorsLabel: "POC/Pivot • VWAP • OBV • Div.",
    priority: 89,
  },
  {
    id: "SQUEEZE_BREAKOUT",
    label: "Combo Explosão Pós-Compressão",
    shortLabel: "Squeeze Pro",
    badge: "⚡ Squeeze",
    description: "Compressão Bollinger dentro de Keltner seguida de rompimento direcional (experimental em M5; desligado por padrão)",
    indicatorsLabel: "Keltner/BB Squeeze • EMA • OBV/Vol",
    priority: 87,
  },
];

export const ALL_PATTERN_GROUP_IDS: BuiltinPatternGroupId[] = PATTERN_GROUP_DEFINITIONS.map(
  (g) => g.id
);

export const DEFAULT_PATTERN_GROUPS_CONFIG: PatternGroupsConfig = {
  enabledGroups: [
    "CONFLUENCE_SNIPER",
    "RSI_BOLLINGER",
    "INSTITUTIONAL_DEFENSE",
  ],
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
  const maxChop = isCrypto ? 56 : 56;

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
      lv.poc >= lv.fiboGoldenMin - safeAtr * 0.85 &&
      lv.poc <= lv.fiboGoldenMax + safeAtr * 0.85
  );
  const emaAlign = base.marketRegime.emaAlignment;

  const callMatches =
    pocInsideGoldenPocket &&
    emaAlign !== "BEARISH" &&
    callHasFibo &&
    callHasVpvr &&
    zones.triggerCandleQuality === "STRONG_REJECTION_CALL" &&
    mom.rsi <= 46 &&
    !zones.callWallObstacle &&
    !mom.isOverextendedUp;

  const putMatches =
    pocInsideGoldenPocket &&
    emaAlign !== "BULLISH" &&
    putHasFibo &&
    putHasVpvr &&
    zones.triggerCandleQuality === "STRONG_REJECTION_PUT" &&
    mom.rsi >= 54 &&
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
  const adx = base.marketRegime.adx;
  const er = base.marketRegime.efficiencyRatio;

  if (
    bb.upper <= bb.lower ||
    base.volatility.regime === "CHAOTIC" ||
    tc.isClimaxBar ||
    zones.triggerCandleQuality === "OVEREXTENDED"
  ) {
    return null;
  }

  // Camada 2: RSI + Bollinger é reversão nas bordas — silencia em tendência (ADX >= 21 ou contexto TREND)
  if (base.marketRegime.contextMode === "TREND" || adx >= 21 || (adx >= 19 && er >= 0.45)) {
    return null;
  }

  // Calibrado em candles reais: permite range lateral (CHOP até 62), bloqueando apenas caos extremo
  if (chop >= 62) {
    return null;
  }
  if (!isCrypto && chop >= 54) {
    return null;
  }

  const bullishDiv =
    mom.divergence === "REGULAR_BULLISH" || mom.divergence === "HIDDEN_BULLISH";
  const bearishDiv =
    mom.divergence === "REGULAR_BEARISH" || mom.divergence === "HIDDEN_BEARISH";

  const bbLowerHit =
    (bb.signal === "LOWER_BAND_REJECTION" && tc.lowerWickRatio >= 0.28) ||
    (zones.callClusterStrength >= 1 &&
      (tc.lowerWickRatio >= 0.3 || zones.triggerCandleQuality === "STRONG_REJECTION_CALL"));
  const bbUpperHit =
    (bb.signal === "UPPER_BAND_REJECTION" && tc.upperWickRatio >= 0.28) ||
    (zones.putClusterStrength >= 1 &&
      (tc.upperWickRatio >= 0.3 || zones.triggerCandleQuality === "STRONG_REJECTION_PUT"));

  const rsiOversoldOk = mom.rsi <= 33 || (mom.rsi <= 38 && bullishDiv);
  const rsiOverboughtOk = mom.rsi >= 67 || (mom.rsi >= 62 && bearishDiv);

  const counterStrongBear =
    adx >= 20 && base.marketRegime.emaAlignment === "BEARISH" && base.trend.direction === "BAIXA";
  const counterStrongBull =
    adx >= 20 && base.marketRegime.emaAlignment === "BULLISH" && base.trend.direction === "ALTA";

  const callValid = bbLowerHit && rsiOversoldOk && !zones.callWallObstacle && !counterStrongBear;
  const putValid = bbUpperHit && rsiOverboughtOk && !zones.putWallObstacle && !counterStrongBull;

  if (callValid && !putValid) {
    const extremityBonus = mom.rsi <= 26 ? 6 : mom.rsi <= 30 ? 4 : 2;
    const divBonus = bullishDiv ? 5 : 0;
    const zoneBonus = zones.callClusterStrength >= 1 ? 4 : 0;
    const horizontalBonus = bb.isHorizontalBands ? 3 : 0;
    const score = clampScore(77 + extremityBonus + divBonus + zoneBonus + horizontalBonus, 76, 97);
    const confidence = clampScore(70 + extremityBonus + divBonus + zoneBonus + (bb.isHorizontalBands ? 2 : 0), 68, 95);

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
        ...(bb.isHorizontalBands ? ["Bandas horizontais confirmando faixa de reversão"] : []),
        ...(zones.callClusterStrength >= 1 ? [zones.callZoneHits[0]] : []),
      ],
    };
  }

  if (putValid && !callValid) {
    const extremityBonus = mom.rsi >= 74 ? 6 : mom.rsi >= 70 ? 4 : 2;
    const divBonus = bearishDiv ? 5 : 0;
    const zoneBonus = zones.putClusterStrength >= 1 ? 4 : 0;
    const horizontalBonus = bb.isHorizontalBands ? 3 : 0;
    const score = clampScore(77 + extremityBonus + divBonus + zoneBonus + horizontalBonus, 76, 97);
    const confidence = clampScore(70 + extremityBonus + divBonus + zoneBonus + (bb.isHorizontalBands ? 2 : 0), 68, 95);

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
        ...(bb.isHorizontalBands ? ["Bandas horizontais confirmando faixa de reversão"] : []),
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
  const maxChop = 53;

  if (
    chop >= maxChop ||
    adx < 12 ||
    tc.isClimaxBar ||
    zones.triggerCandleQuality === "OVEREXTENDED"
  ) {
    return null;
  }

  // Calibrado em candles reais: Liquidity Sweep de pivô estrutural + Rejeição Forte + ao menos 1 confirmação institucional/extremo
  const bullSweep = edge.liquiditySweep.type === "BULLISH_SWEEP";
  const bearSweep = edge.liquiditySweep.type === "BEARISH_SWEEP";
  const counterHeavyBear =
    base.marketRegime.adx >= 35 &&
    base.marketRegime.emaAlignment === "BEARISH" &&
    base.trend.direction === "BAIXA";
  const counterHeavyBull =
    base.marketRegime.adx >= 35 &&
    base.marketRegime.emaAlignment === "BULLISH" &&
    base.trend.direction === "ALTA";
  const bullCounterRsiOk =
    base.marketRegime.emaAlignment !== "BEARISH" || base.momentum.rsi <= 34;
  const bearCounterRsiOk =
    base.marketRegime.emaAlignment !== "BULLISH" || base.momentum.rsi >= 66;
  const bullAbsorb = edge.volumeAbsorption.type === "BULLISH_ABSORPTION";
  const bearAbsorb = edge.volumeAbsorption.type === "BEARISH_ABSORPTION";
  const bullBbHit = edge.bollinger.signal === "LOWER_BAND_REJECTION";
  const bearBbHit = edge.bollinger.signal === "UPPER_BAND_REJECTION";
  const bullAlignedEma = base.marketRegime.emaAlignment === "BULLISH";
  const bearAlignedEma = base.marketRegime.emaAlignment === "BEARISH";

  const bullQualityOk =
    bullAbsorb ||
    bullBbHit ||
    (bullAlignedEma && adx >= 18) ||
    (adx >= 22 && chop < 48 && zones.callClusterStrength >= 1) ||
    (zones.callClusterStrength >= 1 && base.momentum.rsi <= 38);
  const bearQualityOk =
    bearAbsorb ||
    bearBbHit ||
    (bearAlignedEma && adx >= 18) ||
    (adx >= 22 && chop < 48 && zones.putClusterStrength >= 1) ||
    (zones.putClusterStrength >= 1 && base.momentum.rsi >= 62);

  const callConfluenceOk =
    !counterHeavyBear &&
    bullCounterRsiOk &&
    bullQualityOk &&
    (zones.callClusterStrength >= 1 ||
      bullAbsorb ||
      base.momentum.rsi <= 42 ||
      base.momentum.divergence === "REGULAR_BULLISH" ||
      bullBbHit);
  const putConfluenceOk =
    !counterHeavyBull &&
    bearCounterRsiOk &&
    bearQualityOk &&
    (zones.putClusterStrength >= 1 ||
      bearAbsorb ||
      base.momentum.rsi >= 58 ||
      base.momentum.divergence === "REGULAR_BEARISH" ||
      bearBbHit);

  const callValid =
    bullSweep &&
    callConfluenceOk &&
    zones.triggerCandleQuality === "STRONG_REJECTION_CALL" &&
    !zones.callWallObstacle &&
    !base.momentum.isOverextendedUp;

  const putValid =
    bearSweep &&
    putConfluenceOk &&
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

/**
 * Combo Tendência (Pullback de Alta Precisão):
 * Direção (EMA 21/200 + Tendência + ADX >= 20) + Localização (Fibo 50-61.8%, VWAP ou Zona S/R) + Gatilho (RSI 50 / MACD).
 */
function evaluateTrendPullbackProGroup(
  base: PatternEvaluationInput,
  isCrypto: boolean
): PatternGroupMatch | null {
  const def = getPatternGroupDefinition("TREND_PULLBACK_PRO");
  const reg = base.marketRegime;
  const mom = base.momentum;
  const zones = base.institutionalZones;
  const tc = mom.triggerCandle;
  const maxChop = isCrypto ? 55 : 56;
  const maxAdx = isCrypto ? 60 : 48;

  if (
    reg.adx < 20 ||
    reg.adx > maxAdx ||
    reg.choppinessIndex >= maxChop ||
    (reg.efficiencyRatio < 0.1 && reg.choppinessIndex >= 48) ||
    tc.isClimaxBar ||
    zones.triggerCandleQuality === "OVEREXTENDED"
  ) {
    return null;
  }

  const callFiboOrZone =
    zones.callZoneHits.some((h) => /Fibo|Fib|DonForex|Admiral|POC/i.test(h)) ||
    mom.vwapTouchRejection === "BULLISH_REJECTION";
  const putFiboOrZone =
    zones.putZoneHits.some((h) => /Fibo|Fib|DonForex|Admiral|POC/i.test(h)) ||
    mom.vwapTouchRejection === "BEARISH_REJECTION";

  const callDirOk =
    base.trend.direction === "ALTA" &&
    (reg.emaAlignment === "BULLISH" || reg.ema200Trend === "ABOVE") &&
    !mom.isOverextendedUp &&
    !zones.callWallObstacle;
  const putDirOk =
    base.trend.direction === "BAIXA" &&
    (reg.emaAlignment === "BEARISH" || reg.ema200Trend === "BELOW") &&
    !mom.isOverextendedDown &&
    !zones.putWallObstacle;

  const callTriggerOk =
    (mom.rsi50Pullback === "BULLISH_RESUME" ||
      (mom.macdMomentum === "BULLISH" &&
        mom.rsi >= 45 &&
        mom.rsi <= 64 &&
        tc.direction === "ALTA" &&
        tc.bodyRatio >= 0.35)) &&
    reg.adx >= 20 &&
    reg.adx <= maxAdx &&
    tc.upperWickRatio < 0.25;
  const putTriggerOk =
    (mom.rsi50Pullback === "BEARISH_RESUME" ||
      (mom.macdMomentum === "BEARISH" &&
        mom.rsi >= 36 &&
        mom.rsi <= 55 &&
        tc.direction === "BAIXA" &&
        tc.bodyRatio >= 0.35)) &&
    reg.adx >= 20 &&
    reg.adx <= maxAdx &&
    tc.lowerWickRatio < 0.25;

  if (callDirOk && callFiboOrZone && callTriggerOk && !putDirOk) {
    const adxBonus = reg.adx >= 25 ? 4 : 2;
    const rsi50Bonus = mom.rsi50Pullback === "BULLISH_RESUME" ? 4 : 1;
    const ema200Bonus = reg.ema200Trend === "ABOVE" ? 3 : 0;
    const score = clampScore(78 + adxBonus + rsi50Bonus + ema200Bonus, 76, 97);
    const confidence = clampScore(71 + adxBonus + rsi50Bonus + ema200Bonus, 69, 95);
    return {
      groupId: "TREND_PULLBACK_PRO",
      label: def.label,
      shortLabel: def.shortLabel,
      badge: def.badge,
      signal: "CALL",
      score,
      confidence,
      patternLabel: `Pullback em Tendência de Alta (ADX ${reg.adx.toFixed(0)} + RSI ${mom.rsi.toFixed(0)})`,
      reasons: [
        `Tendência de alta com ADX ${reg.adx.toFixed(1)} e alinhamento de EMAs`,
        mom.vwapTouchRejection === "BULLISH_REJECTION"
          ? "Toque e defesa compradora na VWAP"
          : zones.callZoneHits[0] || "Recuo em zona de suporte/Fibonacci",
        mom.rsi50Pullback === "BULLISH_RESUME"
          ? `RSI retomando nível 50 (${mom.rsi.toFixed(1)})`
          : `MACD comprador + candle de retomada (RSI ${mom.rsi.toFixed(1)})`,
      ],
    };
  }

  if (putDirOk && putFiboOrZone && putTriggerOk && !callDirOk) {
    const adxBonus = reg.adx >= 25 ? 4 : 2;
    const rsi50Bonus = mom.rsi50Pullback === "BEARISH_RESUME" ? 4 : 1;
    const ema200Bonus = reg.ema200Trend === "BELOW" ? 3 : 0;
    const score = clampScore(78 + adxBonus + rsi50Bonus + ema200Bonus, 76, 97);
    const confidence = clampScore(71 + adxBonus + rsi50Bonus + ema200Bonus, 69, 95);
    return {
      groupId: "TREND_PULLBACK_PRO",
      label: def.label,
      shortLabel: def.shortLabel,
      badge: def.badge,
      signal: "PUT",
      score,
      confidence,
      patternLabel: `Pullback em Tendência de Baixa (ADX ${reg.adx.toFixed(0)} + RSI ${mom.rsi.toFixed(0)})`,
      reasons: [
        `Tendência de baixa com ADX ${reg.adx.toFixed(1)} e alinhamento de EMAs`,
        mom.vwapTouchRejection === "BEARISH_REJECTION"
          ? "Toque e rejeição vendedora na VWAP"
          : zones.putZoneHits[0] || "Recuo em zona de resistência/Fibonacci",
        mom.rsi50Pullback === "BEARISH_RESUME"
          ? `RSI retomando nível 50 (${mom.rsi.toFixed(1)})`
          : `MACD vendedor + candle de retomada (RSI ${mom.rsi.toFixed(1)})`,
      ],
    };
  }

  return null;
}

/**
 * Combo Defesa Institucional (Rejeição de Valor):
 * POC/VAH/VAL/Pivot/VWAP + Divergência (RSI/MACD/OBV) ou Absorção Real de Volume.
 */
function evaluateInstitutionalDefenseGroup(
  base: PatternEvaluationInput,
  isCrypto: boolean
): PatternGroupMatch | null {
  const def = getPatternGroupDefinition("INSTITUTIONAL_DEFENSE");
  const reg = base.marketRegime;
  const mom = base.momentum;
  const edge = base.institutionalEdge;
  const zones = base.institutionalZones;
  const tc = mom.triggerCandle;
  const maxChop = isCrypto ? 56 : 56;

  if (
    reg.choppinessIndex >= maxChop ||
    reg.adx < 12 ||
    reg.adx >= 26 ||
    reg.efficiencyRatio < 0.12 ||
    tc.rangeToAtr < 0.35 ||
    tc.bodyRatio < 0.08 ||
    tc.isClimaxBar ||
    zones.triggerCandleQuality === "OVEREXTENDED"
  ) {
    return null;
  }

  const callValueZone =
    zones.callZoneHits.some((h) => /Volume|POC|VAL|VAH/i.test(h)) ||
    edge.pivotPoints.callDefense ||
    mom.vwapTouchRejection === "BULLISH_REJECTION";
  const putValueZone =
    zones.putZoneHits.some((h) => /Volume|POC|VAL|VAH/i.test(h)) ||
    edge.pivotPoints.putDefense ||
    mom.vwapTouchRejection === "BEARISH_REJECTION";

  const callExhaustionOrFlow =
    mom.rsi <= 42 &&
    zones.triggerCandleQuality === "STRONG_REJECTION_CALL" &&
    (mom.divergence === "REGULAR_BULLISH" ||
      mom.macdDivergence === "REGULAR_BULLISH" ||
      mom.obvDivergence === "BULLISH" ||
      edge.volumeAbsorption.type === "BULLISH_ABSORPTION");

  const putExhaustionOrFlow =
    mom.rsi >= 58 &&
    zones.triggerCandleQuality === "STRONG_REJECTION_PUT" &&
    (mom.divergence === "REGULAR_BEARISH" ||
      mom.macdDivergence === "REGULAR_BEARISH" ||
      mom.obvDivergence === "BEARISH" ||
      edge.volumeAbsorption.type === "BEARISH_ABSORPTION");

  if (callValueZone && callExhaustionOrFlow && !zones.callWallObstacle && !putValueZone) {
    const hasDiv =
      mom.divergence === "REGULAR_BULLISH" ||
      mom.macdDivergence === "REGULAR_BULLISH" ||
      mom.obvDivergence === "BULLISH";
    const hasAbsorb = edge.volumeAbsorption.type === "BULLISH_ABSORPTION";
    if (reg.emaAlignment === "BEARISH" && reg.adx >= 30 && !hasAbsorb && mom.vwapTouchRejection !== "BULLISH_REJECTION") {
      return null;
    }
    const score = clampScore(78 + (hasDiv ? 5 : 2) + (hasAbsorb ? 4 : 0), 76, 97);
    const confidence = clampScore(70 + (hasDiv ? 5 : 2) + (hasAbsorb ? 4 : 0), 68, 95);
    return {
      groupId: "INSTITUTIONAL_DEFENSE",
      label: def.label,
      shortLabel: def.shortLabel,
      badge: def.badge,
      signal: "CALL",
      score,
      confidence,
      patternLabel: "Defesa Institucional (POC/VWAP/Pivot + Fluxo/Div.)",
      reasons: [
        mom.vwapTouchRejection === "BULLISH_REJECTION"
          ? "Rejeição compradora na VWAP"
          : edge.pivotPoints.callDefense
          ? "Suporte em Pivot Point clássico"
          : zones.callZoneHits.find((h) => /Volume|POC|VAL/i.test(h)) || "Defesa em Volume Profile POC",
        hasAbsorb
          ? edge.volumeAbsorption.description || "Absorção compradora de volume"
          : hasDiv
          ? "Divergência compradora confirmada (RSI/MACD/OBV)"
          : "Acumulação no OBV com pavio de defesa",
      ],
    };
  }

  if (putValueZone && putExhaustionOrFlow && !zones.putWallObstacle && !callValueZone) {
    const hasDiv =
      mom.divergence === "REGULAR_BEARISH" ||
      mom.macdDivergence === "REGULAR_BEARISH" ||
      mom.obvDivergence === "BEARISH";
    const hasAbsorb = edge.volumeAbsorption.type === "BEARISH_ABSORPTION";
    if (reg.emaAlignment === "BULLISH" && reg.adx >= 30 && !hasAbsorb && mom.vwapTouchRejection !== "BEARISH_REJECTION") {
      return null;
    }
    const score = clampScore(78 + (hasDiv ? 5 : 2) + (hasAbsorb ? 4 : 0), 76, 97);
    const confidence = clampScore(70 + (hasDiv ? 5 : 2) + (hasAbsorb ? 4 : 0), 68, 95);
    return {
      groupId: "INSTITUTIONAL_DEFENSE",
      label: def.label,
      shortLabel: def.shortLabel,
      badge: def.badge,
      signal: "PUT",
      score,
      confidence,
      patternLabel: "Defesa Institucional (POC/VWAP/Pivot + Fluxo/Div.)",
      reasons: [
        mom.vwapTouchRejection === "BEARISH_REJECTION"
          ? "Rejeição vendedora na VWAP"
          : edge.pivotPoints.putDefense
          ? "Resistência em Pivot Point clássico"
          : zones.putZoneHits.find((h) => /Volume|POC|VAH/i.test(h)) || "Defesa em Volume Profile POC",
        hasAbsorb
          ? edge.volumeAbsorption.description || "Absorção vendedora de volume"
          : hasDiv
          ? "Divergência vendedora confirmada (RSI/MACD/OBV)"
          : "Distribuição no OBV com pavio de rejeição",
      ],
    };
  }

  return null;
}

/**
 * Combo Explosão Pós-Compressão (Breakout):
 * Squeeze Bollinger dentro de Keltner -> Candle rompe com volume/OBV e alinhamento de EMAs.
 */
function evaluateSqueezeBreakoutGroup(
  base: PatternEvaluationInput,
  isCrypto: boolean
): PatternGroupMatch | null {
  const def = getPatternGroupDefinition("SQUEEZE_BREAKOUT");
  const bb = base.institutionalEdge.bollinger;
  const reg = base.marketRegime;
  const mom = base.momentum;
  const zones = base.institutionalZones;
  const maxChop = isCrypto ? 50 : 52;
  const tc = mom.triggerCandle;

  if (
    reg.choppinessIndex >= maxChop ||
    reg.adx < 18 ||
    tc.isClimaxBar ||
    zones.triggerCandleQuality === "OVEREXTENDED"
  ) {
    return null;
  }

  const bullBreak = bb.squeezeBreakout === "BULLISH_BREAKOUT";
  const bearBreak = bb.squeezeBreakout === "BEARISH_BREAKOUT";
  const highVolOrObvCall =
    mom.obvTrend === "ACCUMULATING" ||
    base.institutionalEdge.volumeAbsorption.type === "BULLISH_ABSORPTION" ||
    (mom.relativeVolume !== null && mom.relativeVolume >= 1.25);
  const highVolOrObvPut =
    mom.obvTrend === "DISTRIBUTING" ||
    base.institutionalEdge.volumeAbsorption.type === "BEARISH_ABSORPTION" ||
    (mom.relativeVolume !== null && mom.relativeVolume >= 1.25);

  if (
    bullBreak &&
    tc.direction === "ALTA" &&
    !tc.hasHeavyUpperRejection &&
    mom.rsi >= 50 &&
    mom.rsi <= 74 &&
    (reg.emaAlignment === "BULLISH" || base.trend.direction === "ALTA") &&
    highVolOrObvCall &&
    !zones.callWallObstacle
  ) {
    const score = clampScore(79 + (reg.adx >= 20 ? 4 : 0) + (mom.relativeVolume && mom.relativeVolume >= 1.4 ? 4 : 2), 77, 96);
    const confidence = clampScore(72 + (reg.adx >= 20 ? 4 : 0), 70, 94);
    return {
      groupId: "SQUEEZE_BREAKOUT",
      label: def.label,
      shortLabel: def.shortLabel,
      badge: def.badge,
      signal: "CALL",
      score,
      confidence,
      patternLabel: "Squeeze Breakout de Alta (BB/Keltner + Volume/EMA)",
      reasons: [
        "Explosão pós-compressão Bollinger/Keltner para cima",
        "EMAs e tendência alinhadas em alta",
        mom.obvTrend === "ACCUMULATING"
          ? "OBV confirmando acumulação no rompimento"
          : `Volume relativo elevado (${mom.relativeVolume?.toFixed(1) ?? "N/A"}x)`,
      ],
    };
  }

  if (
    bearBreak &&
    tc.direction === "BAIXA" &&
    !tc.hasHeavyLowerRejection &&
    mom.rsi <= 50 &&
    mom.rsi >= 26 &&
    (reg.emaAlignment === "BEARISH" || base.trend.direction === "BAIXA") &&
    highVolOrObvPut &&
    !zones.putWallObstacle
  ) {
    const score = clampScore(79 + (reg.adx >= 20 ? 4 : 0) + (mom.relativeVolume && mom.relativeVolume >= 1.4 ? 4 : 2), 77, 96);
    const confidence = clampScore(72 + (reg.adx >= 20 ? 4 : 0), 70, 94);
    return {
      groupId: "SQUEEZE_BREAKOUT",
      label: def.label,
      shortLabel: def.shortLabel,
      badge: def.badge,
      signal: "PUT",
      score,
      confidence,
      patternLabel: "Squeeze Breakout de Baixa (BB/Keltner + Volume/EMA)",
      reasons: [
        "Explosão pós-compressão Bollinger/Keltner para baixo",
        "EMAs e tendência alinhadas em baixa",
        mom.obvTrend === "DISTRIBUTING"
          ? "OBV confirmando distribuição no rompimento"
          : `Volume relativo elevado (${mom.relativeVolume?.toFixed(1) ?? "N/A"}x)`,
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
  const reg = base.marketRegime;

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
    case "RSI_50_PULLBACK":
      return {
        callReason:
          mom.rsi50Pullback === "BULLISH_RESUME"
            ? `RSI retomando nível 50 em alta (${mom.rsi.toFixed(1)})`
            : null,
        putReason:
          mom.rsi50Pullback === "BEARISH_RESUME"
            ? `RSI retomando nível 50 em baixa (${mom.rsi.toFixed(1)})`
            : null,
      };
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
    case "PIVOT_POINTS":
      return {
        callReason: base.institutionalEdge.pivotPoints.callDefense
          ? "Suporte em Pivot Point (S1/S2/P)"
          : null,
        putReason: base.institutionalEdge.pivotPoints.putDefense
          ? "Resistência em Pivot Point (R1/R2/P)"
          : null,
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
    case "EMA_200":
      return {
        callReason: reg.ema200Trend === "ABOVE" ? "Preço acima da EMA 200 macro" : null,
        putReason: reg.ema200Trend === "BELOW" ? "Preço abaixo da EMA 200 macro" : null,
      };
    case "VWAP_REJECTION":
      return {
        callReason:
          mom.vwapTouchRejection === "BULLISH_REJECTION"
            ? "Toque e defesa compradora na VWAP"
            : null,
        putReason:
          mom.vwapTouchRejection === "BEARISH_REJECTION"
            ? "Toque e rejeição vendedora na VWAP"
            : null,
      };
    case "OBV_FLOW":
      return {
        callReason:
          mom.obvDivergence === "BULLISH"
            ? "Divergência de Acumulação no OBV"
            : mom.obvTrend === "ACCUMULATING"
            ? "OBV em acumulação compradora"
            : null,
        putReason:
          mom.obvDivergence === "BEARISH"
            ? "Divergência de Distribuição no OBV"
            : mom.obvTrend === "DISTRIBUTING"
            ? "OBV em distribuição vendedora"
            : null,
      };
    case "SQUEEZE_BREAKOUT":
      return {
        callReason:
          bb.squeezeBreakout === "BULLISH_BREAKOUT"
            ? "Squeeze Breakout BB/Keltner Alta"
            : null,
        putReason:
          bb.squeezeBreakout === "BEARISH_BREAKOUT"
            ? "Squeeze Breakout BB/Keltner Baixa"
            : null,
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

export function resolveRegimeAutoPatternGroups(
  base: PatternEvaluationInput,
  asset?: string
): BuiltinPatternGroupId[] {
  const isCrypto = isCryptoAsset(asset || "");
  const reg = base.marketRegime;
  const bb = base.institutionalEdge.bollinger;
  const maxChop = isCrypto ? 55 : 56;

  if (
    (bb.squeezeBreakout === "BULLISH_BREAKOUT" || bb.squeezeBreakout === "BEARISH_BREAKOUT") &&
    reg.adx >= 18 &&
    reg.choppinessIndex < maxChop
  ) {
    return ["SQUEEZE_BREAKOUT", "TREND_PULLBACK_PRO", "SMC_STRUCTURE", "CONFLUENCE_SNIPER"];
  }

  if (
    reg.adx >= 20 &&
    reg.choppinessIndex < maxChop &&
    (base.trend.direction !== "LATERAL" || reg.adx >= 22)
  ) {
    return [
      "TREND_PULLBACK_PRO",
      "CONFLUENCE_SNIPER",
      "SMC_STRUCTURE",
      "INSTITUTIONAL_DEFENSE",
    ];
  }

  return ["RSI_BOLLINGER", "INSTITUTIONAL_DEFENSE", "FIBO_POC", "SMC_STRUCTURE"];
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
    const expectedCandleType = base.signal.signal === "CALL" ? "ALTA" : "BAIXA";
    const alignedCandlePattern = base.candlePatterns?.find((p) => p.type === expectedCandleType);
    const hasContraryCandlePattern = base.candlePatterns?.some(
      (p) => p.type !== "NEUTRO" && p.type !== expectedCandleType
    );
    if (!hasContraryCandlePattern) {
      matches.push({
        groupId: "CONFLUENCE_SNIPER",
        label: def.label,
        shortLabel: def.shortLabel,
        badge: def.badge,
        signal: base.signal.signal,
        score: clampScore(base.signal.score, 0, 100),
        confidence: clampScore(base.signal.confidence, 0, 100),
        patternLabel:
          alignedCandlePattern?.name ||
          base.confluences.factors?.[0] ||
          "Confluência Quantitativa",
        reasons: (base.signal.reasons || []).slice(0, 4),
      });
    }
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

  if (enabledSet.has("TREND_PULLBACK_PRO")) {
    const m = evaluateTrendPullbackProGroup(base, crypto);
    if (m) matches.push(m);
  }

  if (enabledSet.has("INSTITUTIONAL_DEFENSE")) {
    const m = evaluateInstitutionalDefenseGroup(base, crypto);
    if (m) matches.push(m);
  }

  if (enabledSet.has("SQUEEZE_BREAKOUT")) {
    const m = evaluateSqueezeBreakoutGroup(base, crypto);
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

  // Trava de Contradição Zero: se grupos ativos discordarem (CALL vs PUT na mesma vela), anula o sinal
  const hasCallMatch = matches.some((m) => m.signal === "CALL");
  const hasPutMatch = matches.some((m) => m.signal === "PUT");
  if (hasCallMatch && hasPutMatch) {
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

  // Todos os matches já estão na mesma direção -> ordena pelo mais forte e SOMA o peso dos grupos convergentes
  const sorted = [...matches].sort((a, b) => {
    const pa = priorityFor(a.groupId);
    const pb = priorityFor(b.groupId);
    const scoreA = a.score * 0.65 + a.confidence * 0.35 + pa * 0.25;
    const scoreB = b.score * 0.65 + b.confidence * 0.35 + pb * 0.25;
    return scoreB - scoreA;
  });

  const topMatch = sorted[0];
  const extraGroupBonus = Math.min(10, (sorted.length - 1) * 5);
  const mergedReasons = Array.from(
    new Set(sorted.flatMap((m) => m.reasons || []))
  ).slice(0, 6);

  const summedBestMatch: PatternGroupMatch =
    sorted.length >= 2
      ? {
          ...topMatch,
          score: clampScore(
            Math.max(...sorted.map((m) => m.score)) + extraGroupBonus,
            50,
            99
          ),
          confidence: clampScore(
            Math.max(...sorted.map((m) => m.confidence)) + extraGroupBonus,
            50,
            98
          ),
          patternLabel: `Multi-Confluência (${sorted.length} grupos): ${topMatch.patternLabel}`,
          reasons: mergedReasons,
        }
      : topMatch;

  const combinedLabel = sorted.map((m) => m.badge).join(" + ");

  return {
    enabledGroups,
    enabledCustomGroupIds: customGroups.map((g) => g.id),
    matches: sorted,
    bestMatch: summedBestMatch,
    combinedLabel,
  };
}
