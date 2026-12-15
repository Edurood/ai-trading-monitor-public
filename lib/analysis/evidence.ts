/**
 * Tipos fundamentais para a arquitetura baseada em evidências estruturadas.
 * Esta arquitetura permite que cada detector produza evidências ricas e explicáveis,
 * facilitando a auditoria de sinais e a configuração dinâmica de estratégias.
 */

export type EvidenceDirection = "BULLISH" | "BEARISH" | "NEUTRAL";

export type EvidenceType =
  | "TREND"
  | "SUPPORT"
  | "RESISTANCE"
  | "CHANNEL"
  | "TRENDLINE"
  | "PULLBACK"
  | "BREAKOUT"
  | "BOS"
  | "REVERSAL"
  | "STRUCTURE_POINT" // HH, HL, LH, LL
  | "CANDLE_PATTERN"
  | "CHART_PATTERN" // Flag, Triangle, Double Top/Bottom
  | "VOLATILITY"
  | "CONFLUENCE"
  | "INSTITUTIONAL";

export type EvidenceSource =
  | "trend_detector"
  | "support_resistance_detector"
  | "pullback_detector"
  | "market_structure_detector"
  | "candle_pattern_detector"
  | "trendline_detector"
  | "institutional_detector"
  | "confluence_aggregator";

export interface EvidenceMetadata {
  [key: string]: string | number | boolean | null | undefined | EvidenceMetadata | Array<string | number | boolean | EvidenceMetadata>;
}

/**
 * Interface principal que representa uma evidência técnica individual.
 */
export interface Evidence {
  /** Identificador único para esta evidência (pode ser um UUID ou hash) */
  id: string;

  /** Categoria da evidência técnica */
  type: EvidenceType;

  /** Direção favorecida por esta evidência */
  direction: EvidenceDirection;

  /** Força da evidência de 0 a 100 */
  strength: number;

  /** Confiança do detector nesta evidência de 0.0 a 1.0 */
  confidence: number;

  /** Qual componente gerou esta evidência */
  source: EvidenceSource;

  /** 
   * Índice do candle onde o fenômeno de fato ocorreu.
   * Exemplo: Num Pivot High confirmado no candle 10, o occurrenceIndex seria 8.
   */
  occurrenceIndex: number;

  /** 
   * Índice do candle em que esta evidência se tornou observável/confirmada.
   * No backtest, esta evidência SÓ pode ser utilizada se current_index >= confirmationIndex.
   * Geralmente é o índice do último candle analisado no momento da detecção.
   */
  confirmationIndex: number;

  /** 
   * O intervalo exato de candles utilizados pelo detector para chegar a esta conclusão.
   * Ajuda a auditar se o detector "olhou para o futuro" (se endIndex > confirmationIndex).
   */
  analysisRange: {
    startIndex: number;
    endIndex: number;
  };

  /** Timestamp (ISO) do momento em que a evidência se tornou válida/observável */
  observableAt: string;

  /** Indica se a evidência está totalmente confirmada ou se é uma sinalização preliminar */
  isConfirmed: boolean;

  /** Nível de preço relevante (ex: preço do suporte, do BOS ou do padrão) */
  priceLevel?: number;

  /** 
   * Indica se esta evidência é independente das outras. 
   * Evidências dependentes podem ter seu peso reduzido para evitar double counting.
   */
  independent: boolean;

  /** Dados específicos do detector para detalhamento e auditoria */
  metadata: EvidenceMetadata;
}

/**
 * Registro estruturado de todas as evidências coletadas para um snapshot temporal.
 */
export interface EvidenceRegistry {
  /** Timestamp do snapshot (geralmente o timestamp do candle mais recente) */
  snapshotTimestamp: string;
  
  /** Lista de todas as evidências identificadas */
  evidences: Evidence[];
  
  /** Metadados globais da coleção de evidências */
  summary: {
    totalBullish: number;
    totalBearish: number;
    totalNeutral: number;
    dominantDirection: EvidenceDirection;
    aggregatedScore: number;
  };
}

/**
 * Valida se uma evidência não incorre em viés de antecipação (lookahead bias).
 * Uma evidência só é observável no momento atual se seu confirmationIndex for <= ao índice atual.
 */
export function validateEvidenceNoLookahead(
  evidence: Evidence,
  currentSnapshotIndex: number
): boolean {
  return (
    evidence.confirmationIndex <= currentSnapshotIndex &&
    evidence.analysisRange.endIndex <= currentSnapshotIndex
  );
}

/**
 * Constrói e sumariza o registro de evidências para um snapshot temporal,
 * garantindo ausência de lookahead bias e calculando pontuações ponderadas.
 */
export function buildEvidenceRegistry(
  snapshotTimestamp: string,
  snapshotIndex: number,
  rawEvidences: Evidence[]
): EvidenceRegistry {
  // Filtra evidências válidas temporalmente
  const validEvidences = rawEvidences.filter((e) =>
    validateEvidenceNoLookahead(e, snapshotIndex)
  );

  let bullishScore = 0;
  let bearishScore = 0;
  let totalBullish = 0;
  let totalBearish = 0;
  let totalNeutral = 0;

  for (const ev of validEvidences) {
    // Fator de ponderação baseado em confiança e independência
    const weight = (ev.strength * ev.confidence) * (ev.independent ? 1.0 : 0.6);
    
    if (ev.direction === "BULLISH") {
      totalBullish++;
      bullishScore += weight;
    } else if (ev.direction === "BEARISH") {
      totalBearish++;
      bearishScore += weight;
    } else {
      totalNeutral++;
    }
  }

  let dominantDirection: EvidenceDirection = "NEUTRAL";
  if (bullishScore > bearishScore * 1.15) {
    dominantDirection = "BULLISH";
  } else if (bearishScore > bullishScore * 1.15) {
    dominantDirection = "BEARISH";
  }

  const aggregatedScore = Math.round(
    Math.max(bullishScore, bearishScore) / Math.max(1, (bullishScore + bearishScore) || 1) * 100
  );

  return {
    snapshotTimestamp,
    evidences: validEvidences,
    summary: {
      totalBullish,
      totalBearish,
      totalNeutral,
      dominantDirection,
      aggregatedScore: Number.isFinite(aggregatedScore) ? aggregatedScore : 0,
    },
  };
}
