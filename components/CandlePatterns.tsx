import { Evidence } from "@/lib/analysis/evidence";

export type Candle = {
  datetime: string;
  open: string;
  high: string;
  low: string;
  close: string;
};

export type CandlePattern = {
  name: string;

  type:
    | "ALTA"
    | "BAIXA"
    | "NEUTRO";

  strength: number;

  description: string;
  evidence?: Evidence;
};

export function createCandlePatternEvidence(
  pattern: CandlePattern,
  lastCandle: Candle,
  lastIndex: number
): Evidence {
  return {
    id: `candle_pattern_${lastIndex}_${pattern.name.replace(/\s+/g, "_")}`,
    type: "CANDLE_PATTERN",
    direction:
      pattern.type === "ALTA"
        ? "BULLISH"
        : pattern.type === "BAIXA"
          ? "BEARISH"
          : "NEUTRAL",
    strength: pattern.strength,
    confidence: Math.min(1.0, Math.max(0.4, pattern.strength / 100)),
    source: "candle_pattern_detector",
    occurrenceIndex: lastIndex,
    confirmationIndex: lastIndex,
    analysisRange: {
      startIndex: Math.max(0, lastIndex - 3),
      endIndex: lastIndex,
    },
    observableAt: lastCandle.datetime,
    isConfirmed: true,
    priceLevel: Number(lastCandle.close),
    independent: true,
    metadata: {
      patternName: pattern.name,
      description: pattern.description,
    },
  };
}

