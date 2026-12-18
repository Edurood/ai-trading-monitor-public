/**
 * lib/market/yahooFinance.ts
 *
 * Feed real e gratuito (sem chave de API) de velas OHLC intraday via Yahoo Finance
 * para todos os pares de Forex, Ouro (XAU/USD) e US Dollar Index (DXY) ativos na Ebinex.
 * Inclui guarda de frescor (freshness guard) para ignorar automaticamente Forex fechado no fim de semana.
 */

import type { Candle } from "@/components/AnalysisPipeline";

const YAHOO_SYMBOL_OVERRIDES: Record<string, string> = {
  "XAU/USD": "GC=F",
  "DXY": "DX-Y.NYB",
  "USDX": "DX-Y.NYB",
};

const YAHOO_INTERVAL_MAP: Record<string, { interval: string; range: string; tfSeconds: number }> = {
  M1: { interval: "1m", range: "2d", tfSeconds: 60 },
  M5: { interval: "5m", range: "5d", tfSeconds: 300 },
  M15: { interval: "15m", range: "5d", tfSeconds: 900 },
  M30: { interval: "30m", range: "1mo", tfSeconds: 1800 },
  H1: { interval: "60m", range: "1mo", tfSeconds: 3600 },
  H4: { interval: "60m", range: "3mo", tfSeconds: 3600 },
};

export function resolveYahooSymbol(asset: string): string | null {
  const upper = asset.trim().toUpperCase();
  if (YAHOO_SYMBOL_OVERRIDES[upper]) {
    return YAHOO_SYMBOL_OVERRIDES[upper];
  }
  // Pares de Forex padrão (ex.: EUR/USD -> EURUSD=X, GBP/JPY -> GBPJPY=X)
  if (/^[A-Z]{3}\/[A-Z]{3}$/.test(upper) && !upper.endsWith("/USDT")) {
    return `${upper.replace("/", "")}=X`;
  }
  return null;
}

interface YahooChartJson {
  chart?: {
    result?: Array<{
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
  };
}

function formatUtcDatetime(epochMs: number): string {
  return new Date(epochMs).toISOString().replace("T", " ").slice(0, 19);
}

/**
 * Busca velas OHLC reais do Yahoo Finance em ordem cronológica crescente (antigo -> recente).
 * Se `requireFresh` for true (padrão no Screener/Cron), descarta ativos parados/fechados (ex.: Forex no fim de semana).
 */
export async function fetchYahooFinanceCandles(params: {
  asset: string;
  timeframe: string;
  decimals: number;
  limit?: number;
  requireFresh?: boolean;
  timeoutMs?: number;
}): Promise<Candle[] | null> {
  const {
    asset,
    timeframe,
    decimals,
    limit = 500,
    requireFresh = true,
    timeoutMs = 2800,
  } = params;

  const yahooSymbol = resolveYahooSymbol(asset);
  if (!yahooSymbol) return null;

  const tfUpper = timeframe.toUpperCase();
  const cfg = YAHOO_INTERVAL_MAP[tfUpper] ?? YAHOO_INTERVAL_MAP.M5;
  // Range adaptativo: no Cron (limit <= 260) baixa metade do JSON para economizar CPU na Vercel;
  // no gráfico visual (limit >= 500) mantém histórico profundo completo (2d/5d).
  const effectiveRange =
    limit <= 260 && tfUpper === "M1"
      ? "1d"
      : limit <= 260 && (tfUpper === "M5" || tfUpper === "M15")
      ? "2d"
      : cfg.range;
  const enc = encodeURIComponent(yahooSymbol);
  const urls = [
    `https://query1.finance.yahoo.com/v8/finance/chart/${enc}?interval=${cfg.interval}&range=${effectiveRange}&includePrePost=true`,
    `https://query2.finance.yahoo.com/v8/finance/chart/${enc}?interval=${cfg.interval}&range=${effectiveRange}&includePrePost=true`,
  ];

  try {
    const json = await Promise.any(
      urls.map(async (url) => {
        const res = await fetch(url, {
          cache: "no-store",
          headers: {
            Accept: "application/json",
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const parsed = (await res.json()) as YahooChartJson;
        const result = parsed?.chart?.result?.[0];
        if (!result?.timestamp || result.timestamp.length < 25) {
          throw new Error("Insufficient Yahoo bars");
        }
        return result;
      })
    );

    const timestamps = json.timestamp ?? [];
    const quote = json.indicators?.quote?.[0];
    if (!quote?.open || !quote.high || !quote.low || !quote.close) return null;

    const candles: Candle[] = [];
    let lastValidEpochSec = 0;
    let lastBucketSec = -1;

    for (let i = 0; i < timestamps.length; i++) {
      const ts = timestamps[i];
      const o = quote.open[i];
      const h = quote.high[i];
      const l = quote.low[i];
      const c = quote.close[i];
      if (
        typeof ts !== "number" ||
        typeof o !== "number" ||
        typeof h !== "number" ||
        typeof l !== "number" ||
        typeof c !== "number" ||
        !Number.isFinite(o) ||
        !Number.isFinite(h) ||
        !Number.isFinite(l) ||
        !Number.isFinite(c) ||
        o <= 0 ||
        c <= 0
      ) {
        continue;
      }
      lastValidEpochSec = ts;
      const vol = quote.volume?.[i];
      const numVol = typeof vol === "number" && Number.isFinite(vol) ? vol : 0;
      const bucketSec =
        cfg.tfSeconds <= 3600 ? Math.floor(ts / cfg.tfSeconds) * cfg.tfSeconds : ts;

      if (candles.length > 0 && bucketSec === lastBucketSec) {
        const prev = candles[candles.length - 1];
        prev.high = Math.max(Number(prev.high), h).toFixed(decimals);
        prev.low = Math.min(Number(prev.low), l).toFixed(decimals);
        prev.close = c.toFixed(decimals);
        prev.volume = Math.max(Number(prev.volume ?? 0), numVol);
        continue;
      }

      lastBucketSec = bucketSec;
      candles.push({
        datetime: formatUtcDatetime(bucketSec * 1000),
        open: o.toFixed(decimals),
        high: h.toFixed(decimals),
        low: l.toFixed(decimals),
        close: c.toFixed(decimals),
        volume: numVol,
      });
    }

    if (candles.length < 25) return null;

    // Guarda de frescor estrita: evita operar em feeds atrasados 10-15 min ou mercado fechado
    if (requireFresh && lastValidEpochSec > 0) {
      const ageSec = Math.floor(Date.now() / 1000) - lastValidEpochSec;
      const maxAllowedAgeSec =
        cfg.tfSeconds <= 60
          ? 240
          : cfg.tfSeconds <= 300
          ? 480
          : Math.max(cfg.tfSeconds * 3, 900);
      if (ageSec > maxAllowedAgeSec) {
        return null;
      }
    }

    return candles.slice(-limit);
  } catch {
    return null;
  }
}
