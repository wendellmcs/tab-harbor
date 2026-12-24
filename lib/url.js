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

  // Aceita single-label válido (localhost), IPv4 e IDN (comparado na forma punycode da URL).
  // atalho: IPv6 fica de fora. limite: endereços como [::1]. trocar quando: alguém precisar lembrar um site por IPv6.
  function canonicalHostname(rawHostname) {
    const raw = String(rawHostname || "").trim().toLowerCase();
    if (!raw || raw.length > 254 || /[/\\\s:@]/.test(raw)) return "";
    try {
      const hostname = new URL(`https://${raw}`).hostname.replace(/\.$/, "");
      // "*" passa pela classe URL e viraria permissão para todos os sites.
      if (!/^[a-z0-9._-]+$/.test(hostname) || hostname.split(".").includes("")) return "";
      // Só tira o www que vem antes de um domínio comum: www.com e www.www.exemplo.com são endereços próprios.
      const bare = hostname.replace(/^www\./, "");
      return bare.includes(".") && !bare.startsWith("www.") ? bare : hostname;
    } catch {
      return "";
    }
  }

  function hostOf(rawUrl) {
    try {
      const url = new URL(rawUrl);
      return ["http:", "https:"].includes(url.protocol) ? canonicalHostname(url.hostname) : "";
    } catch {
      return "";
    }
  }

  // Origens de permissão de um site: com e sem www, em http e https. Só o site, nunca seus subdomínios.
  function originsFor(site) {
    const host = canonicalHostname(site);
    if (!host) return [];
    const hasWww = host.includes(".") && !/^[\d.]+$/.test(host) && !host.startsWith("www.");
    const hosts = hasWww ? [host, `www.${host}`] : [host];
    return hosts.flatMap((item) => [`https://${item}/*`, `http://${item}/*`]);
  }

  const ALL_SITES = ["http://*/*", "https://*/*"];

  root.TabHarborUrl = { ALL_SITES, normalizeUrl, canonicalHostname, hostOf, originsFor };
})(globalThis);
