export type ManagementModel =
  | "mao_fixa"
  | "soros"
  | "sorosgale"
  | "martingale"
  | "ciclos";

export type EntryMode = "percent_current" | "percent_initial" | "fixed";
export type BankrollCurrency = "BRL" | "USD";

export type BankrollSettings = {
  currency?: BankrollCurrency; // Moeda principal da banca ("BRL" = R$ | "USD" = $)
  initialBankroll: number;
  currentBankrollManual?: number;
  entryMode: EntryMode;
  entryPercent: number; // Porcentagem de cada entrada (Ex: 1%, 2%, 3%, 5%)
  fixedEntryValue: number; // Valor fixo de entrada (caso entryMode === 'fixed')
  stopWinPercent: number; // Meta diária em % (Ex: 3%, 5%, 10%)
  stopLossPercent: number; // Limite de perda em % (Ex: 5%, 10%, 15%)
  payoutPercent: number; // Payout da corretora em % (Ex: 85%)
  managementModel: ManagementModel;
  martingaleMultiplier: number; // Multiplicador de recuperação (Ex: 2.1)
  maxMartingaleSteps: number; // 0, 1 ou 2 gales
  sorosLevels: number; // Níveis de soros (Ex: 3 a 5)
  sorosReinvestmentPercent: number; // Reinvestimento de lucro no Soros (Ex: 100% ou 80%)
  cycleLevels: number; // Ciclos de proteção
  targetProfit: number; // Meta em valor financeiro
  riskPercent: number; // Risco por trade em %
  dollarRate: number; // Cotação USD/BRL
  operationsPerDay: number; // Operações estimadas por dia
};

export const DEFAULT_BANKROLL_SETTINGS: BankrollSettings = {
  currency: "BRL",
  initialBankroll: 1000,
  currentBankrollManual: 1000,
  entryMode: "percent_current",
  entryPercent: 2, // 2% da banca por operação
  fixedEntryValue: 20,
  stopWinPercent: 5, // Meta diária de 5%
  stopLossPercent: 10, // Stop loss diário de 10%
  payoutPercent: 85, // 85% de payout padrão
  managementModel: "soros",
  martingaleMultiplier: 2.1,
  maxMartingaleSteps: 1,
  sorosLevels: 3,
  sorosReinvestmentPercent: 100,
  cycleLevels: 2,
  targetProfit: 100,
  riskPercent: 2,
  dollarRate: 5.5,
  operationsPerDay: 5,
};

export const DEFAULT_BANKROLL_SETTINGS_USD: BankrollSettings = {
  ...DEFAULT_BANKROLL_SETTINGS,
  currency: "USD",
  initialBankroll: 200,
  currentBankrollManual: 200,
  fixedEntryValue: 5,
  targetProfit: 100,
  dollarRate: 5.69,
};

export function getDefaultBankrollSettings(
  currency: BankrollCurrency = "BRL"
): BankrollSettings {
  return currency === "USD"
    ? { ...DEFAULT_BANKROLL_SETTINGS_USD }
    : { ...DEFAULT_BANKROLL_SETTINGS };
}

/**
 * Fórmulas Matemáticas da Planilha de Gestão Profissional
 */

/**
 * Ponto de Equilíbrio Matemático (Breakeven WinRate):
 * Assertividade mínima necessária para não ter prejuízo dado o Payout da corretora.
 * Fórmula: Breakeven = (1 / (1 + (Payout / 100))) * 100
 */
export function calculateBreakevenWinRate(payoutPercent: number): number {
  if (payoutPercent <= 0) return 100;
  return Number(((1 / (1 + payoutPercent / 100)) * 100).toFixed(2));
}

/**
 * Expectativa Matemática de Retorno por Operação (EV - Expected Value):
 * EV = (WinRate% * Payout%) - (LossRate% * 100%)
 */
export function calculateExpectedValue(
  winRate: number,
  payoutPercent: number,
  entryAmount: number
): { evPercent: number; evCash: number } {
  const pWin = winRate / 100;
  const pLoss = 1 - pWin;
  const evPercent = pWin * payoutPercent - pLoss * 100;
  const evCash = (evPercent / 100) * entryAmount;
  return {
    evPercent: Number(evPercent.toFixed(2)),
    evCash: Number(evCash.toFixed(2)),
  };
}

/**
 * Projeção de Crescimento com Juros Compostos:
 * Saldo Final = Saldo Inicial * (1 + Taxa Diária %)^Dias
 */
export function calculateCompoundGrowth(
  initialBankroll: number,
  dailyPercent: number,
  days: number
): { day: number; bankroll: number; dailyProfit: number; totalProfit: number }[] {
  const list = [];
  let current = initialBankroll;
  const rate = dailyPercent / 100;

  for (let i = 1; i <= days; i++) {
    const profit = current * rate;
    current += profit;
    list.push({
      day: i,
      bankroll: Number(current.toFixed(2)),
      dailyProfit: Number(profit.toFixed(2)),
      totalProfit: Number((current - initialBankroll).toFixed(2)),
    });
  }
  return list;
}

/**
 * Tabela de Soros da Planilha:
 * Simula a evolução dos níveis de Soros com o reinvestimento de lucros.
 */
