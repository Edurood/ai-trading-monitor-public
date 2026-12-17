import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type {
  BankrollCurrency,
  BankrollProfileMeta,
  BankrollSettings,
  GerenSpreadsheetState,
} from "@/lib/banca";
import type { RealExecutedTrade, StakeExecutionMode } from "@/lib/analysis/bankrollBridge";
import {
  normalizePayoutFilterConfig,
  type PayoutFilterConfig,
} from "@/lib/analysis/payoutFilter";
import {
  normalizePatternGroupsConfig,
  type PatternGroupsConfig,
} from "@/lib/analysis/patternGroups";
import {
  normalizeTimeframeFilterConfig,
  type TimeframeFilterConfig,
} from "@/lib/analysis/timeframeFilter";

/**
 * Sentinela reservada na tabela `analysis_records` (que já existe no Supabase em produção).
 * É automaticamente filtrada de `listAnalysisHistory()` e protegida em `clearAnalysisHistory()`.
 */
export const CLOUD_BANKROLL_ASSET_KEY = "__CLOUD_BANKROLL_STATE__";
export const CLOUD_BANKROLL_TIMEFRAME_KEY = "CLOUD";

export interface CustomBankrollCloudData {
  activeCurrency: BankrollCurrency;
  settingsBRL: BankrollSettings;
  settingsUSD: BankrollSettings;
  gerenBRL: GerenSpreadsheetState;
  gerenUSD: GerenSpreadsheetState;
  tradesBRL: RealExecutedTrade[];
  tradesUSD: RealExecutedTrade[];
}

export interface CloudBankrollPayload {
  version: 1;
  updatedAt: string;
  activeCurrency: BankrollCurrency;
  settingsBRL: BankrollSettings;
  settingsUSD: BankrollSettings;
  gerenBRL: GerenSpreadsheetState;
  gerenUSD: GerenSpreadsheetState;
  tradesBRL: RealExecutedTrade[];
  tradesUSD: RealExecutedTrade[];
  stakeMode: StakeExecutionMode;
  /** Timestamp ISO da última limpeza global de sinais antigos (sincroniza entre PCs) */
  signalsClearedAt?: string | null;
  /** Suporte a múltiplas bancas / plataformas personalizadas */
  activeProfileId?: string;
  profiles?: BankrollProfileMeta[];
  customProfilesData?: Record<string, CustomBankrollCloudData>;
}

let memoryCloudState: CloudBankrollPayload | null = null;
let memoryPayoutFilter: PayoutFilterConfig | null = null;
let memoryPatternGroups: PatternGroupsConfig | null = null;
let memoryTimeframeFilter: TimeframeFilterConfig | null = null;
let cachedSupabase: { key: string; client: SupabaseClient } | null = null;

function getSupabaseAdminClient(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) return null;

  const cacheKey = `${url}|${serviceRoleKey}`;
  if (cachedSupabase && cachedSupabase.key === cacheKey) {
    return cachedSupabase.client;
  }

  try {
    const client = createClient(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    cachedSupabase = { key: cacheKey, client };
    return client;
  } catch {
    return null;
  }
}

export function isValidCloudBankrollPayload(
  input: unknown
): input is CloudBankrollPayload {
  if (!input || typeof input !== "object") return false;
  const obj = input as Record<string, unknown>;
  return (
    obj.version === 1 &&
    typeof obj.updatedAt === "string" &&
    (obj.activeCurrency === "BRL" || obj.activeCurrency === "USD") &&
    typeof obj.settingsBRL === "object" &&
    obj.settingsBRL !== null &&
    typeof obj.settingsUSD === "object" &&
    obj.settingsUSD !== null &&
    typeof obj.gerenBRL === "object" &&
    obj.gerenBRL !== null &&
    typeof obj.gerenUSD === "object" &&
    obj.gerenUSD !== null
  );
}

