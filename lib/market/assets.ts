export type AssetCategory = "Crypto" | "Forex" | "Commodities";

export interface AssetInfo {
  symbol: string;
  name: string;
  category: AssetCategory;
  icon: string;
  krakenPair: string;
  decimals: number;
  tick: number;
  basePrice: number;
  payout: number;
  popular?: boolean;
  /** Índices sintéticos internos de corretora (médias proprietárias não replicáveis 1:1 em mercado aberto) */
  isSyntheticIndex?: boolean;
}

export const ASSET_CATALOG: AssetInfo[] = [
  // --- ÍNDICES SINTÉTICOS INTERNOS DE CORRETORA (EXCLUÍDOS DOS SINAIS DE MERCADO ABERTO) ---
  {
    symbol: "IDX/USDT",
    name: "Crypto IDX (Sintético Ebinex)",
    category: "Crypto",
    icon: "⚡",
    krakenPair: "COMPOSITE",
    decimals: 2,
    tick: 0.01,
    basePrice: 3650.83,
    payout: 90,
    popular: false,
    isSyntheticIndex: true,
  },
  {
    symbol: "MEMX/USDT",
    name: "Meme Index (Sintético Ebinex)",
    category: "Crypto",
    icon: "🚀",
    krakenPair: "COMPOSITE_MEME",
    decimals: 4,
    tick: 0.0001,
    basePrice: 0.0035,
    payout: 90,
    popular: false,
    isSyntheticIndex: true,
  },
  {
    symbol: "BTC/USDT",
    name: "Bitcoin",
    category: "Crypto",
    icon: "₿",
    krakenPair: "XBTUSD",
    decimals: 2,
    tick: 15.0,
    basePrice: 83150.0,
    payout: 90,
    popular: true,
  },
  {
    symbol: "ETH/USDT",
    name: "Ethereum",
    category: "Crypto",
    icon: "Ξ",
    krakenPair: "ETHUSD",
    decimals: 2,
    tick: 0.8,
    basePrice: 2670.0,
    payout: 90,
    popular: true,
  },
  {
    symbol: "SOL/USDT",
    name: "Solana",
    category: "Crypto",
    icon: "◎",
    krakenPair: "SOLUSD",
    decimals: 2,
    tick: 0.1,
    basePrice: 117.8,
    payout: 90,
    popular: true,
  },
  {
    symbol: "BNB/USDT",
    name: "BNB (Binance)",
    category: "Crypto",
    icon: "🔶",
    krakenPair: "BNBUSD",
    decimals: 2,
    tick: 0.25,
    basePrice: 760.9,
    payout: 86,
    popular: true,
  },
  {
    symbol: "XRP/USDT",
    name: "Ripple",
    category: "Crypto",
    icon: "✕",
    krakenPair: "XRPUSD",
    decimals: 4,
    tick: 0.0008,
    basePrice: 1.485,
    payout: 85,
    popular: true,
  },
  {
    symbol: "DOGE/USDT",
    name: "Dogecoin",
    category: "Crypto",
    icon: "Ð",
    krakenPair: "DOGEUSD",
    decimals: 5,
    tick: 0.00008,
    basePrice: 0.0931,
    payout: 85,
  },
  {
    symbol: "ADA/USDT",
    name: "Cardano",
    category: "Crypto",
    icon: "₳",
    krakenPair: "ADAUSD",
    decimals: 5,
    tick: 0.00015,
    basePrice: 0.2435,
    payout: 85,
  },
  {
    symbol: "TRX/USDT",
    name: "TRON",
    category: "Crypto",
    icon: "🔺",
    krakenPair: "TRXUSD",
    decimals: 5,
    tick: 0.0002,
    basePrice: 0.3355,
    payout: 85,
  },
  {
    symbol: "LTC/USDT",
    name: "Litecoin",
    category: "Crypto",
    icon: "Ł",
    krakenPair: "LTCUSD",
    decimals: 2,
    tick: 0.05,
    basePrice: 68.87,
    payout: 86,
  },
  {
    symbol: "AVAX/USDT",
    name: "Avalanche",
    category: "Crypto",
    icon: "🔺",
    krakenPair: "AVAXUSD",
    decimals: 3,
    tick: 0.01,
    basePrice: 10.39,
    payout: 85,
  },
  {
    symbol: "LINK/USDT",
    name: "Chainlink",
    category: "Crypto",
    icon: "⬡",
    krakenPair: "LINKUSD",
    decimals: 3,
    tick: 0.01,
    basePrice: 15.14,
    payout: 85,
  },
  {
    symbol: "DOT/USDT",
    name: "Polkadot",
    category: "Crypto",
    icon: "●",
    krakenPair: "DOTUSD",
    decimals: 4,
    tick: 0.001,
    basePrice: 1.163,
    payout: 84,
  },
  {
    symbol: "NEAR/USDT",
    name: "NEAR Protocol",
    category: "Crypto",
    icon: "Ⓝ",
    krakenPair: "NEARUSD",
    decimals: 3,
    tick: 0.003,
    basePrice: 4.71,
    payout: 85,
  },
  {
    symbol: "SUI/USDT",
    name: "Sui",
    category: "Crypto",
    icon: "💧",
    krakenPair: "SUIUSD",
    decimals: 4,
    tick: 0.001,
    basePrice: 1.145,
    payout: 85,
  },
  {
    symbol: "TON/USDT",
    name: "Toncoin",
    category: "Crypto",
    icon: "💎",
    krakenPair: "TONUSD",
    decimals: 3,
    tick: 0.002,
    basePrice: 1.571,
    payout: 85,
  },
  {
    symbol: "SHIB/USDT",
    name: "Shiba Inu",
    category: "Crypto",
    icon: "🐕",
    krakenPair: "SHIBUSD",
    decimals: 8,
    tick: 0.00000005,
    basePrice: 0.00000563,
    payout: 83,
  },
  {
    symbol: "PEPE/USDT",
    name: "Pepe",
    category: "Crypto",
    icon: "🐸",
    krakenPair: "PEPEUSD",
    decimals: 8,
    tick: 0.00000004,
    basePrice: 0.00000414,
    payout: 83,
  },
  {
    symbol: "POL/USDT",
    name: "Polygon (MATIC)",
    category: "Crypto",
    icon: "💜",
    krakenPair: "POLUSD",
    decimals: 4,
    tick: 0.0002,
    basePrice: 0.1147,
    payout: 84,
  },
  {
    symbol: "TRUMP/USDT",
    name: "Official Trump",
    category: "Crypto",
    icon: "🇺🇸",
    krakenPair: "TRUMPUSD",
    decimals: 3,
    tick: 0.01,
    basePrice: 12.5,
    payout: 90,
  },

  // --- FOREX (MOEDAS GLOBAIS) ---
  {
    symbol: "EUR/USD",
    name: "Euro / Dólar Americano",
    category: "Forex",
    icon: "💶",
    krakenPair: "EURUSD",
    decimals: 5,
    tick: 0.00015,
    basePrice: 1.1368,
    payout: 87,
    popular: true,
  },
  {
    symbol: "GBP/USD",
    name: "Libra Esterlina / Dólar",
    category: "Forex",
    icon: "💷",
    krakenPair: "GBPUSD",
    decimals: 5,
    tick: 0.00018,
    basePrice: 1.3253,
    payout: 87,
    popular: true,
  },
  {
    symbol: "USD/JPY",
    name: "Dólar / Iene Japonês",
    category: "Forex",
    icon: "💴",
    krakenPair: "USDJPY",
    decimals: 3,
    tick: 0.035,
    basePrice: 156.84,
    payout: 85,
    popular: true,
  },
  {
    symbol: "AUD/USD",
    name: "Dólar Australiano / Dólar",
    category: "Forex",
    icon: "🇦🇺",
    krakenPair: "AUDUSD",
    decimals: 5,
    tick: 0.00014,
    basePrice: 0.7015,
    payout: 84,
  },
  {
    symbol: "USD/CAD",
    name: "Dólar / Dólar Canadense",
    category: "Forex",
    icon: "🇨🇦",
    krakenPair: "USDCAD",
    decimals: 5,
    tick: 0.00015,
    basePrice: 1.4178,
    payout: 84,
  },
  {
    symbol: "EUR/GBP",
    name: "Euro / Libra Esterlina",
    category: "Forex",
    icon: "🇪🇺",
    krakenPair: "EURGBP",
    decimals: 5,
    tick: 0.00012,
    basePrice: 0.8577,
    payout: 84,
  },
  {
    symbol: "USD/CHF",
    name: "Dólar / Franco Suíço",
    category: "Forex",
    icon: "🇨🇭",
    krakenPair: "USDCHF",
    decimals: 5,
    tick: 0.00013,
    basePrice: 0.8318,
    payout: 84,
  },
  {
    symbol: "EUR/JPY",
    name: "Euro / Iene Japonês",
    category: "Forex",
    icon: "🇯🇵",
    krakenPair: "EURJPY",
    decimals: 3,
    tick: 0.038,
    basePrice: 178.3,
    payout: 84,
  },
  {
    symbol: "NZD/USD",
    name: "Dólar Neozelandês / Dólar Americano",
    category: "Forex",
    icon: "🇳🇿",
    krakenPair: "NZDUSD",
    decimals: 5,
    tick: 0.00012,
    basePrice: 0.5890,
    payout: 85,
  },
  {
    symbol: "EUR/CAD",
    name: "Euro / Dólar Canadense",
    category: "Forex",
    icon: "🇨🇦",
    krakenPair: "EURCAD",
    decimals: 5,
    tick: 0.00015,
    basePrice: 1.4880,
    payout: 84,
  },
  {
    symbol: "CAD/JPY",
    name: "Dólar Canadense / Iene Japonês",
    category: "Forex",
    icon: "🇯🇵",
    krakenPair: "CADJPY",
    decimals: 3,
    tick: 0.035,
    basePrice: 108.50,
    payout: 83,
  },
  {
    symbol: "GBP/JPY",
    name: "Libra / Iene Japonês",
    category: "Forex",
    icon: "🇬🇧",
    krakenPair: "GBPJPY",
    decimals: 3,
    tick: 0.04,
    basePrice: 196.50,
    payout: 83,
    popular: true,
  },
  {
    symbol: "EUR/CHF",
    name: "Euro / Franco Suíço",
    category: "Forex",
    icon: "🇨🇭",
    krakenPair: "EURCHF",
    decimals: 5,
    tick: 0.00012,
    basePrice: 0.9350,
    payout: 83,
  },
  {
    symbol: "AUD/JPY",
    name: "Dólar Australiano / Iene Japonês",
    category: "Forex",
    icon: "🇦🇺",
    krakenPair: "AUDJPY",
    decimals: 3,
    tick: 0.03,
    basePrice: 98.50,
    payout: 83,
  },
  {
    symbol: "EUR/AUD",
    name: "Euro / Dólar Australiano",
    category: "Forex",
    icon: "🇪🇺",
    krakenPair: "EURAUD",
    decimals: 5,
    tick: 0.00016,
    basePrice: 1.6650,
    payout: 83,
  },
  {
    symbol: "CHF/JPY",
    name: "Franco Suíço / Iene Japonês",
    category: "Forex",
    icon: "🇨🇭",
    krakenPair: "CHFJPY",
    decimals: 3,
    tick: 0.035,
    basePrice: 173.20,
    payout: 83,
  },
  {
    symbol: "GBP/CHF",
    name: "Libra / Franco Suíço",
    category: "Forex",
    icon: "🇬🇧",
    krakenPair: "GBPCHF",
    decimals: 5,
    tick: 0.00015,
    basePrice: 1.1180,
    payout: 83,
  },
  {
    symbol: "NZD/JPY",
    name: "Dólar Neozelandês / Iene Japonês",
    category: "Forex",
    icon: "🇳🇿",
    krakenPair: "NZDJPY",
    decimals: 3,
    tick: 0.03,
    basePrice: 89.40,
    payout: 83,
  },
  {
    symbol: "AUD/CAD",
    name: "Dólar Australiano / Dólar Canadense",
    category: "Forex",
    icon: "🇦🇺",
    krakenPair: "AUDCAD",
    decimals: 5,
    tick: 0.00014,
    basePrice: 0.9050,
    payout: 83,
  },
  {
    symbol: "AUD/NZD",
    name: "Dólar Australiano / Dólar Neozelandês",
    category: "Forex",
    icon: "🇦🇺",
    krakenPair: "AUDNZD",
    decimals: 5,
    tick: 0.00014,
    basePrice: 1.1020,
    payout: 83,
  },

  // --- COMMODITIES / METAIS / ÍNDICES ABERTOS ---
  {
    symbol: "XAU/USD",
    name: "Ouro / Gold (Spot/Futuro)",
    category: "Commodities",
    icon: "🥇",
    krakenPair: "PAXGUSD",
    decimals: 2,
    tick: 0.45,
    basePrice: 4128.8,
    payout: 83,
    popular: true,
  },
  {
    symbol: "DXY",
    name: "US Dollar Index",
    category: "Commodities",
    icon: "💵",
    krakenPair: "DXY",
    decimals: 3,
    tick: 0.02,
    basePrice: 103.5,
    payout: 87,
    popular: true,
  },
];

