/**
 * Motor de Configuração Determinística de Estratégias
 * Em total conformidade com as Seções 27 e 74 do Contrato Mestre:
 * - Fatores configuráveis individualmente:
 *   ☑ Suportes, ☑ Resistências, ☑ Canais, ☑ Trendlines, ☑ Pullback,
 *   ☑ Market Structure, ☑ BOS, ☑ Reversal, ☑ Candle Patterns, ☑ Chart Patterns,
 *   ☑ Trend, ☑ Volatility.
 * - Quando um fator está desativado, ele NÃO contribui para a decisão daquela estratégia.
 * - Suporte a múltiplos perfis/presets de estratégia (Padrão Equilibrado, Pullback+Trend, Reversão+Padrão, Rompimento+BOS, Conservador).
 * - Parâmetros customizáveis de gates (minScore, minConfidence, minConfirmations).
 * - Auditabilidade total: cada decisão sabe quais fatores estavam ativos e inativos.
 */

export interface StrategyFactors {
  support: boolean;
  resistance: boolean;
  channels: boolean;
  trendlines: boolean;
  pullback: boolean;
  marketStructure: boolean;
  bos: boolean;
  reversal: boolean;
  candlePatterns: boolean;
  chartPatterns: boolean;
  trend: boolean;
  volatility: boolean;
  institutional?: boolean;
}

export interface StrategyWeights {
  trend: number;
  structure: number;
  bos: number;
  reversal: number;
  pullback: number;
  candlePatterns: number;
  chartPatterns: number;
  trendlines: number;
  confluence: number;
  volatility: number;
  multiTimeframe: number;
  institutional?: number;
  minRequiredDifferential?: number;
}

export const DEFAULT_STRATEGY_WEIGHTS: StrategyWeights = {
  trend: 1.0,
  structure: 1.0,
  bos: 1.0,
  reversal: 1.0,
  pullback: 1.0,
  candlePatterns: 1.0,
  chartPatterns: 1.0,
  trendlines: 1.0,
  confluence: 1.0,
  volatility: 1.0,
  multiTimeframe: 1.0,
  institutional: 1.0,
  minRequiredDifferential: 18,
};

export interface ScoringContribution {
  factor: string;
  dimension: string;
  rawScore: number;
  weight: number;
  finalScore: number;
  direction: "CALL" | "PUT";
  reason: string;
}

export interface StrategyConfig {
  id: string;
  name: string;
  description: string;
  factors: StrategyFactors;
  weights?: StrategyWeights;
  minScore: number;
  minConfidence: number;
  minConfirmations: number;
  allowedTimeframes: string[];
  preferredExpiration: number; // 1, 2, ou 3 velas
  isPreset?: boolean;
}

export const ALL_FACTORS_ENABLED: StrategyFactors = {
  support: true,
  resistance: true,
  channels: true,
  trendlines: true,
  pullback: true,
  marketStructure: true,
  bos: true,
  reversal: true,
  candlePatterns: true,
  chartPatterns: true,
  trend: true,
  volatility: true,
  institutional: true,
};