export function hasCloudBankrollHistory(payload: CloudBankrollPayload | null | undefined): boolean {
  if (!payload) return false;
  if ((payload.tradesBRL?.length ?? 0) > 0 || (payload.tradesUSD?.length ?? 0) > 0) return true;
  if ((payload.profiles?.length ?? 0) > 1) return true;
  if (payload.customProfilesData && Object.keys(payload.customProfilesData).length > 0) return true;

  const checkGeren = (g: GerenSpreadsheetState | undefined): boolean => {
    if (!g) return false;
    if (
      g.dailyEntries &&
      Object.values(g.dailyEntries).some(
        (d) =>
          d &&
          ((typeof d.finalBankroll === "number" && Number.isFinite(d.finalBankroll)) ||
            (typeof d.initialOverride === "number" && Number.isFinite(d.initialOverride)))
      )
    ) {
      return true;
    }
    if (
      Array.isArray(g.monthlyBalance) &&
      g.monthlyBalance.some(
        (m) => m && (m.gain > 0 || m.loss > 0 || (typeof m.notes === "string" && m.notes.trim().length > 0))
      )
    ) {
      return true;
    }
    return false;
  };

  return checkGeren(payload.gerenBRL) || checkGeren(payload.gerenUSD);
}

/**
 * Carrega o snapshot sincronizado da banca na nuvem a partir da tabela `analysis_records`
 * (já existente no Supabase de produção — zero migração manual necessária).
 */
export async function loadCloudBankrollState(): Promise<{
  state: CloudBankrollPayload | null;
  isSupabaseActive: boolean;
}> {
  const client = getSupabaseAdminClient();
  if (client) {
    try {
      const { data, error } = await client
        .from("analysis_records")
        .select("id, factors, analyzed_at")
        .eq("asset", CLOUD_BANKROLL_ASSET_KEY)
        .order("analyzed_at", { ascending: false })
        .limit(1);

      if (!error && Array.isArray(data) && data.length > 0) {
        const row = data[0];
        if (row?.factors && typeof row.factors === "object") {
          const factors = row.factors as Record<string, unknown>;
          const payload = factors.__cloudBankroll;
          if (isValidCloudBankrollPayload(payload)) {
            memoryCloudState = payload;
            return { state: payload, isSupabaseActive: true };
          }
        }
      }
      return { state: memoryCloudState, isSupabaseActive: true };
    } catch (err) {
      console.warn("[BankrollCloud] Falha ao ler Supabase, usando memória:", err);
    }
  }

  return { state: memoryCloudState, isSupabaseActive: false };
}

/**
 * Salva o snapshot completo da banca (BRL + USD + GEREN + Trades + signalsClearedAt)
 * na tabela `analysis_records` do Supabase para sincronização automática entre todos os PCs e celular.
 */