export function calculateSorosTable(
  baseEntry: number,
  payoutPercent: number,
  levels: number,
  reinvestmentPercent = 100
): { level: number; stake: number; profit: number; cumulativeProfit: number }[] {
  const table = [];
  let currentStake = baseEntry;
  let cumulative = 0;

  for (let lvl = 1; lvl <= levels; lvl++) {
    const profit = (currentStake * payoutPercent) / 100;
    cumulative += profit;
    table.push({
      level: lvl,
      stake: Number(currentStake.toFixed(2)),
      profit: Number(profit.toFixed(2)),
      cumulativeProfit: Number(cumulative.toFixed(2)),
    });
    // Próxima entrada = entrada base + (lucro * % de reinvestimento)
    currentStake = baseEntry + (profit * reinvestmentPercent) / 100;
  }

  return table;
}

/**
 * Tabela de Martingale da Planilha:
 * Calcula a progressão de recuperação controlada com multiplicador e acumulação de prejuízo.
 */
export function calculateMartingaleTable(
  baseEntry: number,
  payoutPercent: number,
  maxSteps: number,
  multiplier = 2.1
): { step: number; stake: number; totalRisk: number; netProfitOnWin: number }[] {
  const table = [];
  let accumulatedRisk = 0;
  let currentStake = baseEntry;

  for (let step = 0; step <= maxSteps; step++) {
    accumulatedRisk += currentStake;
    const grossReturn = (currentStake * payoutPercent) / 100;
    const netProfit = grossReturn - (accumulatedRisk - currentStake);

    table.push({
      step,
      stake: Number(currentStake.toFixed(2)),
      totalRisk: Number(accumulatedRisk.toFixed(2)),
      netProfitOnWin: Number(netProfit.toFixed(2)),
    });

    currentStake = currentStake * multiplier;
  }

  return table;
}

export const BANCA_STORAGE_KEY = "ai_trading_banca_settings";
export const BANCA_ACTIVE_CURRENCY_KEY = "ai_trading_banca_active_currency_v1";
export const BANCA_PROFILES_STORAGE_KEY = "ai_trading_banca_profiles_v1";
export const BANCA_ACTIVE_PROFILE_KEY = "ai_trading_banca_active_profile_v1";
export const DEFAULT_BANKROLL_PROFILE_ID = "default";

export interface BankrollProfileMeta {
  id: string;
  name: string;
  platform?: string;
  createdAt: string;
}

export const DEFAULT_BANKROLL_PROFILE: BankrollProfileMeta = {
  id: DEFAULT_BANKROLL_PROFILE_ID,
  name: "Banca Principal",
  platform: "Ebinex",
  createdAt: "2026-01-01T00:00:00.000Z",
};

function sanitizeProfileId(profileId?: string | null): string {
  const raw = (profileId || "").trim();
  if (!raw || raw === DEFAULT_BANKROLL_PROFILE_ID) return DEFAULT_BANKROLL_PROFILE_ID;
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function getProfileKeySuffix(profileId?: string | null): string {
  const safeId = sanitizeProfileId(profileId);
  return safeId === DEFAULT_BANKROLL_PROFILE_ID ? "" : `__p_${safeId}`;
}

export function getActiveCurrencyStorageKey(profileId?: string | null): string {
  return `${BANCA_ACTIVE_CURRENCY_KEY}${getProfileKeySuffix(profileId)}`;
}

export function getBankrollStorageKey(
  currency: BankrollCurrency,
  profileId?: string | null
): string {
  const base =
    currency === "USD" ? `${BANCA_STORAGE_KEY}_usd` : `${BANCA_STORAGE_KEY}_brl`;
  return `${base}${getProfileKeySuffix(profileId)}`;
}

function getStorage(): Storage | null {
  if (typeof window !== "undefined" && window.localStorage) {
    return window.localStorage;
  }
  if (typeof localStorage !== "undefined") {
    return localStorage;
  }
  return null;
}

const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {}
  });
}

export function loadBankrollProfiles(): BankrollProfileMeta[] {
  const storage = getStorage();
  if (!storage) return [DEFAULT_BANKROLL_PROFILE];
  try {
    const raw = storage.getItem(BANCA_PROFILES_STORAGE_KEY);
    if (!raw) return [DEFAULT_BANKROLL_PROFILE];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [DEFAULT_BANKROLL_PROFILE];
    }
    const valid = parsed.filter(
      (item): item is BankrollProfileMeta =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof item.id === "string" &&
        item.id.trim().length > 0 &&
        typeof item.name === "string" &&
        item.name.trim().length > 0
    );
    return valid.length > 0 ? valid : [DEFAULT_BANKROLL_PROFILE];
  } catch {
    return [DEFAULT_BANKROLL_PROFILE];
  }
}

export function saveBankrollProfiles(profiles: BankrollProfileMeta[]): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const normalized = profiles.length > 0 ? profiles : [DEFAULT_BANKROLL_PROFILE];
    storage.setItem(BANCA_PROFILES_STORAGE_KEY, JSON.stringify(normalized));
  } catch {}
}

export function getActiveBankrollProfileId(): string {
  const storage = getStorage();
  if (!storage) return DEFAULT_BANKROLL_PROFILE_ID;
  try {
    const saved = storage.getItem(BANCA_ACTIVE_PROFILE_KEY);
    if (!saved) return DEFAULT_BANKROLL_PROFILE_ID;
    const profiles = loadBankrollProfiles();
    if (profiles.some((p) => p.id === saved)) return saved;
    return profiles[0]?.id ?? DEFAULT_BANKROLL_PROFILE_ID;
  } catch {
    return DEFAULT_BANKROLL_PROFILE_ID;
  }
}

