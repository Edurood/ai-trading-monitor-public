/**
 * lib/analysis/bankrollBridge.ts
 *
 * Ponte Direta entre o Motor de Sinais (/) e a Planilha GEREN (/banca):
 * - Calcula a entrada exata recomendada agora (Padrão, Soros Nível 4, ou Mão Atual 5x/10x/18x).
 * - Avalia o Circuit Breaker Psicológico (Stop Win / Stop Loss diário).
 * - Registra operações REAIS executadas pelo usuário e atualiza automaticamente a
 *   tabela de 31 dias da planilha GEREN no localStorage.
 */

import {
  BANCA_STORAGE_KEY,
  calculateGerenDailyTable,
  calculateGerenProtectedSoros,
  calculateGerenSorosCompounded,
  getActiveBankrollCurrency,
  getCurrencySymbol,
  loadBankrollSettings,
  loadGerenState,
  saveGerenState,
  type BankrollCurrency,
  type BankrollSettings,
  type GerenSpreadsheetState,
} from "@/lib/banca";

export type StakeExecutionMode = "standard" | "meta_exact" | "soros4" | "5x" | "10x" | "18x";
export type CircuitBreakerStatus = "OK" | "STOP_WIN_HIT" | "STOP_LOSS_HIT" | "MAX_OPS_HIT";

export interface RealExecutedTrade {
  id: string;
  dayKey: string; // YYYY-MM-DD (local)
  gerenDayIndex: number; // 1..31
  timestamp: string;
  asset: string;
  timeframe: string;
  signal: "CALL" | "PUT";
  mode: StakeExecutionMode;
  stakeBRL: number;
  payoutPercent: number;
  result: "WIN" | "LOSS" | "DRAW";
  pnlBRL: number;
  entryPrice?: number | null;
  pattern?: string;
}

export interface BankrollBridgeSnapshot {
  currency: BankrollCurrency;
  currencySymbol: string;
  mode: StakeExecutionMode;
  currentBankrollBRL: number;
  currentBankrollUSD: number;
  payoutPercent: number;
  recommendedStakeBRL: number;
  expectedWinProfitBRL: number;
  stepLabel: string;
  isProtectedHand: boolean;
  consecutiveWinsToday: number;
  todayTradesCount: number;
  todayWins: number;
  todayLosses: number;
  todayDraws: number;
  todayNetPnlBRL: number;
  dailyMetaBRL: number;
  dailyStopBRL: number;
  /** Lucro líquido que ainda falta conquistar hoje para bater 100% da meta do dia */
  remainingToMetaBRL: number;
  /** Valor exato da entrada (considerando payout atual) para bater exatamente o que falta da meta do dia */
  exactStakeToHitMetaBRL: number;
  /** Banca inicial do dia ativo na planilha GEREN */
  dayOpeningBankrollBRL: number;
  metaProgressPct: number;
  stopProgressPct: number;
  circuitBreaker: CircuitBreakerStatus;
  circuitBreakerMessage: string | null;
  activeGerenDay: number;
}

export const REAL_TRADES_STORAGE_KEY = "ai_trading_real_trades_v1";
const MODE_STORAGE_KEY = "ai_trading_stake_mode_v1";

export function getRealTradesStorageKey(currency: BankrollCurrency): string {
  return currency === "USD"
    ? `${REAL_TRADES_STORAGE_KEY}_usd`
    : `${REAL_TRADES_STORAGE_KEY}_brl`;
}

function getBridgeStorage(): Storage | null {
  try {
    const s = (globalThis as { localStorage?: Storage }).localStorage;
    if (s && typeof s.getItem === "function" && typeof s.setItem === "function") {
      return s;
    }
  } catch {}
  return null;
}