export function analyzeCandlePatterns(
  candles: Candle[]
): CandlePattern[] {
  if (candles.length < 3) {
    return [];
  }

  const validCandles =
    candles
      .map((candle) => ({
        datetime:
          candle.datetime,

        open: Number(
          candle.open
        ),

        high: Number(
          candle.high
        ),

        low: Number(
          candle.low
        ),

        close: Number(
          candle.close
        ),
      }))
      .filter(
        (candle) =>
          Number.isFinite(
            candle.open
          ) &&
          Number.isFinite(
            candle.high
          ) &&
          Number.isFinite(
            candle.low
          ) &&
          Number.isFinite(
            candle.close
          )
      );

  if (
    validCandles.length <
    3
  ) {
    return [];
  }

  const current =
    validCandles[
      validCandles.length - 1
    ];

  const previous =
    validCandles[
      validCandles.length - 2
    ];

  const previous2 =
    validCandles[
      validCandles.length - 3
    ];

  const body =
    Math.abs(
      current.close -
        current.open
    );

  const range =
    current.high -
    current.low;

  const upperWick =
    current.high -
    Math.max(
      current.open,
      current.close
    );

  const lowerWick =
    Math.min(
      current.open,
      current.close
    ) -
    current.low;

  if (range <= 0) {
    return [];
  }

  // Amplitude média local (ATR aproximado) para filtrar micro-ruídos de 1 tick
  const recentWindow = validCandles.slice(-Math.min(14, validCandles.length));
  const avgLocalRange =
    recentWindow.reduce((sum, c) => sum + Math.max(0, c.high - c.low), 0) /
      recentWindow.length || range;
  const hasSignificantRange = validCandles.length < 6 || range >= avgLocalRange * 0.55;
  const prevRange = Math.max(0, previous.high - previous.low);
  const prevBody = Math.abs(previous.close - previous.open);
  const priorSlope =
    validCandles.length >= 6
      ? previous.close - validCandles[validCandles.length - 6].close
      : previous.close - previous2.open;
  const isStrictDoji = body <= range * 0.05;

  const patterns:
    CandlePattern[] = [];

  const isBullish =
    current.close >
    current.open;

  const isBearish =
    current.close <
    current.open;

  /*
   * ============================================================
   * DOJI
   * ============================================================
   */

  if (
    body <=
    range * 0.1
  ) {
    patterns.push({
      name: "DOJI",
      type: "NEUTRO",
      strength: 55,
      description:
        "Indecisão entre compradores e vendedores",
    });
  }

  /*
   * ============================================================
   * MARUBOZU
   * ============================================================
   */

  if (
    isBullish &&
    body >=
      range * 0.8 &&
    upperWick <=
      range * 0.1 &&
    lowerWick <=
      range * 0.1
  ) {
    patterns.push({
      name:
        "MARUBOZU DE ALTA",
      type: "ALTA",
      strength: 85,
      description:
        "Candle com forte domínio comprador",
    });
  }

  if (
    isBearish &&
    body >=
      range * 0.8 &&
    upperWick <=
      range * 0.1 &&
    lowerWick <=
      range * 0.1
  ) {
    patterns.push({
      name:
        "MARUBOZU DE BAIXA",
      type: "BAIXA",
      strength: 85,
      description:
        "Candle com forte domínio vendedor",
    });
  }

  /*
   * ============================================================
   * MARTELO (evita disparo falso em Doji puro)
   * ============================================================
   */

  const hammer =
    !isStrictDoji &&
    hasSignificantRange &&
    lowerWick >= body * 2 &&
    lowerWick >= range * 0.55 &&
    upperWick <= Math.max(body, range * 0.15) &&
    body <= range * 0.4;

  if (hammer) {
    patterns.push({
      name: "MARTELO",
      type: "ALTA",
      strength: priorSlope < 0 ? 80 : 75,
      description:
        "Rejeição de preços baixos",
    });
  }

  /*
   * ============================================================
   * ESTRELA CADENTE vs MARTELO INVERTIDO (mutuamente exclusivos)
   * ============================================================
   */

  const hasLongUpperWick =
    !isStrictDoji &&
    hasSignificantRange &&
    upperWick >= body * 2 &&
    upperWick >= range * 0.55 &&
    lowerWick <= Math.max(body, range * 0.15) &&
    body <= range * 0.4;

  const shootingStar = hasLongUpperWick && (isBearish || priorSlope >= 0);

  if (shootingStar) {
    patterns.push({
      name:
        "ESTRELA CADENTE",
      type: "BAIXA",
      strength: isBearish ? 80 : 75,
      description:
        "Rejeição de preços altos",
    });
  } else if (hasLongUpperWick && isBullish && priorSlope < 0 && lowerWick <= body) {
    patterns.push({
      name:
        "MARTELO INVERTIDO",
      type: "ALTA",
      strength: 65,
      description:
        "Tentativa de reversão compradora",
    });
  }

  /*
   * ============================================================
   * ENGOLFO DE ALTA (com filtro de corpo mínimo vs ATR local)
   * ============================================================
   */

  const previousBearish =
    previous.close <
    previous.open;

  const engulfingSizeValid =
    validCandles.length < 6 ||
    (body >= avgLocalRange * 0.45 &&
      body >= prevBody * 1.05 &&
      prevRange >= avgLocalRange * 0.25);

  const bullishEngulfing =
    previousBearish &&
    isBullish &&
    engulfingSizeValid &&
    current.open <=
      previous.close &&
    current.close >=
      previous.open;

  if (bullishEngulfing) {
    patterns.push({
      name:
        "ENGOLFO DE ALTA",
      type: "ALTA",
      strength: 90,
      description:
        "Candle comprador engloba o candle vendedor anterior",
    });
  }

  /*
   * ============================================================
   * ENGOLFO DE BAIXA (com filtro de corpo mínimo vs ATR local)
   * ============================================================
   */

  const previousBullish =
    previous.close >
    previous.open;

  const bearishEngulfing =
    previousBullish &&
    isBearish &&
    engulfingSizeValid &&
    current.open >=
      previous.close &&
    current.close <=
      previous.open;

  if (bearishEngulfing) {
    patterns.push({
      name:
        "ENGOLFO DE BAIXA",
      type: "BAIXA",
      strength: 90,
      description:
        "Candle vendedor engloba o candle comprador anterior",
    });
  }

  /*
   * ============================================================
   * HARAMI DE ALTA
   * ============================================================
   */

  const bullishHarami =
    previousBearish &&
    isBullish &&
    current.open >
      previous.close &&
    current.close <
      previous.open &&
    body <
      Math.abs(
        previous.close -
          previous.open
      );

  if (bullishHarami) {
    patterns.push({
      name:
        "HARAMI DE ALTA",
      type: "ALTA",
      strength: 65,
      description:
        "Redução da pressão vendedora",
    });
  }

  /*
   * ============================================================
   * HARAMI DE BAIXA
   * ============================================================
   */

  const bearishHarami =
    previousBullish &&
    isBearish &&
    current.open <
      previous.close &&
    current.close >
      previous.open &&
    body <
      Math.abs(
        previous.close -
          previous.open
      );

  if (bearishHarami) {
    patterns.push({
      name:
        "HARAMI DE BAIXA",
      type: "BAIXA",
      strength: 65,
      description:
        "Redução da pressão compradora",
    });
  }

  /*
   * ============================================================
   * MORNING STAR SIMPLIFICADA
   * ============================================================
   */

  const previous2Bearish =
    previous2.close <
    previous2.open;

  const previousSmallBody =
    Math.abs(
      previous.close -
        previous.open
    ) <=
    (
      previous.high -
      previous.low
    ) *
      0.35;

  const bullishRecovery =
    isBullish &&
    current.close >
      (
        previous2.open +
        previous2.close
      ) /
        2;

  if (
    previous2Bearish &&
    previousSmallBody &&
    bullishRecovery
  ) {
    patterns.push({
      name:
        "MORNING STAR",
      type: "ALTA",
      strength: 85,
      description:
        "Possível reversão compradora",
    });
  }

  /*
   * ============================================================
   * EVENING STAR SIMPLIFICADA
   * ============================================================
   */

  const previous2Bullish =
    previous2.close >
    previous2.open;

  const bearishRecovery =
    isBearish &&
    current.close <
      (
        previous2.open +
        previous2.close
      ) /
        2;

  if (
    previous2Bullish &&
    previousSmallBody &&
    bearishRecovery
  ) {
    patterns.push({
      name:
        "EVENING STAR",
      type: "BAIXA",
      strength: 85,
      description:
        "Possível reversão vendedora",
    });
  }

  return patterns;
}