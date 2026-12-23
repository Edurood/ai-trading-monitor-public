/**
 * lib/analysis/entryTiming.ts
 *
 * Controle de Janela Segura de Entrada (Zero Repaint):
 * Separa claramente:
 * 1. PRÉ-ALERTA (Armado): últimos segundos da vela em formação com confluência montada.
 * 2. GATILHO CONFIRMADO (Entrar Agora): vela anterior fechou com sinal válido e estamos
 *    dentro da janela inicial segura da nova vela (sem repaint).
 * 3. ENTRADA ATRASADA: o sinal confirmou no fechamento, mas já passou a janela segura.
 */

import { getTimeframeSeconds } from "@/lib/analysis/signalProjection";

export type EntryTimingPhase =
  | "CONFIRMED_ENTRY_WINDOW"
  | "PRE_ALERT_ARMING"
  | "LATE_ENTRY"
  | "MACRO_BLOCKED"
  | "WAIT";

export interface EntryTimingEvaluation {
  phase: EntryTimingPhase;
  label: string;
  actionHint: string;
  timeframeSeconds: number;
  secondsElapsed: number;
  secondsRemaining: number;
  safeEntryWindowSeconds: number;
  preAlertWindowSeconds: number;
  isEntrySafe: boolean;
  isZeroRepaintConfirmed: boolean;
}

