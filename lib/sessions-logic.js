(function (root) {
  // v2: uma sessão guarda uma ou mais janelas, com abas fixadas e grupos nativos.
  // A chave da v1 (LEGACY_KEY) nunca é alterada: serve de cópia de segurança da versão 1.x.
  const LEGACY_KEY = "tabHarborSessions";
  const STORAGE_KEY = "tabHarborSessionsV2";
  const VERSION = 2;
  const MAX_MANUAL = 100;
  const MAX_AUTO = 10;
  const MAX_TABS = 2000;
  const MAX_WINDOWS = 50;
  const MAX_URL = 8192;
  const MAX_DATE = 8.64e15; // maior data que existe em JavaScript
  const GROUP_COLORS = ["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"];

  function validUrl(value) {
    if (typeof value !== "string" || !value.trim() || value.length > MAX_URL) return false;
    try {
      return ["http:", "https:"].includes(new URL(value).protocol);
    } catch {
      return false;
    }
  }

  // O corte não deixa meio emoji nem espaço sobrando: limpar duas vezes dá o mesmo texto.
  const text = (value, max) => (typeof value === "string" ? value.trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trimEnd() : "");
  const newId = () => crypto.randomUUID();

  function sanitizeTab(raw, groupCount) {
    // Endereço longo demais é recusado inteiro: cortado, levaria a outro lugar.
    const url = typeof raw?.url === "string" ? raw.url.trim() : "";
    if (!url || url.length > MAX_URL) return null;
    const tab = { url, title: text(raw.title, 300) };
    if (raw.pinned === true) tab.pinned = true;
    if (Number.isInteger(raw.group) && raw.group >= 0 && raw.group < groupCount) tab.group = raw.group;
    return tab;
  }
  function sanitizeWindow(raw) {
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.tabs)) return null;
    const groups = (Array.isArray(raw.groups) ? raw.groups : []).slice(0, 200).map((group) => ({
      title: text(group?.title, 100),
      color: GROUP_COLORS.includes(group?.color) ? group.color : "grey",
      collapsed: group?.collapsed === true,
    }));
    const tabs = raw.tabs.slice(0, MAX_TABS).map((tab) => sanitizeTab(tab, groups.length)).filter(Boolean);
    return tabs.length ? { tabs, groups } : null;
  }
  const windowsOf = (raw) => (Array.isArray(raw.windows) ? raw.windows : [{ tabs: raw.tabs }]);
  // Páginas que a limpeza tirou (endereço longo demais, quebrado ou acima do limite), para a tela poder avisar.
  const countDropped = (raw, session) => windowsOf(raw).reduce((sum, item) => sum + (Array.isArray(item?.tabs) ? item.tabs.length : 0), 0) - countTabs(session);

  // Aceita v2 ({windows}) e v1 ({tabs}).
  function sanitizeSession(raw) {
    if (!raw || typeof raw !== "object") return null;
    const windows = windowsOf(raw).slice(0, MAX_WINDOWS).map(sanitizeWindow).filter(Boolean);
    if (!windows.length) return null;
    const createdAt = Number(raw.createdAt);
    return {
      id: text(raw.id, 100) || newId(),
      name: text(raw.name, 120) || root.TabHarborI18n.t("unnamedSession"),
      kind: raw.kind === "auto" ? "auto" : "manual",
      createdAt: Number.isFinite(createdAt) && createdAt > 0 && createdAt <= MAX_DATE ? createdAt : Date.now(),
      windows,
    };
  }
  function sanitizeSessions(raw) {
    const input = Array.isArray(raw) ? raw : [];
    const seen = new Set();
    const sessions = [];
    let dropped = 0;
    for (const item of input) {
      const session = sanitizeSession(item);
      if (!session) continue;
      dropped += countDropped(item, session);
      // O mesmo em toda leitura: um id sorteado mudaria a cada vez, e a tela pediria uma sessão que não existe mais.
      const { id } = session;
      for (let copy = 2; seen.has(session.id); copy += 1) session.id = `${id.slice(0, 90)}~${copy}`;
      seen.add(session.id);
      sessions.push(session);
    }
    return { sessions, ignored: input.length - sessions.length, dropped };
  }

  // O que esta versão não sabe ler do que está guardado: item a item, ou tudo, se nem lista é.
  const unreadable = (stored, sanitize) => (stored === undefined || stored === null ? [] : Array.isArray(stored) ? stored.filter((item) => !sanitize(item)) : [stored]);

  const allTabs = (session) => session.windows.flatMap((item) => item.tabs);
  const countTabs = (session) => allTabs(session).length;
  const countRestorable = (session) => allTabs(session).filter((tab) => validUrl(tab.url)).length;

  // Monta as janelas a partir de chrome.tabs + chrome.tabGroups. dropped: páginas que não couberam na sessão.
  function captureWindows(tabs, tabGroups = []) {
    const byWindow = new Map();
    for (const tab of [...tabs].sort((a, b) => a.windowId - b.windowId || a.index - b.index)) {
      const url = tab.url || tab.pendingUrl;
      if (!url || tab.incognito) continue;
      if (!byWindow.has(tab.windowId)) byWindow.set(tab.windowId, { tabs: [], groups: [], ids: [] });
      const target = byWindow.get(tab.windowId);
      const item = { url, title: tab.title || "" };
      if (tab.pinned) item.pinned = true;
      if (Number.isInteger(tab.groupId) && tab.groupId >= 0) {
        if (!target.ids.includes(tab.groupId)) {
          target.ids.push(tab.groupId);
          target.groups.push(tabGroups.find((candidate) => candidate.id === tab.groupId) || {});
        }
        item.group = target.ids.indexOf(tab.groupId);
      }
      target.tabs.push(item);
    }
    const raw = { windows: [...byWindow.values()] };
    const windows = raw.windows.slice(0, MAX_WINDOWS).map(sanitizeWindow).filter(Boolean);
    return { windows, dropped: countDropped(raw, { windows }) };
  }

  // Só endereços, fixação e grupo contam: título que pisca não gera cópia nova.
  function signature(windows) {
    return JSON.stringify(windows.map((item) => [
      item.tabs.map((tab) => [tab.url, Boolean(tab.pinned), tab.group ?? -1]),
      item.groups.map((group) => [group.title, group.color]),
    ]));
  }

  function addManual(sessions, session) {
    if (sessions.filter((item) => item.kind === "manual").length >= MAX_MANUAL) {
      throw root.TabHarborI18n.problem("sessionLimit", MAX_MANUAL);
    }
    return [session, ...sessions];
  }
  // Devolve a mesma lista quando nada mudou desde a última cópia automática.
  function addAuto(sessions, session) {
    const latest = sessions.find((item) => item.kind === "auto");
    if (latest && signature(latest.windows) === signature(session.windows)) return sessions;
    return newestAuto([session, ...sessions]);
  }
  // As sessões vêm da mais nova para a mais antiga: das cópias automáticas ficam só as primeiras.
  function newestAuto(sessions) {
    let kept = 0;
    return sessions.filter((item) => item.kind !== "auto" || (kept += 1) <= MAX_AUTO);
  }

  // ---------- editar uma sessão ----------
  // Junta as abas de extra a base sem repetir endereço. O grupo de mesmo nome e cor continua um só; o sem nome, só
  // quando os dois têm a mesma cor e uma página em comum.
  // Uma janela a mais só nasce quando extra tem mais janelas do que base.
  function joinWindows(base, extra) {
    const known = new Set(base.flatMap((item) => item.tabs.map((tab) => tab.url)));
    const windows = structuredClone(base);
    let added = 0;
    for (const [index, { tabs, groups }] of extra.entries()) {
      const fresh = tabs.filter((tab) => !known.has(tab.url) && known.add(tab.url));
      if (!fresh.length) continue;
      const target = windows[index] || windows[windows.push({ tabs: [], groups: [] }) - 1];
      const places = new Map();
      const own = [...target.tabs]; // as de base: dois grupos que chegam juntos não se misturam
      const sameAs = (at) => {
        const alike = (item) => item.title === groups[at].title && item.color === groups[at].color;
        if (groups[at].title) return target.groups.findIndex(alike);
        const pages = new Set(tabs.filter((tab) => tab.group === at).map((tab) => tab.url));
        return own.find((tab) => tab.group !== undefined && alike(target.groups[tab.group]) && pages.has(tab.url))?.group ?? -1;
      };
      const placeOf = (at) => {
        if (!places.has(at)) { const found = sameAs(at); places.set(at, found >= 0 ? found : target.groups.push({ ...groups[at] }) - 1); }
        return places.get(at);
      };
      for (const { group, ...tab } of fresh) target.tabs.push(group === undefined ? tab : { ...tab, group: placeOf(group) });
      // Junta de novo as abas de cada grupo, que a chegada das outras separou.
      target.tabs = arrangeTabs(target.tabs);
      added += fresh.length;
    }
    return { windows, added };
  }
  // Fixadas primeiro, e cada grupo inteiro no lugar da primeira aba dele: a ordem que o navegador aceita.
  function arrangeTabs(tabs) {
    const runs = new Map();
    for (const tab of tabs) {
      const key = tab.pinned ? "pinned" : tab.group ?? Symbol("solta");
      runs.set(key, [...(runs.get(key) || []), tab]);
    }
    return [...(runs.get("pinned") || []), ...[...runs].filter(([key]) => key !== "pinned").flatMap(([, items]) => items)];
  }
  // url confere que a lista da tela ainda é a guardada. Uma janela sem abas sai.
  function withoutTab(windows, at, index, url) {
    if (windows[at]?.tabs[index]?.url !== url) return null;
    return windows.map((item, place) => (place === at ? { ...item, tabs: item.tabs.filter((_, position) => position !== index) } : item)).filter((item) => item.tabs.length);
  }

  root.TabHarborSessions = {
    LEGACY_KEY, STORAGE_KEY, VERSION, MAX_MANUAL, MAX_AUTO, GROUP_COLORS,
    newId, text, validUrl, sanitizeWindow, sanitizeSession, sanitizeSessions, unreadable, countTabs, countRestorable, captureWindows, signature, addManual, addAuto, newestAuto, joinWindows, withoutTab,
  };
})(globalThis);
