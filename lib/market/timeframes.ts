export type TimeframeCategory = "SEGUNDOS" | "MINUTOS" | "HORAS" | "DIAS";

export interface TimeframeMeta {
  /** Identificador interno canônico (compatível com M1/M5/M15/M30/H1/H4) */
  id: string;
  /** Rótulo exibido ao usuário no estilo TradingView/Ebinex (1s, 1m, 1h, 1D, 1S, 1M...) */
  label: string;
  category: TimeframeCategory;
  stepSeconds: number;
  /** Timeframe base nativo para buscar na Binance antes de agregar (se diferente) */
  binanceBaseInterval: string;
  /** Fator de agregação em cima do intervalo base */
  aggregateFactor: number;
  /** Agregação por mês calendário (para 1M, 3M, 6M, 12M) */
  monthSpan?: number;
}

export const ALL_TIMEFRAMES: TimeframeMeta[] = [
  // SEGUNDOS
  { id: "S1", label: "1s", category: "SEGUNDOS", stepSeconds: 1, binanceBaseInterval: "1s", aggregateFactor: 1 },
  { id: "S5", label: "5s", category: "SEGUNDOS", stepSeconds: 5, binanceBaseInterval: "1s", aggregateFactor: 5 },
  { id: "S10", label: "10s", category: "SEGUNDOS", stepSeconds: 10, binanceBaseInterval: "1s", aggregateFactor: 10 },
  { id: "S15", label: "15s", category: "SEGUNDOS", stepSeconds: 15, binanceBaseInterval: "1s", aggregateFactor: 15 },
  { id: "S30", label: "30s", category: "SEGUNDOS", stepSeconds: 30, binanceBaseInterval: "1s", aggregateFactor: 30 },
  { id: "S45", label: "45s", category: "SEGUNDOS", stepSeconds: 45, binanceBaseInterval: "1s", aggregateFactor: 45 },

  // MINUTOS
  { id: "M1", label: "1m", category: "MINUTOS", stepSeconds: 60, binanceBaseInterval: "1m", aggregateFactor: 1 },
  { id: "M2", label: "2m", category: "MINUTOS", stepSeconds: 120, binanceBaseInterval: "1m", aggregateFactor: 2 },
  { id: "M3", label: "3m", category: "MINUTOS", stepSeconds: 180, binanceBaseInterval: "3m", aggregateFactor: 1 },
  { id: "M5", label: "5m", category: "MINUTOS", stepSeconds: 300, binanceBaseInterval: "5m", aggregateFactor: 1 },
  { id: "M10", label: "10m", category: "MINUTOS", stepSeconds: 600, binanceBaseInterval: "5m", aggregateFactor: 2 },
  { id: "M15", label: "15m", category: "MINUTOS", stepSeconds: 900, binanceBaseInterval: "15m", aggregateFactor: 1 },
  { id: "M30", label: "30m", category: "MINUTOS", stepSeconds: 1800, binanceBaseInterval: "30m", aggregateFactor: 1 },
  { id: "M45", label: "45m", category: "MINUTOS", stepSeconds: 2700, binanceBaseInterval: "15m", aggregateFactor: 3 },

  // HORAS
  { id: "H1", label: "1h", category: "HORAS", stepSeconds: 3600, binanceBaseInterval: "1h", aggregateFactor: 1 },
  { id: "H2", label: "2h", category: "HORAS", stepSeconds: 7200, binanceBaseInterval: "2h", aggregateFactor: 1 },
  { id: "H3", label: "3h", category: "HORAS", stepSeconds: 10800, binanceBaseInterval: "1h", aggregateFactor: 3 },
  { id: "H4", label: "4h", category: "HORAS", stepSeconds: 14400, binanceBaseInterval: "4h", aggregateFactor: 1 },

  // DIAS / SEMANAS / MESES
  { id: "D1", label: "1D", category: "DIAS", stepSeconds: 86400, binanceBaseInterval: "1d", aggregateFactor: 1 },
  { id: "W1", label: "1S", category: "DIAS", stepSeconds: 604800, binanceBaseInterval: "1w", aggregateFactor: 1 },
  { id: "MO1", label: "1M", category: "DIAS", stepSeconds: 2592000, binanceBaseInterval: "1M", aggregateFactor: 1, monthSpan: 1 },
  { id: "MO3", label: "3M", category: "DIAS", stepSeconds: 7776000, binanceBaseInterval: "1M", aggregateFactor: 3, monthSpan: 3 },
  { id: "MO6", label: "6M", category: "DIAS", stepSeconds: 15552000, binanceBaseInterval: "1M", aggregateFactor: 6, monthSpan: 6 },
  { id: "MO12", label: "12M", category: "DIAS", stepSeconds: 31536000, binanceBaseInterval: "1M", aggregateFactor: 12, monthSpan: 12 },
];

