import {
  ASSET_LOOKUP,
  EBINEX_PRIORITY_ASSETS,
  resolveAssetSymbol,
} from "@/lib/market/assets";

export type PayoutFilterPresetId =
  | "ALL"
  | "NO_83"
  | "MIN_85"
  | "ONLY_90"
  | "CORE_TRIO"
  | "CUSTOM";

export interface PayoutFilterConfig {
  presetId: PayoutFilterPresetId;
  /** Grupos de payout habilitados (ex.: [90, 87, 86, 85, 84]) */
  enabledPayouts: number[];
  /** Opcional: restringe exatamente aos ativos escolhidos (ex.: ["BTC/USDT", "ETH/USDT", "SOL/USDT"]) */
  focusedAssets?: string[];
  updatedAt?: string;
}

export const PAYOUT_FILTER_STORAGE_KEY = "ai_trading_payout_filter_v1";
export const PAYOUT_FILTER_EVENT = "trading:payout-filter-changed";

export const CORE_90_CRYPTO_ASSETS: string[] = [
  "BTC/USDT",
  "ETH/USDT",
  "SOL/USDT",
];

/** Lista ordenada de grupos de payout reais existentes na fila prioritária da Ebinex. */
export const AVAILABLE_PAYOUT_TIERS: number[] = Array.from(
  new Set(
    EBINEX_PRIORITY_ASSETS.map((sym) => {
      const resolved = resolveAssetSymbol(sym);
      return ASSET_LOOKUP.get(resolved)?.payout ?? 85;
    })
  )
).sort((a, b) => b - a);

export const ALL_PAYOUT_TIERS: number[] = [...AVAILABLE_PAYOUT_TIERS];
export const NO_83_PAYOUT_TIERS: number[] = AVAILABLE_PAYOUT_TIERS.filter((p) => p >= 84);
export const MIN_85_PAYOUT_TIERS: number[] = AVAILABLE_PAYOUT_TIERS.filter((p) => p >= 85);
export const ONLY_90_PAYOUT_TIERS: number[] = AVAILABLE_PAYOUT_TIERS.filter((p) => p >= 90);

export const PAYOUT_PRESETS: Array<{
  id: Exclude<PayoutFilterPresetId, "CUSTOM">;
  label: string;
  shortLabel: string;
  description: string;
  enabledPayouts: number[];
  focusedAssets?: string[];
}> = [
  {
    id: "ALL",
    label: "Todos os pares",
    shortLabel: "Todos",
    description: "Ativa todos os grupos de payout (83% a 90%)",
    enabledPayouts: ALL_PAYOUT_TIERS,
  },
  {
    id: "NO_83",
    label: "Sem 83% (≥ 84%)",
    shortLabel: "Sem 83%",
    description: "Desativa os 11 pares de 83% e foca nos demais (84% a 90%)",
    enabledPayouts: NO_83_PAYOUT_TIERS,
  },
  {
    id: "MIN_85",
    label: "Payout ≥ 85%",
    shortLabel: "≥ 85%",
    description: "Foca apenas em pares de payout alto (85%, 86%, 87% e 90%)",
    enabledPayouts: MIN_85_PAYOUT_TIERS,
  },
  {
    id: "ONLY_90",
    label: "Só 90%",
    shortLabel: "Só 90%",
    description: "Foca exclusivamente nos pares de 90% (BTC, ETH, SOL, TRUMP)",
    enabledPayouts: ONLY_90_PAYOUT_TIERS,
  },
  {
    id: "CORE_TRIO",
    label: "BTC • ETH • SOL (90%)",
    shortLabel: "BTC/ETH/SOL",
    description: "Foco máximo apenas em BTC/USDT, ETH/USDT e SOL/USDT",
    enabledPayouts: ONLY_90_PAYOUT_TIERS,
    focusedAssets: CORE_90_CRYPTO_ASSETS,
  },
];

export const DEFAULT_PAYOUT_FILTER_CONFIG: PayoutFilterConfig = {
  presetId: "NO_83",
  enabledPayouts: NO_83_PAYOUT_TIERS,
};

function sameNumberSet(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((v) => setB.has(v));
}

export function normalizePayoutFilterConfig(
  input: Partial<PayoutFilterConfig> | null | undefined
): PayoutFilterConfig {
  if (!input || typeof input !== "object") {
    return { ...DEFAULT_PAYOUT_FILTER_CONFIG };
  }

  const focused = Array.isArray(input.focusedAssets)
    ? Array.from(
        new Set(
          input.focusedAssets
            .map((a) => resolveAssetSymbol(String(a || "")))
            .filter(Boolean)
        )
      )
    : undefined;

  if (focused && focused.length > 0 && input.presetId === "CORE_TRIO") {
    return {
      presetId: "CORE_TRIO",
      enabledPayouts: [...ONLY_90_PAYOUT_TIERS],
      focusedAssets: [...CORE_90_CRYPTO_ASSETS],
      updatedAt: typeof input.updatedAt === "string" ? input.updatedAt : undefined,
    };
  }

  const rawTiers = Array.isArray(input.enabledPayouts)
    ? Array.from(
        new Set(
          input.enabledPayouts
            .map((n) => Math.round(Number(n)))
            .filter((n) => AVAILABLE_PAYOUT_TIERS.includes(n))
        )
      ).sort((a, b) => b - a)
    : [...DEFAULT_PAYOUT_FILTER_CONFIG.enabledPayouts];

  const safeTiers = rawTiers.length > 0 ? rawTiers : [...DEFAULT_PAYOUT_FILTER_CONFIG.enabledPayouts];

  let presetId: PayoutFilterPresetId = "CUSTOM";
  if (focused && focused.length > 0) {
    presetId =
      focused.length === CORE_90_CRYPTO_ASSETS.length &&
      CORE_90_CRYPTO_ASSETS.every((a) => focused.includes(a))
        ? "CORE_TRIO"
        : "CUSTOM";
  } else if (sameNumberSet(safeTiers, ALL_PAYOUT_TIERS)) {
    presetId = "ALL";
  } else if (sameNumberSet(safeTiers, NO_83_PAYOUT_TIERS)) {
    presetId = "NO_83";
  } else if (sameNumberSet(safeTiers, MIN_85_PAYOUT_TIERS)) {
    presetId = "MIN_85";
  } else if (sameNumberSet(safeTiers, ONLY_90_PAYOUT_TIERS)) {
    presetId = "ONLY_90";
  }

  return {
    presetId,
    enabledPayouts: safeTiers,
    ...(focused && focused.length > 0 ? { focusedAssets: focused } : {}),
    ...(typeof input.updatedAt === "string" ? { updatedAt: input.updatedAt } : {}),
  };
}

