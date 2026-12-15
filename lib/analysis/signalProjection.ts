import type { Candle } from "@/components/AnalysisPipeline";
import type { SignalResult } from "@/components/SignalEngine";
import { formatToLocalTime, parseToDate } from "@/lib/dateUtils";

export interface SignalChartProjection {
  direction: "CALL" | "PUT";
  entryCandleIndex: number;
  exitCandleIndex: number;
  expirationCandles: number;
  entryTimeIso: string;
  exitTimeIso: string;
  entryTimeLabel: string;
  exitTimeLabel: string;
  entryPrice: number;
  targetPrice: number;
  invalidationPrice: number;
  favorableMovementLabel: string;
  favorableShortLabel: string;
  favorableDirectionArrow: "▲" | "▼";
  expectedMoveDelta: number;
  expectedMovePct: number;
  isHistorical: boolean;
  result?: "WIN" | "LOSS" | "DRAW";
}

export function getTimeframeSeconds(timeframe?: string): number {
  const tf = (timeframe || "M5").toUpperCase();
  if (tf === "M1" || tf === "1M") return 60;
  if (tf === "M2" || tf === "2M") return 120;
  if (tf === "M3" || tf === "3M") return 180;
  if (tf === "M5" || tf === "5M") return 300;
  if (tf === "M15" || tf === "15M") return 900;
  if (tf === "M30" || tf === "30M") return 1800;
  if (tf === "H1" || tf === "1H") return 3600;
  if (tf === "H4" || tf === "4H") return 14400;
  if (tf === "D1" || tf === "1D") return 86400;
  return 300;
}

