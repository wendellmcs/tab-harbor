(function (root) {
  function formatRate(rate) {
    return `${Number(rate).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}x`;
  }
  function formatDate(timestamp) {
    return new Date(timestamp).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  }
  root.TabHarborFormat = { formatRate, formatDate };
})(globalThis);