export function getPayoutFilterFromPreset(
  presetId: Exclude<PayoutFilterPresetId, "CUSTOM">
): PayoutFilterConfig {
  const found = PAYOUT_PRESETS.find((p) => p.id === presetId) ?? PAYOUT_PRESETS[1];
  return {
    presetId: found.id,
    enabledPayouts: [...found.enabledPayouts],
    ...(found.focusedAssets ? { focusedAssets: [...found.focusedAssets] } : {}),
    updatedAt: new Date().toISOString(),
  };
}

export function togglePayoutTierInConfig(
  current: PayoutFilterConfig,
  tier: number
): PayoutFilterConfig {
  const normalized = normalizePayoutFilterConfig(current);
  // Se estava em modo restrito por ativos (ex.: BTC/ETH/SOL), ao clicar num grupo de payout alterna para grupos de payout
  const baseTiers = normalized.focusedAssets?.length
    ? normalized.enabledPayouts
    : normalized.enabledPayouts;
  const exists = baseTiers.includes(tier);
  if (exists && baseTiers.length <= 1) {
    // Nunca deixa zero grupos selecionados
    return normalized;
  }
  const nextTiers = exists
    ? baseTiers.filter((t) => t !== tier)
    : [...baseTiers, tier].sort((a, b) => b - a);
  return normalizePayoutFilterConfig({
    enabledPayouts: nextTiers,
    updatedAt: new Date().toISOString(),
  });
}

export function getAssetsInPayoutTier(
  tier: number,
  universe: string[] = EBINEX_PRIORITY_ASSETS
): string[] {
  return universe.filter((sym) => {
    const resolved = resolveAssetSymbol(sym);
    const info = ASSET_LOOKUP.get(resolved);
    return (info?.payout ?? 85) === tier;
  });
}

export function resolvePayoutFilterAssets(
  config: PayoutFilterConfig,
  universe: string[] = EBINEX_PRIORITY_ASSETS
): string[] {
  const normalized = normalizePayoutFilterConfig(config);
  if (normalized.focusedAssets && normalized.focusedAssets.length > 0) {
    const focusedSet = new Set(normalized.focusedAssets);
    const inUniverse = universe.filter((sym) => focusedSet.has(resolveAssetSymbol(sym)));
    return inUniverse.length > 0 ? inUniverse : normalized.focusedAssets;
  }
  const allowed = new Set(normalized.enabledPayouts);
  const filtered = universe.filter((sym) => {
    const resolved = resolveAssetSymbol(sym);
    const payout = ASSET_LOOKUP.get(resolved)?.payout ?? 85;
    return allowed.has(payout);
  });
  return filtered.length > 0 ? filtered : universe;
}

export function describePayoutFilter(config: PayoutFilterConfig): string {
  const normalized = normalizePayoutFilterConfig(config);
  const assets = resolvePayoutFilterAssets(normalized);
  if (normalized.presetId === "CORE_TRIO") {
    return `Focando só nos 3 pares 90%: ${assets.join(", ")}`;
  }
  if (normalized.presetId === "ALL") {
    return `Todos os ${assets.length} pares ativos (${AVAILABLE_PAYOUT_TIERS.slice().reverse().map((p) => `${p}%`).join(", ")})`;
  }
  return `Focando em ${assets.length} pares (${normalized.enabledPayouts.map((p) => `${p}%`).join(", ")})`;
}

export function loadPayoutFilterConfig(): PayoutFilterConfig {
  if (typeof window === "undefined") {
    return { ...DEFAULT_PAYOUT_FILTER_CONFIG };
  }
  try {
    const raw = localStorage.getItem(PAYOUT_FILTER_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PAYOUT_FILTER_CONFIG };
    return normalizePayoutFilterConfig(JSON.parse(raw) as Partial<PayoutFilterConfig>);
  } catch {
    return { ...DEFAULT_PAYOUT_FILTER_CONFIG };
  }
}

export function savePayoutFilterConfig(config: PayoutFilterConfig): PayoutFilterConfig {
  const normalized = normalizePayoutFilterConfig({
    ...config,
    updatedAt: config.updatedAt || new Date().toISOString(),
  });
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(PAYOUT_FILTER_STORAGE_KEY, JSON.stringify(normalized));
      window.dispatchEvent(
        new CustomEvent(PAYOUT_FILTER_EVENT, { detail: normalized })
      );
    } catch {}
  }
  return normalized;
}
