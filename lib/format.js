(function (root) {
  const { t, locale } = root.TabHarborI18n;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const absolute = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });

  const together = new Intl.ListFormat(locale, { type: "conjunction" });

  const formatRate = (rate) => `${number.format(Number(rate))}x`;
  function formatDate(timestamp) {
    // Vazio não é 1970: new Date(null) seria.
    const date = new Date(timestamp ?? NaN);
    return Number.isNaN(date.getTime()) ? t("unknownDate") : absolute.format(date);
  }
  const formatNumber = (value) => number.format(value);
  // Cada texto que conta algo tem duas formas em _locales: chave_one e chave_other. O número é o $1.
  const plural = (key, count) => t(`${key}_${count === 1 ? "one" : "other"}`, number.format(count));

  // "a, b e c"
  const formatList = (items) => together.format(items);
  // "2 sessões adicionadas (1 já existia; 1 ilegível)."
  const withDetails = (text, details) => { const kept = details.filter(Boolean); return `${text}${kept.length ? ` (${kept.join("; ")})` : ""}.`; };

  function formatAgo(timestamp, now = Date.now()) {
    if (!Number.isFinite(timestamp)) return t("unknownDate");
    const minutes = Math.round((timestamp - now) / 60000);
    if (Math.abs(minutes) < 1) return t("now");
    if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
    const hours = Math.round(minutes / 60);
    if (Math.abs(hours) < 24) return relative.format(hours, "hour");
    // "Ontem" é dia do calendário, não 24 horas atrás.
    const midnight = (time) => new Date(time).setHours(0, 0, 0, 0);
    const days = Math.round((midnight(timestamp) - midnight(now)) / 86400000);
    return Math.abs(days) <= 7 ? relative.format(days, "day") : formatDate(timestamp);
  }

  // Forma curta, para a ponta da linha: "5 min", "9 h", "3 dias".
  const units = {};
  function short(value, unit) {
    units[unit] ??= new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "narrow" });
    return units[unit].format(value);
  }
  function formatSince(timestamp, now = Date.now()) {
    if (!Number.isFinite(timestamp)) return "";
    const minutes = Math.floor((now - timestamp) / 60000);
    if (minutes < 1) return t("now");
    if (minutes < 60) return short(minutes, "minute");
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return short(hours, "hour");
    const days = Math.floor(hours / 24);
    if (days < 14) return short(days, "day");
    return days < 365 ? short(Math.floor(days / 7), "week") : short(Math.floor(days / 365), "year");
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "--:--";
    const total = Math.floor(seconds);
    const pad = (value) => String(value).padStart(2, "0");
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    return hours ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
  }
  root.TabHarborFormat = { formatRate, formatDate, formatAgo, formatNumber, formatSince, formatTime, formatList, withDetails, plural };
})(globalThis);
