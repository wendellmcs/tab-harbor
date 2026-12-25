(function (root) {
  // Guarda no arquivo as abas sem uso e as reabre. Roda no service worker.
  // Ordem que nunca perde aba: gravar, reler, só então fechar. A que não fechou sai do arquivo na mesma operação.
  const logic = root.TabHarborArchive;
  const { t, problem } = root.TabHarborI18n;
  const { plural, withDetails } = root.TabHarborFormat;
  // Some ao fechar o navegador. moving: abas gravadas que ainda iam fechar. refused: as que pediram confirmação.
  const LIVE_KEY = "tabHarborArchiveLive";

  let queue = Promise.resolve();
  const inOrder = (operation) => (...args) => {
    const next = queue.then(() => operation(...args));
    queue = next.catch(() => {});
    return next;
  };

  // unread: o que esta versão não sabe ler. Volta inteiro em cada gravação.
  async function readAll() {
    const stored = (await chrome.storage.local.get(logic.STORAGE_KEY))[logic.STORAGE_KEY]?.entries;
    return { entries: logic.sanitizeEntries(stored).entries, unread: root.TabHarborSessions.unreadable(stored, logic.sanitizeEntry) };
  }
  const write = ({ entries, unread }) => chrome.storage.local.set({ [logic.STORAGE_KEY]: { version: logic.VERSION, entries: [...entries, ...unread] } });
  const readLive = async () => ({ moving: {}, refused: {}, ...(await chrome.storage.session.get(LIVE_KEY))[LIVE_KEY] });
  const writeLive = (live) => chrome.storage.session.set({ [LIVE_KEY]: live });

  // Quem ainda está aberto não pode ficar também no arquivo. Vale depois de fechar e ao acordar no meio de uma guarda.
  // asked: as que o navegador acabou de aceitar fechar. Quem ficou entre elas pediu confirmação e não será incomodado de novo.
  async function settle({ asked = [] } = {}) {
    const live = await readLive();
    if (!Object.keys(live.moving).length) return new Set();
    const open = new Map((await chrome.tabs.query({})).map((tab) => [String(tab.id), tab]));
    const stayed = Object.entries(live.moving).filter(([tabId]) => open.has(tabId));
    const ids = new Set(stayed.map(([, id]) => id));
    if (ids.size) {
      const all = await readAll();
      await write({ ...all, entries: all.entries.filter((entry) => !ids.has(entry.id)) });
    }
    const refused = Object.fromEntries([...Object.entries(live.refused), ...asked.map((tabId) => [String(tabId), open.get(String(tabId))?.lastAccessed])].filter(([tabId]) => open.has(tabId)));
    await writeLive({ moving: {}, refused });
    return ids;
  }

  async function waiting(days) {
    const [tabs, parked, { refused }] = await Promise.all([chrome.tabs.query({ windowType: "normal" }), root.TabHarborSpacesService.parkedWindows(), readLive()]);
    return logic.forgotten(tabs, { days, parked, refused });
  }
  async function sweep() {
    await settle();
    const { archive } = await root.TabHarborSettings.getStorage();
    if (!archive.enabled) return { count: 0 };
    const all = await readAll();
    const room = logic.MAX_ENTRIES - all.entries.length;
    if (room <= 0) throw problem("archiveFull", root.TabHarborFormat.formatNumber(logic.MAX_ENTRIES));
    const old = await waiting(archive.days);
    const tabs = old.slice(0, room);
    if (!tabs.length) return { count: 0, message: t("archiveNothing") };
    const made = tabs.map((tab) => ({ tab, entry: logic.sanitizeEntry({ url: tab.url, title: tab.title, at: Date.now() }) }));
    await writeLive({ ...await readLive(), moving: Object.fromEntries(made.map(({ tab, entry }) => [tab.id, entry.id])) });
    await write({ ...all, entries: [...made.map(({ entry }) => entry), ...all.entries] });
    const saved = new Set((await readAll()).entries.map((entry) => entry.id));
    // Entre a consulta e agora a pessoa pode ter voltado à aba: ela fica.
    const now = new Map((await chrome.tabs.query({})).map((tab) => [tab.id, tab]));
    const same = ({ tab, entry }) => { const it = now.get(tab.id); return saved.has(entry.id) && it && !it.active && !it.audible && it.url === tab.url && it.lastAccessed === tab.lastAccessed; };
    const closing = new Map(made.filter(same).map(({ tab, entry }) => [tab.id, entry]));
    // Quem demora a responder e escolhe sair já tinha saído do arquivo: a página volta para ele.
    const keepLate = (tabId) => putLate([closing.get(tabId)]).catch((error) => console.warn("Tab Harbor: uma página fechada não foi guardada.", error.message));
    const refused = await root.TabHarborTabsService.shut([...closing.keys()], keepLate);
    const stayed = await settle({ asked: [...closing.keys()].filter((tabId) => !refused.has(tabId)) });
    const count = made.length - stayed.size;
    return { count, message: withDetails(plural("archived", count), [stayed.size > 0 && plural("unchanged", stayed.size), old.length > room && plural("archiveNoRoom", old.length - room)]) };
  }

  async function list() {
    const { archive } = await root.TabHarborSettings.getStorage();
    const { entries, unread } = await readAll();
    return { entries, unread: unread.length, ...archive, full: entries.length >= logic.MAX_ENTRIES, waiting: (await waiting(archive.days)).length };
  }
  async function take(ids) {
    const wanted = new Set(ids);
    const all = await readAll();
    const removed = all.entries.filter((entry) => wanted.has(entry.id));
    if (!removed.length) throw problem("archiveGone");
    await write({ ...all, entries: all.entries.filter((entry) => !wanted.has(entry.id)) });
    return removed;
  }
  // Abre primeiro: se o navegador recusar, a página continua no arquivo.
  async function open({ id, windowId, active = true }) {
    const entry = (await readAll()).entries.find((item) => item.id === id);
    if (!entry) throw problem("archiveGone");
    await chrome.tabs.create({ url: entry.url, active, ...(windowId && { windowId }) });
    await take([id]);
    return active ? {} : { message: t("archiveOpened") };
  }
  const deleted = (removed) => ({ removed, message: `${plural("archiveDeleted", removed.length)}.` });
  const remove = async ({ ids }) => deleted(await take(ids));
  // Outra tela pode ter esvaziado antes: não há o que recusar.
  async function empty() {
    const { entries } = await readAll();
    return deleted(entries.length ? await take(entries.map((entry) => entry.id)) : []);
  }
  // Pode passar do limite: é página que já esteve aqui, e recusar seria perdê-la. O arquivo cheio só para de guardar.
  async function put(added) {
    const all = await readAll();
    await write({ ...all, entries: logic.sanitizeEntries([...added, ...all.entries]).entries });
  }
  const putLate = inOrder(put);
  // Importar: o que não cabe fica de fora e é contado. Nada do que já estava aqui sai.
  async function add({ entries: incoming }) {
    const { entries: valid, ignored } = logic.sanitizeEntries(incoming);
    if (!valid.length) throw problem("importEmpty");
    const all = await readAll();
    const known = new Set(all.entries.map((entry) => entry.id));
    const fresh = valid.filter((entry) => !known.has(entry.id));
    const fits = fresh.slice(0, Math.max(0, logic.MAX_ENTRIES - all.entries.length));
    if (fits.length) await write({ ...all, entries: logic.sanitizeEntries([...fits, ...all.entries]).entries });
    const [repeated, excess] = [valid.length - fresh.length, fresh.length - fits.length];
    return { message: withDetails(plural("archiveAdded", fits.length), [repeated && plural("alreadyThere", repeated), excess && plural("archiveNoRoom", excess), ignored && plural("invalidIgnored", ignored)]) };
  }
  async function restore({ removed }) {
    await put(removed);
    return { message: t("archiveRestored") };
  }

  root.TabHarborArchiveService = Object.fromEntries(Object.entries({ list, sweep, open, remove, empty, restore, add, settle }).map(([name, operation]) => [name, inOrder(operation)]));
})(globalThis);