export const PRESET_STRATEGIES: Record<string, StrategyConfig> = {
  BALANCED: {
    id: "balanced",
    name: "Confluência Equilibrada (Padrão)",
    description: "Avalia todos os fatores institucionais com gates Sniper em mercado real (Score ≥ 74, Confiança ≥ 64%, ≥ 3 confirmações independentes).",
    factors: { ...ALL_FACTORS_ENABLED },
    weights: { ...DEFAULT_STRATEGY_WEIGHTS },
    minScore: 74,
    minConfidence: 64,
    minConfirmations: 3,
    allowedTimeframes: ["M1", "M5", "M15", "M30", "H1", "H4"],
    preferredExpiration: 1,
  },
  PULLBACK_TREND: {
    id: "pullback_trend",
    name: "Estratégia A: Trend + Pullback + Níveis",
    description: "Foco exclusivo em continuação de tendência com retração em suporte/resistência e confirmação por candlestick.",
    factors: {
      support: true,
      resistance: true,
      channels: false,
      trendlines: true,
      pullback: true,
      marketStructure: false,
      bos: false,
      reversal: false,
      candlePatterns: true,
      chartPatterns: false,
      trend: true,
      volatility: false,
    },
    weights: {
      ...DEFAULT_STRATEGY_WEIGHTS,
      trend: 1.25,
      pullback: 1.3,
      candlePatterns: 1.15,
      structure: 0.8,
      bos: 0.8,
    },
    minScore: 72,
    minConfidence: 60,
    minConfirmations: 2,
    allowedTimeframes: ["M1", "M5", "M15"],
    preferredExpiration: 2,
  },
  REVERSAL_EXHAUSTION: {
    id: "reversal_exhaustion",
    name: "Estratégia B: Reversão + Níveis Chave",
    description: "Foco em exaustão contra suporte/resistência, canais e figuras de reversão (Topos/Fundos Duplos).",
    factors: {
      support: true,
      resistance: true,
      channels: true,
      trendlines: true,
      pullback: false,
      marketStructure: false,
      bos: false,
      reversal: true,
      candlePatterns: true,
      chartPatterns: true,
      trend: false,
      volatility: true,
    },
    weights: {
      ...DEFAULT_STRATEGY_WEIGHTS,
      reversal: 1.4,
      chartPatterns: 1.25,
      candlePatterns: 1.2,
      trendlines: 1.1,
      trend: 0.7,
    },
    minScore: 74,
    minConfidence: 62,
    minConfirmations: 2,
    allowedTimeframes: ["M1", "M5", "M15"],
    preferredExpiration: 1,
  },
  BREAKOUT_BOS: {
    id: "breakout_bos",
    name: "Estratégia C: Rompimento Estrutural (BOS)",
    description: "Foco em Break of Structure (BOS), tendência e rompimento de canais/trendlines dinâmicas.",
    factors: {
      support: false,
      resistance: false,
      channels: true,
      trendlines: true,
      pullback: false,
      marketStructure: true,
      bos: true,
      reversal: false,
      candlePatterns: false,
      chartPatterns: true,
      trend: true,
      volatility: true,
    },
    weights: {
      ...DEFAULT_STRATEGY_WEIGHTS,
      bos: 1.4,
      structure: 1.2,
      trend: 1.15,
      chartPatterns: 1.2,
    },
    minScore: 72,
    minConfidence: 60,
    minConfirmations: 2,
    allowedTimeframes: ["M1", "M5", "M15", "M30"],
    preferredExpiration: 1,
  },
  CONSERVATIVE: {
    id: "conservative",
    name: "Conservadora de Alta Confluência",
    description: "Exige rigor máximo com pelo menos 2 confirmações independentes, score ≥ 76 e confiança ≥ 62%.",
    factors: { ...ALL_FACTORS_ENABLED },
    weights: {
      ...DEFAULT_STRATEGY_WEIGHTS,
      confluence: 1.3,
      structure: 1.2,
      trend: 1.2,
      minRequiredDifferential: 22,
    },
    minScore: 76,
    minConfidence: 62,
    minConfirmations: 2,
    allowedTimeframes: ["M1", "M5", "M15", "M30", "H1", "H4"],
    preferredExpiration: 1,
  },
  SNIPER_M5_M15: {
    id: "sniper_m5_m15",
    name: "🎯 Sniper M5/M15 (Alta Assertividade & Literatura)",
    description: "Modo Sniper rigoroso para operações em M5 e M15 com alta assertividade. Exige confluência tripla (Tendência alinhada + Retração em Suporte/Resistência + Barra de confirmação), score ≥ 78 e confiança ≥ 65%. Em caso de divergência, prioriza AGUARDAR para preservar a banca.",
    factors: {
      support: true,
      resistance: true,
      channels: true,
      trendlines: true,
      pullback: true,
      marketStructure: true,
      bos: true,
      reversal: false,
      candlePatterns: true,
      chartPatterns: true,
      trend: true,
      volatility: true,
      institutional: true,
    },
    weights: {
      ...DEFAULT_STRATEGY_WEIGHTS,
      confluence: 1.4,
      trend: 1.3,
      pullback: 1.3,
      candlePatterns: 1.25,
      structure: 1.2,
      bos: 1.2,
      institutional: 1.35,
      minRequiredDifferential: 25,
    },
    minScore: 78,
    minConfidence: 65,
    minConfirmations: 3,
    allowedTimeframes: ["M5", "M15"],
    preferredExpiration: 1,
  },
  INSTITUTIONAL_SMC_BROOKS: {
    id: "institutional_smc_brooks",
    name: "🏛️ Smart Money & Al Brooks (Institucional)",
    description: "Operações estritas em zonas de desequilíbrio institucional (Order Blocks, Fair Value Gaps não mitigados e retração de 2 pernas H2/L2 de Al Brooks).",
    factors: {
      support: true,
      resistance: true,
      channels: false,
      trendlines: false,
      pullback: true,
      marketStructure: true,
      bos: true,
      reversal: false,
      candlePatterns: true,
      chartPatterns: false,
      trend: true,
      volatility: true,
      institutional: true,
    },
    weights: {
      ...DEFAULT_STRATEGY_WEIGHTS,
      institutional: 1.5,
      structure: 1.3,
      bos: 1.25,
      pullback: 1.3,
      trend: 1.1,
      minRequiredDifferential: 22,
    },
    minScore: 75,
    minConfidence: 60,
    minConfirmations: 2,
    allowedTimeframes: ["M1", "M5", "M15"],
    preferredExpiration: 1,
  },
};

