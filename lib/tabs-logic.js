(function (root) {
  const normalizeUrl = root.TabHarborUrl.normalizeUrl;

  function duplicateGroups(tabs) {
    const groups = new Map();
    for (const tab of tabs || []) {
      const normalized = normalizeUrl(tab.url);
      if (!normalized) continue;
      if (!groups.has(normalized)) groups.set(normalized, []);
      groups.get(normalized).push(tab);
    }
    return [...groups.values()].filter((group) => group.length > 1);
  }

  function duplicateTabs(tabs) {
    return duplicateGroups(tabs).flatMap((group) => {
      const closable = group.filter((tab) => !tab.pinned && !tab.active);
      if (closable.length < group.length) return closable;
      return closable
        .map((tab, index) => ({ tab, index }))
        .sort((a, b) => (b.tab.lastAccessed || 0) - (a.tab.lastAccessed || 0) || a.index - b.index)
        .slice(1)
        .map(({ tab }) => tab);
    });
  }

  function groupByDomain(tabs) {
    const groups = new Map();
    for (const tab of tabs || []) {
      let domain = "Outros";
      try {
        const url = new URL(tab.url);
        // Só http(s) agrupa por domínio; URLs internas do Chrome (chrome://, about://…) ficam em Outros.
        if (["http:", "https:"].includes(url.protocol) && url.hostname) {
          domain = url.hostname.replace(/^www\./, "");
        }
      } catch {
        // URL inválida também cai no grupo Outros.
      }
      if (!groups.has(domain)) groups.set(domain, []);
      groups.get(domain).push(tab);
    }
    return groups;
  }

  function fold(text) {
    return String(text || "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  }

  // Busca: todas as palavras precisam casar; -palavra exclui; site: limita ao endereço.
  // Com ponto é um domínio e seus subdomínios (site:x.com não acha netflix.com nem x.com.br);
  // sem ponto, o começo de uma parte do nome (site:you acha youtube.com).
  function parseQuery(query) {
    return (fold(query).match(/-?(?:site:)?"[^"]+"|\S+/g) || []).map((raw) => {
      const exclude = raw.length > 1 && raw.startsWith("-");
      const body = exclude ? raw.slice(1) : raw;
      const site = body.startsWith("site:");
      const text = (site ? body.slice(5) : body).replaceAll('"', "");
      return { exclude, site, text: site ? text.replace(/^\.+|\.+$/g, "").replace(/^www\.(?=.+\.)/, "") : text };
    }).filter((term) => term.text);
  }
  const onSite = (host, text) => (text.includes(".") ? host.endsWith(`.${text}`) : host.includes(`.${text}`));
  function searchTabs(tabs, query) {
    const terms = parseQuery(query);
    if (!terms.length) return [...(tabs || [])];
    return (tabs || []).filter((tab) => {
      const host = `.${fold(root.TabHarborUrl.hostOf(tab.url))}`;
      const haystack = `${fold(tab.title)} ${fold(tab.url)}`;
      return terms.every((term) => (term.site ? onSite(host, term.text) : haystack.includes(term.text)) !== term.exclude);
    });
  }

  const FILTERS = {
    all: () => true,
    // Inclui as silenciadas: é onde a pessoa procura a aba para ligar o som de novo.
    audible: (tab) => Boolean(tab.audible || tab.mutedInfo?.muted),
    pinned: (tab) => Boolean(tab.pinned),
    suspended: (tab) => Boolean(tab.discarded),
  };
  function filterTabs(tabs, filter) {
    if (filter === "duplicates") return duplicateGroups(tabs).flat();
    return (tabs || []).filter(FILTERS[filter] || FILTERS.all);
  }

  // Ordena sem mover fixadas: o navegador exige que elas fiquem no início.
  function sortedIds(tabs, by) {
    const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });
    const title = (tab) => tab.title || tab.url || "";
    const compare = {
      title: (a, b) => collator.compare(title(a), title(b)),
      site: (a, b) => collator.compare(root.TabHarborUrl.hostOf(a.url), root.TabHarborUrl.hostOf(b.url)) || a.index - b.index,
      recent: (a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0),
    }[by];
    if (!compare) return [];
    return (tabs || []).filter((tab) => !tab.pinned).sort(compare).map((tab) => tab.id);
  }

  root.TabHarborTabs = { duplicateGroups, duplicateTabs, groupByDomain, parseQuery, searchTabs, filterTabs, sortedIds, fold };
})(globalThis);
