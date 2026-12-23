import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { SignalClassification } from "@/components/SignalEngine";
import { normalizeCandleDatetime, buildOperationKey } from "@/lib/analysis/candleIdentity";
import { getTimeframeSeconds } from "@/lib/analysis/signalProjection";
import { CLOUD_BANKROLL_ASSET_KEY } from "@/lib/persistence/bankrollCloudRepository";

export type AnalysisSignal = "CALL" | "PUT" | "AGUARDAR";
export type AnalysisResult = "WIN" | "LOSS" | "DRAW";

export type AnalysisRecordInput = {
  asset: string;
  timeframe: string;
  analyzedAt?: string;
  entryPrice: number | null;
  signal: AnalysisSignal;
  classification: SignalClassification;
  score: number;
  confidence: number;
  factors: Record<string, unknown>;
  expiration: number;
  strategyId?: string;
  result?: AnalysisResult | null;
};

type AnalysisRow = {
  asset: string;
  timeframe: string;
  analyzed_at: string;
  entry_price: number | null;
  signal: AnalysisSignal;
  classification: SignalClassification;
  score: number;
  confidence: number;
  factors: Record<string, unknown>;
  expiration: number;
  strategy_id: string;
  result: AnalysisResult | null;
};

export function toAnalysisRow(input: AnalysisRecordInput): AnalysisRow {
  const strategy = (
    input.strategyId ??
    (input.factors?.strategyId as string) ??
    "balanced"
  )
    .trim()
    .toLowerCase();

  return {
    asset: input.asset,
    timeframe: input.timeframe,
    analyzed_at: normalizeCandleDatetime(
      input.analyzedAt ?? new Date().toISOString()
    ),
    entry_price: input.entryPrice,
    signal: input.signal,
    classification: input.classification,
    score: input.score,
    confidence: input.confidence,
    factors: input.factors,
    expiration: input.expiration,
    strategy_id: strategy,
    result: input.result ?? null,
  };
}

const memoryStore = new Map<string, AnalysisRow & { id: string }>();

let cachedSupabaseClient: { key: string; client: SupabaseClient } | null = null;

function getSupabaseAdminClient(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    return null;
  }

  const cacheKey = `${url}|${serviceRoleKey}`;
  if (cachedSupabaseClient && cachedSupabaseClient.key === cacheKey) {
    return cachedSupabaseClient.client;
  }

  try {
    const client = createClient(url, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
    cachedSupabaseClient = { key: cacheKey, client };
    return client;
  } catch {
    return null;
  }
}

export async function createAnalysisRecord(input: AnalysisRecordInput) {
  const row = toAnalysisRow(input);
  const client = getSupabaseAdminClient();

  if (client) {
    try {
      let usedLegacySchema = false;
      let { error: upsertError } = await client
        .from("analysis_records")
        .upsert(row, {
          onConflict: "asset,timeframe,analyzed_at,expiration,strategy_id",
          ignoreDuplicates: true,
        });

      // Se a base Supabase remota não tiver a coluna strategy_id (PostgREST PGRST204 ou Postgres 42703)
      // ou não tiver a constraint única esperada (42P10), faz fallback resiliente sem nunca perder o registro!
      if (upsertError) {
        const legacyRow: Record<string, unknown> = { ...row };
        delete legacyRow.strategy_id;
        usedLegacySchema = true;

        const expUpsert = await client
          .from("analysis_records")
          .upsert(legacyRow, {
            onConflict: "asset,timeframe,analyzed_at,expiration",
            ignoreDuplicates: true,
          });
        upsertError = expUpsert.error;

        if (upsertError) {
          const basicUpsert = await client
            .from("analysis_records")
            .upsert(legacyRow, {
              onConflict: "asset,timeframe,analyzed_at",
              ignoreDuplicates: true,
            });
          upsertError = basicUpsert.error;
        }

        // Fallback final à prova de falhas: deduplica via SELECT e faz INSERT direto (independe de UNIQUE index)
        if (upsertError) {
          const { data: existingRows, error: checkErr } = await client
            .from("analysis_records")
            .select("*")
            .eq("asset", row.asset)
            .eq("timeframe", row.timeframe)
            .eq("analyzed_at", row.analyzed_at)
            .limit(1);

          if (!checkErr && Array.isArray(existingRows) && existingRows.length > 0) {
            const existing = existingRows[0];
            if (row.result !== null && existing.result === null) {
              const { data: updated } = await client
                .from("analysis_records")
                .update({ result: row.result })
                .eq("id", existing.id)
                .is("result", null)
                .select("*")
                .single();
              if (updated) return updated;
            }
            return existing;
          }

          const { data: inserted, error: insertErr } = await client
            .from("analysis_records")
            .insert(legacyRow)
            .select("*")
            .single();

          if (!insertErr && inserted) {
            return inserted;
          }
          if (insertErr) {
            console.warn("[AnalysisRepo] Falha final ao inserir no Supabase:", insertErr.code, insertErr.message);
          }
        }
      }

      if (!upsertError) {
        let query = client
          .from("analysis_records")
          .select("*")
          .eq("asset", row.asset)
          .eq("timeframe", row.timeframe)
          .eq("analyzed_at", row.analyzed_at);

        if (typeof row.expiration === "number") {
          query = query.eq("expiration", row.expiration);
        }
        if (row.strategy_id && !usedLegacySchema) {
          query = query.eq("strategy_id", row.strategy_id);
        }

        const { data, error } = await query.limit(1).maybeSingle();

        if (!error && data) {
          if (row.result !== null && data.result === null) {
            const { data: updated, error: updateError } = await client
              .from("analysis_records")
              .update({ result: row.result })
              .eq("id", data.id)
              .is("result", null)
              .select("*")
              .single();

            if (!updateError && updated) {
              return updated;
            }
          }

          return data;
        }
      }
    } catch (err) {
      console.warn("Supabase indisponível, usando armazenamento local em memória:", err);
    }
  }

  const key = buildOperationKey(
    row.asset,
    row.timeframe,
    row.analyzed_at,
    row.expiration,
    row.strategy_id
  );
  const existing = memoryStore.get(key);
  if (existing) {
    if (row.result !== null && existing.result === null) {
      existing.result = row.result;
    }
    return existing;
  }

  const record: AnalysisRow & { id: string } = {
    ...row,
    id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  };
  memoryStore.set(key, record);
  return record;
}

