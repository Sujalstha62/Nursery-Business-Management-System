export const DEFAULT_REGIONAL_SETTINGS = {
  locale: "en-NP",
  currency: "NPR",
  timezone: "Asia/Kathmandu",
} as const;

export function formatCurrency(amount: number, locale = DEFAULT_REGIONAL_SETTINGS.locale) {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: DEFAULT_REGIONAL_SETTINGS.currency,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatDate(date: Date, locale = DEFAULT_REGIONAL_SETTINGS.locale) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: DEFAULT_REGIONAL_SETTINGS.timezone,
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

export function formatDateTime(date: Date, locale = DEFAULT_REGIONAL_SETTINGS.locale) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: DEFAULT_REGIONAL_SETTINGS.timezone,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}
