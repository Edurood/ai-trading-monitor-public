/**
 * Motor de Auditoria de Qualidade dos Dados de Mercado
 * Em total conformidade com as Seções 8, 29 e 53 do Contrato Mestre:
 * - Validação de integridade numérica dos candles (High >= Low, Open e Close dentro dos limites).
 * - Identificação de duplicações de timestamp e ordem cronológica.
 * - Detecção de gaps temporais anômalos no timeframe.
 * - Cálculo do índice de integridade dos dados (Data Health Score: 0 a 100).
 * - Fornece suporte ao Gate de Qualidade de Dados ("DATA_HEALTH_GATE") no SignalEngine.
 */

import { Candle } from "@/components/AnalysisPipeline";

export type DataQualityIssueType =
  | "PRICE_INCONSISTENCY"
  | "DUPLICATE_TIMESTAMP"
  | "CHRONOLOGY_ERROR"
  | "ANOMALOUS_GAP"
  | "INCOMPLETE_CANDLE"
  | "ZERO_OR_NEGATIVE_PRICE";

export interface DataQualityIssue {
  type: DataQualityIssueType;
  severity: "CRITICAL" | "WARNING";
  index: number;
  datetime: string;
  description: string;
}

export interface DataQualityReport {
  totalCandles: number;
  validCandles: number;
  healthScore: number; // 0 a 100
  status: "EXCELLENT" | "GOOD" | "DEGRADED" | "CORRUPTED";
  isReliable: boolean;
  issues: DataQualityIssue[];
  criticalIssuesCount: number;
  warningsCount: number;
  gapsDetectedCount: number;
  timeframeExpectedMinutes: number;
}

const TIMEFRAME_MINUTES_MAP: Record<string, number> = {
  M1: 1,
  M2: 2,
  M5: 5,
  M15: 15,
  M30: 30,
  H1: 60,
  H4: 240,
  D1: 1440,
};

export function getTimeframeMinutes(timeframe?: string): number {
  if (!timeframe) return 5;
  const upper = timeframe.toUpperCase().trim();
  return TIMEFRAME_MINUTES_MAP[upper] ?? 5;
}

