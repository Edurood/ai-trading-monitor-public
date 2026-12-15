export type MacroRiskLevel = "HIGH" | "MEDIUM" | "LOW";

export interface EconomicEvent {
  id: string;
  title: string;
  currency: string;
  impact: "3_TOUROS" | "2_TOUROS" | "1_TOURO";
  minutesToEvent: number; // positivo = futuro, negativo = acabou de ocorrer
  windowLabel: string;
  /** Horário oficial convertido para Porto Velho / RO (UTC-4) */
  eventTimeRO?: string;
  description: string;
}

export interface NextScheduledMacroEvent {
  title: string;
  currency: string;
  impact: "3_TOUROS" | "2_TOUROS" | "1_TOURO";
  timeUtc: string;
  timeRO: string;
  minutesUntil: number;
}

export interface EconomicEventRiskResult {
  riskLevel: MacroRiskLevel;
  shouldBlockSignals: boolean;
  sessionName: string;
  sessionHoursUtc: string;
  activeEvent: EconomicEvent | null;
  upcomingEvents: EconomicEvent[];
  nextScheduledEvent?: NextScheduledMacroEvent | null;
  calendarSource?: string;
  reason: string | null;
}

function formatUtcToRO(utcHour: number, utcMin: number): string {
  const roHour = (utcHour - 4 + 24) % 24;
  return `${String(roHour).padStart(2, "0")}:${String(utcMin).padStart(2, "0")} RO`;
}

function getAssetCurrencies(asset: string): string[] {
  const upper = asset.toUpperCase();
  const list: string[] = [];
  if (upper.includes("USD") || upper.includes("XAU") || upper.includes("BTC") || upper.includes("ETH") || upper.includes("SOL") || upper.includes("IDX") || upper.includes("MEMX")) {
    list.push("USD");
  }
  if (upper.includes("EUR")) list.push("EUR");
  if (upper.includes("GBP")) list.push("GBP");
  if (upper.includes("JPY")) list.push("JPY");
  if (upper.includes("AUD")) list.push("AUD");
  if (upper.includes("CAD")) list.push("CAD");
  if (upper.includes("CHF")) list.push("CHF");
  return list.length > 0 ? list : ["USD"];
}

export function getMarketSessionInfo(date: Date): {
  sessionName: string;
  sessionHoursUtc: string;
} {
  const hour = date.getUTCHours();
  if (hour >= 12 && hour < 16) {
    return { sessionName: "Overlap Londres / Nova York", sessionHoursUtc: "12:00–16:00 UTC" };
  }
  if (hour >= 7 && hour < 12) {
    return { sessionName: "Sessão Londres (Europa)", sessionHoursUtc: "07:00–12:00 UTC" };
  }
  if (hour >= 16 && hour < 21) {
    return { sessionName: "Sessão Nova York", sessionHoursUtc: "16:00–21:00 UTC" };
  }
  return { sessionName: "Sessão Ásia / Pacífico", sessionHoursUtc: "21:00–07:00 UTC" };
}

function isFirstFridayOfMonth(date: Date): boolean {
  return date.getUTCDay() === 5 && date.getUTCDate() <= 7;
}

function minutesDiffInDay(nowMinutes: number, targetHour: number, targetMin: number): number {
  return targetHour * 60 + targetMin - nowMinutes;
}

/**
 * Avalia janelas de notícias macroeconômicas de alto impacto (adaptado de trader-news para Forex/Ouro/Crypto)
 * e choques de liquidez de abertura de sessão sem depender de API externa que possa falhar.
 */
