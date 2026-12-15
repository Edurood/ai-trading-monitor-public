/**
 * lib/analysis/dailySummaryService.ts
 *
 * Constrói o Resumo Diário Consolidado de Performance (fuso America/Porto_Velho por padrão)
 * para envio automático no Telegram ao fim de cada pregão (23h55).
 */

import { calculateBreakevenWinRate } from "@/lib/banca";
import {
  buildPatternTrustRanking,
  type HistoricalOutcomeSample,
} from "@/lib/analysis/bayesianLearning";

export interface DailySummaryRecordLike {
  asset: string;
  timeframe: string;
  analyzed_at: string;
  signal: "CALL" | "PUT" | "AGUARDAR" | string;
  score: number;
  confidence?: number;
  result: "WIN" | "LOSS" | "DRAW" | null;
  factors?: Record<string, unknown>;
}

export interface DailyAssetPerf {
  asset: string;
  wins: number;
  losses: number;
  draws: number;
  total: number;
  winRate: number;
}

export interface DailyHourPerf {
  hourLabel: string; // Ex: "10h"
  wins: number;
  losses: number;
  total: number;
  winRate: number;
}

export interface DailySummaryReport {
  dateKey: string; // YYYY-MM-DD no fuso configurado
  displayDate: string; // DD/MM/YYYY
  timeZone: string;
  totalSignals: number;
  calls: number;
  puts: number;
  wins: number;
  losses: number;
  draws: number;
  pending: number;
  winRate: number;
  breakevenWinRate: number;
  payoutPercent: number;
  stakeBRL: number;
  estimatedNetPnlBRL: number;
  bestAssets: DailyAssetPerf[];
  worstAsset: DailyAssetPerf | null;
  bestHour: DailyHourPerf | null;
  approvedBayesianCount: number;
  topApprovedSetup: string | null;
  telegramHtml: string;
}

export const DEFAULT_SUMMARY_TIMEZONE = "America/Porto_Velho";

function parseUtcDate(value: string): Date | null {
  if (!value) return null;
  let normalized = value.trim();
  if (!normalized) return null;
  if (!normalized.includes("T")) normalized = normalized.replace(" ", "T");
  if (!normalized.endsWith("Z") && !/[+-]\d{2}:\d{2}$/.test(normalized)) {
    normalized += "Z";
  }
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function getZonedDateParts(
  date: Date,
  timeZone = DEFAULT_SUMMARY_TIMEZONE
): { dateKey: string; displayDate: string; hour: number; minute: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(date);

    const get = (type: string) => parts.find((p) => p.type === type)?.value || "00";
    const year = get("year");
    const month = get("month");
    const day = get("day");
    const rawHour = Number(get("hour"));
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = Number(get("minute"));

    return {
      dateKey: `${year}-${month}-${day}`,
      displayDate: `${day}/${month}/${year}`,
      hour,
      minute,
    };
  } catch {
    const iso = date.toISOString();
    const dateKey = iso.slice(0, 10);
    const [y, m, d] = dateKey.split("-");
    return {
      dateKey,
      displayDate: `${d}/${m}/${y}`,
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
    };
  }
}