export function getLocalDayKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function loadRealExecutedTrades(currency?: BankrollCurrency): RealExecutedTrade[] {
  const storage = getBridgeStorage();
  if (!storage) return [];
  const targetCurrency = currency ?? getActiveBankrollCurrency();
  try {
    let raw = storage.getItem(getRealTradesStorageKey(targetCurrency));
    if (!raw) {
      // Migração segura de 1 única vez: só lê a chave legada se pertencia à mesma moeda
      const legacySettingsRaw = storage.getItem(BANCA_STORAGE_KEY);
      let legacyCurrency: BankrollCurrency = "BRL";
      if (legacySettingsRaw) {
        try {
          const parsedSettings = JSON.parse(legacySettingsRaw) as Partial<BankrollSettings>;
          if (parsedSettings.currency === "USD") legacyCurrency = "USD";
        } catch {}
      }
      if (legacyCurrency === targetCurrency) {
        raw = storage.getItem(REAL_TRADES_STORAGE_KEY);
      }
    }
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RealExecutedTrade[]) : [];
  } catch {
    return [];
  }
}

export function saveRealExecutedTrades(
  trades: RealExecutedTrade[],
  currency?: BankrollCurrency
): void {
  const storage = getBridgeStorage();
  if (!storage) return;
  const targetCurrency = currency ?? getActiveBankrollCurrency();
  try {
    storage.setItem(
      getRealTradesStorageKey(targetCurrency),
      JSON.stringify(trades.slice(0, 500))
    );
  } catch {}
}

export function loadStakeExecutionMode(): StakeExecutionMode {
  const storage = getBridgeStorage();
  if (!storage) return "standard";
  try {
    const raw = storage.getItem(MODE_STORAGE_KEY);
    if (
      raw === "standard" ||
      raw === "meta_exact" ||
      raw === "soros4" ||
      raw === "5x" ||
      raw === "10x" ||
      raw === "18x"
    ) {
      return raw;
    }
    return "standard";
  } catch {
    return "standard";
  }
}

export function saveStakeExecutionMode(mode: StakeExecutionMode): void {
  const storage = getBridgeStorage();
  if (!storage) return;
  try {
    storage.setItem(MODE_STORAGE_KEY, mode);
  } catch {}
}

/**
 * Descobre qual linha (Dia 1..31) da planilha GEREN está ativa hoje.
 */
export function resolveActiveGerenDay(
  geren: GerenSpreadsheetState,
  todayTrades: RealExecutedTrade[]
): number {
  if (todayTrades.length > 0) {
    return Math.min(31, Math.max(1, todayTrades[0].gerenDayIndex));
  }
  let lastFilled = 0;
  for (let d = 1; d <= 31; d++) {
    const entry = geren.dailyEntries[d];
    if (entry && entry.finalBankroll !== null && entry.finalBankroll !== undefined) {
      lastFilled = d;
    }
  }
  return Math.min(31, lastFilled + 1);
}

/**
 * Calcula o estado ao vivo da ponte Banca ↔ Sinal (valor exato da próxima entrada + Circuit Breaker).
 */
