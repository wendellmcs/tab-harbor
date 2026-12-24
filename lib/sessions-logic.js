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
      name: text(raw.name, 120) || "Sessão sem nome",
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
      if (seen.has(session.id)) session.id = newId();
      seen.add(session.id);
      sessions.push(session);
    }
    return { sessions, ignored: input.length - sessions.length, dropped };
  }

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
      throw new Error(`Limite de ${MAX_MANUAL} sessões atingido. Exclua uma para salvar outra.`);
    }
    return [session, ...sessions];
  }
  // Devolve a mesma lista quando nada mudou desde a última cópia automática.
  function addAuto(sessions, session) {
    const latest = sessions.find((item) => item.kind === "auto");
    if (latest && signature(latest.windows) === signature(session.windows)) return sessions;
    let kept = 0;
    return [session, ...sessions].filter((item) => item.kind !== "auto" || (kept += 1) <= MAX_AUTO);
  }

  root.TabHarborSessions = {
    LEGACY_KEY, STORAGE_KEY, VERSION, MAX_MANUAL, MAX_AUTO, GROUP_COLORS,
    newId, validUrl, sanitizeSession, sanitizeSessions, countTabs, countRestorable, captureWindows, signature, addManual, addAuto,
  };
})(globalThis);