export async function updateAnalysisResult(
  id: string,
  result: AnalysisResult
) {
  const client = getSupabaseAdminClient();
  if (client) {
    try {
      const { data, error } = await client
        .from("analysis_records")
        .update({ result })
        .eq("id", id)
        .select("*")
        .single();

      if (!error && data) {
        return data;
      }
    } catch (err) {
      console.warn("Supabase indisponível, usando armazenamento local em memória:", err);
    }
  }

  for (const record of memoryStore.values()) {
    if (record.id === id) {
      record.result = result;
      return record;
    }
  }

  return { id, result };
}

export function clearAnalysisMemoryStore(): void {
  memoryStore.clear();
}

export async function clearAnalysisHistory({
  asset,
  strategyId,
}: {
  asset?: string;
  strategyId?: string;
} = {}): Promise<number> {
  let clearedCount = 0;
  const client = getSupabaseAdminClient();
  if (client) {
    try {
      let query = client
        .from("analysis_records")
        .delete()
        .neq("asset", CLOUD_BANKROLL_ASSET_KEY);
      if (asset) query = query.eq("asset", asset);
      if (strategyId) query = query.eq("strategy_id", strategyId.toLowerCase());
      const { data, error } = await query.select("id");
      if (!error && Array.isArray(data)) {
        clearedCount += data.length;
      }
    } catch (err) {
      console.warn("Supabase delete failed, fallback to memory:", err);
    }
  }

  for (const [key, record] of Array.from(memoryStore.entries())) {
    const matchAsset = !asset || record.asset === asset;
    const matchStrategy = !strategyId || record.strategy_id === strategyId.toLowerCase();
    if (matchAsset && matchStrategy) {
      memoryStore.delete(key);
      clearedCount++;
    }
  }

  return clearedCount;
}

export async function listAnalysisHistory({
  asset,
  timeframe,
  expiration,
  strategyId,
  limit = 100,
}: {
  asset?: string;
  timeframe?: string;
  expiration?: number;
  strategyId?: string;
  limit?: number;
} = {}) {
  const client = getSupabaseAdminClient();
  if (client) {
    try {
      let query = client
        .from("analysis_records")
        .select("*")
        .neq("asset", CLOUD_BANKROLL_ASSET_KEY)
        .order("analyzed_at", { ascending: false })
        .limit(Math.min(Math.max(Math.floor(limit), 1), 500));

      if (asset) query = query.eq("asset", asset);
      if (timeframe) query = query.eq("timeframe", timeframe);
      if (typeof expiration === "number") query = query.eq("expiration", expiration);
      if (strategyId) query = query.eq("strategy_id", strategyId.toLowerCase());

      const { data, error } = await query;
      if (!error && Array.isArray(data)) {
        return data;
      }
      // Se falhou por strategy_id ausente na tabela remota, refaz consulta sem o filtro strategy_id
      if (error && strategyId) {
        let fallbackQuery = client
          .from("analysis_records")
          .select("*")
          .neq("asset", CLOUD_BANKROLL_ASSET_KEY)
          .order("analyzed_at", { ascending: false })
          .limit(Math.min(Math.max(Math.floor(limit), 1), 500));
        if (asset) fallbackQuery = fallbackQuery.eq("asset", asset);
        if (timeframe) fallbackQuery = fallbackQuery.eq("timeframe", timeframe);
        if (typeof expiration === "number") fallbackQuery = fallbackQuery.eq("expiration", expiration);
        const retry = await fallbackQuery;
        if (!retry.error && Array.isArray(retry.data)) {
          return retry.data;
        }
      }
    } catch (err) {
      console.warn("Supabase indisponível, usando armazenamento local em memória:", err);
    }
  }

  let records = Array.from(memoryStore.values());
  if (asset) {
    records = records.filter((r) => r.asset === asset);
  }
  if (timeframe) {
    records = records.filter((r) => r.timeframe === timeframe);
  }
  if (typeof expiration === "number") {
    records = records.filter((r) => r.expiration === expiration);
  }
  if (strategyId) {
    records = records.filter((r) => r.strategy_id === strategyId.toLowerCase());
  }

  records.sort((a, b) => new Date(b.analyzed_at).getTime() - new Date(a.analyzed_at).getTime());
  return records.slice(0, Math.min(Math.max(Math.floor(limit), 1), 500));
}