export function evaluateEconomicEventRisk(
  asset: string,
  nowDate: Date = new Date()
): EconomicEventRiskResult {
  const currencies = getAssetCurrencies(asset);
  const { sessionName, sessionHoursUtc } = getMarketSessionInfo(nowDate);
  const utcDay = nowDate.getUTCDay(); // 0=Dom, 6=Sab
  const utcMinutes = nowDate.getUTCHours() * 60 + nowDate.getUTCMinutes();
  const isCrypto =
    asset.includes("BTC") ||
    asset.includes("ETH") ||
    asset.includes("SOL") ||
    asset.includes("IDX") ||
    asset.includes("MEMX") ||
    asset.includes("USDT");

  const candidates: EconomicEvent[] = [];

  // Finais de semana: Forex/Commodities ficam fechados ou em OTC
  if (utcDay >= 1 && utcDay <= 5) {
    // NFP (Payroll EUA - 1ª sexta-feira do mês às 12:30 ou 13:30 UTC)
    if (isFirstFridayOfMonth(nowDate) && currencies.includes("USD")) {
      const diff = minutesDiffInDay(utcMinutes, 13, 30);
      if (Math.abs(diff) <= 90) {
        candidates.push({
          id: "us-nfp",
          title: "US Non-Farm Payrolls (NFP) & Desemprego",
          currency: "USD",
          impact: "3_TOUROS",
          minutesToEvent: diff,
          windowLabel: "13:30 UTC",
          description: "Divulgação de folha salarial não-agrícola dos EUA; alta probabilidade de violinada e spread alargado.",
        });
      }
    }

    // Janela de dados macro EUA (CPI / PPI / Vendas no Varejo / Claims: 13:30 UTC)
    if (currencies.includes("USD")) {
      const usMacroDiff = minutesDiffInDay(utcMinutes, 13, 30);
      if (Math.abs(usMacroDiff) <= 45) {
        candidates.push({
          id: "us-macro-1330",
          title: "Janela Macro EUA (CPI/PPI/Pedidos Auxílio-Desemprego)",
          currency: "USD",
          impact: nowDate.getUTCDate() >= 10 && nowDate.getUTCDate() <= 16 ? "3_TOUROS" : "2_TOUROS",
          minutesToEvent: usMacroDiff,
          windowLabel: "13:30 UTC",
          description: "Horário padrão de divulgação de indicadores de inflação e emprego dos EUA.",
        });
      }

      // Abertura de Wall Street (NYSE Equity Open: 14:30 UTC)
      const nyseOpenDiff = minutesDiffInDay(utcMinutes, 14, 30);
      if (Math.abs(nyseOpenDiff) <= 30) {
        candidates.push({
          id: "nyse-open",
          title: "Abertura de Nova York (NYSE Cash Open)",
          currency: "USD",
          impact: "2_TOUROS",
          minutesToEvent: nyseOpenDiff,
          windowLabel: "14:30 UTC",
          description: "Fluxo institucional de abertura americana com picos bruscos de volatilidade em USD, Ouro e BTC.",
        });
      }

      // Janela FOMC (Quartas-feiras de decisão às 19:00 UTC)
      if (utcDay === 3) {
        const fomcDiff = minutesDiffInDay(utcMinutes, 19, 0);
        if (Math.abs(fomcDiff) <= 60) {
          candidates.push({
            id: "us-fomc",
            title: "Janela FOMC / Ata do Federal Reserve",
            currency: "USD",
            impact: "3_TOUROS",
            minutesToEvent: fomcDiff,
            windowLabel: "19:00 UTC",
            description: "Decisão de juros/ata do Fed; evite operar reversões técnicas nos minutos próximos.",
          });
        }
      }
    }

    // Abertura de Londres (08:00 UTC)
    if (currencies.includes("EUR") || currencies.includes("GBP")) {
      const londonDiff = minutesDiffInDay(utcMinutes, 8, 0);
      if (Math.abs(londonDiff) <= 25) {
        candidates.push({
          id: "london-open",
          title: "Abertura da Sessão Europeia (Londres/Frankfurt)",
          currency: currencies.includes("EUR") ? "EUR" : "GBP",
          impact: "2_TOUROS",
          minutesToEvent: londonDiff,
          windowLabel: "08:00 UTC",
          description: "Varredura de liquidez da abertura europeia em pares EUR e GBP.",
        });
      }
    }

    // Fechamento diário / Rollover bancário (21:55 - 22:05 UTC)
    if (!isCrypto) {
      const rolloverDiff = minutesDiffInDay(utcMinutes, 22, 0);
      if (Math.abs(rolloverDiff) <= 15) {
        candidates.push({
          id: "fx-rollover",
          title: "Rollover Bancário Diário (Spread Alargado)",
          currency: currencies[0] || "USD",
          impact: "3_TOUROS",
          minutesToEvent: rolloverDiff,
          windowLabel: "22:00 UTC",
          description: "Troca de dia bancário com baixa liquidez e alargamento de spread em pares Forex/Ouro.",
        });
      }
    }
  }

  candidates.sort((a, b) => Math.abs(a.minutesToEvent) - Math.abs(b.minutesToEvent));

  const activeHighImpact = candidates.find(
    (ev) => ev.impact === "3_TOUROS" && Math.abs(ev.minutesToEvent) <= 15
  ) ?? null;

  const activeMediumImpact = candidates.find(
    (ev) => Math.abs(ev.minutesToEvent) <= 10
  ) ?? null;

  const activeEvent = activeHighImpact ?? activeMediumImpact ?? candidates[0] ?? null;

  const shouldBlockSignals = activeHighImpact !== null;
  const riskLevel: MacroRiskLevel = activeHighImpact
    ? "HIGH"
    : activeMediumImpact
    ? "MEDIUM"
    : "LOW";

  // Anexa eventTimeRO nos candidatos ativos ANTES de montar o texto do motivo
  for (const ev of candidates) {
    const match = /^(\d{2}):(\d{2})/.exec(ev.windowLabel);
    if (match) {
      ev.eventTimeRO = formatUtcToRO(Number(match[1]), Number(match[2]));
    }
  }

  const reason = activeHighImpact
    ? `Evento 3 Touros próximo (${activeHighImpact.title} às ${activeHighImpact.eventTimeRO || activeHighImpact.windowLabel})`
    : activeMediumImpact
    ? `Pico de liquidez (${activeMediumImpact.title} às ${activeMediumImpact.eventTimeRO || activeMediumImpact.windowLabel})`
    : null;

  // Calcula sempre a PRÓXIMA janela macro agendada (em horário de Porto Velho / RO) para exibir no painel
  const dailySchedule: Array<{
    hour: number;
    min: number;
    title: string;
    currency: string;
    impact: "3_TOUROS" | "2_TOUROS" | "1_TOURO";
    applies: boolean;
  }> = [
    {
      hour: 8,
      min: 0,
      title: "Abertura de Londres (Europa)",
      currency: currencies.includes("EUR") ? "EUR" : "GBP",
      impact: "2_TOUROS",
      applies: currencies.includes("EUR") || currencies.includes("GBP"),
    },
    {
      hour: 13,
      min: 30,
      title: isFirstFridayOfMonth(nowDate)
        ? "US Payroll (NFP) & Desemprego"
        : "Janela Macro EUA (CPI/PPI/Claims)",
      currency: "USD",
      impact:
        isFirstFridayOfMonth(nowDate) || (nowDate.getUTCDate() >= 10 && nowDate.getUTCDate() <= 16)
          ? "3_TOUROS"
          : "2_TOUROS",
      applies: currencies.includes("USD"),
    },
    {
      hour: 14,
      min: 30,
      title: "Abertura de Nova York (NYSE)",
      currency: "USD",
      impact: "2_TOUROS",
      applies: currencies.includes("USD"),
    },
    {
      hour: 19,
      min: 0,
      title: "Janela FOMC / Federal Reserve",
      currency: "USD",
      impact: "3_TOUROS",
      applies: currencies.includes("USD") && utcDay === 3,
    },
    {
      hour: 22,
      min: 0,
      title: "Rollover Bancário (Spread Alargado)",
      currency: currencies[0] || "USD",
      impact: "3_TOUROS",
      applies: !isCrypto,
    },
  ];

  let nextScheduledEvent: NextScheduledMacroEvent | null = null;
  if (utcDay >= 1 && utcDay <= 5) {
    const applicable = dailySchedule.filter((s) => s.applies);
    let bestDelta = Infinity;
    for (const s of applicable) {
      let delta = minutesDiffInDay(utcMinutes, s.hour, s.min);
      if (delta < -15) delta += 24 * 60; // próximo dia útil
      if (delta < bestDelta) {
        bestDelta = delta;
        nextScheduledEvent = {
          title: s.title,
          currency: s.currency,
          impact: s.impact,
          timeUtc: `${String(s.hour).padStart(2, "0")}:${String(s.min).padStart(2, "0")} UTC`,
          timeRO: formatUtcToRO(s.hour, s.min),
          minutesUntil: delta,
        };
      }
    }
  }

  return {
    riskLevel,
    shouldBlockSignals,
    sessionName,
    sessionHoursUtc,
    activeEvent,
    upcomingEvents: candidates,
    nextScheduledEvent,
    calendarSource: "Calendário Institucional Interno (horários oficiais NFP/CPI/FOMC/Aberturas)",
    reason,
  };
}