export const DEFAULT_FAVORITE_TIMEFRAME_IDS: string[] = [
  "M1",
  "M5",
  "M15",
  "M30",
  "H1",
  "H3",
  "H4",
  "D1",
];

export const FAVORITE_TIMEFRAMES_STORAGE_KEY = "ai_trading_favorite_timeframes_v1";

const BY_ID = new Map<string, TimeframeMeta>(ALL_TIMEFRAMES.map((t) => [t.id.toUpperCase(), t]));
const BY_LABEL_EXACT = new Map<string, TimeframeMeta>(ALL_TIMEFRAMES.map((t) => [t.label, t]));

/**
 * Resolve IDs internos (`M1`, `H3`, `D1`, `MO3`, `S15`) ou rótulos (`1m`, `1M`, `1D`, `1S`, `5s`).
 * Distingue corretamente `1m` (1 minuto) de `1M` (1 mês).
 */
export function resolveTimeframeMeta(input: string): TimeframeMeta {
  const trimmed = (input || "").trim();
  if (!trimmed) return BY_ID.get("M1")!;

  const exactLabel = BY_LABEL_EXACT.get(trimmed);
  if (exactLabel) return exactLabel;

  const upper = trimmed.toUpperCase();
  const byId = BY_ID.get(upper);
  if (byId) return byId;

  // Aliases comuns (ex.: 1W -> W1 / 1S, 1d -> D1)
  if (upper === "1W" || upper === "W") return BY_ID.get("W1")!;
  if (upper === "1D" || upper === "D") return BY_ID.get("D1")!;

  // Case-insensitive match para rótulos de segundos/minutos/horas (ex.: "5M" -> "5m" quando não for 1M/3M/6M/12M)
  const lower = trimmed.toLowerCase();
  const ci = ALL_TIMEFRAMES.find((t) => t.label.toLowerCase() === lower);
  if (ci) return ci;

  return BY_ID.get("M1")!;
}

export function getTimeframeLabel(tf: string): string {
  return resolveTimeframeMeta(tf).label;
}

export function getTimeframeStepSeconds(tf: string): number {
  return resolveTimeframeMeta(tf).stepSeconds;
}

export function getTimeframeStepMs(tf: string): number {
  return getTimeframeStepSeconds(tf) * 1000;
}

export function isSubMinuteTimeframe(tf: string): boolean {
  return resolveTimeframeMeta(tf).category === "SEGUNDOS";
}

export function loadFavoriteTimeframeIds(): string[] {
  if (typeof window === "undefined") return DEFAULT_FAVORITE_TIMEFRAME_IDS;
  try {
    const raw = localStorage.getItem(FAVORITE_TIMEFRAMES_STORAGE_KEY);
    if (!raw) return DEFAULT_FAVORITE_TIMEFRAME_IDS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const valid = parsed
        .map((item) => resolveTimeframeMeta(String(item)).id)
        .filter((id, idx, arr) => arr.indexOf(id) === idx);
      if (valid.length > 0) return valid;
    }
  } catch {}
  return DEFAULT_FAVORITE_TIMEFRAME_IDS;
}

export function saveFavoriteTimeframeIds(ids: string[]): string[] {
  const ordered = ALL_TIMEFRAMES.map((t) => t.id).filter((id) => ids.includes(id));
  const finalIds = ordered.length > 0 ? ordered : DEFAULT_FAVORITE_TIMEFRAME_IDS;
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(FAVORITE_TIMEFRAMES_STORAGE_KEY, JSON.stringify(finalIds));
    } catch {}
  }
  return finalIds;
}