// Aliases para compatibilidade reversa
export const ASSET_ALIASES: Record<string, string> = {
  "BTC/USD": "BTC/USDT",
  "ETH/USD": "ETH/USDT",
  "MATIC/USDT": "POL/USDT",
  "MATIC/USD": "POL/USDT",
  "SOL/USD": "SOL/USDT",
  "BNB/USD": "BNB/USDT",
  "XRP/USD": "XRP/USDT",
  "DOGE/USD": "DOGE/USDT",
  "LTC/USD": "LTC/USDT",
  "AVAX/USD": "AVAX/USDT",
};

export const DEFAULT_OPEN_MARKET_ASSET = "BTC/USDT";

export const OPEN_MARKET_CATALOG: AssetInfo[] = ASSET_CATALOG.filter(
  (a) => !a.isSyntheticIndex
);

export const SYNTHETIC_INDEX_CATALOG: AssetInfo[] = ASSET_CATALOG.filter(
  (a) => Boolean(a.isSyntheticIndex)
);

/** Catálogo completo com ativos de mercado aberto em primeiro lugar e índices sintéticos no final (menor prioridade). */
export const PRIORITIZED_CATALOG: AssetInfo[] = [
  ...OPEN_MARKET_CATALOG,
  ...SYNTHETIC_INDEX_CATALOG,
];