export function getActiveBankrollProfile(): BankrollProfileMeta {
  const id = getActiveBankrollProfileId();
  const profiles = loadBankrollProfiles();
  return profiles.find((p) => p.id === id) ?? profiles[0] ?? DEFAULT_BANKROLL_PROFILE;
}

function readLegacyBankrollCurrency(storage: Storage): BankrollCurrency | null {
  try {
    const raw = storage.getItem(BANCA_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BankrollSettings>;
    return parsed.currency === "USD" ? "USD" : "BRL";
  } catch {
    return null;
  }
}

export function getActiveBankrollCurrency(profileId?: string | null): BankrollCurrency {
  const storage = getStorage();
  if (!storage) return "BRL";
  try {
    const targetProfile = sanitizeProfileId(profileId ?? getActiveBankrollProfileId());
    const saved = storage.getItem(getActiveCurrencyStorageKey(targetProfile));
    if (saved === "USD" || saved === "BRL") return saved;
    if (targetProfile === DEFAULT_BANKROLL_PROFILE_ID) {
      const legacy = readLegacyBankrollCurrency(storage);
      return legacy ?? "BRL";
    }
    return "BRL";
  } catch {
    return "BRL";
  }
}

export function subscribeBankroll(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (
      !event.key ||
      event.key === BANCA_STORAGE_KEY ||
      event.key.startsWith(`${BANCA_ACTIVE_CURRENCY_KEY}`) ||
      event.key.startsWith(`${BANCA_STORAGE_KEY}_`) ||
      event.key === BANCA_PROFILES_STORAGE_KEY ||
      event.key === BANCA_ACTIVE_PROFILE_KEY
    ) {
      cachedCacheKey = null;
      listener();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

let cachedSettings: BankrollSettings = DEFAULT_BANKROLL_SETTINGS;
let cachedCacheKey: string | null = null;

export function loadBankrollSettingsForCurrency(
  currency: BankrollCurrency,
  profileId?: string | null
): BankrollSettings {
  const targetProfile = sanitizeProfileId(profileId ?? getActiveBankrollProfileId());
  const defaults = getDefaultBankrollSettings(currency);
  const storage = getStorage();
  if (!storage) return defaults;
  try {
    const perCurrencyRaw = storage.getItem(getBankrollStorageKey(currency, targetProfile));
    if (perCurrencyRaw) {
      return {
        ...defaults,
        ...JSON.parse(perCurrencyRaw),
        currency,
      };
    }
    // Migração segura de 1 única vez apenas para a banca principal ("default")
    if (targetProfile === DEFAULT_BANKROLL_PROFILE_ID) {
      const legacyRaw = storage.getItem(BANCA_STORAGE_KEY);
      if (legacyRaw) {
        const legacyParsed = JSON.parse(legacyRaw) as Partial<BankrollSettings>;
        const legacyCurrency: BankrollCurrency =
          legacyParsed.currency === "USD" ? "USD" : "BRL";
        if (legacyCurrency === currency) {
          return {
            ...defaults,
            ...legacyParsed,
            currency,
          };
        }
      }
    }
    return defaults;
  } catch {
    return defaults;
  }
}

export function getBankrollSnapshot(): BankrollSettings {
  const storage = getStorage();
  if (!storage) return DEFAULT_BANKROLL_SETTINGS;
  try {
    const activeProfileId = getActiveBankrollProfileId();
    const activeCurrency = getActiveBankrollCurrency(activeProfileId);
    const perCurrencyRaw = storage.getItem(
      getBankrollStorageKey(activeCurrency, activeProfileId)
    );
    const legacyRaw =
      !perCurrencyRaw && activeProfileId === DEFAULT_BANKROLL_PROFILE_ID
        ? storage.getItem(BANCA_STORAGE_KEY)
        : null;
    const cacheKey = `${activeProfileId}::${activeCurrency}::${perCurrencyRaw ?? ""}::${legacyRaw ?? ""}`;
    if (cacheKey !== cachedCacheKey) {
      cachedCacheKey = cacheKey;
      cachedSettings = loadBankrollSettingsForCurrency(activeCurrency, activeProfileId);
    }
    return cachedSettings;
  } catch {
    return DEFAULT_BANKROLL_SETTINGS;
  }
}

export function getBankrollServerSnapshot(): BankrollSettings {
  return DEFAULT_BANKROLL_SETTINGS;
}

/**
 * Invalida o cache interno e notifica todos os assinantes (useSyncExternalStore / BankrollExecutionBar)
 * após sincronização externa da nuvem.
 */
export function notifyBankrollExternalSync(): void {
  cachedCacheKey = null;
  notifyListeners();
}

export function loadBankrollSettings(
  currency?: BankrollCurrency,
  profileId?: string | null
): BankrollSettings {
  if (currency) return loadBankrollSettingsForCurrency(currency, profileId);
  if (profileId) {
    return loadBankrollSettingsForCurrency(getActiveBankrollCurrency(profileId), profileId);
  }
  return getBankrollSnapshot();
}

export function saveBankrollSettings(
  settings: BankrollSettings,
  profileId?: string | null
): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const targetProfile = sanitizeProfileId(profileId ?? getActiveBankrollProfileId());
    const targetCurrency: BankrollCurrency =
      settings.currency === "USD" || settings.currency === "BRL"
        ? settings.currency
        : getActiveBankrollCurrency(targetProfile);
    const normalized: BankrollSettings = {
      ...getDefaultBankrollSettings(targetCurrency),
      ...settings,
      currency: targetCurrency,
    };
    const raw = JSON.stringify(normalized);
    storage.setItem(getBankrollStorageKey(targetCurrency, targetProfile), raw);
    storage.setItem(getActiveCurrencyStorageKey(targetProfile), targetCurrency);
    if (targetProfile === getActiveBankrollProfileId()) {
      cachedCacheKey = `${targetProfile}::${targetCurrency}::${raw}::`;
      cachedSettings = normalized;
      notifyListeners();
    }
  } catch {}
}

/**
 * Alterna entre a carteira independente em Real (BRL) e a carteira independente em Dólar (USD)
 * dentro da banca ativa sem converter nem sobrescrever os valores da outra moeda.
 */
export function switchBankrollCurrency(
  nextCurrency: BankrollCurrency,
  profileId?: string | null
): BankrollSettings {
  const storage = getStorage();
  if (!storage) return getDefaultBankrollSettings(nextCurrency);
  try {
    const targetProfile = sanitizeProfileId(profileId ?? getActiveBankrollProfileId());
    const currentCurrency = getActiveBankrollCurrency(targetProfile);
    if (!storage.getItem(getBankrollStorageKey(currentCurrency, targetProfile))) {
      const currentData = loadBankrollSettingsForCurrency(currentCurrency, targetProfile);
      storage.setItem(
        getBankrollStorageKey(currentCurrency, targetProfile),
        JSON.stringify(currentData)
      );
    }
    storage.setItem(getActiveCurrencyStorageKey(targetProfile), nextCurrency);
    const nextSettings = loadBankrollSettingsForCurrency(nextCurrency, targetProfile);
    if (targetProfile === getActiveBankrollProfileId()) {
      cachedCacheKey = null;
      cachedSettings = nextSettings;
      notifyListeners();
    }
    return nextSettings;
  } catch {
    return getDefaultBankrollSettings(nextCurrency);
  }
}

export function switchBankrollProfile(profileId: string): BankrollProfileMeta {
  const profiles = loadBankrollProfiles();
  const target = profiles.find((p) => p.id === profileId) ?? profiles[0] ?? DEFAULT_BANKROLL_PROFILE;
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(BANCA_ACTIVE_PROFILE_KEY, target.id);
    } catch {}
  }
  cachedCacheKey = null;
  notifyListeners();
  return target;
}

