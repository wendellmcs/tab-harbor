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

  // O navegador guarda o endereço com acento na forma "xn--…" (punycode, RFC 3492). Aqui ele volta a ser lido como se escreve,
  // para a busca achar "münc" em xn--mnchen-3ya.de. A parte que não se decodifica fica como está.
  function unicodeLabel(label) {
    if (!label.startsWith("xn--")) return label;
    const coded = label.slice(4);
    const cut = coded.lastIndexOf("-");
    const signs = [...coded.slice(0, Math.max(cut, 0))];
    let [point, at, bias] = [128, 0, 72];
    try {
      for (let next = cut + 1; next < coded.length;) {
        const before = at;
        for (let weight = 1, step = 36; ; step += 36) {
          const code = coded.charCodeAt(next++);
          const digit = code >= 48 && code <= 57 ? code - 22 : code >= 97 && code <= 122 ? code - 97 : NaN;
          if (Number.isNaN(digit)) return label;
          at += digit * weight;
          const limit = Math.min(Math.max(step - bias, 1), 26);
          if (digit < limit) break;
          weight *= 36 - limit;
        }
        const size = signs.length + 1;
        let delta = Math.floor((at - before) / (before ? 2 : 700));
        delta += Math.floor(delta / size);
        let grown = 0;
        for (; delta > 455; grown += 36) delta = Math.floor(delta / 35);
        bias = grown + Math.floor(36 * delta / (delta + 38));
        point += Math.floor(at / size);
        at %= size;
        signs.splice(at++, 0, String.fromCodePoint(point));
      }
    } catch { return label; }
    const text = signs.join("");
    return /[^\x00-\x7f]/.test(text) ? text : label;
  }
  const unicodeHostname = (host) => String(host || "").split(".").map(unicodeLabel).join(".");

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

  const NEW_TAB = /^(chrome|edge):\/\/(newtab|new-tab-page|startpageharness)\b|^about:blank$/;
  const isNewTab = (url) => NEW_TAB.test(url);

  const ALL_SITES = ["http://*/*", "https://*/*"];

  root.TabHarborUrl = { ALL_SITES, normalizeUrl, canonicalHostname, unicodeHostname, hostOf, isNewTab, originsFor };
})(globalThis);