export function computeBankrollBridgeSnapshot(params?: {
  settings?: BankrollSettings;
  geren?: GerenSpreadsheetState;
  trades?: RealExecutedTrade[];
  mode?: StakeExecutionMode;
  dayKey?: string;
}): BankrollBridgeSnapshot {
  const settings = params?.settings ?? loadBankrollSettings();
  const currency: BankrollCurrency = settings.currency ?? getActiveBankrollCurrency();
  const geren = params?.geren ?? loadGerenState(currency);
  const allTrades = params?.trades ?? loadRealExecutedTrades(currency);
  const mode = params?.mode ?? loadStakeExecutionMode();
  const dayKey = params?.dayKey ?? getLocalDayKey();

  const currencySymbol = getCurrencySymbol(currency);

  const dailySummary = calculateGerenDailyTable({
    initialBankroll: settings.initialBankroll,
    goalBankroll: geren.goalBankroll,
    dailyProfitPercent: settings.stopWinPercent,
    stopLossPercent: settings.stopLossPercent,
    dollarRate: settings.dollarRate || 5.8116,
    dailyEntries: geren.dailyEntries,
    currency,
  });

  const todayTrades = allTrades.filter((t) => t.dayKey === dayKey);
  const todayWins = todayTrades.filter((t) => t.result === "WIN").length;
  const todayLosses = todayTrades.filter((t) => t.result === "LOSS").length;
  const todayDraws = todayTrades.filter((t) => t.result === "DRAW").length;
  const todayNetPnlBRL = Number(
    todayTrades.reduce((acc, t) => acc + t.pnlBRL, 0).toFixed(2)
  );

  // Conta sequência atual de WINs hoje (ignora DRAW, zera no LOSS)
  let consecutiveWinsToday = 0;
  for (const t of todayTrades) {
    if (t.result === "WIN") consecutiveWinsToday += 1;
    else if (t.result === "LOSS") break;
  }

  const activeGerenDay = resolveActiveGerenDay(geren, todayTrades);
  const currentBankrollBRL = dailySummary.primaryCurrentBankroll;
  const currentBankrollUSD = dailySummary.currentBankrollUSD;

  // Meta e Stop de HOJE ancorados na banca de abertura do dia (na moeda ativa da banca: R$ ou $)
  const activeDayRow = dailySummary.rows[activeGerenDay - 1];
  const dayOpeningBankrollBRL =
    activeDayRow && activeDayRow.dayInitialBankroll !== null
      ? activeDayRow.dayInitialBankroll
      : currentBankrollBRL;
  const dailyMetaBRL = Math.max(
    1,
    activeDayRow ? activeDayRow.targetProfit : dailySummary.primaryMetaDaily
  );
  const dailyStopBRL = Math.max(
    1,
    activeDayRow ? activeDayRow.lossAmount : dailySummary.primaryStopDaily
  );

  // Reconhece tanto os trades lançados no botão rápido quanto edições manuais feitas direto na planilha /banca no dia atual
  const spreadsheetDayPnl =
    activeDayRow &&
    activeDayRow.dayFinalBankroll !== null &&
    activeDayRow.dayInitialBankroll !== null
      ? Number((activeDayRow.dayFinalBankroll - activeDayRow.dayInitialBankroll).toFixed(2))
      : 0;
  const effectiveTodayPnlBRL = todayTrades.length > 0 ? todayNetPnlBRL : spreadsheetDayPnl;
  const remainingToMetaBRL = Math.max(
    0,
    Number((dailyMetaBRL - effectiveTodayPnlBRL).toFixed(2))
  );

  // Determina payout & valor recomendado da próxima mão conforme o modo
  let payoutPercent = settings.payoutPercent || 87;
  let recommendedStakeBRL = 0;
  let stepLabel = "Mão Padrão";
  let isProtectedHand = false;

  const computeExactStakeForRemainingMeta = (payout: number) =>
    remainingToMetaBRL > 0 && payout > 0
      ? Number((remainingToMetaBRL / (payout / 100)).toFixed(2))
      : 0;

  if (mode === "meta_exact") {
    payoutPercent = settings.payoutPercent || 87;
    recommendedStakeBRL = computeExactStakeForRemainingMeta(payoutPercent);
    stepLabel =
      remainingToMetaBRL > 0
        ? `Entrada Exata p/ Bater Meta (${payoutPercent}% payout)`
        : "Meta do dia já atingida!";
  } else if (mode === "soros4") {
    payoutPercent = geren.sorosPayoutPercent || 87;
    const rows = calculateGerenSorosCompounded(geren.sorosInitialValue || 5, payoutPercent, 4);
    const idx = consecutiveWinsToday % rows.length;
    const row = rows[idx];
    recommendedStakeBRL = row.stake;
    stepLabel = `Soros Nível ${row.level}/4`;
  } else if (mode === "5x" || mode === "10x" || mode === "18x") {
    payoutPercent = geren.multiXPayoutPercent || 90;
    const res = calculateGerenProtectedSoros(geren.multiXFirstEntry || 3, payoutPercent, mode);
    const idx = consecutiveWinsToday % res.rows.length;
    const row = res.rows[idx];
    recommendedStakeBRL = row.stake;
    isProtectedHand = row.isProtectedHand;
    stepLabel = `Mão ${row.level}/${res.rows.length} (${mode.toUpperCase()})${
      row.isProtectedHand ? " • PROTEGIDA" : ""
    }`;
  } else {
    payoutPercent = settings.payoutPercent || 87;
    const normalStake =
      settings.entryMode === "fixed"
        ? Number((settings.fixedEntryValue || 20).toFixed(2))
        : Number(((currentBankrollBRL * (settings.entryPercent || 2)) / 100).toFixed(2));
    const exactStake = computeExactStakeForRemainingMeta(payoutPercent);
    // Se já falta MENOS para bater a meta do que uma mão cheia normal renderia, reduz automaticamente a mão para não arriscar à toa!
    if (effectiveTodayPnlBRL > 0 && remainingToMetaBRL > 0 && exactStake > 0 && exactStake < normalStake) {
      recommendedStakeBRL = exactStake;
      stepLabel = "Ajustada p/ fechar o que falta da meta";
    } else {
      recommendedStakeBRL = normalStake;
      stepLabel =
        settings.entryMode === "fixed"
          ? "Mão Fixa"
          : `Gestão ${settings.entryPercent || 2}% da Banca`;
    }
  }

  const exactStakeToHitMetaBRL = computeExactStakeForRemainingMeta(payoutPercent);
  const expectedWinProfitBRL = Number(((recommendedStakeBRL * payoutPercent) / 100).toFixed(2));
  const metaProgressPct = Math.max(
    0,
    Math.min(100, Number(((Math.max(0, effectiveTodayPnlBRL) / dailyMetaBRL) * 100).toFixed(1)))
  );
  const stopProgressPct = Math.max(
    0,
    Math.min(100, Number(((Math.max(0, -effectiveTodayPnlBRL) / dailyStopBRL) * 100).toFixed(1)))
  );

  // Circuit Breaker Psicológico
  let circuitBreaker: CircuitBreakerStatus = "OK";
  let circuitBreakerMessage: string | null = null;

  if (effectiveTodayPnlBRL >= dailyMetaBRL) {
    circuitBreaker = "STOP_WIN_HIT";
    circuitBreakerMessage = `META DIÁRIA BATIDA (+${currencySymbol} ${effectiveTodayPnlBRL.toFixed(2)} / Meta ${currencySymbol} ${dailyMetaBRL.toFixed(2)})! Encerre o pregão para proteger o lucro.`;
  } else if (effectiveTodayPnlBRL <= -dailyStopBRL) {
    circuitBreaker = "STOP_LOSS_HIT";
    circuitBreakerMessage = `STOP LOSS DIÁRIO ATINGIDO (${currencySymbol} ${effectiveTodayPnlBRL.toFixed(2)} / Limite -${currencySymbol} ${dailyStopBRL.toFixed(2)})! Trava de proteção acionada — não opere mais hoje.`;
  } else if (
    settings.operationsPerDay > 0 &&
    todayTrades.length >= settings.operationsPerDay
  ) {
    circuitBreaker = "MAX_OPS_HIT";
    circuitBreakerMessage = `Limite de ${settings.operationsPerDay} operações reais atingido hoje. Mantenha a disciplina.`;
  }

  return {
    currency,
    currencySymbol,
    mode,
    currentBankrollBRL,
    currentBankrollUSD,
    payoutPercent,
    recommendedStakeBRL,
    expectedWinProfitBRL,
    stepLabel,
    isProtectedHand,
    consecutiveWinsToday,
    todayTradesCount: todayTrades.length,
    todayWins,
    todayLosses,
    todayDraws,
    todayNetPnlBRL: effectiveTodayPnlBRL,
    dailyMetaBRL,
    dailyStopBRL,
    remainingToMetaBRL,
    exactStakeToHitMetaBRL,
    dayOpeningBankrollBRL,
    metaProgressPct,
    stopProgressPct,
    circuitBreaker,
    circuitBreakerMessage,
    activeGerenDay,
  };
}