export function parseCandleEpoch(datetime: string): number {
  if (!datetime) return 0;
  let iso = datetime.trim();
  if (!iso.includes("T")) iso = iso.replace(" ", "T");
  if (!iso.endsWith("Z") && !/[+-]\d{2}:\d{2}$/.test(iso)) iso += "Z";
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * Audita a integridade de uma sequência temporal de candles
 */
export function auditDataQuality(
  candles: Candle[],
  timeframe = "M5",
  maxAllowedGapMultiplier = 3.5
): DataQualityReport {
  const total = candles.length;
  if (total === 0) {
    return {
      totalCandles: 0,
      validCandles: 0,
      healthScore: 0,
      status: "CORRUPTED",
      isReliable: false,
      issues: [
        {
          type: "INCOMPLETE_CANDLE",
          severity: "CRITICAL",
          index: 0,
          datetime: "",
          description: "Conjunto de dados vazio recebido para análise.",
        },
      ],
      criticalIssuesCount: 1,
      warningsCount: 0,
      gapsDetectedCount: 0,
      timeframeExpectedMinutes: getTimeframeMinutes(timeframe),
    };
  }

  const expectedMinutes = getTimeframeMinutes(timeframe);
  const expectedIntervalMs = expectedMinutes * 60 * 1000;
  const issues: DataQualityIssue[] = [];
  const seenTimestamps = new Set<number>();

  let previousEpoch = 0;
  let invalidCandlesCount = 0;
  let gapsDetectedCount = 0;

  for (let i = 0; i < total; i++) {
    const c = candles[i];
    const epoch = parseCandleEpoch(c.datetime);
    let candleHasCriticalError = false;

    // 1. Verificação de timestamp
    if (epoch === 0) {
      issues.push({
        type: "INCOMPLETE_CANDLE",
        severity: "CRITICAL",
        index: i,
        datetime: c.datetime,
        description: `Candle no índice ${i} possui timestamp inválido ou ilegível.`,
      });
      candleHasCriticalError = true;
    } else {
      // Duplicação de timestamp
      if (seenTimestamps.has(epoch)) {
        issues.push({
          type: "DUPLICATE_TIMESTAMP",
          severity: "WARNING",
          index: i,
          datetime: c.datetime,
          description: `Timestamp duplicado detectado no índice ${i}.`,
        });
      } else {
        seenTimestamps.add(epoch);
      }

      // Ordem cronológica
      if (previousEpoch > 0 && epoch < previousEpoch) {
        issues.push({
          type: "CHRONOLOGY_ERROR",
          severity: "CRITICAL",
          index: i,
          datetime: c.datetime,
          description: `Inversão cronológica no índice ${i}: candle anterior é posterior ao atual.`,
        });
        candleHasCriticalError = true;
      }

      // Gaps anômalos (excluindo finais de semana ou fechamentos normais quando > 48h)
      if (previousEpoch > 0 && epoch > previousEpoch) {
        const deltaMs = epoch - previousEpoch;
        const maxGapMs = expectedIntervalMs * maxAllowedGapMultiplier;
        if (deltaMs > maxGapMs) {
          const gapMinutes = Math.round(deltaMs / 60000);
          gapsDetectedCount++;
          // Gap de fim de semana (41h–75h) ou pausa normal de sessão/rollover (até 4h, ex.: 21:30–00:00 UTC no Yahoo) seguida de velas retomadas é WARNING, não erro crítico
          const isWeekend = gapMinutes >= 2500 && gapMinutes <= 4500;
          const isHistoricalSessionBreak =
            !isWeekend && gapMinutes <= 240 && i < total - 1;
          const isMinorHistoricalGap = isWeekend || isHistoricalSessionBreak;
          issues.push({
            type: "ANOMALOUS_GAP",
            severity: isMinorHistoricalGap ? "WARNING" : "CRITICAL",
            index: i,
            datetime: c.datetime,
            description: `Gap temporal detectado no índice ${i}: ${gapMinutes} min sem dados (esperado: ${expectedMinutes} min).`,
          });
          if (!isMinorHistoricalGap) {
            candleHasCriticalError = true;
          }
        }
      }
      previousEpoch = epoch;
    }

    // 2. Verificação de consistência matemática dos preços
    const open = Number(c.open);
    const high = Number(c.high);
    const low = Number(c.low);
    const close = Number(c.close);

    if (
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      open <= 0 ||
      high <= 0 ||
      low <= 0 ||
      close <= 0
    ) {
      issues.push({
        type: "ZERO_OR_NEGATIVE_PRICE",
        severity: "CRITICAL",
        index: i,
        datetime: c.datetime,
        description: `Preço nulo, negativo ou não numérico no índice ${i}.`,
      });
      candleHasCriticalError = true;
    } else {
      // High deve ser maior ou igual a Low
      if (high < low) {
        issues.push({
          type: "PRICE_INCONSISTENCY",
          severity: "CRITICAL",
          index: i,
          datetime: c.datetime,
          description: `Máxima (High=${high}) menor que a Mínima (Low=${low}) no índice ${i}.`,
        });
        candleHasCriticalError = true;
      }

      // Open e Close devem estar contidos na faixa [low, high] com tolerância proporcional ao preço
      const tolerance = Math.max(1e-8, high * 0.0001);
      if (open > high + tolerance || open < low - tolerance) {
        issues.push({
          type: "PRICE_INCONSISTENCY",
          severity: "WARNING",
          index: i,
          datetime: c.datetime,
          description: `Abertura (Open=${open}) fora do intervalo High/Low no índice ${i}.`,
        });
      }

      if (close > high + tolerance || close < low - tolerance) {
        issues.push({
          type: "PRICE_INCONSISTENCY",
          severity: "WARNING",
          index: i,
          datetime: c.datetime,
          description: `Fechamento (Close=${close}) fora do intervalo High/Low no índice ${i}.`,
        });
      }
    }

    if (candleHasCriticalError) {
      invalidCandlesCount++;
    }
  }

  const criticalIssuesCount = issues.filter((iss) => iss.severity === "CRITICAL").length;
  const warningsCount = issues.filter((iss) => iss.severity === "WARNING").length;

  // Cálculo ponderado do Health Score
  // Cada erro crítico penaliza 15 pontos; cada warning penaliza 2 pontos
  const penalty = criticalIssuesCount * 15 + warningsCount * 2;
  const healthScore = Math.max(0, Math.min(100, Math.round(100 - (penalty / total) * 100)));

  let status: DataQualityReport["status"] = "EXCELLENT";
  if (healthScore >= 90 && criticalIssuesCount === 0) {
    status = "EXCELLENT";
  } else if (healthScore >= 75 && criticalIssuesCount <= 1) {
    status = "GOOD";
  } else if (healthScore >= 50) {
    status = "DEGRADED";
  } else {
    status = "CORRUPTED";
  }

  const isReliable = healthScore >= 70 && criticalIssuesCount === 0;

  return {
    totalCandles: total,
    validCandles: total - invalidCandlesCount,
    healthScore,
    status,
    isReliable,
    issues,
    criticalIssuesCount,
    warningsCount,
    gapsDetectedCount,
    timeframeExpectedMinutes: expectedMinutes,
  };
}