export const OPEN_MARKET_ASSETS: string[] = OPEN_MARKET_CATALOG.map((a) => a.symbol);

export const PRIORITIZED_ASSETS: string[] = PRIORITIZED_CATALOG.map((a) => a.symbol);

export const QUICK_OPEN_MARKET_ASSETS: string[] = [
  "BTC/USDT",
  "ETH/USDT",
  "SOL/USDT",
  "BNB/USDT",
  "XRP/USDT",
  "EUR/USD",
  "GBP/JPY",
  "XAU/USD",
];

export const DEFAULT_CRON_MIN_PAYOUT_PERCENT = 84;

/** Todos os 27 pares de mercado aberto da Ebinex (8 Criptos 85–90% + DXY 87% + Forex/Ouro 83–87%) */
export const EBINEX_PRIORITY_ASSETS: string[] = [
  "BTC/USDT",
  "ETH/USDT",
  "SOL/USDT",
  "XRP/USDT",
  "DOGE/USDT",
  "BNB/USDT",
  "ADA/USDT",
  "TRUMP/USDT",
  "XAU/USD",
  "DXY",
  "EUR/USD",
  "USD/CAD",
  "AUD/USD",
  "EUR/JPY",
  "GBP/JPY",
  "EUR/GBP",
  "EUR/CHF",
  "CAD/JPY",
  "AUD/JPY",
  "EUR/AUD",
  "EUR/CAD",
  "CHF/JPY",
  "GBP/CHF",
  "NZD/JPY",
  "AUD/CAD",
  "AUD/NZD",
  "NZD/USD",
];