export function buildDailyTelegramSummary(
  allRecords: DailySummaryRecordLike[],
  options?: {
    dateKey?: string;
    now?: Date;
    timeZone?: string;
    payoutPercent?: number;
    stakeBRL?: number;
  }
): DailySummaryReport {
  const timeZone = options?.timeZone || DEFAULT_SUMMARY_TIMEZONE;
  const now = options?.now ?? new Date();
  const payoutPercent = Math.max(50, Math.min(99, options?.payoutPercent ?? 87));
  const stakeBRL = Math.max(1, options?.stakeBRL ?? 5);
  const breakevenWinRate = calculateBreakevenWinRate(payoutPercent);

  const nowParts = getZonedDateParts(now, timeZone);
  const targetDateKey = options?.dateKey || nowParts.dateKey;
  const [y, m, d] = targetDateKey.split("-");
  const displayDate = y && m && d ? `${d}/${m}/${y}` : nowParts.displayDate;

  // Ignora registros técnicos internos (ex: marcador __DAILY_SUMMARY__) e filtra sinais do dia
  const operationalRecords = allRecords.filter(
    (r) => r.asset !== "__DAILY_SUMMARY__" && (r.signal === "CALL" || r.signal === "PUT")
  );

  const dayRecords: Array<DailySummaryRecordLike & { localHour: number }> = [];
  const allOutcomeSamples: HistoricalOutcomeSample[] = [];

  for (const r of operationalRecords) {
    if (r.result === "WIN" || r.result === "LOSS" || r.result === "DRAW") {
      const factors = r.factors || {};
      allOutcomeSamples.push({
        asset: r.asset,
        timeframe: r.timeframe,
        pattern:
          (typeof factors.pattern === "string" && factors.pattern) || "Confluência Mestre",
        timestamp: r.analyzed_at,
        result: r.result,
        signal: r.signal as "CALL" | "PUT",
        score: r.score,
      });
    }

    const parsed = parseUtcDate(r.analyzed_at);
    if (!parsed) continue;
    const zoned = getZonedDateParts(parsed, timeZone);
    if (zoned.dateKey === targetDateKey) {
      dayRecords.push({ ...r, localHour: zoned.hour });
    }
  }

  let calls = 0;
  let puts = 0;
  let wins = 0;
  let losses = 0;
  let draws = 0;
  let pending = 0;

  const assetMap = new Map<string, { wins: number; losses: number; draws: number; total: number }>();
  const hourMap = new Map<number, { wins: number; losses: number; total: number }>();

  for (const r of dayRecords) {
    if (r.signal === "CALL") calls += 1;
    else if (r.signal === "PUT") puts += 1;

    if (r.result === "WIN") wins += 1;
    else if (r.result === "LOSS") losses += 1;
    else if (r.result === "DRAW") draws += 1;
    else pending += 1;

    const a = assetMap.get(r.asset) ?? { wins: 0, losses: 0, draws: 0, total: 0 };
    a.total += 1;
    if (r.result === "WIN") a.wins += 1;
    else if (r.result === "LOSS") a.losses += 1;
    else if (r.result === "DRAW") a.draws += 1;
    assetMap.set(r.asset, a);

    if (r.result === "WIN" || r.result === "LOSS") {
      const h = hourMap.get(r.localHour) ?? { wins: 0, losses: 0, total: 0 };
      h.total += 1;
      if (r.result === "WIN") h.wins += 1;
      else h.losses += 1;
      hourMap.set(r.localHour, h);
    }
  }

  const decisive = wins + losses;
  const winRate = decisive > 0 ? Number(((wins / decisive) * 100).toFixed(1)) : 0;
  const estimatedNetPnlBRL = Number(
    (wins * stakeBRL * (payoutPercent / 100) - losses * stakeBRL).toFixed(2)
  );

  const assetPerfs: DailyAssetPerf[] = Array.from(assetMap.entries())
    .map(([asset, s]) => {
      const dec = s.wins + s.losses;
      return {
        asset,
        wins: s.wins,
        losses: s.losses,
        draws: s.draws,
        total: s.total,
        winRate: dec > 0 ? Number(((s.wins / dec) * 100).toFixed(1)) : 0,
      };
    })
    .filter((a) => a.wins + a.losses > 0);

  const bestAssets = [...assetPerfs]
    .sort((a, b) => b.winRate - a.winRate || b.wins - a.wins)
    .slice(0, 3);

  const worstAsset =
    assetPerfs.length > 1
      ? [...assetPerfs].sort((a, b) => a.winRate - b.winRate || b.losses - a.losses)[0]
      : null;

  const hourPerfs: DailyHourPerf[] = Array.from(hourMap.entries())
    .map(([hour, s]) => ({
      hourLabel: `${String(hour).padStart(2, "0")}h`,
      wins: s.wins,
      losses: s.losses,
      total: s.total,
      winRate: s.total > 0 ? Number(((s.wins / s.total) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.winRate - a.winRate || b.wins - a.wins);

  const bestHour = hourPerfs.length > 0 ? hourPerfs[0] : null;

  const bayesianRanking = buildPatternTrustRanking(allOutcomeSamples, payoutPercent);
  const approvedSetups = bayesianRanking.filter((r) => r.trustLevel === "APROVADO_REAL");
  const topApprovedSetup = approvedSetups[0]
    ? `${approvedSetups[0].asset} ${approvedSetups[0].timeframe} (${approvedSetups[0].pattern} • ${approvedSetups[0].bayesianWinRate}% Bayes)`
    : null;

  const statusEmoji =
    decisive === 0
      ? "📊"
      : winRate >= breakevenWinRate + 3
      ? "🏆"
      : winRate >= breakevenWinRate
      ? "✅"
      : "⚠️";

  const pnlPrefix = estimatedNetPnlBRL >= 0 ? "+" : "";
  const lines: string[] = [
    `<b>${statusEmoji} RESUMO DIÁRIO — AI TRADING ANALYZER</b>`,
    `📅 <b>Data:</b> ${displayDate} (${timeZone})`,
    `━━━━━━━━━━━━━━━━━━━`,
    `📡 <b>Sinais no Dia:</b> ${dayRecords.length} (${calls} CALL • ${puts} PUT)`,
    `🏁 <b>Placar Auditado:</b> <b>${wins}W</b> / <b>${losses}L</b>${draws > 0 ? ` / ${draws}D` : ""}${
      pending > 0 ? ` • (${pending} pendente${pending > 1 ? "s" : ""})` : ""
    }`,
    `🎯 <b>Assertividade Real:</b> <b>${winRate}%</b> (Breakeven ${payoutPercent}%: ${breakevenWinRate}%)`,
    `💰 <b>Resultado Estimado (mão R$ ${stakeBRL.toFixed(2)}):</b> <b>${pnlPrefix}R$ ${estimatedNetPnlBRL.toFixed(2)}</b>`,
  ];

  if (bestAssets.length > 0) {
    lines.push(
      `🥇 <b>Melhores Ativos:</b> ${bestAssets
        .map((a) => `${a.asset} (${a.wins}W/${a.losses}L • ${a.winRate}%)`)
        .join(" | ")}`
    );
  }
  if (worstAsset && worstAsset.losses > 0 && worstAsset.winRate < breakevenWinRate) {
    lines.push(
      `🔻 <b>Evitar / Atenção:</b> ${worstAsset.asset} (${worstAsset.wins}W/${worstAsset.losses}L • ${worstAsset.winRate}%)`
    );
  }
  if (bestHour) {
    lines.push(
      `🕒 <b>Melhor Horário Hoje:</b> ${bestHour.hourLabel} (${bestHour.wins}W/${bestHour.losses}L • ${bestHour.winRate}%)`
    );
  }

  lines.push(`━━━━━━━━━━━━━━━━━━━`);
  lines.push(
    `🧠 <b>Setups Aprovados p/ Conta Real (Bayesiano):</b> ${approvedSetups.length}${
      topApprovedSetup ? `\n⭐ <i>Destaque: ${topApprovedSetup}</i>` : ""
    }`
  );
  lines.push(`🤖 <i>Fechamento automático 24/7 • Gerencie sua banca com disciplina!</i>`);

  return {
    dateKey: targetDateKey,
    displayDate,
    timeZone,
    totalSignals: dayRecords.length,
    calls,
    puts,
    wins,
    losses,
    draws,
    pending,
    winRate,
    breakevenWinRate,
    payoutPercent,
    stakeBRL,
    estimatedNetPnlBRL,
    bestAssets,
    worstAsset,
    bestHour,
    approvedBayesianCount: approvedSetups.length,
    topApprovedSetup,
    telegramHtml: lines.join("\n"),
  };
}
