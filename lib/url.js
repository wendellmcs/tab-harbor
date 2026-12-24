(function (root) {
  function normalizeUrl(rawUrl) {
    if (!rawUrl) return "";
    try {
      const url = new URL(rawUrl);
      for (const key of [...url.searchParams.keys()]) {
        if (key.toLowerCase().startsWith("utm_")) url.searchParams.delete(key);
      }
      // Hashes de rotas SPA são conteúdo: #/inbox e #/sent não são a mesma tela.
      // Âncoras simples continuam normalizadas para preservar a detecção de duplicatas.
      if (!/^#(?:\/|!)/.test(url.hash)) url.hash = "";
      return url.href;
    } catch {
      return String(rawUrl).split("#", 1)[0];
    }
  }

  // Aceita single-label válido (localhost, IPs) e IDN (comparado na forma punycode da URL).
  function canonicalHostname(rawHostname) {
    const raw = String(rawHostname || "").trim().toLowerCase();
    const labels = raw.split(".");
    let value = raw.replace(/\.$/, "");
    if (!value || value.length > 253 || value.includes("/") || value.includes("\\") || value.includes(" ") || value.includes(":") || value.includes("@") || labels.some((label, index) => !label && index !== labels.length - 1)) return "";
    if (value.startsWith("www.")) value = value.slice(4);
    if (!value) return "";
    try {
      return new URL(`https://${value}`).hostname.replace(/\.$/, "");
    } catch {
      return "";
    }
  }

  root.TabHarborUrl = { normalizeUrl, canonicalHostname };
})(globalThis);
