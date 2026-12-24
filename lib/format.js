(function (root) {
  const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
  const relative = new Intl.RelativeTimeFormat("pt-BR", { numeric: "auto" });
  const absolute = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

  const formatRate = (rate) => `${number.format(Number(rate))}x`;
  function formatDate(timestamp) {
    const date = new Date(timestamp);
    return Number.isNaN(date.getTime()) ? "data desconhecida" : absolute.format(date);
  }
  const formatNumber = (value) => number.format(value);
  const plural = (count, one, many) => `${number.format(count)} ${count === 1 ? one : many}`;

  function formatAgo(timestamp, now = Date.now()) {
    const minutes = Math.round((timestamp - now) / 60000);
    if (Math.abs(minutes) < 1) return "agora";
    if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
    const hours = Math.round(minutes / 60);
    if (Math.abs(hours) < 24) return relative.format(hours, "hour");
    // "Ontem" é dia do calendário, não 24 horas atrás.
    const midnight = (time) => new Date(time).setHours(0, 0, 0, 0);
    const days = Math.round((midnight(timestamp) - midnight(now)) / 86400000);
    return Math.abs(days) <= 7 ? relative.format(days, "day") : formatDate(timestamp);
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "--:--";
    const total = Math.floor(seconds);
    const pad = (value) => String(value).padStart(2, "0");
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    return hours ? `${hours}:${pad(minutes)}:${pad(total % 60)}` : `${minutes}:${pad(total % 60)}`;
  }
  root.TabHarborFormat = { formatRate, formatDate, formatAgo, formatNumber, formatTime, plural };
})(globalThis);