/**
 * Registra uma operação REAL executada pelo usuário e sincroniza automaticamente
 * a Banca Final do dia ativo na planilha GEREN (31 dias) em /banca.
 */
export function recordRealExecutedTrade(params: {
  asset: string;
  timeframe: string;
  signal: "CALL" | "PUT";
  result: "WIN" | "LOSS" | "DRAW";
  stakeBRL?: number;
  payoutPercent?: number;
  mode?: StakeExecutionMode;
  entryPrice?: number | null;
  pattern?: string;
  dayKey?: string;
}): {
  trade: RealExecutedTrade;
  snapshot: BankrollBridgeSnapshot;
} {
  const settings = loadBankrollSettings();
  const activeCurrency: BankrollCurrency = settings.currency ?? getActiveBankrollCurrency();
  const geren = loadGerenState(activeCurrency);
  const trades = loadRealExecutedTrades(activeCurrency);
  const mode = params.mode ?? loadStakeExecutionMode();
  const dayKey = params.dayKey ?? getLocalDayKey();

  const beforeSnap = computeBankrollBridgeSnapshot({
    settings,
    geren,
    trades,
    mode,
    dayKey,
  });

  const stakeBRL = Number(
    (params.stakeBRL && params.stakeBRL > 0
      ? params.stakeBRL
      : beforeSnap.recommendedStakeBRL
    ).toFixed(2)
  );
  const payoutPercent = params.payoutPercent ?? beforeSnap.payoutPercent;

  const pnlBRL =
    params.result === "WIN"
      ? Number(((stakeBRL * payoutPercent) / 100).toFixed(2))
      : params.result === "LOSS"
      ? Number((-stakeBRL).toFixed(2))
      : 0;

  const trade: RealExecutedTrade = {
    id: `real-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    dayKey,
    gerenDayIndex: beforeSnap.activeGerenDay,
    timestamp: new Date().toISOString(),
    asset: params.asset,
    timeframe: params.timeframe,
    signal: params.signal,
    mode,
    stakeBRL,
    payoutPercent,
    result: params.result,
    pnlBRL,
    entryPrice: params.entryPrice ?? null,
    pattern: params.pattern,
  };

  const nextTrades = [trade, ...trades];
  saveRealExecutedTrades(nextTrades, activeCurrency);

  // Atualiza automaticamente a linha do dia ativo na planilha GEREN (/banca) apenas da moeda ativa
  const dayIdx = beforeSnap.activeGerenDay;
  const existingEntry = geren.dailyEntries[dayIdx] ?? {};
  const baseForDay =
    existingEntry.finalBankroll !== null && existingEntry.finalBankroll !== undefined
      ? existingEntry.finalBankroll
      : beforeSnap.currentBankrollBRL;
  const nextFinalBankroll = Number(Math.max(0, baseForDay + pnlBRL).toFixed(2));

  const nextGeren: GerenSpreadsheetState = {
    ...geren,
    dailyEntries: {
      ...geren.dailyEntries,
      [dayIdx]: {
        ...existingEntry,
        finalBankroll: nextFinalBankroll,
      },
    },
  };
  saveGerenState(nextGeren, activeCurrency);

  const afterSnap = computeBankrollBridgeSnapshot({
    settings,
    geren: nextGeren,
    trades: nextTrades,
    mode,
    dayKey,
  });

  return { trade, snapshot: afterSnap };
}
