type TrendDirection =
  | "ALTA"
  | "BAIXA"
  | "LATERAL";

type PullbackDirection =
  | "COMPRA"
  | "VENDA"
  | "NEUTRO";

type CandlePattern = {
  name: string;

  type:
    | "ALTA"
    | "BAIXA"
    | "NEUTRO";

  strength: number;

  description: string;
};

type ConfluenceResult = {
  direction:
    | "COMPRA"
    | "VENDA"
    | "NEUTRO";

  score: number;

  totalFactors: number;

  bullishFactors: number;

  bearishFactors: number;

  factors: string[];
};

type MarketStructurePoint = {
  type: "HH" | "HL" | "LH" | "LL";
};

export function analyzeConfluences({
  trendDirection,
  trendStrength,
  pullbackDirection,
  pullbackStrength,
  candlePatterns,
  support,
  resistance,
  currentPrice,
  marketStructureDirection,
  marketStructurePoints = [],
}: {
  trendDirection: TrendDirection;
  trendStrength: number;

  pullbackDirection:
    PullbackDirection;

  pullbackStrength: number;

  candlePatterns:
    CandlePattern[];

  support:
    number | null;

  resistance:
    number | null;

  currentPrice:
    number | null;

  marketStructureDirection?: TrendDirection;

  marketStructurePoints?: MarketStructurePoint[];
}): ConfluenceResult {
  let bullishFactors = 0;
  let bearishFactors = 0;

  const factors: string[] = [];

  const hasBullishStructure =
    marketStructureDirection === "ALTA" &&
    marketStructurePoints.some((point) => point.type === "HH") &&
    marketStructurePoints.some((point) => point.type === "HL");

  const hasBearishStructure =
    marketStructureDirection === "BAIXA" &&
    marketStructurePoints.some((point) => point.type === "LH") &&
    marketStructurePoints.some((point) => point.type === "LL");

  if (hasBullishStructure) {
    bullishFactors++;
    factors.push("Estrutura HH + HL confirmada");
  }

  if (hasBearishStructure) {
    bearishFactors++;
    factors.push("Estrutura LH + LL confirmada");
  }

  /*
   * ============================================================
   * TENDÊNCIA
   * ============================================================
   */

  if (
    trendDirection ===
      "ALTA" &&
    trendStrength >= 30
  ) {
    bullishFactors++;

    factors.push(
      `Tendência de alta (${trendStrength}%)`
    );
  }

  if (
    trendDirection ===
      "BAIXA" &&
    trendStrength >= 30
  ) {
    bearishFactors++;

    factors.push(
      `Tendência de baixa (${trendStrength}%)`
    );
  }

  /*
   * ============================================================
   * PULLBACK
   * ============================================================
   */

  if (
    pullbackDirection ===
      "COMPRA" &&
    pullbackStrength >= 40
  ) {
    bullishFactors++;

    factors.push(
      `Pullback comprador (${pullbackStrength}%)`
    );
  }

  if (
    pullbackDirection ===
      "VENDA" &&
    pullbackStrength >= 40
  ) {
    bearishFactors++;

    factors.push(
      `Pullback vendedor (${pullbackStrength}%)`
    );
  }

  /*
   * ============================================================
   * CANDLE
   * ============================================================
   */

  const bullishPatterns =
    candlePatterns.filter(
      (pattern) =>
        pattern.type ===
        "ALTA"
    );

  const bearishPatterns =
    candlePatterns.filter(
      (pattern) =>
        pattern.type ===
        "BAIXA"
    );

  const strongestBullish =
    bullishPatterns.sort(
      (a, b) =>
        b.strength -
        a.strength
    )[0];

  const strongestBearish =
    bearishPatterns.sort(
      (a, b) =>
        b.strength -
        a.strength
    )[0];

  if (
    strongestBullish &&
    strongestBullish.strength >=
      70
  ) {
    bullishFactors++;

    factors.push(
      `Candle comprador: ${strongestBullish.name}`
    );
  }

  if (
    strongestBearish &&
    strongestBearish.strength >=
      70
  ) {
    bearishFactors++;

    factors.push(
      `Candle vendedor: ${strongestBearish.name}`
    );
  }

  /*
   * ============================================================
   * SUPORTE
   * ============================================================
   */

  if (
    support !== null &&
    currentPrice !== null &&
    currentPrice > 0
  ) {
    const distance =
      Math.abs(
        currentPrice -
          support
      ) /
      currentPrice;

    /*
     * Tolerância de zona de suporte adaptável (até ~0.08% / ~8 pips).
     */
    if (
      distance <=
      0.0008
    ) {
      bullishFactors++;

      factors.push(
        "Preço próximo do suporte"
      );
    }
  }

  /*
   * ============================================================
   * RESISTÊNCIA
   * ============================================================
   */

  if (
    resistance !== null &&
    currentPrice !== null &&
    currentPrice > 0
  ) {
    const distance =
      Math.abs(
        resistance -
          currentPrice
      ) /
      currentPrice;

    /*
     * Tolerância de zona de resistência adaptável (até ~0.08% / ~8 pips).
     */
    if (
      distance <=
      0.0008
    ) {
      bearishFactors++;

      factors.push(
        "Preço próximo da resistência"
      );
    }
  }

  /*
   * ============================================================
   * DIREÇÃO
   * ============================================================
   */

  let direction:
    | "COMPRA"
    | "VENDA"
    | "NEUTRO" =
    "NEUTRO";

  if (
    bullishFactors >
      bearishFactors
  ) {
    direction =
      "COMPRA";
  } else if (
    bearishFactors >
      bullishFactors
  ) {
    direction =
      "VENDA";
  }

  /*
   * ============================================================
   * SCORE
   * ============================================================
   */

  const totalFactors =
    bullishFactors +
    bearishFactors;

  let score = 0;

  if (
    totalFactors > 0 &&
    direction !== "NEUTRO"
  ) {
    const strongest =
      Math.max(
        bullishFactors,
        bearishFactors
      );

    score = Math.round(
      (
        strongest /
        totalFactors
      ) *
        100
    );
  }

  /*
   * Evita chamar de 100% quando há poucos fatores.
   */

  if (
    totalFactors <= 2
  ) {
    score = Math.min(
      score,
      70
    );
  }

  return {
    direction,
    score,
    totalFactors,
    bullishFactors,
    bearishFactors,
    factors,
  };
}