export function createBankrollProfile(params: {
  name: string;
  platform?: string;
  currency?: BankrollCurrency;
  initialBankroll?: number;
}): BankrollProfileMeta {
  const trimmedName = params.name.trim().slice(0, 48) || "Nova Banca";
  const trimmedPlatform = params.platform?.trim().slice(0, 32) || undefined;
  const currency: BankrollCurrency = params.currency === "USD" ? "USD" : "BRL";
  const slug = trimmedName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 18) || "banca";
  const id = `${slug}_${Date.now().toString(36)}`;

  const profile: BankrollProfileMeta = {
    id,
    name: trimmedName,
    platform: trimmedPlatform,
    createdAt: new Date().toISOString(),
  };

  const existing = loadBankrollProfiles();
  saveBankrollProfiles([...existing, profile]);

  const defaults = getDefaultBankrollSettings(currency);
  const safeInitial =
    typeof params.initialBankroll === "number" &&
    Number.isFinite(params.initialBankroll) &&
    params.initialBankroll > 0
      ? params.initialBankroll
      : defaults.initialBankroll;

  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(getActiveCurrencyStorageKey(id), currency);
      storage.setItem(
        getBankrollStorageKey(currency, id),
        JSON.stringify({
          ...defaults,
          currency,
          initialBankroll: safeInitial,
          currentBankrollManual: safeInitial,
          fixedEntryValue: Number(Math.max(1, safeInitial * (defaults.entryPercent / 100)).toFixed(2)),
        })
      );
      const otherCurrency: BankrollCurrency = currency === "USD" ? "BRL" : "USD";
      storage.setItem(
        getBankrollStorageKey(otherCurrency, id),
        JSON.stringify(getDefaultBankrollSettings(otherCurrency))
      );
      storage.setItem(
        getGerenStorageKey(currency, id),
        JSON.stringify({
          ...getDefaultGerenState(currency),
          goalBankroll: Number((safeInitial * 2).toFixed(2)),
        })
      );
      storage.setItem(
        getGerenStorageKey(otherCurrency, id),
        JSON.stringify(getDefaultGerenState(otherCurrency))
      );
    } catch {}
  }

  return switchBankrollProfile(id);
}

export function renameBankrollProfile(
  profileId: string,
  nextName: string,
  nextPlatform?: string
): BankrollProfileMeta[] {
  const trimmed = nextName.trim().slice(0, 48);
  const profiles = loadBankrollProfiles();
  if (!trimmed) return profiles;
  const updated = profiles.map((p) =>
    p.id === profileId
      ? {
          ...p,
          name: trimmed,
          platform: nextPlatform !== undefined ? nextPlatform.trim().slice(0, 32) || undefined : p.platform,
        }
      : p
  );
  saveBankrollProfiles(updated);
  cachedCacheKey = null;
  notifyListeners();
  return updated;
}

