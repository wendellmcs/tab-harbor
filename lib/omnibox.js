(function (root) {
  // Barra de endereço: "th", espaço e o que procurar. Acha abas, ações, espaços, sessões e o arquivo; Enter abre ou faz.
  const { t, problem } = root.TabHarborI18n;
  const { searchTabs, searchInside } = root.TabHarborTabs;
  const { hostOf, isNewTab } = root.TabHarborUrl;
  const { countTabs } = root.TabHarborSessions;
  const MAX = 8;
  const TITLE_MAX = 100;

  // O texto vai dentro de um XML, que recusa caracteres de controle e pares pela metade.
  const plain = (text) => String(text || "").replace(/[\p{Cc}\uFFFE\uFFFF]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, TITLE_MAX).toWellFormed();
  const escaped = (text) => text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);
  const xml = (text) => escaped(plain(text));
  // A marca da sugestão: o id curto e limpo vai inteiro (até 13 sinais); os outros levam 7 do começo e um resumo do id todo (14 sinais).
  // atalho: resumo de 32 bits. limite: dois ids longos de mesmo começo coincidem em 1 caso a cada 4 bilhões. trocar quando: a marca puder ser longa.
  const digest = (text) => ([...text].reduce((sum, sign) => Math.imul(sum ^ sign.codePointAt(0), 16777619), 2166136261) >>> 0).toString(36).padStart(7, "0");
  function short(id) {
    const whole = String(id);
    return /^[\w-]{1,13}$/.test(whole) ? whole : `${whole.replace(/[^\w-]/g, "").slice(0, 7).padEnd(7, "-")}${digest(whole)}`;
  }
  const pages = (tabs) => root.TabHarborFormat.plural("countTabs", tabs);

  // De cada tipo: a letra que marca a sugestão, onde procurar e o que mostrar.
  const KINDS = [
    { mark: "a", kind: () => t("omniTab"), all: (data) => data.tabs, search: searchTabs, title: (tab) => tab.title || tab.url, note: (tab) => hostOf(tab.url) },
    { mark: "x", kind: () => t("omniAction"), all: (data) => data.actions, search: (list, query) => root.TabHarborActions.search(list, query), title: (action) => action.label },
    { mark: "e", kind: () => t("omniSpace"), all: (data) => data.spaces, search: (list, query) => searchInside(list, query, (space) => space.window.tabs).map(({ item }) => item), title: (space) => space.name, note: (space) => pages(space.window.tabs.length) },
    { mark: "s", kind: () => t("omniSession"), all: (data) => data.sessions, search: (list, query) => searchInside(list, query, (session) => session.windows.flatMap((window) => window.tabs)).map(({ item }) => item), title: (session) => session.name, note: (session) => pages(countTabs(session)) },
    { mark: "g", kind: () => t("omniArchive"), all: (data) => data.entries, search: searchTabs, title: (entry) => entry.title || entry.url, note: (entry) => hostOf(entry.url) },
  ];
  // Um de cada tipo por vez: muitas abas parecidas não escondem o espaço ou a sessão que também servem.
  function find(text, data) {
    const onlyActions = text.startsWith(">");
    const query = (onlyActions ? text.slice(1) : text).trim();
    if (!query && !onlyActions) return [];
    const found = KINDS.map((kind) => (onlyActions && kind.mark !== "x" ? [] : kind.search(kind.all(data), query).slice(0, MAX).map((item) => ({ ...kind, item }))));
    return Array.from({ length: MAX }, (_, turn) => found.map((list) => list[turn])).flat().filter(Boolean).slice(0, MAX);
  }
  // O que a barra mostra ao descer até a sugestão, e o que ela devolve no Enter: a marca no fim diz qual é.
  const contentOf = ({ mark, title, item }) => `${plain(title(item))} #${mark}${short(item.id)}`;
  function describe({ kind, title, note, item }) {
    const about = note?.(item);
    return `<dim>${xml(kind())}</dim>  <match>${xml(title(item))}</match>${about ? `  <url>${xml(about)}</url>` : ""}`;
  }
  function pick(text, data) {
    const [, mark, id] = / #([axesg])([\w-]+)$/.exec(text) || [];
    const kind = KINDS.find((item) => item.mark === mark);
    const item = kind?.all(data).find((one) => short(one.id) === id);
    return item && { ...kind, item };
  }

  async function read() {
    const [{ id: windowId }, open, parked, { sessions }, { spaces }, { entries }] = await Promise.all([
      chrome.windows.getLastFocused(), chrome.tabs.query({ windowType: "normal" }), root.TabHarborSpacesService.parkedWindows(),
      root.TabHarborSessionsService.list(), root.TabHarborSpacesService.list(), root.TabHarborArchiveService.list(),
    ]);
    const shown = open.filter((tab) => !parked.has(tab.windowId));
    const current = shown.find((tab) => tab.windowId === windowId && tab.active);
    return {
      windowId, current, sessions, entries,
      alone: shown.filter((tab) => tab.windowId === windowId).length < 2,
      tabs: shown.filter((tab) => tab !== current).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0)),
      spaces: spaces.filter((space) => space.windowId !== windowId),
      actions: root.TabHarborActions.available({ tabs: shown, windowId }),
      now: { tabs: shown, windowId },
    };
  }

  // As listas são lidas uma vez por busca, não a cada letra.
  let reading = null;
  let latest = 0;
  const say = (description) => chrome.omnibox.setDefaultSuggestion({ description });
  function rest() {
    reading = null;
    latest += 1;
    return say(escaped(t("omniHint")));
  }
  // Uma leitura que falhou não fica valendo: a próxima letra tenta outra vez.
  function begin() {
    const mine = reading = read();
    mine.catch(() => { if (reading === mine) reading = null; });
  }
  // A primeira vira a linha de cima, a do Enter direto. Uma resposta atrasada não troca a da letra seguinte.
  async function change(text, suggest) {
    const mine = ++latest;
    if (!reading) begin();
    const found = find(text.trim(), await reading);
    if (mine !== latest) return;
    const [first, ...others] = found;
    await say(first ? describe(first) : escaped(text.trim() ? t("omniNothing", plain(text)) : t("omniHint")));
    suggest(others.map((choice) => ({ content: contentOf(choice), description: describe(choice) })));
  }

  const RUN = {
    async a({ item }) {
      await chrome.tabs.update(item.id, { active: true });
      await chrome.windows.update(item.windowId, { focused: true });
    },
    x: ({ item }, { now, execute }) => (item.apply ? item.apply() : execute(item.type, item.payload(now))),
    e: ({ item }, { windowId, newPlace, execute }) => execute(newPlace ? "spaces.openWindow" : "spaces.change", { id: item.id, windowId }),
    s: ({ item }, { execute }) => execute("sessions.open", { id: item.id }),
    g: ({ item }, { windowId, background, execute }) => execute("archive.open", { id: item.id, windowId, active: !background }),
  };
  // Devolve true quando nada muda à vista: quem chamou confirma no ícone.
  async function enter(text, disposition, execute) {
    rest();
    const wanted = text.trim();
    if (!wanted) return false;
    const data = await read();
    const choice = pick(wanted, data) || find(wanted, data)[0];
    if (!choice) throw problem("nothingFound");
    const background = disposition === "newBackgroundTab";
    await RUN[choice.mark](choice, { ...data, execute, background, newPlace: disposition !== "currentTab" });
    // A nova guia em que a pessoa digitou não serve mais, como quando o próprio navegador muda de aba.
    // Sozinha na janela, ela só sai quando a página do arquivo acabou de abrir ao lado: fechar a última aba fecharia a janela.
    const { current, alone } = data;
    const spare = choice.mark === "g" || (choice.mark === "a" && !alone);
    if (spare && !background && isNewTab(current?.pendingUrl || current?.url)) await chrome.tabs.remove(current.id).catch(() => {});
    return choice.mark === "x" || (background && choice.mark === "g");
  }

  root.TabHarborOmnibox = { find, contentOf, describe, pick, rest, begin, change, enter };
})(globalThis);
