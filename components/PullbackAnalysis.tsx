import { Evidence } from "@/lib/analysis/evidence";

type Candle = {
  datetime: string;
  open: string;
  high: string;
  low: string;
  close: string;
};

type TrendDirection =
  | "ALTA"
  | "BAIXA"
  | "LATERAL";

type PullbackResult = {
  status:
    | "SIM"
    | "NÃO"
    | "AGUARDANDO";

  direction:
    | "COMPRA"
    | "VENDA"
    | "NEUTRO";

  strength: number;

  description: string;
  evidences?: Evidence[];
};

export function analyzePullback(
  candles: Candle[],
  trendDirection: TrendDirection
): PullbackResult {
  if (candles.length < 15) {
    return {
      status: "AGUARDANDO",
      direction: "NEUTRO",
      strength: 0,
      description:
        "Dados insuficientes",
    };
  }

  if (
    trendDirection ===
    "LATERAL"
  ) {
    return {
      status: "NÃO",
      direction: "NEUTRO",
      strength: 0,
      description:
        "Mercado lateral",
    };
  }

  const validCandles =
    candles
      .map((candle) => ({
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
    15
  ) {
    return {
      status: "AGUARDANDO",
      direction: "NEUTRO",
      strength: 0,
      description:
        "Dados insuficientes",
    };
  }

  const windowLen = Math.min(20, validCandles.length);
  const recent = validCandles.slice(-windowLen);
  const current = recent[recent.length - 1];
  const currentClose = current.close;

  // Detecta dinamicamente o ponto de swing real (topo do impulso em ALTA ou fundo do impulso em BAIXA)
  // dentro da janela recente, deixando pelo menos 2 velas para a perna de retração.
  let swingIdx = Math.floor(recent.length * 0.53);
  if (trendDirection === "ALTA") {
    let bestHigh = -Infinity;
    for (let i = 3; i <= recent.length - 3; i++) {
      if (recent[i].high > bestHigh) {
        bestHigh = recent[i].high;
        swingIdx = i;
      }
    }
  } else if (trendDirection === "BAIXA") {
    let bestLow = Infinity;
    for (let i = 3; i <= recent.length - 3; i++) {
      if (recent[i].low < bestLow) {
        bestLow = recent[i].low;
        swingIdx = i;
      }
    }
  }

  const impulse = recent.slice(0, swingIdx + 1);
  const retracement = recent.slice(swingIdx);

  const impulseStart =
    trendDirection === "ALTA"
      ? Math.min(...impulse.map((c) => c.low))
      : Math.max(...impulse.map((c) => c.high));

  const impulseEnd =
    trendDirection === "ALTA"
      ? recent[swingIdx].high
      : recent[swingIdx].low;

  const impulseMove = impulseEnd - impulseStart;
  const retracementMove = currentClose - impulseEnd;

  const impulseSize = Math.abs(impulseMove);
  const retracementSize = Math.abs(retracementMove);

  if (
    impulseSize <= 0
  ) {
    return {
      status: "NÃO",
      direction: "NEUTRO",
      strength: 0,
      description:
        "Impulso insuficiente",
    };
  }

  const retracementRatio =
    retracementSize /
    impulseSize;

  /*
   * ============================================================
   * PULLBACK DE ALTA
   * ============================================================
   */

  if (
    trendDirection ===
    "ALTA"
  ) {
    const validImpulse =
      impulseMove > 0;

    const validRetracement =
      retracementMove < 0;

    const reasonableDepth =
      retracementRatio >=
        0.15 &&
      retracementRatio <=
        0.75;

    if (
      validImpulse &&
      validRetracement &&
      reasonableDepth
    ) {
      const bearishCandles =
        retracement.filter(
          (candle) =>
            candle.close <
            candle.open
        ).length;

      const bullishCandles =
        retracement.filter(
          (candle) =>
            candle.close >
            candle.open
        ).length;

      const rejectionWick =
        Math.min(current.open, currentClose) - current.low >
        Math.abs(currentClose - current.open) * 0.9;
      const rejection = currentClose > current.open || rejectionWick;

      let strength = 45;

      if (
        retracementRatio >=
          0.25 &&
        retracementRatio <=
          0.618
      ) {
        strength += 20;
      }

      // Retração ordenada (sem pânico vendedor excessivo) ou retomada compradora
      if (bearishCandles <= Math.ceil(retracement.length * 0.65) || bullishCandles >= 2) {
        strength += 15;
      }

      if (rejection) {
        strength += 20;
      }

      strength =
        Math.min(
          100,
          strength
        );

      const lastIndex = candles.length - 1;
      const pullbackEvidence: Evidence = {
        id: `pullback_${lastIndex}_COMPRA`,
        type: "PULLBACK",
        direction: "BULLISH",
        strength,
        confidence: Math.min(1.0, Math.max(0.4, strength / 100)),
        source: "pullback_detector",
        occurrenceIndex: Math.max(0, lastIndex - 7),
        confirmationIndex: lastIndex,
        analysisRange: {
          startIndex: Math.max(0, lastIndex - 15),
          endIndex: lastIndex,
        },
        observableAt: candles[lastIndex].datetime,
        isConfirmed: true,
        priceLevel: currentClose,
        independent: true,
        metadata: {
          retracementRatio: Number(retracementRatio.toFixed(3)),
          rejection,
        },
      };

      return {
        status: "SIM",
        direction: "COMPRA",
        strength,
        description:
          rejection
            ? "Pullback de alta com possível rejeição compradora"
            : "Retração dentro de uma tendência de alta",
        evidences: [pullbackEvidence],
      };
    }
  }

  /*
   * ============================================================
   * PULLBACK DE BAIXA
   * ============================================================
   */

  if (
    trendDirection ===
    "BAIXA"
  ) {
    const validImpulse =
      impulseMove < 0;

    const validRetracement =
      retracementMove > 0;

    const reasonableDepth =
      retracementRatio >=
        0.15 &&
      retracementRatio <=
        0.75;

    if (
      validImpulse &&
      validRetracement &&
      reasonableDepth
    ) {
      const bullishCandles =
        retracement.filter(
          (candle) =>
            candle.close >
            candle.open
        ).length;

      const bearishCandles =
        retracement.filter(
          (candle) =>
            candle.close <
            candle.open
        ).length;

      const rejectionWick =
        current.high - Math.max(current.open, currentClose) >
        Math.abs(currentClose - current.open) * 0.9;
      const rejection = currentClose < current.open || rejectionWick;

      let strength = 45;

      if (
        retracementRatio >=
          0.25 &&
        retracementRatio <=
          0.618
      ) {
        strength += 20;
      }

      // Retração ordenada (sem força compradora explosiva) ou retomada vendedora
      if (bullishCandles <= Math.ceil(retracement.length * 0.65) || bearishCandles >= 2) {
        strength += 15;
      }

      if (rejection) {
        strength += 20;
      }

      strength =
        Math.min(
          100,
          strength
        );

      const lastIndex = candles.length - 1;
      const pullbackEvidence: Evidence = {
        id: `pullback_${lastIndex}_VENDA`,
        type: "PULLBACK",
        direction: "BEARISH",
        strength,
        confidence: Math.min(1.0, Math.max(0.4, strength / 100)),
        source: "pullback_detector",
        occurrenceIndex: Math.max(0, lastIndex - 7),
        confirmationIndex: lastIndex,
        analysisRange: {
          startIndex: Math.max(0, lastIndex - 15),
          endIndex: lastIndex,
        },
        observableAt: candles[lastIndex].datetime,
        isConfirmed: true,
        priceLevel: currentClose,
        independent: true,
        metadata: {
          retracementRatio: Number(retracementRatio.toFixed(3)),
          rejection,
        },
      };

      return {
        status: "SIM",
        direction: "VENDA",
        strength,
        description:
          rejection
            ? "Pullback de baixa com possível rejeição vendedora"
            : "Retração dentro de uma tendência de baixa",
        evidences: [pullbackEvidence],
      };

    }
  }

  return {
    status: "NÃO",
    direction: "NEUTRO",
    strength: 0,
    description:
      "Nenhum pullback confirmado",
  };
}