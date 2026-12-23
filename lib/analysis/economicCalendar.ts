export type MacroRiskLevel = "HIGH" | "MEDIUM" | "LOW";

export interface RawExternalEconomicEvent {
  title: string;
  country: string;
  date: string; // ISO timestamp
  impact: string; // "High" | "Medium" | "Low" | "Holiday"
  forecast?: string;
  previous?: string;
}

export interface EconomicEvent {
  id: string;
  title: string;
  currency: string;
  impact: "3_TOUROS" | "2_TOUROS" | "1_TOURO";
  stars: 1 | 2 | 3;
  starLabel: string;
  minutesToEvent: number; // positivo = futuro, 0 = agora, negativo = ocorreu há X min
  windowLabel: string;
  /** Horário oficial convertido para Porto Velho / RO (UTC-4) */
  eventTimeRO?: string;
  description: string;
  forecast?: string;
  previous?: string;
  source?: "CALENDARIO_REAL" | "CALENDARIO_INTERNO";
}

export interface NextScheduledMacroEvent {
  title: string;
  currency: string;
  impact: "3_TOUROS" | "2_TOUROS" | "1_TOURO";
  stars: 1 | 2 | 3;
  starLabel: string;
  timeUtc: string;
  timeRO: string;
  minutesUntil: number;
  forecast?: string;
  previous?: string;
  isRelevantToAsset?: boolean;
  reasonText?: string;
  sourceName?: string;
  sourceUrl?: string;
}

export interface EconomicEventRiskResult {
  riskLevel: MacroRiskLevel;
  shouldBlockSignals: boolean;
  /** Verdadeiro durante todo o período de 15 min antes até 15 min depois de qualquer notícia ativa */
  isInNewsWindow: boolean;
  sessionName: string;
  sessionHoursUtc: string;
  liquidityTier: "HIGH" | "NORMAL" | "LOW";
  liquidityLabel: string;
  activeEvent: EconomicEvent | null;
  /** Lista de todas as notícias atualmente na janela [-15 min, +15 min] */
  activeWindowEvents: EconomicEvent[];
  upcomingEvents: EconomicEvent[];
  nextScheduledEvent?: NextScheduledMacroEvent | null;
  calendarSource?: string;
  reason: string | null;
}

export const NEWS_WINDOW_BEFORE_MINUTES = 15;
export const NEWS_WINDOW_AFTER_MINUTES = 15;

export function impactToStars(impact: "3_TOUROS" | "2_TOUROS" | "1_TOURO"): 1 | 2 | 3 {
  if (impact === "3_TOUROS") return 3;
  if (impact === "2_TOUROS") return 2;
  return 1;
}

export function formatStarLabel(stars: 1 | 2 | 3): string {
  if (stars === 3) return "★★★ (3 estrelas)";
  if (stars === 2) return "★★☆ (2 estrelas)";
  return "★☆☆ (1 estrela)";
}

function mapExternalImpact(rawImpact: string): "3_TOUROS" | "2_TOUROS" | "1_TOURO" | null {
  const norm = (rawImpact || "").trim().toLowerCase();
  if (norm === "high" || norm === "3" || norm === "red") return "3_TOUROS";
  if (norm === "medium" || norm === "2" || norm === "orange") return "2_TOUROS";
  if (norm === "low" || norm === "1" || norm === "yellow") return "1_TOURO";
  return null;
}

function formatUtcToRO(utcHour: number, utcMin: number): string {
  const roHour = (utcHour - 4 + 24) % 24;
  return `${String(roHour).padStart(2, "0")}:${String(utcMin).padStart(2, "0")} RO`;
}

