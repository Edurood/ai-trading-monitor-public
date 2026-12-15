export function normalizeCandleDatetime(datetime: string): string {
  const value = datetime.trim();
  const withTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)
    ? value
    : `${value.replace(" ", "T")}Z`;
  const timestamp = new Date(withTimezone);

  if (!Number.isFinite(timestamp.getTime())) {
    throw new Error(`Datetime de candle inválido: ${datetime}`);
  }

  return timestamp.toISOString();
}

export function buildOperationKey(
  asset: string,
  timeframe: string,
  analyzedAt: string,
  expiration: number,
  strategyId: string = "balanced"
): string {
  const normalizedAt = normalizeCandleDatetime(analyzedAt);
  const normalizedExpiration = Math.max(1, Math.floor(expiration));
  const normalizedStrategy = (strategyId || "balanced").trim().toLowerCase();
  return `${asset.trim()}|${timeframe.trim()}|${normalizedAt}|${normalizedExpiration}|${normalizedStrategy}`;
}