export const SUPPORTED_ASSETS = ASSET_CATALOG.map((a) => a.symbol);

export const ASSET_LOOKUP = new Map<string, AssetInfo>(
  ASSET_CATALOG.map((a) => [a.symbol, a])
);

export function filterAssetsByMinPayout(
  assets: string[],
  minPayoutPercent: number
): string[] {
  if (!Number.isFinite(minPayoutPercent) || minPayoutPercent <= 0) {
    return assets;
  }
  return assets.filter((symbol) => {
    const upper = symbol.trim().toUpperCase();
    const resolved = ASSET_ALIASES[upper] || upper;
    const found = ASSET_LOOKUP.get(resolved);
    return (found?.payout ?? 85) >= minPayoutPercent;
  });
}

/** Subconjunto de alta rentabilidade (payout >= 84%: 16 pares, cortando os 11 pares fixos de 83%). */
export const EBINEX_HIGH_PAYOUT_ASSETS: string[] = filterAssetsByMinPayout(
  EBINEX_PRIORITY_ASSETS,
  DEFAULT_CRON_MIN_PAYOUT_PERCENT
);

export function resolveAssetSymbol(symbol: string): string {
  if (!symbol) return DEFAULT_OPEN_MARKET_ASSET;
  const upper = symbol.trim().toUpperCase();
  if (!upper) return DEFAULT_OPEN_MARKET_ASSET;
  if (ASSET_ALIASES[upper]) return ASSET_ALIASES[upper];
  if (ASSET_LOOKUP.has(upper)) return upper;
  return upper;
}