export const DEFAULT_STRATEGY_CONFIG: StrategyConfig = PRESET_STRATEGIES.BALANCED;

/**
 * Constrói uma estratégia personalizada a partir de overrides de fatores e parâmetros
 */
export function createCustomStrategy(
  id: string,
  name: string,
  factorOverrides?: Partial<StrategyFactors>,
  options?: Partial<Omit<StrategyConfig, "id" | "name" | "factors">>
): StrategyConfig {
  return {
    id,
    name,
    description: options?.description || `Estratégia personalizada: ${name}`,
    factors: {
      ...ALL_FACTORS_ENABLED,
      ...factorOverrides,
    },
    weights: {
      ...DEFAULT_STRATEGY_WEIGHTS,
      ...(options?.weights ?? {}),
    },
    minScore: options?.minScore ?? 55,
    minConfidence: options?.minConfidence ?? 45,
    minConfirmations: options?.minConfirmations ?? 1,
    allowedTimeframes: options?.allowedTimeframes ?? ["M1", "M5", "M15", "M30", "H1", "H4"],
    preferredExpiration: options?.preferredExpiration ?? 1,
  };
}

/**
 * Obtém a lista dos nomes legíveis dos fatores ativos em uma estratégia
 */
export function getActiveFactorNames(factors: StrategyFactors): string[] {
  const map: Record<keyof StrategyFactors, string> = {
    support: "Suportes",
    resistance: "Resistências",
    channels: "Canais",
    trendlines: "Trendlines",
    pullback: "Pullback",
    marketStructure: "Estrutura de Mercado",
    bos: "BOS",
    reversal: "Reversão",
    candlePatterns: "Padrões de Candles",
    chartPatterns: "Padrões Gráficos",
    trend: "Tendência",
    volatility: "Volatilidade",
    institutional: "Zonas Institucionais (SMC / Al Brooks)",
  };

  return (Object.keys(factors) as (keyof StrategyFactors)[])
    .filter((k) => factors[k])
    .map((k) => map[k]);
}

/**
 * Obtém a lista dos nomes legíveis dos fatores desativados em uma estratégia
 */
export function getDisabledFactorNames(factors: StrategyFactors): string[] {
  const map: Record<keyof StrategyFactors, string> = {
    support: "Suportes",
    resistance: "Resistências",
    channels: "Canais",
    trendlines: "Trendlines",
    pullback: "Pullback",
    marketStructure: "Estrutura de Mercado",
    bos: "BOS",
    reversal: "Reversão",
    candlePatterns: "Padrões de Candles",
    chartPatterns: "Padrões Gráficos",
    trend: "Tendência",
    volatility: "Volatilidade",
    institutional: "Zonas Institucionais (SMC / Al Brooks)",
  };

  return (Object.keys(factors) as (keyof StrategyFactors)[])
    .filter((k) => !factors[k])
    .map((k) => map[k]);
}

/**
 * Chave de armazenamento local para a estratégia ativa
 */
export const ACTIVE_STRATEGY_STORAGE_KEY = "ai_trading_active_strategy";

function getStorage(): Storage | null {
  if (typeof window !== "undefined" && window.localStorage) {
    return window.localStorage;
  }
  if (typeof globalThis !== "undefined" && (globalThis as unknown as { localStorage?: Storage }).localStorage) {
    return (globalThis as unknown as { localStorage: Storage }).localStorage;
  }
  return null;
}

