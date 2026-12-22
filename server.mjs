import http from "node:http";
import path from "node:path";
import { createServer as createViteServer } from "vite";
import { NextRequest } from "next/server.js";

const PORT = Number(process.env.PORT || 10000);
const HOST = "0.0.0.0";
const ENABLE_INTERNAL_LOOP = process.env.ENABLE_INTERNAL_LOOP !== "false";

let isScanning = false;
let lastRunAt = null;
let lastRunOk = null;
let lastRunMs = null;
let lastRunSummary = null;

async function main() {
  const vite = await createViteServer({
    resolve: {
      alias: {
        "@": path.resolve(process.cwd()),
      },
    },
    server: { middlewareMode: true },
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
  });

  const routeMod = await vite.ssrLoadModule("/app/api/cron/signals/route.ts");
  const cronHandler = routeMod.GET;

  async function executeMonitorRun(urlStr, authHeader) {
    if (isScanning) {
      return {
        status: 202,
        body: { ok: true, skipped: "already_running", lastRunAt, lastRunOk },
      };
    }
    isScanning = true;
    const t0 = Date.now();
    try {
      const secret = process.env.CRON_SECRET?.trim() || "render-worker-internal";
      if (!process.env.CRON_SECRET?.trim()) {
        process.env.CRON_SECRET = secret;
      }
      const req = new NextRequest(urlStr, {
        method: "GET",
        headers: {
          Authorization: authHeader || `Bearer ${secret}`,
        },
      });
      const res = await cronHandler(req);
      const data = await res.json().catch(() => ({ ok: false, error: "non-json" }));
      lastRunAt = new Date().toISOString();
      lastRunOk = Boolean(data?.ok);
      lastRunMs = Date.now() - t0;
      lastRunSummary = {
        signalsSent: data?.signalsSent ?? 0,
        preAlertsSent: data?.preAlertsSent ?? 0,
        realAssetsScanned: data?.realAssetsScanned ?? 0,
        elapsedMs: lastRunMs,
      };
      return { status: res.status, body: data };
    } catch (err) {
      lastRunAt = new Date().toISOString();
      lastRunOk = false;
      lastRunMs = Date.now() - t0;
      return {
        status: 500,
        body: { ok: false, error: err instanceof Error ? err.message : String(err) },
      };
    } finally {
      isScanning = false;
    }
  }

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (reqUrl.pathname === "/" || reqUrl.pathname === "/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          service: "ai-trading-monitor-worker",
          uptimeSec: Math.round(process.uptime()),
          internalLoop: ENABLE_INTERNAL_LOOP,
          isScanning,
          lastRunAt,
          lastRunOk,
          lastRunSummary,
        })
      );
      return;
    }

    if (reqUrl.pathname === "/api/cron/signals") {
      const result = await executeMonitorRun(
        `https://render-worker.internal${reqUrl.pathname}${reqUrl.search}`,
        req.headers.authorization || ""
      );
      res.writeHead(result.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result.body));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "Not found" }));
  });

  server.listen(PORT, HOST, () => {
    console.log(`[worker] Listening on http://${HOST}:${PORT} (internalLoop=${ENABLE_INTERNAL_LOOP})`);
  });

  if (ENABLE_INTERNAL_LOOP) {
    const scheduleNextMinuteTick = () => {
      const now = Date.now();
      const msUntilNextSecond01 = 60_000 - (now % 60_000) + 1_000;
      setTimeout(async () => {
        try {
          const out = await executeMonitorRun("https://render-worker.internal/api/cron/signals");
          const s = out.body;
          console.log(
            `[worker ${new Date().toISOString()}] status=${out.status} scanned=${s?.realAssetsScanned ?? 0} sent=${s?.signalsSent ?? 0} pre=${s?.preAlertsSent ?? 0} ms=${lastRunMs}`
          );
        } catch (err) {
          console.error("[worker] tick error:", err);
        } finally {
          scheduleNextMinuteTick();
        }
      }, msUntilNextSecond01);
    };
    scheduleNextMinuteTick();
  }
}

main().catch((err) => {
  console.error("[worker] Fatal startup error:", err);
  process.exit(1);
});