export type GenericOhlcCandle = {
  datetime: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volume?: number | string;
};

function parseUtcMs(datetime: string): number {
  if (!datetime) return 0;
  let iso = datetime.trim();
  if (!iso.includes("T")) iso = iso.replace(" ", "T");
  if (!iso.endsWith("Z") && !/[+-]\d{2}:\d{2}$/.test(iso)) iso += "Z";
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

export function getTimeframeBucketStartMs(timestampMs: number, tf: string): number {
  const meta = resolveTimeframeMeta(tf);
  if (meta.monthSpan && meta.monthSpan >= 1) {
    const d = new Date(timestampMs);
    const year = d.getUTCFullYear();
    const month = d.getUTCMonth();
    const bucketMonth = Math.floor(month / meta.monthSpan) * meta.monthSpan;
    return Date.UTC(year, bucketMonth, 1, 0, 0, 0, 0);
  }
  const stepMs = meta.stepSeconds * 1000;
  return Math.floor(timestampMs / stepMs) * stepMs;
}

/**
 * Agrega candles de intervalo menor (ex.: 1s, 1m, 5m, 15m, 1h, 1M) para o timeframe alvo
 * (`5s`, `10s`, `15s`, `30s`, `45s`, `2m`, `10m`, `45m`, `3h`, `3M`, `6M`, `12M`).
 */
export function aggregateCandlesForTimeframe<T extends GenericOhlcCandle>(
  candles: T[],
  targetTimeframe: string,
  decimals = 5
): T[] {
  if (!candles || candles.length === 0) return candles;
  const meta = resolveTimeframeMeta(targetTimeframe);
  if (meta.aggregateFactor <= 1 && !meta.monthSpan) return candles;

  const buckets = new Map<number, T>();
  for (const c of candles) {
    const ms = parseUtcMs(c.datetime);
    if (ms <= 0) continue;
    const bucketMs = getTimeframeBucketStartMs(ms, meta.id);
    const open = Number(c.open);
    const high = Number(c.high);
    const low = Number(c.low);
    const close = Number(c.close);
    if (![open, high, low, close].every(Number.isFinite)) continue;

    const existing = buckets.get(bucketMs);
    if (!existing) {
      buckets.set(bucketMs, {
        ...c,
        datetime: new Date(bucketMs).toISOString().replace("T", " ").slice(0, 19),
        open: open.toFixed(decimals),
        high: high.toFixed(decimals),
        low: low.toFixed(decimals),
        close: close.toFixed(decimals),
        volume: Number.isFinite(Number(c.volume)) ? Number(c.volume) : 0,
      });
    } else {
      const prevHigh = Number(existing.high);
      const prevLow = Number(existing.low);
      existing.high = Math.max(prevHigh, high).toFixed(decimals);
      existing.low = Math.min(prevLow, low).toFixed(decimals);
      existing.close = close.toFixed(decimals);
      if (existing.volume !== undefined || c.volume !== undefined) {
        const prevVol = Number(existing.volume ?? 0);
        const curVol = Number(c.volume ?? 0);
        existing.volume = (Number.isFinite(prevVol) ? prevVol : 0) + (Number.isFinite(curVol) ? curVol : 0);
      }
    }
  }

  return Array.from(buckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, candle]) => candle);
}

export function filterTimeframesByQuery(query: string): TimeframeMeta[] {
  const q = query.trim();
  if (!q) return ALL_TIMEFRAMES;
  const lower = q.toLowerCase();
  return ALL_TIMEFRAMES.filter((t) => {
    // Prioriza distinção exata caso usuário digite maiúscula (ex.: "1M" vs "1m")
    if (q === "1M" || q === "3M" || q === "6M" || q === "12M" || q === "1D" || q === "1S") {
      return t.label.includes(q) || t.id.includes(q.toUpperCase());
    }
    return (
      t.label.toLowerCase().includes(lower) ||
      t.id.toLowerCase().includes(lower) ||
      t.category.toLowerCase().includes(lower)
    );
  });
}