function parseUtcEpochMs(datetime: string | undefined): number | null {
  if (!datetime) return null;
  let normalized = datetime.trim();
  if (!normalized) return null;
  if (!normalized.includes("T")) normalized = normalized.replace(" ", "T");
  if (!normalized.endsWith("Z") && !/[+-]\d{2}:\d{2}$/.test(normalized)) {
    normalized += "Z";
  }
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

export function getTimingThresholds(timeframe: string): {
  tfSec: number;
  safeWindowSec: number;
  preAlertWindowSec: number;
} {
  const tfSec = Math.max(60, getTimeframeSeconds(timeframe));
  switch (timeframe) {
    case "M1":
      return { tfSec, safeWindowSec: 12, preAlertWindowSec: 35 };
    case "M2":
      return { tfSec, safeWindowSec: 18, preAlertWindowSec: 45 };
    case "M5":
      return { tfSec, safeWindowSec: 40, preAlertWindowSec: 130 };
    case "M15":
      return { tfSec, safeWindowSec: 90, preAlertWindowSec: 195 };
    case "M30":
      return { tfSec, safeWindowSec: 150, preAlertWindowSec: 240 };
    case "H1":
      return { tfSec, safeWindowSec: 240, preAlertWindowSec: 360 };
    default:
      return {
        tfSec,
        safeWindowSec: Math.min(300, Math.round(tfSec * 0.12)),
        preAlertWindowSec: Math.min(360, Math.round(tfSec * 0.2)),
      };
  }
}

export function evaluateEntryTimingWindow(params: {
  timeframe: string;
  formingCandleDatetime?: string;
  closedSignal: "CALL" | "PUT" | "AGUARDAR";
  liveSignal?: "CALL" | "PUT" | "AGUARDAR";
  macroBlocked?: boolean;
  macroReason?: string | null;
  nowMs?: number;
}): EntryTimingEvaluation {
  const {
    timeframe,
    formingCandleDatetime,
    closedSignal,
    liveSignal = "AGUARDAR",
    macroBlocked = false,
    macroReason = null,
    nowMs = Date.now(),
  } = params;

  const { tfSec, safeWindowSec, preAlertWindowSec } = getTimingThresholds(timeframe);
  const candleStartMs = parseUtcEpochMs(formingCandleDatetime);

  let secondsElapsed = 0;
  if (candleStartMs !== null) {
    const rawElapsed = Math.floor((nowMs - candleStartMs) / 1000);
    if (rawElapsed >= -5 && rawElapsed < 0) {
      secondsElapsed = 0;
    } else if (rawElapsed >= 0 && rawElapsed < tfSec) {
      secondsElapsed = rawElapsed;
    } else if (rawElapsed >= tfSec && rawElapsed < 24 * 3600) {
      secondsElapsed = rawElapsed;
    } else {
      secondsElapsed = Math.floor((nowMs / 1000) % tfSec);
    }
  } else {
    secondsElapsed = Math.floor((nowMs / 1000) % tfSec);
  }

  const secondsRemaining = Math.max(0, tfSec - secondsElapsed);

  if (macroBlocked) {
    return {
      phase: "MACRO_BLOCKED",
      label: "BLOQUEIO MACRO",
      actionHint: macroReason || "Evento econômico de alto impacto próximo. Aguarde estabilização.",
      timeframeSeconds: tfSec,
      secondsElapsed,
      secondsRemaining,
      safeEntryWindowSeconds: safeWindowSec,
      preAlertWindowSeconds: preAlertWindowSec,
      isEntrySafe: false,
      isZeroRepaintConfirmed: false,
    };
  }

  // 1. Vela anterior FECHOU com sinal válido (zero repaint)
  if (closedSignal === "CALL" || closedSignal === "PUT") {
    if (secondsElapsed <= safeWindowSec) {
      const leftWindow = Math.max(1, safeWindowSec - secondsElapsed);
      return {
        phase: "CONFIRMED_ENTRY_WINDOW",
        label: "GATILHO CONFIRMADO",
        actionHint: `Vela fechou em ${closedSignal} (zero repaint). Janela segura ativa por mais ${leftWindow}s.`,
        timeframeSeconds: tfSec,
        secondsElapsed,
        secondsRemaining,
        safeEntryWindowSeconds: safeWindowSec,
        preAlertWindowSeconds: preAlertWindowSec,
        isEntrySafe: true,
        isZeroRepaintConfirmed: true,
      };
    }

    return {
      phase: "LATE_ENTRY",
      label: "ENTRADA ATRASADA",
      actionHint: `Sinal ${closedSignal} confirmou há ${secondsElapsed}s (janela ideal: ${safeWindowSec}s). Só entre em pullback favorável.`,
      timeframeSeconds: tfSec,
      secondsElapsed,
      secondsRemaining,
      safeEntryWindowSeconds: safeWindowSec,
      preAlertWindowSeconds: preAlertWindowSec,
      isEntrySafe: false,
      isZeroRepaintConfirmed: true,
    };
  }

  // 2. Vela atual em formação armando confluência com antecedência (antes do corte de 5s da Ebinex)
  if ((liveSignal === "CALL" || liveSignal === "PUT") && secondsRemaining <= preAlertWindowSec && secondsRemaining >= 10) {
    const secsToCutoff = Math.max(1, secondsRemaining - 5);
    return {
      phase: "PRE_ALERT_ARMING",
      label: "ENTRADA ANTECIPADA EBINEX",
      actionHint: `Setup ${liveSignal} montado! Clique na Ebinex nos próximos ${secsToCutoff}s (antes dos últimos 5s) para entrar na abertura da próxima vela.`,
      timeframeSeconds: tfSec,
      secondsElapsed,
      secondsRemaining,
      safeEntryWindowSeconds: safeWindowSec,
      preAlertWindowSeconds: preAlertWindowSec,
      isEntrySafe: false,
      isZeroRepaintConfirmed: false,
    };
  }

  return {
    phase: "WAIT",
    label: "AGUARDANDO FECHAMENTO",
    actionHint: `Próximo fechamento de vela em ${secondsRemaining}s. Monitorando confluências.`,
    timeframeSeconds: tfSec,
    secondsElapsed,
    secondsRemaining,
    safeEntryWindowSeconds: safeWindowSec,
    preAlertWindowSeconds: preAlertWindowSec,
    isEntrySafe: false,
    isZeroRepaintConfirmed: false,
  };
}
