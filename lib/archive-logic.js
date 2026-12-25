(function (root) {
  // Arquivo: abas esquecidas que saíram da janela e ficaram guardadas para reabrir. Aqui ficam as contas, sem o navegador.
  const { newId, text, validUrl } = root.TabHarborSessions;
  const STORAGE_KEY = "tabHarborArchive";
  const VERSION = 1;
  const MAX_ENTRIES = 2000;
  const DAY_MS = 86400000;

  function sanitizeEntry(raw) {
    const url = typeof raw?.url === "string" ? raw.url.trim() : "";
    if (!validUrl(url)) return null;
    const at = Number(raw.at);
    return { id: text(raw.id, 100) || newId(), url, title: text(raw.title, 300), at: Number.isFinite(at) && at > 0 && at <= Date.now() ? at : Date.now() };
  }
  // Da mais recente para a mais antiga.
  function sanitizeEntries(raw) {
    const input = Array.isArray(raw) ? raw : [];
    const seen = new Set();
    const entries = input.map(sanitizeEntry).filter((entry) => entry && !seen.has(entry.id) && seen.add(entry.id));
    return { entries: entries.sort((a, b) => b.at - a.at), ignored: input.length - entries.length };
  }

  // Sem uso há tantos dias. Ficam de fora a aba à vista, a fixada, a que toca som, a de grupo, a anônima e a que não
  // sabemos quando foi usada. parked: janelas de espaços guardados. refused: abas que pediram confirmação e quando
  // tinham sido usadas; só voltam a contar depois de usadas outra vez.
  function forgotten(tabs, { days, now = Date.now(), parked = new Set(), refused = {} }) {
    return tabs.filter((tab) => !tab.active && !tab.pinned && !tab.audible && !tab.incognito && !(tab.groupId >= 0)
      && tab.lastAccessed > 0 && now - tab.lastAccessed >= days * DAY_MS
      && validUrl(tab.url) && !parked.has(tab.windowId) && refused[tab.id] !== tab.lastAccessed)
      .sort((a, b) => a.lastAccessed - b.lastAccessed);
  }

  root.TabHarborArchive = { STORAGE_KEY, VERSION, MAX_ENTRIES, DAY_MS, sanitizeEntry, sanitizeEntries, forgotten };
})(globalThis);