export function isSyntheticBrokerIndex(symbol: string): boolean {
  if (!symbol) return false;
  const resolved = resolveAssetSymbol(symbol);
  if (resolved === "IDX/USDT" || resolved === "MEMX/USDT") return true;
  const found = ASSET_LOOKUP.get(resolved);
  return Boolean(
    found?.isSyntheticIndex ||
      found?.krakenPair === "COMPOSITE" ||
      found?.krakenPair === "COMPOSITE_MEME"
  );
}

export function getAssetInfo(symbol: string): AssetInfo {
  const resolved = resolveAssetSymbol(symbol);
  const found = ASSET_LOOKUP.get(resolved);
  if (found) return found;

  const isJpy = resolved.includes("JPY");
  const isCrypto = resolved.includes("USDT") || resolved.includes("BTC") || resolved.includes("ETH");
  return {
    symbol: resolved,
    name: resolved,
    category: isCrypto ? "Crypto" : "Forex",
    icon: isCrypto ? "🪙" : "💱",
    krakenPair: resolved.replace("/", ""),
    decimals: isJpy ? 3 : 5,
    tick: 0.00015,
    basePrice: 1.0,
    payout: 85,
  };
}

export function getAssetMeta(asset: string) {
  const info = getAssetInfo(asset);
  return {
    base: info.basePrice,
    decimals: info.decimals,
    tick: info.tick,
  };
}