export function deleteBankrollProfile(profileId: string): BankrollProfileMeta[] {
  const profiles = loadBankrollProfiles();
  if (profiles.length <= 1) return profiles;
  const filtered = profiles.filter((p) => p.id !== profileId);
  if (filtered.length === 0) return profiles;

  saveBankrollProfiles(filtered);
  const storage = getStorage();
  if (storage && profileId !== DEFAULT_BANKROLL_PROFILE_ID) {
    try {
      storage.removeItem(getActiveCurrencyStorageKey(profileId));
      storage.removeItem(getBankrollStorageKey("BRL", profileId));
      storage.removeItem(getBankrollStorageKey("USD", profileId));
      storage.removeItem(getGerenStorageKey("BRL", profileId));
      storage.removeItem(getGerenStorageKey("USD", profileId));
      storage.removeItem(`ai_trading_real_trades_v1_brl${getProfileKeySuffix(profileId)}`);
      storage.removeItem(`ai_trading_real_trades_v1_usd${getProfileKeySuffix(profileId)}`);
    } catch {}
  }

  if (getActiveBankrollProfileId() === profileId) {
    switchBankrollProfile(filtered[0].id);
  } else {
    cachedCacheKey = null;
    notifyListeners();
  }
  return filtered;
}

/* ============================================================================
 * MOTOR FIEL À PLANILHA "GEREN - Copia.xlsx" (GEREN B10 + 5x / 10x / 18x)
 * Todas as fórmulas replicam 1:1 as células das abas GEREN B10 e 5x/10x/18x.
 * ============================================================================ */

export interface GerenDailyInput {
  initialOverride?: number | null;
  finalBankroll?: number | null;
}

export interface GerenMonthlyEntry {
  monthIndex: number; // 1..12
  month: string;
  loss: number;
  gain: number;
  notes: string;
}

export interface GerenSpreadsheetState {
  goalBankroll: number; // E8: Meta de Ganho (ex: 1500)
  sorosInitialValue: number; // D26: Valor inicial do Soros Nível 4 (ex: 5)
  sorosPayoutPercent: number; // E33: Payout do Soros Nível 4 (ex: 87%)
  multiXFirstEntry: number; // W6 / H4: 1° Entrada do Gerenciamento 5x/10x/18x (ex: 3)
  multiXPayoutPercent: number; // V6 / G4: Payout do Gerenciamento 5x/10x/18x (ex: 90%)
  converterUsdToBrl: number; // C38: Conversão Dólar -> Real
  converterBrlToUsd: number; // C40: Conversão Real -> Dólar
  converterQuickUsd: number; // W57 / M4: Conversor rápido Dólar -> Real
  dailyEntries: Record<number, GerenDailyInput>; // Dias 1..31 (O6:O36 e N6:N36)
  monthlyBalance: GerenMonthlyEntry[]; // I39:N50 (JANEIRO..DEZEMBRO)
}

export const GEREN_MONTHS = [
  "JANEIRO",
  "FEVEREIRO",
  "MARÇO",
  "ABRIL",
  "MAIO",
  "JUNHO",
  "JULHO",
  "AGOSTO",
  "SETEMBRO",
  "OUTUBRO",
  "NOVEMBRO",
  "DEZEMBRO",
] as const;

export function createDefaultMonthlyBalance(): GerenMonthlyEntry[] {
  return GEREN_MONTHS.map((month, idx) => ({
    monthIndex: idx + 1,
    month,
    loss: 0,
    gain: 0,
    notes: "",
  }));
}

export const DEFAULT_GEREN_STATE: GerenSpreadsheetState = {
  goalBankroll: 1500,
  sorosInitialValue: 5,
  sorosPayoutPercent: 87,
  multiXFirstEntry: 3,
  multiXPayoutPercent: 90,
  converterUsdToBrl: 21,
  converterBrlToUsd: 25,
  converterQuickUsd: 5,
  dailyEntries: {},
  monthlyBalance: createDefaultMonthlyBalance(),
};

export const DEFAULT_GEREN_STATE_USD: GerenSpreadsheetState = {
  goalBankroll: 500,
  sorosInitialValue: 2,
  sorosPayoutPercent: 87,
  multiXFirstEntry: 2,
  multiXPayoutPercent: 90,
  converterUsdToBrl: 21,
  converterBrlToUsd: 25,
  converterQuickUsd: 5,
  dailyEntries: {},
  monthlyBalance: createDefaultMonthlyBalance(),
};

export function getDefaultGerenState(
  currency: BankrollCurrency = "BRL"
): GerenSpreadsheetState {
  const base = currency === "USD" ? DEFAULT_GEREN_STATE_USD : DEFAULT_GEREN_STATE;
  return {
    ...base,
    dailyEntries: {},
    monthlyBalance: createDefaultMonthlyBalance(),
  };
}

/**
 * Preset idêntico aos números originais salvos na planilha GEREN - Copia.xlsx
 * (Banca R$ 100 | Meta R$ 1.500 | Lucro Diário 35% | Stop 15% | Payout 87%/90% | Dólar 5,8116)
 */
export const GEREN_EXCEL_PRESET_BANKROLL: Partial<BankrollSettings> = {
  initialBankroll: 100,
  currentBankrollManual: 100,
  stopWinPercent: 35,
  stopLossPercent: 15,
  payoutPercent: 87,
  dollarRate: 5.8116,
  sorosLevels: 4,
  targetProfit: 1400,
};