function estimateLocalAtr(candles: Candle[], period = 14): number {
  if (!candles || candles.length < 2) return 0;
  const start = Math.max(1, candles.length - period);
  let sum = 0;
  let count = 0;
  for (let i = start; i < candles.length; i++) {
    const high = Number(candles[i].high);
    const low = Number(candles[i].low);
    const prevClose = Number(candles[i - 1].close);
    if (!Number.isFinite(high) || !Number.isFinite(low) || !Number.isFinite(prevClose)) {
      continue;
    }
    const tr = Math.max(
      high - low,
      Math.abs(high - prevClose),
      Math.abs(low - prevClose)
    );
    sum += tr;
    count += 1;
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Calcula exatamente qual vela representa a Entrada, qual vela representa a Saída (Expiração)
 * e qual o movimento esperado a favor da operação para renderização no gráfico.
 */
export function buildActiveSignalProjection(params: {
  candles: Candle[];
  signal?: "CALL" | "PUT" | "AGUARDAR";
  signalResult?: SignalResult;
  timeframe?: string;
  expirationCandles?: number;
}): SignalChartProjection | null {
  const { candles, signal, signalResult, timeframe = "M5" } = params;
  const activeDirection =
    signal && signal !== "AGUARDAR"
      ? signal
      : signalResult?.signal && signalResult.signal !== "AGUARDAR"
      ? signalResult.signal
      : null;

  if (!activeDirection || !candles || candles.length === 0) {
    return null;
  }

  const expiration = Math.max(
    1,
    Math.min(
      10,
      Math.floor(params.expirationCandles ?? signalResult?.validityCandles ?? 1)
    )
  );

  // Vela de entrada: vela atual em abertura/formação logo após o candle consolidado do sinal
  const entryCandleIndex = candles.length - 1;
  const entryCandle = candles[entryCandleIndex];
  const prevClosedCandle = entryCandleIndex > 0 ? candles[entryCandleIndex - 1] : null;
  const exitCandleIndex = entryCandleIndex + expiration;

  const openPrice = Number(entryCandle.open);
  const prevClosePrice = prevClosedCandle ? Number(prevClosedCandle.close) : NaN;
  const closePrice = Number(entryCandle.close);
  // Em opções binárias (Ebinex), a entrada na virada da vela ocorre na ABERTURA da vela de entrada
  // (= fechamento da vela anterior), nunca num tick aleatório no meio do pavio em formação.
  const rawEntry =
    Number.isFinite(openPrice) && openPrice > 0
      ? openPrice
      : Number.isFinite(prevClosePrice) && prevClosePrice > 0
      ? prevClosePrice
      : signalResult?.entryPrice && Number.isFinite(signalResult.entryPrice) && signalResult.entryPrice > 0
      ? signalResult.entryPrice
      : Number.isFinite(closePrice) && closePrice > 0
      ? closePrice
      : 0;

  if (rawEntry <= 0) return null;

  const isCall = activeDirection === "CALL";
  const atr = estimateLocalAtr(candles, 14);
  const fallbackMove = Math.max(atr * Math.max(1.15, Math.sqrt(expiration)), rawEntry * 0.0012);

  // Valida se o targetPrice do signalResult realmente está na direção favorável
  const rawTarget = signalResult?.targetPrice;
  const hasValidTarget =
    typeof rawTarget === "number" &&
    Number.isFinite(rawTarget) &&
    ((isCall && rawTarget > rawEntry) || (!isCall && rawTarget < rawEntry));

  const targetPrice = hasValidTarget
    ? rawTarget
    : isCall
    ? rawEntry + fallbackMove
    : Math.max(rawEntry * 0.0001, rawEntry - fallbackMove);

  const rawInvalidation = signalResult?.invalidationPrice;
  const hasValidInvalidation =
    typeof rawInvalidation === "number" &&
    Number.isFinite(rawInvalidation) &&
    ((isCall && rawInvalidation < rawEntry) || (!isCall && rawInvalidation > rawEntry));

  const invalidationPrice = hasValidInvalidation
    ? rawInvalidation
    : isCall
    ? Math.max(rawEntry * 0.0001, rawEntry - fallbackMove * 0.75)
    : rawEntry + fallbackMove * 0.75;

  const tfSec = getTimeframeSeconds(timeframe);
  const entryDate = parseToDate(entryCandle.datetime);
  const exitDate = entryDate ? new Date(entryDate.getTime() + expiration * tfSec * 1000) : null;

  const entryTimeIso = entryDate ? entryDate.toISOString() : entryCandle.datetime;
  const exitTimeIso = exitDate ? exitDate.toISOString() : entryCandle.datetime;
  const entryTimeLabel = formatToLocalTime(entryTimeIso);
  const exitTimeLabel = formatToLocalTime(exitTimeIso);

  const expectedMoveDelta = Math.abs(targetPrice - rawEntry);
  const expectedMovePct = Number(((expectedMoveDelta / rawEntry) * 100).toFixed(3));

  return {
    direction: activeDirection,
    entryCandleIndex,
    exitCandleIndex,
    expirationCandles: expiration,
    entryTimeIso,
    exitTimeIso,
    entryTimeLabel,
    exitTimeLabel,
    entryPrice: rawEntry,
    targetPrice,
    invalidationPrice,
    favorableMovementLabel: isCall
      ? "Movimento a favor: ALTA (fechar acima da entrada)"
      : "Movimento a favor: BAIXA (fechar abaixo da entrada)",
    favorableShortLabel: isCall ? "A FAVOR: ALTA ▲" : "A FAVOR: BAIXA ▼",
    favorableDirectionArrow: isCall ? "▲" : "▼",
    expectedMoveDelta,
    expectedMovePct,
    isHistorical: false,
  };
}

/**
 * Gera os 3 vértices de uma ponta de seta SVG alinhada ao vetor (x1, y1) -> (x2, y2).
 */
export function buildArrowheadPoints(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  size = 10
): string {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const spread = Math.PI / 6;
  const p1x = x2 - size * Math.cos(angle - spread);
  const p1y = y2 - size * Math.sin(angle - spread);
  const p2x = x2 - size * Math.cos(angle + spread);
  const p2y = y2 - size * Math.sin(angle + spread);
  return `${x2.toFixed(1)},${y2.toFixed(1)} ${p1x.toFixed(1)},${p1y.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)}`;
}