export async function saveCloudBankrollState(
  payload: CloudBankrollPayload
): Promise<{
  state: CloudBankrollPayload;
  isPersistedToDatabase: boolean;
  dbError?: string;
}> {
  const normalized: CloudBankrollPayload = {
    ...payload,
    version: 1,
    updatedAt: payload.updatedAt || new Date().toISOString(),
    tradesBRL: Array.isArray(payload.tradesBRL) ? payload.tradesBRL.slice(-200) : [],
    tradesUSD: Array.isArray(payload.tradesUSD) ? payload.tradesUSD.slice(-200) : [],
  };

  memoryCloudState = normalized;

  const client = getSupabaseAdminClient();
  if (client) {
    try {
      const { data: existingRows, error: selectErr } = await client
        .from("analysis_records")
        .select("id, factors")
        .eq("asset", CLOUD_BANKROLL_ASSET_KEY)
        .order("analyzed_at", { ascending: false })
        .limit(1);

      if (selectErr) {
        console.warn("[BankrollCloud] Erro ao consultar analysis_records:", selectErr.message);
        return {
          state: normalized,
          isPersistedToDatabase: false,
          dbError: selectErr.message,
        };
      }

      if (Array.isArray(existingRows) && existingRows.length > 0 && existingRows[0]?.id !== undefined) {
        const existingFactors =
          existingRows[0]?.factors && typeof existingRows[0].factors === "object"
            ? (existingRows[0].factors as Record<string, unknown>)
            : {};
        const prevCloud = isValidCloudBankrollPayload(existingFactors.__cloudBankroll)
          ? existingFactors.__cloudBankroll
          : null;

        // Blindagem Anti-Apagamento: se a nuvem já tem histórico real (dias GEREN, trades ou múltiplas bancas)
        // e o dispositivo atual enviou estado vazio, preserva o histórico da nuvem e guarda backup automático!
        let stateToSave = normalized;
        if (prevCloud && hasCloudBankrollHistory(prevCloud) && !hasCloudBankrollHistory(normalized)) {
          stateToSave = {
            ...prevCloud,
            activeCurrency: normalized.activeCurrency,
            stakeMode: normalized.stakeMode,
            updatedAt: normalized.updatedAt,
          };
          memoryCloudState = stateToSave;
        }

        const prevBackups = Array.isArray(existingFactors.__cloudBankrollBackups)
          ? (existingFactors.__cloudBankrollBackups as CloudBankrollPayload[])
          : [];
        const nextBackups =
          prevCloud && hasCloudBankrollHistory(prevCloud)
            ? [prevCloud, ...prevBackups.filter((b) => b?.updatedAt !== prevCloud.updatedAt)].slice(0, 5)
            : prevBackups;

        const preservedPayoutFilter =
          existingFactors.__payoutFilter ?? memoryPayoutFilter ?? undefined;
        const { error: updateErr } = await client
          .from("analysis_records")
          .update({
            analyzed_at: stateToSave.updatedAt,
            factors: {
              ...existingFactors,
              __cloudBankroll: stateToSave,
              ...(nextBackups.length > 0 ? { __cloudBankrollBackups: nextBackups } : {}),
              ...(preservedPayoutFilter ? { __payoutFilter: preservedPayoutFilter } : {}),
            },
          })
          .eq("id", existingRows[0].id);

        if (!updateErr) {
          return { state: stateToSave, isPersistedToDatabase: true };
        }
        console.warn("[BankrollCloud] Erro Supabase update:", updateErr.message);
        return {
          state: stateToSave,
          isPersistedToDatabase: false,
          dbError: updateErr.message,
        };
      }

      const { error: insertErr } = await client.from("analysis_records").insert({
        asset: CLOUD_BANKROLL_ASSET_KEY,
        timeframe: CLOUD_BANKROLL_TIMEFRAME_KEY,
        analyzed_at: normalized.updatedAt,
        entry_price: null,
        signal: "AGUARDAR",
        classification: "AGUARDAR",
        score: 0,
        confidence: 0,
        factors: {
          __cloudBankroll: normalized,
          ...(memoryPayoutFilter ? { __payoutFilter: memoryPayoutFilter } : {}),
        },
        expiration: 1,
        result: null,
      });

      if (!insertErr) {
        return { state: normalized, isPersistedToDatabase: true };
      }
      console.warn("[BankrollCloud] Erro Supabase insert:", insertErr.message);
      return {
        state: normalized,
        isPersistedToDatabase: false,
        dbError: insertErr.message,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn("[BankrollCloud] Exceção ao salvar no Supabase:", msg);
      return {
        state: normalized,
        isPersistedToDatabase: false,
        dbError: msg,
      };
    }
  }

  return {
    state: normalized,
    isPersistedToDatabase: false,
    dbError: "SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY não configurados",
  };
}

export function clearCloudBankrollMemory(): void {
  memoryCloudState = null;
  memoryPayoutFilter = null;
  memoryPatternGroups = null;
  memoryTimeframeFilter = null;
}

async function loadCloudSentinelFactor<T>(
  factorKey: string,
  normalizer: (raw: unknown) => T,
  memoryFallback: T | null,
  onLoaded: (val: T) => void
): Promise<{ config: T | null; isSupabaseActive: boolean }> {
  const client = getSupabaseAdminClient();
  if (client) {
    try {
      const { data, error } = await client
        .from("analysis_records")
        .select("id, factors")
        .eq("asset", CLOUD_BANKROLL_ASSET_KEY)
        .order("analyzed_at", { ascending: false })
        .limit(1);

      if (!error && Array.isArray(data) && data.length > 0) {
        const row = data[0];
        if (row?.factors && typeof row.factors === "object") {
          const factors = row.factors as Record<string, unknown>;
          if (factors[factorKey] && typeof factors[factorKey] === "object") {
            const normalized = normalizer(factors[factorKey]);
            onLoaded(normalized);
            return { config: normalized, isSupabaseActive: true };
          }
        }
      }
      return { config: memoryFallback, isSupabaseActive: true };
    } catch {}
  }

  return { config: memoryFallback, isSupabaseActive: false };
}

async function saveCloudSentinelFactor<T extends { updatedAt?: string }>(
  factorKey: string,
  normalized: T
): Promise<{
  config: T;
  isPersistedToDatabase: boolean;
  dbError?: string;
}> {
  const client = getSupabaseAdminClient();
  if (client) {
    try {
      const { data: existingRows, error: selectErr } = await client
        .from("analysis_records")
        .select("id, factors")
        .eq("asset", CLOUD_BANKROLL_ASSET_KEY)
        .order("analyzed_at", { ascending: false })
        .limit(1);

      if (
        !selectErr &&
        Array.isArray(existingRows) &&
        existingRows.length > 0 &&
        existingRows[0]?.id !== undefined
      ) {
        const existingFactors =
          existingRows[0]?.factors && typeof existingRows[0].factors === "object"
            ? (existingRows[0].factors as Record<string, unknown>)
            : {};
        const { error: updateErr } = await client
          .from("analysis_records")
          .update({
            factors: {
              ...existingFactors,
              [factorKey]: normalized,
            },
          })
          .eq("id", existingRows[0].id);

        if (!updateErr) {
          return { config: normalized, isPersistedToDatabase: true };
        }
        return { config: normalized, isPersistedToDatabase: false, dbError: updateErr.message };
      }

      const { error: insertErr } = await client.from("analysis_records").insert({
        asset: CLOUD_BANKROLL_ASSET_KEY,
        timeframe: CLOUD_BANKROLL_TIMEFRAME_KEY,
        analyzed_at: normalized.updatedAt || new Date().toISOString(),
        entry_price: null,
        signal: "AGUARDAR",
        classification: "AGUARDAR",
        score: 0,
        confidence: 0,
        factors: { [factorKey]: normalized },
        expiration: 1,
        result: null,
      });
      if (!insertErr) {
        return { config: normalized, isPersistedToDatabase: true };
      }
      return { config: normalized, isPersistedToDatabase: false, dbError: insertErr.message };
    } catch (err) {
      return {
        config: normalized,
        isPersistedToDatabase: false,
        dbError: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return { config: normalized, isPersistedToDatabase: false };
}

export async function loadCloudPayoutFilter(): Promise<{
  config: PayoutFilterConfig | null;
  isSupabaseActive: boolean;
}> {
  return loadCloudSentinelFactor(
    "__payoutFilter",
    (raw) => normalizePayoutFilterConfig(raw as Partial<PayoutFilterConfig>),
    memoryPayoutFilter,
    (val) => {
      memoryPayoutFilter = val;
    }
  );
}

export async function saveCloudPayoutFilter(
  input: Partial<PayoutFilterConfig>
): Promise<{
  config: PayoutFilterConfig;
  isPersistedToDatabase: boolean;
  dbError?: string;
}> {
  const normalized = normalizePayoutFilterConfig({
    ...input,
    updatedAt: input.updatedAt || new Date().toISOString(),
  });
  memoryPayoutFilter = normalized;
  return saveCloudSentinelFactor("__payoutFilter", normalized);
}

export async function loadCloudPatternGroups(): Promise<{
  config: PatternGroupsConfig | null;
  isSupabaseActive: boolean;
}> {
  return loadCloudSentinelFactor(
    "__patternGroups",
    (raw) => normalizePatternGroupsConfig(raw as Partial<PatternGroupsConfig>),
    memoryPatternGroups,
    (val) => {
      memoryPatternGroups = val;
    }
  );
}

export async function saveCloudPatternGroups(
  input: Partial<PatternGroupsConfig>
): Promise<{
  config: PatternGroupsConfig;
  isPersistedToDatabase: boolean;
  dbError?: string;
}> {
  const normalized = normalizePatternGroupsConfig({
    ...input,
    updatedAt: input.updatedAt || new Date().toISOString(),
  });
  memoryPatternGroups = normalized;
  return saveCloudSentinelFactor("__patternGroups", normalized);
}

export async function loadCloudTimeframeFilter(): Promise<{
  config: TimeframeFilterConfig | null;
  isSupabaseActive: boolean;
}> {
  return loadCloudSentinelFactor(
    "__timeframeFilter",
    (raw) => normalizeTimeframeFilterConfig(raw as Partial<TimeframeFilterConfig>),
    memoryTimeframeFilter,
    (val) => {
      memoryTimeframeFilter = val;
    }
  );
}

export async function saveCloudTimeframeFilter(
  input: Partial<TimeframeFilterConfig>
): Promise<{
  config: TimeframeFilterConfig;
  isPersistedToDatabase: boolean;
  dbError?: string;
}> {
  const normalized = normalizeTimeframeFilterConfig({
    ...input,
    updatedAt: input.updatedAt || new Date().toISOString(),
  });
  memoryTimeframeFilter = normalized;
  return saveCloudSentinelFactor("__timeframeFilter", normalized);
}