export interface GerenDailyComputedRow {
  day: number; // 1..31
  statusTag: "meta" | "nops" | ""; // Coluna A6:A36
  stopLoss: number; // Coluna I (Stop Loss)
  lossAmount: number; // Coluna J (Perca de)
  targetProfit: number; // Coluna K (Lucro de)
  targetEndBankroll: number; // Coluna L (Terminar com)
  dayInitialBankroll: number | null; // Coluna N (Banca Inicial real do dia)
  dayFinalBankroll: number | null; // Coluna O (Banca Final digitada)
  profitBRL: number | null; // Coluna P (Lucro em R$)
  diffFromTargetBRL: number | null; // Coluna Q (Diferença = P - K)
  profitPercent: number | null; // Coluna R (Lucro em %)
  profitUSD: number | null; // Coluna S (Lucro em $)
}

export function getCurrencySymbol(currency: BankrollCurrency = "BRL"): string {
  return currency === "USD" ? "$" : "R$";
}

export function formatBankrollMoney(
  value: number,
  currency: BankrollCurrency = "BRL"
): string {
  const safe = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat(currency === "USD" ? "en-US" : "pt-BR", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export interface GerenDailySummary {
  currency: BankrollCurrency;
  rows: GerenDailyComputedRow[];
  primaryCurrentBankroll: number; // Saldo atual na moeda principal da banca
  primaryTotalProfit: number; // Lucro total na moeda principal
  primaryMetaDaily: number; // Meta diária na moeda principal
  primaryStopDaily: number; // Stop diário na moeda principal
  currentBankrollBRL: number; // O2 / E20 (em R$)
  currentBankrollUSD: number; // S2 / E19 (em $)
  hasFilledDays: boolean;
  filledDaysCount: number; // E16
  totalProfitBRL: number; // C16 (em R$)
  totalProfitPercent: number; // C15
  totalProfitUSD: number; // F15 (em $)
  daysToGoal: number; // D12 / E18
  goalReached: boolean;
  metaDailyBRL: number; // E31 (em R$)
  metaDailyUSD: number; // F31 (em $)
  stopDailyBRL: number; // E32 (em R$)
  stopDailyUSD: number; // F32 (em $)
}

/**
 * Replica 1:1 as fórmulas das linhas 6..36 da aba "GEREN B10" (suporta moeda BRL R$ e USD $).
 */
export function calculateGerenDailyTable(params: {
  initialBankroll: number;
  goalBankroll: number;
  dailyProfitPercent: number;
  stopLossPercent: number;
  dollarRate: number;
  dailyEntries: Record<number, GerenDailyInput>;
  totalDays?: number;
  currency?: BankrollCurrency;
}): GerenDailySummary {
  const {
    initialBankroll,
    goalBankroll,
    dailyProfitPercent,
    stopLossPercent,
    dollarRate,
    dailyEntries,
    totalDays = 31,
    currency = "BRL",
  } = params;

  const isUsd = currency === "USD";
  const safeInitial = Math.max(0, Number.isFinite(initialBankroll) ? initialBankroll : 0);
  const safeGoal = Math.max(0, Number.isFinite(goalBankroll) ? goalBankroll : 0);
  const dailyRate = Math.max(0, Number.isFinite(dailyProfitPercent) ? dailyProfitPercent : 0) / 100;
  const stopRate = Math.max(0, Number.isFinite(stopLossPercent) ? stopLossPercent : 0) / 100;
  const safeDollar = dollarRate > 0 && Number.isFinite(dollarRate) ? dollarRate : 5.5;

  const rows: GerenDailyComputedRow[] = [];
  let prevTargetEnd = safeInitial;
  let prevFinal: number | null = null;
  let lastFilledFinal: number | null = null;
  let totalProfitPrimary = 0;
  let totalProfitBRL = 0;
  let totalProfitUSD = 0;
  let filledDaysCount = 0;
  let metaTagCount = 0;

  for (let day = 1; day <= totalDays; day++) {
    const entry = dailyEntries[day] ?? {};
    const finalVal =
      entry.finalBankroll !== undefined &&
      entry.finalBankroll !== null &&
      Number.isFinite(entry.finalBankroll)
        ? entry.finalBankroll
        : null;
    const overrideInitial =
      entry.initialOverride !== undefined &&
      entry.initialOverride !== null &&
      Number.isFinite(entry.initialOverride)
        ? entry.initialOverride
        : null;

    let baseForProjection: number;
    let dayInitialBankroll: number | null;

    if (day === 1) {
      baseForProjection = safeInitial;
      dayInitialBankroll = overrideInitial ?? safeInitial;
    } else {
      baseForProjection = prevFinal !== null ? prevFinal : prevTargetEnd;
      dayInitialBankroll = overrideInitial ?? prevFinal;
    }

    const targetEndBankroll = baseForProjection * dailyRate + baseForProjection;
    const targetProfit = targetEndBankroll - baseForProjection;

    const stopBase = dayInitialBankroll ?? 0;
    const stopLoss = stopBase - stopBase * stopRate;
    const lossAmount = stopBase - stopLoss;

    let profitBRL: number | null = null;
    let diffFromTargetBRL: number | null = null;
    let profitPercent: number | null = null;
    let profitUSD: number | null = null;

    if (finalVal !== null) {
      const refInitial = dayInitialBankroll ?? baseForProjection;
      const primaryProfit = finalVal - refInitial;
      diffFromTargetBRL = primaryProfit - targetProfit;
      profitPercent = refInitial > 0 ? ((finalVal - refInitial) / refInitial) * 100 : 0;

      if (isUsd) {
        profitUSD = primaryProfit;
        profitBRL = primaryProfit * safeDollar;
      } else {
        profitBRL = primaryProfit;
        profitUSD = primaryProfit / safeDollar;
      }

      totalProfitPrimary += primaryProfit;
      totalProfitBRL += profitBRL;
      totalProfitUSD += profitUSD;
      filledDaysCount += 1;
      lastFilledFinal = finalVal;
    }

    const statusTag: "meta" | "nops" | "" =
      finalVal === null ? (targetEndBankroll <= safeGoal ? "meta" : "nops") : "";
    if (statusTag === "meta") metaTagCount += 1;

    rows.push({
      day,
      statusTag,
      stopLoss: Number(stopLoss.toFixed(2)),
      lossAmount: Number(lossAmount.toFixed(2)),
      targetProfit: Number(targetProfit.toFixed(2)),
      targetEndBankroll: Number(targetEndBankroll.toFixed(2)),
      dayInitialBankroll: dayInitialBankroll !== null ? Number(dayInitialBankroll.toFixed(2)) : null,
      dayFinalBankroll: finalVal !== null ? Number(finalVal.toFixed(2)) : null,
      profitBRL: profitBRL !== null ? Number(profitBRL.toFixed(2)) : null,
      diffFromTargetBRL: diffFromTargetBRL !== null ? Number(diffFromTargetBRL.toFixed(2)) : null,
      profitPercent: profitPercent !== null ? Number(profitPercent.toFixed(2)) : null,
      profitUSD: profitUSD !== null ? Number(profitUSD.toFixed(2)) : null,
    });

    prevTargetEnd = targetEndBankroll;
    prevFinal = finalVal;
  }

  const primaryCurrentBankroll = lastFilledFinal !== null ? lastFilledFinal : safeInitial;
  const currentBankrollBRL = isUsd ? primaryCurrentBankroll * safeDollar : primaryCurrentBankroll;
  const currentBankrollUSD = isUsd ? primaryCurrentBankroll : primaryCurrentBankroll / safeDollar;
  const totalProfitPercent = safeInitial > 0 ? (totalProfitPrimary / safeInitial) * 100 : 0;
  const goalReached = safeGoal > 0 && primaryCurrentBankroll >= safeGoal;

  const daysToGoal = goalReached
    ? 0
    : metaTagCount >= 1
    ? metaTagCount + 1
    : safeGoal > primaryCurrentBankroll && dailyRate > 0
    ? 1
    : 0;

  const primaryMetaDaily = primaryCurrentBankroll * dailyRate;
  const metaDailyBRL = isUsd ? primaryMetaDaily * safeDollar : primaryMetaDaily;
  const metaDailyUSD = isUsd ? primaryMetaDaily : primaryMetaDaily / safeDollar;

  const primaryStopDaily = primaryCurrentBankroll * stopRate;
  const stopDailyBRL = isUsd ? primaryStopDaily * safeDollar : primaryStopDaily;
  const stopDailyUSD = isUsd ? primaryStopDaily : primaryStopDaily / safeDollar;

  return {
    currency,
    rows,
    primaryCurrentBankroll: Number(primaryCurrentBankroll.toFixed(2)),
    primaryTotalProfit: Number(totalProfitPrimary.toFixed(2)),
    primaryMetaDaily: Number(primaryMetaDaily.toFixed(2)),
    primaryStopDaily: Number(primaryStopDaily.toFixed(2)),
    currentBankrollBRL: Number(currentBankrollBRL.toFixed(2)),
    currentBankrollUSD: Number(currentBankrollUSD.toFixed(2)),
    hasFilledDays: filledDaysCount > 0,
    filledDaysCount,
    totalProfitBRL: Number(totalProfitBRL.toFixed(2)),
    totalProfitPercent: Number(totalProfitPercent.toFixed(2)),
    totalProfitUSD: Number(totalProfitUSD.toFixed(2)),
    daysToGoal,
    goalReached,
    metaDailyBRL: Number(metaDailyBRL.toFixed(2)),
    metaDailyUSD: Number(metaDailyUSD.toFixed(2)),
    stopDailyBRL: Number(stopDailyBRL.toFixed(2)),
    stopDailyUSD: Number(stopDailyUSD.toFixed(2)),
  };
}

export interface GerenSorosLevelRow {
  level: number; // 1..N
  stake: number; // VALOR
  profit: number; // LUCRO (= stake * payout)
  cumulativeProfit: number; // LUCRO ACUMULADO
  isProtectedHand: boolean; // Mão protegida (#A9CE91): entra apenas com o lucro da anterior
}

/**
 * Replica 1:1 o bloco "SOROS NÍVEL 4" (C25:F30) com Soros composto verdadeiro:
 * Entrada[k] = Entrada[k-1] + Lucro[k-1]
 */
export function calculateGerenSorosCompounded(
  initialStake: number,
  payoutPercent: number,
  levels = 4
): GerenSorosLevelRow[] {
  const safeStake = Math.max(0, Number.isFinite(initialStake) ? initialStake : 0);
  const rate = Math.max(0, Number.isFinite(payoutPercent) ? payoutPercent : 0) / 100;
  const rows: GerenSorosLevelRow[] = [];

  let stake = safeStake;
  let cumulative = 0;

  for (let lvl = 1; lvl <= Math.max(1, levels); lvl++) {
    const profit = stake * rate;
    cumulative += profit;
    rows.push({
      level: lvl,
      stake: Number(stake.toFixed(2)),
      profit: Number(profit.toFixed(2)),
      cumulativeProfit: Number(cumulative.toFixed(2)),
      isProtectedHand: false,
    });
    stake = stake + profit;
  }

  return rows;
}

export type ProtectedSorosMode = "5x" | "10x" | "18x";

export interface GerenProtectedSorosResult {
  mode: ProtectedSorosMode;
  title: string;
  rows: GerenSorosLevelRow[];
  riskTotal: number; // Célula Y6 / J4 = SUM(1°..3° entrada)
  finalCumulativeProfit: number;
}

/**
 * Replica 1:1 as 3 tabelas "GERENCIAMENTO 5X", "GERENCIAMENTO 10X" e "GERENCIAMENTO 18X"
 * presentes na coluna V:Y da aba GEREN B10 e na aba dedicada "Gerenciamento 5x, 10x, 18x".
 *
 * - 5x  (9 entradas):  mãos protegidas (stake = lucro anterior) nas entradas 4°, 6°, 8°
 * - 10x (10 entradas): mãos protegidas nas entradas 5°, 7°, 9°
 * - 18x (11 entradas): mãos protegidas nas entradas 6°, 8°, 10°
 */
export function calculateGerenProtectedSoros(
  firstEntry: number,
  payoutPercent: number,
  mode: ProtectedSorosMode
): GerenProtectedSorosResult {
  const safeEntry = Math.max(0, Number.isFinite(firstEntry) ? firstEntry : 0);
  const rate = Math.max(0, Number.isFinite(payoutPercent) ? payoutPercent : 0) / 100;

  const configMap: Record<
    ProtectedSorosMode,
    { title: string; totalSteps: number; protectedSteps: Set<number> }
  > = {
    "5x": {
      title: "GERENCIAMENTO 5X",
      totalSteps: 9,
      protectedSteps: new Set([4, 6, 8]),
    },
    "10x": {
      title: "GERENCIAMENTO 10X",
      totalSteps: 10,
      protectedSteps: new Set([5, 7, 9]),
    },
    "18x": {
      title: "GERENCIAMENTO 18X",
      totalSteps: 11,
      protectedSteps: new Set([6, 8, 10]),
    },
  };

  const cfg = configMap[mode];
  const rows: GerenSorosLevelRow[] = [];

  let prevStake = 0;
  let prevProfit = 0;
  let cumulative = 0;

  for (let step = 1; step <= cfg.totalSteps; step++) {
    const isProtected = cfg.protectedSteps.has(step);
    const stake =
      step === 1
        ? safeEntry
        : isProtected
        ? prevProfit
        : prevStake + prevProfit;
    const profit = stake * rate;
    cumulative += profit;

    rows.push({
      level: step,
      stake: Number(stake.toFixed(2)),
      profit: Number(profit.toFixed(2)),
      cumulativeProfit: Number(cumulative.toFixed(2)),
      isProtectedHand: isProtected,
    });

    prevStake = stake;
    prevProfit = profit;
  }

  // Célula Y6 / J4: =SUM(W12:W14) -> soma das 3 primeiras entradas
  const riskTotal = rows.slice(0, 3).reduce((acc, r) => acc + r.stake, 0);

  return {
    mode,
    title: cfg.title,
    rows,
    riskTotal: Number(riskTotal.toFixed(2)),
    finalCumulativeProfit: Number(cumulative.toFixed(2)),
  };
}

export const GEREN_STORAGE_KEY = "ai_trading_geren_sheet_v1";

export function getGerenStorageKey(
  currency: BankrollCurrency,
  profileId?: string | null
): string {
  const base =
    currency === "USD" ? `${GEREN_STORAGE_KEY}_usd` : `${GEREN_STORAGE_KEY}_brl`;
  return `${base}${getProfileKeySuffix(profileId)}`;
}

export function loadGerenState(
  currency?: BankrollCurrency,
  profileId?: string | null
): GerenSpreadsheetState {
  const targetProfile = sanitizeProfileId(profileId ?? getActiveBankrollProfileId());
  const targetCurrency = currency ?? getActiveBankrollCurrency(targetProfile);
  const defaults = getDefaultGerenState(targetCurrency);
  const storage = getStorage();
  if (!storage) return defaults;
  try {
    let raw = storage.getItem(getGerenStorageKey(targetCurrency, targetProfile));
    if (!raw && targetProfile === DEFAULT_BANKROLL_PROFILE_ID) {
      // Migração segura de 1 única vez: só lê a chave legada se pertencia à mesma moeda
      const legacyCurrency = readLegacyBankrollCurrency(storage) ?? "BRL";
      if (legacyCurrency === targetCurrency) {
        raw = storage.getItem(GEREN_STORAGE_KEY);
      }
    }
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<GerenSpreadsheetState>;
    return {
      ...defaults,
      ...parsed,
      dailyEntries: parsed.dailyEntries ?? {},
      monthlyBalance:
        Array.isArray(parsed.monthlyBalance) && parsed.monthlyBalance.length === 12
          ? parsed.monthlyBalance
          : createDefaultMonthlyBalance(),
    };
  } catch {
    return defaults;
  }
}

export function saveGerenState(
  state: GerenSpreadsheetState,
  currency?: BankrollCurrency,
  profileId?: string | null
): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const targetProfile = sanitizeProfileId(profileId ?? getActiveBankrollProfileId());
    const targetCurrency = currency ?? getActiveBankrollCurrency(targetProfile);
    storage.setItem(
      getGerenStorageKey(targetCurrency, targetProfile),
      JSON.stringify(state)
    );
  } catch {}
}
