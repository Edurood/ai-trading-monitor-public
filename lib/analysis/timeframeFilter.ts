export type MonitorTimeframeId = "M1" | "M2" | "M5" | "M15";

export interface TimeframeFilterConfig {
  enabledTimeframes: MonitorTimeframeId[];
  updatedAt?: string;
}

export const ALL_MONITOR_TIMEFRAMES: MonitorTimeframeId[] = [
  "M1",
  "M2",
  "M5",
  "M15",
];

export const TIMEFRAME_FILTER_STORAGE_KEY = "ai_trading_timeframe_filter_v1";
export const TIMEFRAME_FILTER_EVENT = "trading:timeframe-filter-changed";

export const DEFAULT_TIMEFRAME_FILTER_CONFIG: TimeframeFilterConfig = {
  enabledTimeframes: ["M1", "M5", "M15"],
};

export const TIMEFRAME_PRESETS: Array<{
  id: string;
  label: string;
  timeframes: MonitorTimeframeId[];
  description: string;
}> = [
  {
    id: "ONLY_M5",
    label: "Só M5",
    timeframes: ["M5"],
    description: "Foca 100% das análises e sinais apenas em velas de 5 minutos",
  },
  {
    id: "ONLY_M15",
    label: "Só M15",
    timeframes: ["M15"],
    description: "Foca apenas em operações estruturais de 15 minutos",
  },
  {
    id: "M5_M15",
    label: "M5 + M15",
    timeframes: ["M5", "M15"],
    description: "Foco de maior precisão em M5 e M15 (sem ruído de M1)",
  },
  {
    id: "M2_M5",
    label: "M2 + M5",
    timeframes: ["M2", "M5"],
    description: "Leitura rápida de 2 minutos combinada com 5 minutos",
  },
  {
    id: "M1_M5_M15",
    label: "M1 + M5 + M15 (Padrão)",
    timeframes: ["M1", "M5", "M15"],
    description: "Varredura completa padrão em M1, M5 e M15",
  },
];

export function normalizeTimeframeFilterConfig(
  input: Partial<TimeframeFilterConfig> | null | undefined
): TimeframeFilterConfig {
  if (!input || typeof input !== "object" || !Array.isArray(input.enabledTimeframes)) {
    return {
      enabledTimeframes: [...DEFAULT_TIMEFRAME_FILTER_CONFIG.enabledTimeframes],
    };
  }

  const validSet = new Set<MonitorTimeframeId>(ALL_MONITOR_TIMEFRAMES);
  const cleaned = ALL_MONITOR_TIMEFRAMES.filter((tf) =>
    input.enabledTimeframes!
      .map((t) => String(t).trim().toUpperCase() as MonitorTimeframeId)
      .filter((t) => validSet.has(t))
      .includes(tf)
  );

  return {
    enabledTimeframes:
      cleaned.length > 0
        ? cleaned
        : [...DEFAULT_TIMEFRAME_FILTER_CONFIG.enabledTimeframes],
    ...(typeof input.updatedAt === "string" ? { updatedAt: input.updatedAt } : {}),
  };
}

export function toggleTimeframeInConfig(
  current: TimeframeFilterConfig,
  tf: MonitorTimeframeId
): TimeframeFilterConfig {
  const normalized = normalizeTimeframeFilterConfig(current);
  const exists = normalized.enabledTimeframes.includes(tf);
  if (exists && normalized.enabledTimeframes.length <= 1) {
    return normalized;
  }
  const next = exists
    ? normalized.enabledTimeframes.filter((t) => t !== tf)
    : [...normalized.enabledTimeframes, tf];

  return normalizeTimeframeFilterConfig({
    enabledTimeframes: next,
    updatedAt: new Date().toISOString(),
  });
}

export function loadTimeframeFilterConfig(): TimeframeFilterConfig {
  if (typeof window === "undefined") {
    return { ...DEFAULT_TIMEFRAME_FILTER_CONFIG };
  }
  try {
    const raw = localStorage.getItem(TIMEFRAME_FILTER_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TIMEFRAME_FILTER_CONFIG };
    return normalizeTimeframeFilterConfig(
      JSON.parse(raw) as Partial<TimeframeFilterConfig>
    );
  } catch {
    return { ...DEFAULT_TIMEFRAME_FILTER_CONFIG };
  }
}

export function saveTimeframeFilterConfig(
  config: TimeframeFilterConfig
): TimeframeFilterConfig {
  const normalized = normalizeTimeframeFilterConfig({
    ...config,
    updatedAt: config.updatedAt || new Date().toISOString(),
  });
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(TIMEFRAME_FILTER_STORAGE_KEY, JSON.stringify(normalized));
      window.dispatchEvent(
        new CustomEvent(TIMEFRAME_FILTER_EVENT, { detail: normalized })
      );
    } catch {}
  }
  return normalized;
}
