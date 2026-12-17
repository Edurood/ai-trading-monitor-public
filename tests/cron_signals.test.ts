import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const mockRunLiveMarketScreener = vi.fn();
const mockListAnalysisHistory = vi.fn();
const mockCreateAnalysisRecord = vi.fn();
const mockAuditAndSettleAnalyses = vi.fn();

vi.mock("@/lib/analysis/screenerService", () => ({
  runLiveMarketScreener: (...args: unknown[]) => mockRunLiveMarketScreener(...args),
}));

vi.mock("@/lib/persistence/analysisRepository", () => ({
  listAnalysisHistory: (...args: unknown[]) => mockListAnalysisHistory(...args),
  createAnalysisRecord: (...args: unknown[]) => mockCreateAnalysisRecord(...args),
  auditAndSettleAnalyses: (...args: unknown[]) => mockAuditAndSettleAnalyses(...args),
}));

import { GET } from "@/app/api/cron/signals/route";

describe("Monitor 24/7 /api/cron/signals", () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = "super-secret-cron-token";
    process.env.TELEGRAM_BOT_TOKEN = "12345:TEST_TOKEN";
    process.env.TELEGRAM_CHAT_ID = "987654321";
    process.env.CRON_TIMEFRAMES = "M5";
    process.env.CRON_MIN_SCORE = "72";
    mockListAnalysisHistory.mockResolvedValue([]);
    mockCreateAnalysisRecord.mockResolvedValue({ id: "rec-1" });
    mockAuditAndSettleAnalyses.mockResolvedValue({ settledCount: 0 });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
  });

  it("bloqueia acesso sem CRON_SECRET válido com HTTP 401", async () => {
    const req = new NextRequest("http://localhost:3000/api/cron/signals");
    const res = await GET(req);
    expect(res.status).toBe(401);
  });

  it("envia sinal real qualificado para o Telegram, salva no banco e deduplica na 2ª chamada", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: { message_id: 101 } }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    mockRunLiveMarketScreener.mockResolvedValue({
      timeframe: "M5",
      scannedAt: "2026-12-02T14:00:05.000Z",
      totalRequested: 16,
      realAssetsCount: 16,
      isRealMarketData: true,
      fromCache: false,
      topPick: null,
      results: [
        {
          asset: "BTC/USDT",
          category: "Crypto",
          price: 83250.5,
          decimals: 2,
          trend: "ALTA",
          signal: "CALL",
          liveFormingSignal: "CALL",
          classification: "FORTE",
          score: 84,
          confidence: 81,
          confluencesCount: 4,
          topConfluences: ["Tendência ALTA", "Pullback EMA21", "Martelo"],
          pattern: "Martelo",
          status: "HOT",
          orbState: "NONE",
          orbLabel: "Neutro",
          entryPhase: "CONFIRMED_ENTRY_WINDOW",
          entryPhaseLabel: "GATILHO CONFIRMADO",
          entryActionHint: "Vela fechou em CALL.",
          secondsRemaining: 280,
          isEntrySafe: true,
          macroBlocked: false,
          macroReason: null,
          dataSource: "BINANCE_REAL",
          candleTime: "2026-12-02 13:55:00",
          regimeLabel: "Tendência de Alta Limpa",
        },
        {
          asset: "EUR/USD",
          category: "Forex",
          price: 1.085,
          decimals: 5,
          trend: "BAIXA",
          signal: "PUT",
          liveFormingSignal: "PUT",
          classification: "FORTE",
          score: 80,
          confidence: 78,
          confluencesCount: 3,
          topConfluences: ["LTB"],
          pattern: "Estrela Cadente",
          status: "HOT",
          orbState: "NONE",
          orbLabel: "Neutro",
          entryPhase: "MACRO_BLOCKED",
          entryPhaseLabel: "BLOQUEIO MACRO",
          entryActionHint: "Notícia 3 touros",
          secondsRemaining: 280,
          isEntrySafe: false,
          macroBlocked: true,
          macroReason: "Payroll EUA",
          dataSource: "TWELVEDATA_REAL",
          candleTime: "2026-12-02 13:55:00",
          regimeLabel: "Tendência de Baixa",
        },
      ],
    });

    // 1ª execução -> deve enviar BTC/USDT (ignorando EUR/USD bloqueado por macro)
    const req1 = new NextRequest("http://localhost:3000/api/cron/signals", {
      headers: { Authorization: "Bearer super-secret-cron-token" },
    });
    const res1 = await GET(req1);
    expect(res1.status).toBe(200);
    const body1 = await res1.json();

    expect(body1.ok).toBe(true);
    expect(body1.signalsSent).toBe(1);
    expect(body1.dispatched[0].asset).toBe("BTC/USDT");
    expect(body1.dispatched[0].telegramSent).toBe(true);
    expect(body1.skippedReasons.bloqueio_macro).toBe(1);
    expect(mockCreateAnalysisRecord).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const tgBody = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as { body?: string })?.body ?? "{}"));
    const firstLine = String(tgBody.text ?? "").split("\n")[0];
    expect(firstLine).toContain("BTC/USDT");
    expect(firstLine).toContain("CALL");
    expect(firstLine).toContain("M5");

    // 2ª execução com a MESMA vela -> deduplicado, 0 novos envios
    const req2 = new NextRequest("http://localhost:3000/api/cron/signals", {
      headers: { Authorization: "Bearer super-secret-cron-token" },
    });
    const res2 = await GET(req2);
    const body2 = await res2.json();

    expect(body2.signalsSent).toBe(0);
    expect(body2.skippedReasons.duplicado_ja_enviado).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("varre M1, M5 e M15 por padrão sem pular timeframes quando o cron atrasa", async () => {
    delete process.env.CRON_TIMEFRAMES;
    mockRunLiveMarketScreener.mockResolvedValue({
      timeframe: "M5",
      scannedAt: "2026-12-14T20:05:00.000Z",
      totalRequested: 27,
      realAssetsCount: 27,
      isRealMarketData: true,
      fromCache: false,
      topPick: null,
      results: [],
    });

    const req = new NextRequest("http://localhost:3000/api/cron/signals?dryRun=1", {
      headers: { Authorization: "Bearer super-secret-cron-token" },
    });
    const res = await GET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.scannedTimeframes).toEqual(["M1", "M5", "M15"]);
    expect(mockRunLiveMarketScreener).toHaveBeenCalledTimes(3);
    const passedAssets = mockRunLiveMarketScreener.mock.calls[0]?.[0]?.assets as string[];
    expect(passedAssets).toHaveLength(16);
    expect(passedAssets).toContain("BTC/USDT");
    expect(passedAssets).toContain("EUR/USD");
    expect(passedAssets).not.toContain("EUR/AUD");
    expect(passedAssets).not.toContain("XAU/USD");
  });

  it("envia alerta de resultado WIN/LOSS no Telegram quando audita operação recente pendente", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, result: { message_id: 202 } }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const recentAnalyzedAt = new Date(Date.now() - 10 * 60_000).toISOString();
    mockListAnalysisHistory.mockResolvedValue([
      {
        id: "sig-win-1",
        asset: "AUD/USD",
        timeframe: "M5",
        signal: "CALL",
        result: null,
        analyzed_at: recentAnalyzedAt,
        score: 86,
        confidence: 80,
      },
    ]);
    mockAuditAndSettleAnalyses.mockResolvedValue({
      settledCount: 1,
      updated: [
        {
          id: "sig-win-1",
          asset: "AUD/USD",
          timeframe: "M5",
          signal: "CALL",
          result: "WIN",
          entryPrice: 0.651,
          exitPrice: 0.6518,
          analyzedAt: recentAnalyzedAt,
          expiration: 1,
          pattern: "RSI(29) + Rejeição Banda Inferior",
          patternGroupLabel: "RSI+BB",
          origin: "cron_24x7",
        },
      ],
    });
    mockRunLiveMarketScreener.mockResolvedValue({
      timeframe: "M5",
      scannedAt: new Date().toISOString(),
      totalRequested: 1,
      realAssetsCount: 1,
      isRealMarketData: true,
      fromCache: false,
      topPick: null,
      candlesByAsset: {
        "AUD/USD": Array.from({ length: 12 }, (_, idx) => ({
          datetime: new Date(Date.now() - (12 - idx) * 300_000).toISOString(),
          open: "0.6510",
          high: "0.6520",
          low: "0.6505",
          close: "0.6518",
        })),
      },
      results: [],
    });

    const req = new NextRequest("http://localhost:3000/api/cron/signals", {
      headers: { Authorization: "Bearer super-secret-cron-token" },
    });
    const res = await GET(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.pendingSignalsAudited).toBe(1);
    expect(body.outcomeAlertsSent).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const tgPayload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body || "{}"));
    expect(tgPayload.text).toContain("RESULTADO WIN");
    expect(tgPayload.text).toContain("AUD/USD");
    expect(tgPayload.text).toContain("0.65100");
    expect(tgPayload.text).toContain("0.65180");
    expect(tgPayload.text).toContain("Placar de Hoje");
  });
});