/**
 * Carrega a estratégia ativa do localStorage ou retorna o padrão DEFAULT_STRATEGY_CONFIG
 */
export function loadActiveStrategy(): StrategyConfig {
  const storage = getStorage();
  if (!storage) {
    return DEFAULT_STRATEGY_CONFIG;
  }
  try {
    const raw = storage.getItem(ACTIVE_STRATEGY_STORAGE_KEY);
    if (!raw) return DEFAULT_STRATEGY_CONFIG;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && parsed.id && parsed.factors) {
      return {
        ...DEFAULT_STRATEGY_CONFIG,
        ...parsed,
        weights: {
          ...DEFAULT_STRATEGY_WEIGHTS,
          ...(parsed.weights || {}),
        },
        factors: {
          ...DEFAULT_STRATEGY_CONFIG.factors,
          ...(parsed.factors || {}),
        },
      };
    }
  } catch (err) {
    console.warn("Erro ao carregar estratégia do localStorage, usando padrão:", err);
  }
  return DEFAULT_STRATEGY_CONFIG;
}

/**
 * Salva a estratégia ativa no localStorage e dispara evento para sincronização
 */
export function saveActiveStrategy(strategy: StrategyConfig): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(ACTIVE_STRATEGY_STORAGE_KEY, JSON.stringify(strategy));
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(
        new CustomEvent("active-strategy-changed", { detail: strategy })
      );
    }
  } catch (err) {
    console.error("Falha ao salvar estratégia ativa no localStorage:", err);
  }
}

/**
 * Chave de armazenamento local para a biblioteca de estratégias customizadas
 */
export const CUSTOM_STRATEGIES_LIBRARY_STORAGE_KEY = "ai_trading_custom_strategies_library";

/**
 * Carrega a biblioteca de estratégias personalizadas salvas pelo usuário
 */
export function loadCustomStrategiesLibrary(): StrategyConfig[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(CUSTOM_STRATEGIES_LIBRARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((s): s is StrategyConfig => Boolean(s && s.id && s.name && s.factors));
    }
  } catch (err) {
    console.warn("Erro ao carregar biblioteca de estratégias do localStorage:", err);
  }
  return [];
}

/**
 * Salva uma estratégia customizada na biblioteca local e sincroniza assincronamente com o backend
 */
export function saveStrategyToLibrary(strategy: StrategyConfig): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const list = loadCustomStrategiesLibrary();
    const existingIndex = list.findIndex((s) => s.id.toLowerCase() === strategy.id.toLowerCase());
    let updatedList: StrategyConfig[];
    if (existingIndex >= 0) {
      updatedList = [...list];
      updatedList[existingIndex] = strategy;
    } else {
      updatedList = [strategy, ...list];
    }
    storage.setItem(CUSTOM_STRATEGIES_LIBRARY_STORAGE_KEY, JSON.stringify(updatedList));

    // Notifica outros componentes da atualização na biblioteca
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent("strategy-library-updated", { detail: updatedList }));
    }

    // Sincroniza em background com o endpoint de persistência (Supabase)
    if (typeof window !== "undefined" && typeof fetch === "function") {
      fetch("/api/strategies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ strategy }),
      }).catch((err) => {
        console.warn("Sincronização remota de estratégia falhou (offline):", err);
      });
    }
  } catch (err) {
    console.error("Erro ao salvar estratégia na biblioteca:", err);
  }
}

/**
 * Remove uma estratégia customizada da biblioteca local e do backend
 */
export function deleteStrategyFromLibrary(id: string): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const list = loadCustomStrategiesLibrary();
    const updatedList = list.filter((s) => s.id.toLowerCase() !== id.toLowerCase());
    storage.setItem(CUSTOM_STRATEGIES_LIBRARY_STORAGE_KEY, JSON.stringify(updatedList));

    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      window.dispatchEvent(new CustomEvent("strategy-library-updated", { detail: updatedList }));
    }

    if (typeof window !== "undefined" && typeof fetch === "function") {
      fetch(`/api/strategies?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      }).catch((err) => {
        console.warn("Exclusão remota da estratégia falhou (offline):", err);
      });
    }
  } catch (err) {
    console.error("Erro ao remover estratégia da biblioteca:", err);
  }
}

