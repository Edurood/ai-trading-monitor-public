/**
 * tests/run_monitor_live.test.ts
 *
 * Executor oficial do Monitor 24/7 no GitHub Actions (R$ 0,00 de CPU na Netlify/Vercel).
 * Só executa quando RUN_GITHUB_MONITOR=1 (ignorado automaticamente em testes normais).
 * Usa o runtime Vite/Vitest já instalado em node_modules — zero dependência de `npx tsx`
 * e 100% compatível com `next/server` e aliases `@/*`.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/cron/signals/route";

describe("GitHub Actions 24/7 Signal Monitor", () => {
  it.skipIf(process.env.RUN_GITHUB_MONITOR !== "1")(
    "executa varredura real multi-ativos, audita pendentes e notifica Telegram/Supabase",
    async () => {
      const startedAt = Date.now();
      const secret = process.env.CRON_SECRET?.trim() || "github-actions-internal-runner";
      if (!process.env.CRON_SECRET?.trim()) {
        process.env.CRON_SECRET = secret;
      }

      const dryRunFlag = process.env.DRY_RUN === "1" || process.env.DRY_RUN === "true";
      const timeframesParam = process.env.CRON_TIMEFRAMES_OVERRIDE?.trim();
      const url = new URL("https://github-actions.internal/api/cron/signals");
      if (dryRunFlag) url.searchParams.set("dryRun", "1");
      if (timeframesParam) url.searchParams.set("timeframes", timeframesParam);

      const req = new NextRequest(url.toString(), {
        method: "GET",
        headers: {
          Authorization: `Bearer ${secret}`,
        },
      });

      const res = await GET(req);
      const elapsedMs = Date.now() - startedAt;
      const payload = (await res.json().catch(() => ({
        ok: false,
        error: "Resposta não-JSON",
      }))) as Record<string, unknown>;

      console.log(
        JSON.stringify(
          {
            runner: "github-actions-monitor",
            httpStatus: res.status,
            elapsedMs,
            ok: payload.ok,
            executedAt: payload.executedAt,
            telegramConfigured: payload.telegramConfigured,
            scannedTimeframes: payload.scannedTimeframes,
            realAssetsScanned: payload.realAssetsScanned,
            pendingSignalsAudited: payload.pendingSignalsAudited,
            signalsSent: payload.signalsSent,
            microSignalsSent: payload.microSignalsSent,
            preAlertsSent: payload.preAlertsSent,
            dailySummarySent: payload.dailySummarySent,
            skippedReasons: payload.skippedReasons,
            dispatched: payload.dispatched,
            error: payload.error,
          },
          null,
          2
        )
      );

      expect(res.status).toBe(200);
      expect(payload.ok).toBe(true);
    },
    120_000
  );
});
