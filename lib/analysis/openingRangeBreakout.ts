import type { Candle } from "@/components/AnalysisPipeline";

export type OrbEntryState =
  | "TRIGGERED_CALL"
  | "TRIGGERED_PUT"
  | "WAITING_CLOSE"
  | "EXPIRED"
  | "INSIDE_RANGE";

export interface OpeningRangeBreakoutResult {
  rangeHigh: number;
  rangeLow: number;
  rangeMid: number;
  rangeWidthPct: number;
  entryState: OrbEntryState;
  direction: "CALL" | "PUT" | "NEUTRO";
  breakoutPrice: number | null;
  breakoutDatetime: string | null;
  barsSinceBreakout: number | null;
  distanceToHighPct: number;
  distanceToLowPct: number;
  volumeConfirmed: boolean;
  label: string;
  description: string;
}

/**
 * Detector de Opening Range Breakout (ORB) com Máquina de Estados Estrita por Fechamento de Vela
 * (adaptado de trader-scanner + trader-entry para velas consolidadas):
 * - Nunca dispara entrada em pavio intrabar; avalia estritamente o fechamento de velas concluídas.
 * - Identifica gatilho fresco (<= 2 velas após rompimento), aguardando rompimento/fechamento, ou expirado (> 4 velas).
 */