export async function getAnalysisStatistics({
  asset,
  timeframe,
  strategyId,
}: {
  asset?: string;
  timeframe?: string;
  strategyId?: string;
} = {}) {
  const records = await listAnalysisHistory({ asset, timeframe, strategyId, limit: 500 });
  const completed = records.filter((r) => r.result !== null && r.signal !== "AGUARDAR");
  const wins = completed.filter((r) => r.result === "WIN").length;
  const losses = completed.filter((r) => r.result === "LOSS").length;
  const draws = completed.filter((r) => r.result === "DRAW").length;
  const total = completed.length;
  const winRate = total > 0 ? Number(((wins / total) * 100).toFixed(1)) : 0;

  return {
    total,
    wins,
    losses,
    draws,
    winRate,
    pending: records.filter((r) => r.result === null && r.signal !== "AGUARDAR").length,
  };
}

export async function auditAndSettleAnalyses({
  candles,
  asset,
  timeframe,
}: {
  candles: Array<{ datetime: string; open?: string | number; close: string | number }>;
  asset: string;
  timeframe: string;
}) {
  const history = await listAnalysisHistory({ asset, timeframe, limit: 100 });
  const pending = history.filter(
    (r) => r.result === null && (r.signal === "CALL" || r.signal === "PUT")
  );

  if (pending.length === 0 || candles.length === 0) {
    return { settledCount: 0, updated: [] };
  }

  // Mapa de candle por timestamp normalizado + índice temporal em epoch ms (tolerante a formato ISO +00:00 do Postgres e lacunas do Yahoo)
  const tfMs = getTimeframeSeconds(timeframe) * 1000;
  const parseUtcMs = (dt: string): number | null => {
    if (!dt) return null;
    const trimmed = dt.trim();
    let iso = trimmed.includes("T") ? trimmed : trimmed.replace(" ", "T");
    if (!iso.endsWith("Z") && !/[+-]\d{2}(?::?\d{2})?$/.test(iso)) iso += "Z";
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : null;
  };

  const candleMap = new Map<string, { index: number; close: number; ms: number }>();
  const parsedCandles: Array<{ index: number; close: number; ms: number }> = [];
  candles.forEach((c, idx) => {
    const norm = normalizeCandleDatetime(c.datetime);
    const ms = parseUtcMs(c.datetime) ?? parseUtcMs(norm);
    const close = Number(c.close);
    if (ms !== null && Number.isFinite(close)) {
      const entry = { index: idx, close, ms };
      candleMap.set(norm, entry);
      parsedCandles.push(entry);
    }
  });
  parsedCandles.sort((a, b) => a.ms - b.ms);
  if (parsedCandles.length === 0) {
    return { settledCount: 0, updated: [] };
  }
  const latestCandleMs = parsedCandles[parsedCandles.length - 1].ms;

  const updatesToRun: Array<{
    id: string;
    asset: string;
    timeframe: string;
    signal: "CALL" | "PUT";
    result: AnalysisResult;
    entryPrice: number;
    exitPrice: number;
    analyzedAt: string;
    expiration: number;
    pattern: string;
    patternGroupLabel?: string;
    origin?: string;
  }> = [];

  for (const record of pending) {
    const recFactors = (record.factors && typeof record.factors === "object"
      ? record.factors
      : {}) as Record<string, unknown>;
    const expCandles = Math.max(1, Number(record.expiration) || 1);
    let exitPrice: number | null = null;
    let entryPrice: number | null = null;

    if (recFactors.settlementVersion === 2 && typeof recFactors.entryAt === "string" && recFactors.entryAt.trim()) {
      const entryNorm = normalizeCandleDatetime(recFactors.entryAt);
      const entryCandle = candleMap.get(entryNorm);
      if (entryCandle) {
        entryPrice = Number(candles[entryCandle.index].open ?? candles[entryCandle.index].close);
        const exitIdx = entryCandle.index + expCandles - 1;
        if (exitIdx < candles.length - 1) {
          exitPrice = Number(candles[exitIdx].close);
        } else if (exitIdx === candles.length - 1) {
          const exitCandleMs = parseUtcMs(candles[exitIdx].datetime);
          if (exitCandleMs !== null && Date.now() >= exitCandleMs + tfMs) {
            exitPrice = Number(candles[exitIdx].close);
          }
        }
      }
      // v2 nunca aproxima com vela errada: se a vela exata ainda não fechou/chegou, mantém pendente.
    } else {
      const normRecordTime = normalizeCandleDatetime(record.analyzed_at);
      const entryData = candleMap.get(normRecordTime);
      const recordMs = entryData?.ms ?? parseUtcMs(record.analyzed_at) ?? parseUtcMs(normRecordTime);
      if (recordMs === null) continue;

      entryPrice =
        typeof record.entry_price === "number" && Number.isFinite(record.entry_price)
          ? record.entry_price
          : entryData?.close ?? null;

      if (entryData) {
        const exitIdx = entryData.index + expCandles;
        // Só liquida quando a vela de saída já fechou (ou existe vela posterior no histórico)
        if (exitIdx < candles.length - 1) {
          exitPrice = Number(candles[exitIdx].close);
        } else if (exitIdx === candles.length - 1) {
          const exitCandleMs = parseUtcMs(candles[exitIdx].datetime);
          if (exitCandleMs !== null && Date.now() >= exitCandleMs + tfMs) {
            exitPrice = Number(candles[exitIdx].close);
          }
        }
      }

      // Fallback por timestamp real (resolve lacunas de 1 min do Yahoo Finance em Forex/DXY!)
      if (exitPrice === null && entryPrice !== null) {
        const targetExitMs = recordMs + expCandles * tfMs;
        // Garante que a vela de saída já encerrou (existe vela estritamente posterior ou relógio já passou do fechamento)
        if (latestCandleMs > targetExitMs || Date.now() >= targetExitMs + tfMs) {
          let bestCandle: { close: number; ms: number } | null = null;
          let bestDiff = Infinity;
          for (const c of parsedCandles) {
            const diff = Math.abs(c.ms - targetExitMs);
            if (diff <= tfMs * 1.5 && diff < bestDiff) {
              bestDiff = diff;
              bestCandle = c;
            }
          }
          // Se houve gap maior que 1.5 velas (ex.: baixa liquidez), usa a primeira vela fechada após targetExitMs
          if (!bestCandle) {
            bestCandle =
              parsedCandles.find((c) => c.ms >= targetExitMs && c.ms <= targetExitMs + tfMs * 6) ??
              null;
          }
          if (bestCandle && (bestCandle.ms < latestCandleMs || Date.now() >= bestCandle.ms + tfMs)) {
            exitPrice = bestCandle.close;
          }
        }
      }
    }

    if (exitPrice !== null && Number.isFinite(exitPrice) && entryPrice !== null && Number.isFinite(entryPrice)) {
      let res: AnalysisResult = "DRAW";
      if (record.signal === "CALL") {
        res = exitPrice > entryPrice ? "WIN" : exitPrice < entryPrice ? "LOSS" : "DRAW";
      } else if (record.signal === "PUT") {
        res = exitPrice < entryPrice ? "WIN" : exitPrice > entryPrice ? "LOSS" : "DRAW";
      }

      updatesToRun.push({
        id: record.id,
        asset: record.asset,
        timeframe: record.timeframe,
        signal: record.signal === "PUT" ? "PUT" : "CALL",
        result: res,
        entryPrice,
        exitPrice,
        analyzedAt: record.analyzed_at,
        expiration: expCandles,
        pattern: typeof recFactors.pattern === "string" ? recFactors.pattern : "Confluência Quantitativa",
        patternGroupLabel:
          typeof recFactors.patternGroupLabel === "string" ? recFactors.patternGroupLabel : undefined,
        origin:
          typeof recFactors.origin === "string"
            ? recFactors.origin
            : record.strategy_id,
      });
    }
  }

  // Executa atualizações em paralelo em vez de N+1 sequencial
  if (updatesToRun.length > 0) {
    await Promise.all(
      updatesToRun.map((item) => updateAnalysisResult(item.id, item.result))
    );
  }

  return { settledCount: updatesToRun.length, updated: updatesToRun };
}
