(function (root) {
  const normalizeUrl = root.TabHarborUrl.normalizeUrl;

  // A mesma lista é comparada várias vezes por desenho; o endereço de cada aba só é analisado uma vez.
  const normalized = new WeakMap();
  function addressOf(tab) {
    const known = normalized.get(tab);
    if (known?.url === tab.url) return known.address;
    const address = normalizeUrl(tab.url);
    normalized.set(tab, { url: tab.url, address });
    return address;
  }

  function duplicateGroups(tabs) {
    const groups = new Map();
    for (const tab of tabs || []) {
      const address = addressOf(tab);
      if (!address) continue;
      if (!groups.has(address)) groups.set(address, []);
      groups.get(address).push(tab);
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
  // Com acento, vale o endereço como se lê e como o navegador o guarda: site:münchen.de acha munchen.de e xn--mnchen-3ya.de; site:münc também.
  function parseQuery(query) {
    return (String(query || "").match(/-?(?:site:)?"[^"]+"|\S+/gi) || []).map((raw) => {
      const exclude = raw.length > 1 && raw.startsWith("-");
      const body = exclude ? raw.slice(1) : raw;
      const site = /^site:/i.test(body);
      const typed = (site ? body.slice(5) : body).replaceAll('"', "");
      const text = fold(typed);
      return { exclude, site, texts: [site ? text.replace(/^\.+|\.+$/g, "").replace(/^www\.(?=.+\.)/, "") : text].filter(Boolean) };
    }).filter((term) => term.texts.length);
  }
  const onSite = (host, text) => (text.includes(".") ? host.endsWith(`.${text}`) : host.includes(`.${text}`));
  function searchTabs(tabs, query) {
    const terms = parseQuery(query);
    if (!terms.length) return [...(tabs || [])];
    return (tabs || []).filter((tab) => {
      // O endereço vale como o navegador o guarda e como se lê: site:münc acha xn--mnchen-3ya.de.
      const stored = root.TabHarborUrl.hostOf(tab.url);
      const hosts = [...new Set([stored, root.TabHarborUrl.unicodeHostname(stored)])].map((host) => `.${fold(host)}`);
      const haystack = `${fold(tab.title)} ${fold(tab.url)}`;
      return terms.every((term) => term.texts.some((text) => (term.site ? hosts.some((host) => onSite(host, text)) : haystack.includes(text))) !== term.exclude);
    });
  }

  // Sessões e espaços: primeiro os que têm as palavras no nome; depois os que têm uma página que casa, com ela em inside.
  // Uma palavra excluída no nome tira o item inteiro.
  function searchInside(items, query, tabsOf) {
    const terms = parseQuery(query);
    if (!terms.length) return items.map((item) => ({ item, named: true, inside: [] }));
    const has = (name, term) => !term.site && name.includes(term.texts[0]);
    // O nome vale pelas palavras procuradas. Só com -palavra ou site:, quem responde são as páginas.
    const isNamed = (name) => terms.some((term) => !term.site && !term.exclude) && terms.every((term) => has(name, term) !== term.exclude);
    return items.filter((item) => !terms.some((term) => term.exclude && has(fold(item.name), term))).map((item) => {
      const named = isNamed(fold(item.name));
      return { item, named, inside: named ? [] : searchTabs(tabsOf(item), query) };
    }).filter(({ named, inside }) => named || inside.length).sort((a, b) => Number(b.named) - Number(a.named));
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
    const collator = new Intl.Collator(root.TabHarborI18n.locale, { numeric: true, sensitivity: "base" });
    const title = (tab) => tab.title || tab.url || "";
    const compare = {
      title: (a, b) => collator.compare(title(a), title(b)),
      site: (a, b) => collator.compare(root.TabHarborUrl.hostOf(a.url), root.TabHarborUrl.hostOf(b.url)) || a.index - b.index,
      recent: (a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0),
    }[by];
    if (!compare) return [];
    return (tabs || []).filter((tab) => !tab.pinned).sort(compare).map((tab) => tab.id);
  }

  // ---------- mudar de lugar ----------
  // Todos os lugares onde uma aba pode ficar entre as outras, de cima para baixo. Na beira de um grupo há dois:
  // dentro e fora dele; no meio, só dentro. As fixadas têm a parte delas, no começo.
  function spots(rest, pinned) {
    const pins = rest.filter((tab) => tab.pinned).length;
    const [first, last] = pinned ? [0, pins] : [pins, rest.length];
    const found = [];
    for (let at = first; at <= last; at += 1) {
      const above = at > first ? rest[at - 1].groupId : -1;
      const below = !pinned && at < rest.length ? rest[at].groupId : -1;
      const choices = above >= 0 && above === below ? [above] : [above, -1, below].filter((groupId, index) => index === 1 || groupId >= 0);
      for (const groupId of choices) found.push({ at, groupId });
    }
    return found;
  }
  const inOrder = (tabs) => [...tabs].sort((a, b) => a.index - b.index);
  // before: a aba que fica logo depois do lugar pedido; sem ela, o fim. Um lugar que partiria um grupo
  // ou passaria das fixadas vira o permitido mais próximo.
  function planMove(tabs, ids, { before = null, groupId = -1 }) {
    const moving = new Set(ids);
    const all = inOrder(tabs);
    const rest = all.filter((tab) => !moving.has(tab.id));
    const found = all.findIndex((tab) => tab.id === before);
    const wanted = all.slice(0, found < 0 ? all.length : found).filter((tab) => !moving.has(tab.id)).length;
    const nearest = (pinned) => {
      const options = spots(rest, pinned);
      const at = Math.min(Math.max(wanted, options[0].at), options.at(-1).at);
      const here = options.filter((spot) => spot.at === at);
      return here.find((spot) => spot.groupId === groupId) || here.find((spot) => spot.groupId < 0) || here[0];
    };
    const loose = nearest(false);
    const order = rest.map((tab) => tab.id);
    const chosen = (pinned) => all.filter((tab) => moving.has(tab.id) && Boolean(tab.pinned) === pinned).map((tab) => tab.id);
    order.splice(loose.at, 0, ...chosen(false));
    order.splice(nearest(true).at, 0, ...chosen(true));
    return { order, groupId: loose.groupId };
  }
  // O lugar vizinho ao da aba (step: -1 sobe, 1 desce), ou null na ponta.
  function nextSpot(tabs, ids, id, step) {
    const moving = new Set(ids);
    const all = inOrder(tabs);
    const from = all.find((tab) => tab.id === id);
    if (!from) return null;
    const rest = all.filter((tab) => !moving.has(tab.id));
    const options = spots(rest, Boolean(from.pinned));
    const at = rest.filter((tab) => tab.index < from.index).length;
    const now = options.findIndex((spot) => spot.at === at && spot.groupId === from.groupId);
    // Única do seu grupo: o primeiro passo é sair dele, sem mudar de posição.
    const next = now < 0 ? options.find((spot) => spot.at === at && spot.groupId < 0) : options[now + step];
    return next ? { before: rest[next.at]?.id ?? null, groupId: next.groupId } : null;
  }

  root.TabHarborTabs = { duplicateGroups, duplicateTabs, groupByDomain, parseQuery, searchTabs, searchInside, filterTabs, sortedIds, planMove, nextSpot, fold };
})(globalThis);
