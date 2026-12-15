/**
 * Utilitários para tratamento e exibição de fusos horários reais
 * Converte timestamps de mercado (UTC / GMT) para o horário oficial de Porto Velho/RO (America/Porto_Velho, UTC-4).
 */

export const PORTO_VELHO_TIMEZONE = "America/Porto_Velho";

export function parseToDate(datetimeStr: string | number | Date | null | undefined): Date | null {
  if (!datetimeStr) return null;
  if (datetimeStr instanceof Date) {
    return isNaN(datetimeStr.getTime()) ? null : datetimeStr;
  }
  if (typeof datetimeStr === "number") {
    const d = new Date(datetimeStr);
    return isNaN(d.getTime()) ? null : d;
  }
  let clean = String(datetimeStr).trim();
  if (!clean) return null;
  
  if (!clean.includes("T") && clean.includes(" ")) {
    clean = clean.replace(" ", "T");
  }
  // Se não contiver indicação de timezone (+/- offset ou Z), considera horário padrão de mercado UTC
  if (!clean.endsWith("Z") && !/[+-]\d{2}(:?\d{2})?$/.test(clean)) {
    clean += "Z";
  }
  const d = new Date(clean);
  if (!isNaN(d.getTime())) return d;
  const fallback = new Date(datetimeStr);
  return !isNaN(fallback.getTime()) ? fallback : null;
}

const timeFormatters = new Map<string, Intl.DateTimeFormat>();
const localDateTimeFormatters = new Map<string, Intl.DateTimeFormat>();
let portoVelhoBrDateTimeFormatter: Intl.DateTimeFormat | null = null;

function getTimeFormatter(timeZone: string, includeSeconds: boolean): Intl.DateTimeFormat {
  const key = `${timeZone}|${includeSeconds ? "s" : "m"}`;
  let fmt = timeFormatters.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("pt-BR", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      second: includeSeconds ? "2-digit" : undefined,
      hour12: false,
    });
    timeFormatters.set(key, fmt);
  }
  return fmt;
}

function getLocalDateTimeFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = localDateTimeFormatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    localDateTimeFormatters.set(timeZone, fmt);
  }
  return fmt;
}

function getPortoVelhoBrDateTimeFormatter(): Intl.DateTimeFormat {
  if (!portoVelhoBrDateTimeFormatter) {
    portoVelhoBrDateTimeFormatter = new Intl.DateTimeFormat("pt-BR", {
      timeZone: PORTO_VELHO_TIMEZONE,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  }
  return portoVelhoBrDateTimeFormatter;
}

/**
 * Retorna HH:mm ou HH:mm:ss no horário oficial de Porto Velho/RO (UTC-4)
 */
export function formatToLocalTime(
  datetimeStr: string | number | Date | null | undefined,
  timeZone: string = PORTO_VELHO_TIMEZONE,
  includeSeconds: boolean = false
): string {
  const d = parseToDate(datetimeStr);
  if (!d) {
    if (typeof datetimeStr === "string") return datetimeStr.slice(11, 16) || datetimeStr;
    return "--:--";
  }
  try {
    return getTimeFormatter(timeZone, includeSeconds).format(d);
  } catch {
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  }
}

/**
 * Retorna HH:mm:ss com segundos garantidos no horário de Porto Velho/RO
 */
export function formatPortoVelhoTime(
  datetimeStr: string | number | Date | null | undefined,
  includeSeconds: boolean = true
): string {
  return formatToLocalTime(datetimeStr, PORTO_VELHO_TIMEZONE, includeSeconds);
}

/**
 * Retorna YYYY-MM-DD HH:mm:ss no horário oficial de Porto Velho/RO (UTC-4)
 */
export function formatToLocalDateTime(
  datetimeStr: string | number | Date | null | undefined,
  timeZone: string = PORTO_VELHO_TIMEZONE
): string {
  const d = parseToDate(datetimeStr);
  if (!d) return String(datetimeStr || "");
  try {
    const parts = getLocalDateTimeFormatter(timeZone).formatToParts(d);
    let year = "0000", month = "00", day = "00", hour = "00", minute = "00", second = "00";
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.type === "year") year = p.value;
      else if (p.type === "month") month = p.value;
      else if (p.type === "day") day = p.value;
      else if (p.type === "hour") hour = p.value;
      else if (p.type === "minute") minute = p.value;
      else if (p.type === "second") second = p.value;
    }
    return `${year}-${month}-${day} ${hour}:${minute}:${second}`;
  } catch {
    return d.toISOString().replace("T", " ").slice(0, 19);
  }
}

/**
 * Retorna data formatada no padrão brasileiro DD/MM/YYYY HH:mm:ss em Porto Velho/RO
 */
export function formatPortoVelhoDateTime(
  datetimeStr: string | number | Date | null | undefined
): string {
  const d = parseToDate(datetimeStr);
  if (!d) return String(datetimeStr || "");
  try {
    return getPortoVelhoBrDateTimeFormatter().format(d);
  } catch {
    return formatToLocalDateTime(datetimeStr);
  }
}

/**
 * Retorna a sigla e identificação do fuso horário de Porto Velho/RO
 */
export function getUserTimeZone(): string {
  return "Porto Velho/RO (UTC-4)";
}