function formatDateToRO(date: Date): string {
  const utcHour = date.getUTCHours();
  const utcMin = date.getUTCMinutes();
  return formatUtcToRO(utcHour, utcMin);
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
  if (upper.includes("NZD")) list.push("NZD");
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

export function isWithinNewsAlertWindow(minutesToEvent: number): boolean {
  return minutesToEvent <= NEWS_WINDOW_BEFORE_MINUTES && minutesToEvent >= -NEWS_WINDOW_AFTER_MINUTES;
}

/**
 * Avalia janelas de notícias macroeconômicas (de -15 min antes até +15 min depois)
 * combinando o calendário econômico em tempo real (1/2/3 estrelas) e o calendário institucional interno.
 */
export function evaluateEconomicEventRisk(
  asset: string,
  nowDate: Date = new Date(),
  externalEvents: RawExternalEconomicEvent[] = []
): EconomicEventRiskResult {
  const currencies = getAssetCurrencies(asset);
  const { sessionName, sessionHoursUtc } = getMarketSessionInfo(nowDate);
  const utcDay = nowDate.getUTCDay(); // 0=Dom, 6=Sab
  const utcMinutes = nowDate.getUTCHours() * 60 + nowDate.getUTCMinutes();
  const nowMs = nowDate.getTime();
  const isCrypto =
    asset.includes("BTC") ||
    asset.includes("ETH") ||
    asset.includes("SOL") ||
    asset.includes("IDX") ||
    asset.includes("MEMX") ||
    asset.includes("USDT");

  const candidates: EconomicEvent[] = [];

  // 1. Eventos reais do calendário externo (ForexFactory / FairEconomy) quando disponíveis
  let nextExternal: NextScheduledMacroEvent | null = null;
  let bestExtDelta = Infinity;
  let nextGlobalExternal: NextScheduledMacroEvent | null = null;
  let bestGlobalDelta = Infinity;
  let hasExternalEvents = false;

  const buildReasonText = (
    currency: string,
    stars: 1 | 2 | 3,
    isRelevant: boolean,
    forecast?: string,
    previous?: string
  ): string => {
    const stats = [
      forecast ? `Prev: ${forecast}` : "",
      previous ? `Ant: ${previous}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const statsSuffix = stats ? ` (${stats})` : "";
    if (isRelevant) {
      return stars === 3
        ? `Pode causar picos em ${asset} · bloqueio automático -15m/+15m${statsSuffix}`
        : `Acompanhamento em ${asset} · ${stars === 2 ? "impacto moderado" : "baixo impacto"}${statsSuffix}`;
    }
    return `Próximo evento global (${currency}) · não bloqueia ${asset}${statsSuffix}`;
  };

  for (let i = 0; i < externalEvents.length; i++) {
    const raw = externalEvents[i];
    const impact = mapExternalImpact(raw.impact);
    if (!impact) continue;
    const currency = (raw.country || "").trim().toUpperCase();
    if (!currency) continue;
    const isRelevantCurrency = currencies.includes(currency) || currency === "USD";

    const eventMs = Date.parse(raw.date);
    if (!Number.isFinite(eventMs)) continue;
    hasExternalEvents = true;

    const diffMin = Math.round((eventMs - nowMs) / 60000);
    const evDate = new Date(eventMs);
    const stars = impactToStars(impact);
    const starLabel = formatStarLabel(stars);
    const timeUtc = `${String(evDate.getUTCHours()).padStart(2, "0")}:${String(evDate.getUTCMinutes()).padStart(2, "0")} UTC`;
    const timeRO = formatDateToRO(evDate);
    const forecast = raw.forecast || undefined;
    const previous = raw.previous || undefined;

    if (isRelevantCurrency && diffMin >= -NEWS_WINDOW_AFTER_MINUTES && diffMin <= 90) {
      candidates.push({
        id: `ext-${currency}-${eventMs}-${i}`,
        title: raw.title,
        currency,
        impact,
        stars,
        starLabel,
        minutesToEvent: diffMin,
        windowLabel: timeUtc,
        eventTimeRO: timeRO,
        description: `Notícia econômica ${starLabel} para ${currency}${forecast ? ` • Prev: ${forecast}` : ""}${previous ? ` • Ant: ${previous}` : ""}.`,
        forecast,
        previous,
        source: "CALENDARIO_REAL",
      });
    }

    if (isRelevantCurrency && diffMin >= -NEWS_WINDOW_AFTER_MINUTES && diffMin < bestExtDelta) {
      bestExtDelta = diffMin;
      nextExternal = {
        title: raw.title,
        currency,
        impact,
        stars,
        starLabel,
        timeUtc,
        timeRO,
        minutesUntil: diffMin,
        forecast,
        previous,
        isRelevantToAsset: true,
        reasonText: buildReasonText(currency, stars, true, forecast, previous),
        sourceName: "ForexFactory",
        sourceUrl: "https://www.forexfactory.com/calendar",
      };
    }

    if (diffMin >= 0 && diffMin < bestGlobalDelta) {
      bestGlobalDelta = diffMin;
      nextGlobalExternal = {
        title: raw.title,
        currency,
        impact,
        stars,
        starLabel,
        timeUtc,
        timeRO,
        minutesUntil: diffMin,
        forecast,
        previous,
        isRelevantToAsset: isRelevantCurrency,
        reasonText: buildReasonText(currency, stars, isRelevantCurrency, forecast, previous),
        sourceName: "ForexFactory",
        sourceUrl: "https://www.forexfactory.com/calendar",
      };
    }
  }

  // 2. Calendário institucional interno (garante cobertura contínua mesmo offline)
  const addInternal = (ev: Omit<EconomicEvent, "stars" | "starLabel" | "source">) => {
    // Evita duplicar se já existe evento real na mesma moeda e janela próxima (±10 min)
    const duplicatedByExternal = candidates.some(
      (c) =>
        c.source === "CALENDARIO_REAL" &&
        c.currency === ev.currency &&
        Math.abs(c.minutesToEvent - ev.minutesToEvent) <= 10
    );
    if (duplicatedByExternal) return;
    const stars = impactToStars(ev.impact);
    candidates.push({
      ...ev,
      stars,
      starLabel: formatStarLabel(stars),
      source: "CALENDARIO_INTERNO",
    });
  };

  const isUsDst = (() => {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        timeZoneName: "short",
      }).formatToParts(nowDate);
      return parts.some((p) => p.type === "timeZoneName" && p.value === "EDT");
    } catch {
      return false;
    }
  })();
  const usMacroHourUtc = isUsDst ? 12 : 13;
  const nyseOpenHourUtc = isUsDst ? 13 : 14;
  const fomcHourUtc = isUsDst ? 18 : 19;
  const nowUtcDateStr = nowDate.toISOString().slice(0, 10);
  const OFFICIAL_FOMC_DATES = new Set([
    "2026-01-28", "2026-03-18", "2026-04-29", "2026-06-17",
    "2026-07-29", "2026-09-16", "2026-10-28", "2026-12-09",
    "2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09",
    "2027-07-28", "2027-09-22", "2027-11-03", "2027-12-15",
  ]);

  if (utcDay >= 1 && utcDay <= 5) {
    if (isFirstFridayOfMonth(nowDate) && currencies.includes("USD")) {
      const diff = minutesDiffInDay(utcMinutes, usMacroHourUtc, 30);
      if (diff >= -NEWS_WINDOW_AFTER_MINUTES && diff <= 90) {
        addInternal({
          id: "us-nfp",
          title: "US Non-Farm Payrolls (NFP) & Desemprego",
          currency: "USD",
          impact: "3_TOUROS",
          minutesToEvent: diff,
          windowLabel: `${usMacroHourUtc}:30 UTC`,
          description: "Divulgação de folha salarial não-agrícola dos EUA; alta probabilidade de violinada e spread alargado.",
        });
      }
    }

    if (currencies.includes("USD")) {
      const usMacroDiff = minutesDiffInDay(utcMinutes, usMacroHourUtc, 30);
      if (usMacroDiff >= -NEWS_WINDOW_AFTER_MINUTES && usMacroDiff <= 45) {
        addInternal({
          id: "us-macro-1330",
          title: "Janela Macro EUA (CPI/PPI/Pedidos Auxílio-Desemprego)",
          currency: "USD",
          impact: "2_TOUROS",
          minutesToEvent: usMacroDiff,
          windowLabel: `${usMacroHourUtc}:30 UTC`,
          description: "Horário padrão de divulgação de indicadores de inflação e emprego dos EUA.",
        });
      }

      const nyseOpenDiff = minutesDiffInDay(utcMinutes, nyseOpenHourUtc, 30);
      if (nyseOpenDiff >= -NEWS_WINDOW_AFTER_MINUTES && nyseOpenDiff <= 30) {
        addInternal({
          id: "nyse-open",
          title: "Abertura de Nova York (NYSE Cash Open)",
          currency: "USD",
          impact: "2_TOUROS",
          minutesToEvent: nyseOpenDiff,
          windowLabel: `${nyseOpenHourUtc}:30 UTC`,
          description: "Fluxo institucional de abertura americana com picos bruscos de volatilidade em USD, Ouro e BTC.",
        });
      }

      if (OFFICIAL_FOMC_DATES.has(nowUtcDateStr)) {
        const fomcDiff = minutesDiffInDay(utcMinutes, fomcHourUtc, 0);
        if (fomcDiff >= -NEWS_WINDOW_AFTER_MINUTES && fomcDiff <= 60) {
          addInternal({
            id: "us-fomc",
            title: "Janela FOMC / Decisão do Federal Reserve",
            currency: "USD",
            impact: "3_TOUROS",
            minutesToEvent: fomcDiff,
            windowLabel: `${fomcHourUtc}:00 UTC`,
            description: "Decisão de juros/ata do Fed; evite operar reversões técnicas nos minutos próximos.",
          });
        }
      }
    }

    if (currencies.includes("EUR") || currencies.includes("GBP")) {
      const londonDiff = minutesDiffInDay(utcMinutes, 8, 0);
      if (londonDiff >= -NEWS_WINDOW_AFTER_MINUTES && londonDiff <= 25) {
        addInternal({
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

    if (!isCrypto) {
      const rolloverDiff = minutesDiffInDay(utcMinutes, 22, 0);
      if (isWithinNewsAlertWindow(rolloverDiff)) {
        addInternal({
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

  // Anexa eventTimeRO onde ainda não estiver preenchido
  for (const ev of candidates) {
    if (!ev.eventTimeRO) {
      const match = /^(\d{2}):(\d{2})/.exec(ev.windowLabel);
      if (match) {
        ev.eventTimeRO = formatUtcToRO(Number(match[1]), Number(match[2]));
      }
    }
  }

  candidates.sort((a, b) => Math.abs(a.minutesToEvent) - Math.abs(b.minutesToEvent));

  // Janela de aviso obrigatória: 15 minutos antes até 15 minutos depois [-15, +15]
  const activeWindowEvents = candidates
    .filter((ev) => isWithinNewsAlertWindow(ev.minutesToEvent))
    .sort((a, b) => {
      if (b.stars !== a.stars) return b.stars - a.stars;
      return Math.abs(a.minutesToEvent) - Math.abs(b.minutesToEvent);
    });

  const activeHighImpact =
    activeWindowEvents.find((ev) => ev.impact === "3_TOUROS") ?? null;

  const activeMediumImpact =
    activeWindowEvents.find((ev) => ev.impact === "2_TOUROS") ?? null;

  const activeEvent = activeWindowEvents[0] ?? candidates[0] ?? null;
  const isInNewsWindow = activeWindowEvents.length > 0;

  const shouldBlockSignals = activeHighImpact !== null;
  const riskLevel: MacroRiskLevel = activeHighImpact
    ? "HIGH"
    : activeMediumImpact
    ? "MEDIUM"
    : "LOW";

  const reason = activeHighImpact
    ? `Notícia ${activeHighImpact.starLabel} (${activeHighImpact.title} às ${activeHighImpact.eventTimeRO || activeHighImpact.windowLabel})`
    : activeWindowEvents[0]
    ? `Notícia ${activeWindowEvents[0].starLabel} (${activeWindowEvents[0].title} às ${activeWindowEvents[0].eventTimeRO || activeWindowEvents[0].windowLabel})`
    : null;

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

  // Se o evento do ativo atual estiver longe (>2h) e houver notícia global mais próxima no calendário real, mostra a mais próxima sem deixar de explicar o motivo
  let nextScheduledEvent: NextScheduledMacroEvent | null = nextExternal;
  if (
    nextGlobalExternal &&
    (!nextScheduledEvent ||
      (nextScheduledEvent.minutesUntil > 120 &&
        nextGlobalExternal.minutesUntil < nextScheduledEvent.minutesUntil))
  ) {
    nextScheduledEvent = nextGlobalExternal;
  }
  if (!nextScheduledEvent && utcDay >= 1 && utcDay <= 5) {
    const applicable = dailySchedule.filter((s) => s.applies);
    let bestDelta = Infinity;
    for (const s of applicable) {
      let delta = minutesDiffInDay(utcMinutes, s.hour, s.min);
      if (delta < -15) delta += 24 * 60;
      if (delta < bestDelta) {
        bestDelta = delta;
        const stars = impactToStars(s.impact);
        nextScheduledEvent = {
          title: s.title,
          currency: s.currency,
          impact: s.impact,
          stars,
          starLabel: formatStarLabel(stars),
          timeUtc: `${String(s.hour).padStart(2, "0")}:${String(s.min).padStart(2, "0")} UTC`,
          timeRO: formatUtcToRO(s.hour, s.min),
          minutesUntil: delta,
          isRelevantToAsset: true,
          reasonText: `Janela institucional recorrente para ${s.currency} (calendário interno)`,
          sourceName: "Calendário Interno",
          sourceUrl: "https://br.investing.com/economic-calendar",
        };
      }
    }
  }

  const utcHour = nowDate.getUTCHours();
  const isOverlapSession = utcHour >= 12 && utcHour < 16;
  const isAsiaSession = utcHour >= 21 || utcHour < 7;
  const isLateNightUtc = utcHour >= 2 && utcHour < 7;
  const isWeekend = utcDay === 0 || utcDay === 6;

  let liquidityTier: "HIGH" | "NORMAL" | "LOW" = "NORMAL";
  if (isCrypto) {
    if (isWeekend || isLateNightUtc) {
      liquidityTier = "LOW";
    } else if (isOverlapSession) {
      liquidityTier = "HIGH";
    }
  } else {
    if (isAsiaSession) {
      liquidityTier = "LOW";
    } else if (isOverlapSession) {
      liquidityTier = "HIGH";
    }
  }

  const liquidityLabel =
    liquidityTier === "HIGH"
      ? `Liquidez Alta (${sessionName})`
      : liquidityTier === "LOW"
      ? `Liquidez Reduzida (${isCrypto && isWeekend ? "Fim de Semana Cripto" : sessionName})`
      : `Liquidez Normal (${sessionName})`;

  return {
    riskLevel,
    shouldBlockSignals,
    isInNewsWindow,
    sessionName,
    sessionHoursUtc,
    liquidityTier,
    liquidityLabel,
    activeEvent,
    activeWindowEvents,
    upcomingEvents: candidates,
    nextScheduledEvent,
    calendarSource: hasExternalEvents
      ? "Calendário Econômico ao Vivo (ForexFactory) + Janelas Institucionais"
      : "Calendário Institucional Interno (horários oficiais NFP/CPI/FOMC/Aberturas)",
    reason,
  };
}
