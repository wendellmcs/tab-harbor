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
      return [...closable]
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

  root.TabHarborTabs = { duplicateGroups, duplicateTabs, groupByDomain };
})(globalThis);