export function detectOpeningRangeBreakout(
  candles: Candle[],
  rangeWindowBars = 6
): OpeningRangeBreakoutResult {
  if (!candles || candles.length < 10) {
    return {
      rangeHigh: 0,
      rangeLow: 0,
      rangeMid: 0,
      rangeWidthPct: 0,
      entryState: "INSIDE_RANGE",
      direction: "NEUTRO",
      breakoutPrice: null,
      breakoutDatetime: null,
      barsSinceBreakout: null,
      distanceToHighPct: 0,
      distanceToLowPct: 0,
      volumeConfirmed: false,
      label: "Dados insuficientes",
      description: "Aguardando histórico mínimo de velas para calcular Opening Range.",
    };
  }

  // Exclui o candle vivo em formação para evitar sinais falsos por pavio intrabar
  const closedCandles = candles.length > 2 ? candles.slice(0, -1) : candles;
  const lookback = Math.max(4, Math.min(rangeWindowBars, Math.floor(closedCandles.length / 2)));

  // Toma a janela de abertura anterior às últimas 5 velas de avaliação (para medir rompimento recente)
  const evalHorizon = Math.min(5, Math.max(2, closedCandles.length - lookback));
  const rangeStart = Math.max(0, closedCandles.length - evalHorizon - lookback);
  const rangeEnd = closedCandles.length - evalHorizon;
  const rangeSlice = closedCandles.slice(rangeStart, rangeEnd);
  const evalSlice = closedCandles.slice(rangeEnd);

  let rangeHigh = -Infinity;
  let rangeLow = Infinity;
  let avgRangeBody = 0;

  for (const bar of rangeSlice) {
    const h = Number(bar.high);
    const l = Number(bar.low);
    const o = Number(bar.open);
    const c = Number(bar.close);
    if (Number.isFinite(h) && h > rangeHigh) rangeHigh = h;
    if (Number.isFinite(l) && l < rangeLow) rangeLow = l;
    if (Number.isFinite(o) && Number.isFinite(c)) {
      avgRangeBody += Math.abs(c - o);
    }
  }
  avgRangeBody = rangeSlice.length > 0 ? avgRangeBody / rangeSlice.length : 0;

  if (!Number.isFinite(rangeHigh) || !Number.isFinite(rangeLow) || rangeHigh <= rangeLow) {
    const fallbackClose = Number(closedCandles[closedCandles.length - 1].close) || 0;
    return {
      rangeHigh: fallbackClose,
      rangeLow: fallbackClose,
      rangeMid: fallbackClose,
      rangeWidthPct: 0,
      entryState: "INSIDE_RANGE",
      direction: "NEUTRO",
      breakoutPrice: null,
      breakoutDatetime: null,
      barsSinceBreakout: null,
      distanceToHighPct: 0,
      distanceToLowPct: 0,
      volumeConfirmed: false,
      label: "Range indefinido",
      description: "Sem amplitude mensurável na janela de abertura.",
    };
  }

  const rangeMid = (rangeHigh + rangeLow) / 2;
  const rangeWidthPct = Number((((rangeHigh - rangeLow) / rangeLow) * 100).toFixed(3));

  // Busca o primeiro fechamento consolidado fora da faixa
  let breakoutIdx = -1;
  let breakoutDir: "CALL" | "PUT" | "NEUTRO" = "NEUTRO";

  for (let i = 0; i < evalSlice.length; i++) {
    const close = Number(evalSlice[i].close);
    if (!Number.isFinite(close)) continue;
    if (close > rangeHigh) {
      breakoutIdx = i;
      breakoutDir = "CALL";
      break;
    }
    if (close < rangeLow) {
      breakoutIdx = i;
      breakoutDir = "PUT";
      break;
    }
  }

  const latestClosed = closedCandles[closedCandles.length - 1];
  const latestClosedPrice = Number(latestClosed.close) || rangeMid;
  const liveCandle = candles[candles.length - 1];
  const liveClose = Number(liveCandle?.close ?? latestClosedPrice);

  const distanceToHighPct = Number(
    (((rangeHigh - latestClosedPrice) / rangeHigh) * 100).toFixed(3)
  );
  const distanceToLowPct = Number(
    (((latestClosedPrice - rangeLow) / rangeLow) * 100).toFixed(3)
  );

  // Checa se a vela atual em formação está "beliscando" fora do range sem ter fechado ainda
  const isLiveWickPoking =
    breakoutIdx === -1 && (liveClose > rangeHigh || liveClose < rangeLow);

  if (breakoutIdx === -1) {
    if (isLiveWickPoking) {
      return {
        rangeHigh,
        rangeLow,
        rangeMid,
        rangeWidthPct,
        entryState: "WAITING_CLOSE",
        direction: liveClose > rangeHigh ? "CALL" : "PUT",
        breakoutPrice: null,
        breakoutDatetime: null,
        barsSinceBreakout: null,
        distanceToHighPct,
        distanceToLowPct,
        volumeConfirmed: false,
        label: "Aguardando Fechamento da Vela",
        description: `Preço testando ${liveClose > rangeHigh ? "topo" : "fundo"} do Opening Range; aguardando fechamento consolidado para evitar pavio falso.`,
      };
    }

    return {
      rangeHigh,
      rangeLow,
      rangeMid,
      rangeWidthPct,
      entryState: "INSIDE_RANGE",
      direction: "NEUTRO",
      breakoutPrice: null,
      breakoutDatetime: null,
      barsSinceBreakout: null,
      distanceToHighPct,
      distanceToLowPct,
      volumeConfirmed: false,
      label: "Dentro do Opening Range",
      description: `Preço consolidado entre ${rangeLow.toPrecision(6)} e ${rangeHigh.toPrecision(6)}.`,
    };
  }

  const barsSinceBreakout = evalSlice.length - 1 - breakoutIdx;
  const breakoutCandle = evalSlice[breakoutIdx];
  const breakoutPrice = Number(breakoutCandle.close);
  const breakoutBody = Math.abs(
    Number(breakoutCandle.close) - Number(breakoutCandle.open)
  );
  const volumeConfirmed = avgRangeBody > 0 ? breakoutBody >= avgRangeBody * 1.15 : true;

  // Expirado se o rompimento ocorreu há 3+ velas fechadas sem entrada imediata
  if (barsSinceBreakout >= 3) {
    return {
      rangeHigh,
      rangeLow,
      rangeMid,
      rangeWidthPct,
      entryState: "EXPIRED",
      direction: breakoutDir,
      breakoutPrice,
      breakoutDatetime: breakoutCandle.datetime,
      barsSinceBreakout,
      distanceToHighPct,
      distanceToLowPct,
      volumeConfirmed,
      label: `ORB Expirado (${barsSinceBreakout}v atrás)`,
      description: `Rompimento ${breakoutDir} ocorreu há ${barsSinceBreakout} velas fechadas; janela ideal já passou.`,
    };
  }

  return {
    rangeHigh,
    rangeLow,
    rangeMid,
    rangeWidthPct,
    entryState: breakoutDir === "CALL" ? "TRIGGERED_CALL" : "TRIGGERED_PUT",
    direction: breakoutDir,
    breakoutPrice,
    breakoutDatetime: breakoutCandle.datetime,
    barsSinceBreakout,
    distanceToHighPct,
    distanceToLowPct,
    volumeConfirmed,
    label:
      breakoutDir === "CALL"
        ? "Gatilho ORB Compra Confirmado"
        : "Gatilho ORB Venda Confirmado",
    description: `Fechamento consolidado ${breakoutDir === "CALL" ? "acima da máxima" : "abaixo da mínima"} do Opening Range${volumeConfirmed ? " com expansão de corpo" : ""}.`,
  };
}
