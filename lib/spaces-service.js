(function (root) {
  // Espaços de trabalho. Roda no service worker, uma operação por vez.
  // Trocar não fecha nada: as abas do espaço que sai vão para uma janela minimizada e voltam de lá. Entre dois
  // espaços abertos é sempre a mesma janela minimizada, e só as abas trocam de lado.
  // Enquanto o navegador está aberto, LIVE_KEY diz de que espaço é cada janela e cada aba. Fixadas e abas soltas
  // não têm espaço: ficam na janela quando ele troca.
  const logic = root.TabHarborSpaces;
  const { validUrl, captureWindows, sanitizeWindow } = root.TabHarborSessions;
  const { t, problem } = root.TabHarborI18n;
  const { plural, withDetails } = root.TabHarborFormat;
  const { isNewTab } = root.TabHarborUrl;
  const LIVE_KEY = "tabHarborSpacesLive";
  const SAVE_MS = 2000;
  const RECOGNIZE_FOR_MS = 60000;
  const RECOGNIZE_WAIT_MS = 400;

  let queue = Promise.resolve();
  function inOrder(operation) {
    const next = queue.then(operation, operation);
    queue = next.catch(() => {});
    return next;
  }

  // ---------- o que está guardado ----------
  // unread: o que esta versão não sabe ler. Volta inteiro em cada gravação.
  async function readAll() {
    const stored = (await chrome.storage.local.get(logic.STORAGE_KEY))[logic.STORAGE_KEY]?.spaces;
    return { spaces: logic.sanitizeSpaces(stored).spaces, unread: root.TabHarborSessions.unreadable(stored, logic.sanitizeSpace) };
  }
  const write = ({ spaces, unread }) => chrome.storage.local.set({ [logic.STORAGE_KEY]: { version: logic.VERSION, spaces: [...spaces, ...unread] } });
  function pick(spaces, id) {
    const space = spaces.find((item) => item.id === id);
    if (!space) throw problem("spaceGone");
    return space;
  }

  // ---------- o que está aberto ----------
  // windows: { janela: espaço }; parked: { janela: true } nas minimizadas; tabs: { aba: espaço };
  // front: { espaço: aba } que estava em uso quando ele saiu. left: { espaço: páginas } guardadas nele que não estão abertas,
  // porque o navegador não as devolveu ou não deixa abri-las. Seguem na gravação: sair dela seria perdê-las sem a pessoa pedir.
  // until: até quando vale reconhecer janelas que o navegador está reabrindo. switching: a troca em andamento.
  let live = null;
  const keep = (next = live) => chrome.storage.session.set({ [LIVE_KEY]: next }).then(() => { live = next; });
  async function ready() {
    if (live) return;
    live = (await chrome.storage.session.get(LIVE_KEY))[LIVE_KEY] || null;
    if (live) { if (live.switching) await undoSwitch(); return; }
    await keep({ windows: {}, parked: {}, tabs: {}, front: {}, left: {}, until: Date.now() + RECOGNIZE_FOR_MS });
    await recognize();
  }
  const run = (operation) => inOrder(async () => {
    await ready();
    // Uma troca que nem conseguiu ser desfeita na hora ganha outra chance antes de qualquer coisa.
    if (live.switching) await undoSwitch();
    return operation();
  });
  const windowIdOf = (space) => { const found = Object.keys(live.windows).find((id) => live.windows[id] === space); return found === undefined ? null : Number(found); };
  // A janela em que o espaço está, com parked quando ela só guarda as abas dele.
  async function homeOf(space) {
    const id = windowIdOf(space);
    if (id === null) return null;
    const window = await chrome.windows.get(id).catch(() => null);
    if (!window) { forgetWindow(id); return null; }
    return { id, parked: Boolean(live.parked[id]) || window.state === "minimized" };
  }
  function forgetWindow(id) { delete live.windows[id]; delete live.parked[id]; }
  const layoutOf = async (windowId) => {
    const [tabs, groups] = await Promise.all([chrome.tabs.query({ windowId }), chrome.tabGroups.query({ windowId })]);
    return { tabs, groups };
  };
  const mine = (tabs, space) => tabs.filter((tab) => !tab.pinned && live.tabs[tab.id] === space);
  const looseIn = (tabs) => tabs.filter((tab) => !tab.pinned && !live.tabs[tab.id]);
  const lookOf = ({ title = "", color = "grey", collapsed = false } = {}) => ({ title, color, collapsed });
  const openRuns = ({ tabs, groups }) => logic.runsOf(tabs, (tab) => (tab.groupId >= 0 ? { key: tab.groupId, look: lookOf(groups.find((item) => item.id === tab.groupId)) } : null));

  // Destas páginas guardadas, as que não estão entre as abas. O grupo não vai junto: ele é da janela aberta.
  function notOpen(pages, tabs) {
    const open = new Set(tabs.map((tab) => tab.url || tab.pendingUrl));
    return pages.filter((page) => !open.has(page.url) && !isNewTab(page.url)).map(({ group, ...page }) => page);
  }
  // Grava o espaço com as abas dele que estão abertas. Sem a janela não há o que gravar: vale a última gravação.
  async function save(id) {
    const windowId = windowIdOf(id);
    if (windowId === null) return null;
    const { tabs, groups } = await layoutOf(windowId);
    if (!tabs.length) return null;
    const open = captureWindows(mine(tabs, id), groups).windows[0] || logic.nothing();
    const all = await readAll();
    const space = all.spaces.find((item) => item.id === id);
    if (!space) return null;
    const left = notOpen(live.left[id] || [], open.tabs);
    if (left.length !== (live.left[id]?.length ?? 0)) { live.left[id] = left; await keep(); }
    const window = left.length ? sanitizeWindow({ ...open, tabs: [...open.tabs, ...left] }) : open;
    if (JSON.stringify(space.window) !== JSON.stringify(window)) await write({ ...all, spaces: all.spaces.map((item) => (item === space ? { ...space, window, updatedAt: Date.now() } : item)) });
    return window;
  }
  // Antes de mexer nas abas, lê de volta: sem uma gravação conferida não há troca.
  async function saveChecked(id) {
    const wanted = await save(id);
    const stored = (await readAll()).spaces.find((item) => item.id === id);
    if (wanted && JSON.stringify(stored?.window) !== JSON.stringify(wanted)) throw problem("spaceNotSaved");
  }
  const dirty = new Set();
  let saving = null;
  function saveSoon(id) {
    if (!id) return;
    dirty.add(id);
    saving ??= setTimeout(() => {
      saving = null;
      const ids = [...dirty];
      dirty.clear();
      run(async () => { for (const space of ids) await save(space); }).catch((error) => console.warn("Tab Harbor: não foi possível gravar o espaço.", error.message));
    }, SAVE_MS);
  }

  // ---------- mudar abas de janela ----------
  // Deixa estes trechos, nesta ordem, no fim da janela. Serve para trazer, para guardar e para desfazer.
  // Vindo de outra janela, o grupo é refeito com o mesmo nome e a mesma cor. Levado inteiro por tabGroups.move, o Chrome
  // e o Edge perdem as abas dele ao reabrir, e fecham sozinhos quando as duas janelas são fechadas.
  async function lay(windowId, runs) {
    for (const { key, look, ids } of runs) {
      if (!look) { await chrome.tabs.move(ids, { windowId, index: -1 }); continue; }
      const now = Number.isInteger(key) ? (await chrome.tabs.query({ groupId: key, windowId })).map((tab) => tab.id) : [];
      let groupId = key;
      if (now.length && now.every((id) => ids.includes(id))) await chrome.tabGroups.move(key, { index: -1 });
      else {
        await chrome.tabs.move(ids, { windowId, index: -1 });
        groupId = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId } });
      }
      const outside = ids.filter((id) => now.length && !now.includes(id));
      if (outside.length) await chrome.tabs.group({ groupId, tabIds: outside });
      const inside = await chrome.tabs.query({ groupId });
      const first = Math.min(...inside.map((tab) => tab.index));
      const line = inside.sort((a, b) => a.index - b.index).map((tab) => tab.id);
      for (const [place, id] of ids.entries()) {
        if (line[place] === id) continue;
        line.splice(line.indexOf(id), 1);
        line.splice(place, 0, id);
        await chrome.tabs.move(id, { index: first + place });
      }
      await chrome.tabGroups.update(groupId, look);
    }
  }
  // Junta estas abas no fim da janela: os grupos primeiro, depois as soltas.
  const gather = async (windowId, tabs) => lay(windowId, openRuns({ tabs, groups: await chrome.tabGroups.query({}) }).sort((a, b) => Boolean(b.look) - Boolean(a.look)));
  const idsOf = (runs) => runs.flatMap(({ ids }) => ids);
  // A janela nasce com uma página em branco, que sai quando as abas chegam: assim ela já nasce minimizada.
  async function parkIn(runs) {
    const created = await chrome.windows.create({ url: "about:blank", state: "minimized" });
    const [blank] = created.tabs;
    live.switching.created.push(blank.id);
    await keep();
    // O navegador nem sempre obedece ao criar, e a janela nova tomaria a frente da que está em uso.
    if (created.state !== "minimized") await chrome.windows.update(created.id, { state: "minimized" });
    await lay(created.id, runs);
    await chrome.tabs.remove(blank.id);
    return created.id;
  }

  // A janela minimizada fecharia ao perder a última aba. Quando dá, uma aba solta ou um grupo do espaço que sai entra
  // nela antes. A aba em uso não serve: o navegador passaria a outra, e a última usada deixaria de ser a última.
  async function hold(windowId, layout, leaving, home) {
    const active = layout.tabs.find((tab) => tab.active)?.id;
    const run = leaving.find((item) => item.look && !item.ids.includes(active)) || leaving.find((item) => !item.look && item.ids.some((id) => id !== active));
    if (!run) return false;
    await lay(home.id, [run.look ? run : { ...run, ids: [run.ids.find((id) => id !== active)] }]);
    return true;
  }

  // ---------- trocar ----------
  const snapshot = async (windowId) => {
    const layout = await layoutOf(windowId);
    return { windowId, active: layout.tabs.find((tab) => tab.active)?.id, runs: openRuns({ ...layout, tabs: layout.tabs.filter((tab) => !tab.pinned) }) };
  };
  // Volta tudo ao retrato tirado antes da troca. Serve também quando o service worker morreu no meio dela.
  async function putBack({ before, created }) {
    const known = new Set((await chrome.tabs.query({})).map((tab) => tab.id));
    for (const picture of before) {
      const { windowId, active, runs } = picture;
      const alive = runs.map((item) => ({ ...item, ids: item.ids.filter((id) => known.has(id)) })).filter(({ ids }) => ids.length);
      if (!alive.length) continue;
      if ((await chrome.tabs.query({ windowId }).catch(() => [])).length) await lay(windowId, alive);
      else {
        // A janela minimizada fecha quando a última aba sai dela: nasce outra no lugar.
        const again = await parkIn(alive);
        live.windows[again] = live.windows[windowId];
        live.parked[again] = true;
        forgetWindow(windowId);
        picture.windowId = again;
      }
      if (known.has(active)) await chrome.tabs.update(active, { active: true });
    }
    const extra = created.filter((id) => known.has(id));
    if (extra.length) await chrome.tabs.remove(extra);
  }
  // O que não deu para desfazer é tentado de novo na próxima ação. Depois de três vezes a troca é dada por encerrada:
  // um navegador que sempre recusa não pode prender os espaços para sempre.
  async function undoSwitch() {
    const { switching } = live;
    try { await putBack(switching); } catch (error) {
      switching.tries = (switching.tries || 0) + 1;
      if (switching.tries < 3) { await keep(); throw error; }
      console.warn("Tab Harbor: a troca de espaço não foi desfeita por inteiro.", error.message);
    }
    const { switching: _, ...next } = live;
    await keep(next);
  }
  async function make(windowId, url) {
    const tab = await chrome.tabs.create({ windowId, active: false, ...(url && { url }) });
    live.switching?.created.push(tab.id);
    if (live.switching) await keep();
    return tab.id;
  }
  // As abas guardadas viram abas abertas: aproveita as soltas que já têm o endereço e abre o que falta.
  async function openSaved(space, windowId, home) {
    const { tabs, groups } = space.window;
    const places = [windowId, home?.id].filter((id) => id != null);
    const spare = looseIn((await Promise.all(places.map((id) => chrome.tabs.query({ windowId: id })))).flat());
    const found = [];
    const left = [];
    for (const tab of tabs) {
      const at = spare.findIndex((item) => (item.url || item.pendingUrl) === tab.url);
      if (at >= 0) { found.push({ id: spare.splice(at, 1)[0].id, group: tab.group }); continue; }
      // Uma aba comum que não abre cancela a troca: seguir sem ela a tiraria do espaço na próxima gravação.
      if (validUrl(tab.url)) found.push({ id: await make(windowId, tab.url), group: tab.group }); else left.push(tab);
    }
    return { left: notOpen(left, []), runs: logic.runsOf(found, ({ group }) => (group === undefined ? null : { key: `guardado ${group}`, look: lookOf(groups[group]) })) };
  }
  async function bring(space, windowId, home) {
    const layout = home && await layoutOf(home.id);
    const parked = layout ? mine(layout.tabs, space.id) : [];
    const { runs, left } = parked.length ? { runs: openRuns({ ...layout, tabs: parked }) } : await openSaved(space, windowId, home);
    // Um espaço sem abas começa com uma nova: a janela nunca fica vazia, porque isso a fecharia.
    if (!runs.length) runs.push({ key: null, look: null, ids: [await make(windowId)] });
    await lay(windowId, runs);
    const ids = idsOf(runs);
    return { ids, front: ids.includes(live.front[space.id]) ? live.front[space.id] : ids[0], left };
  }
  const skippedText = (count) => (count ? ` ${plural("spaceSkipped", count)}.` : "");
  async function ordinary(windowId) {
    const window = await chrome.windows.get(windowId);
    if (window.incognito || window.type !== "normal") throw problem("spaceNotHere");
    return window;
  }
  async function change({ id, windowId }) {
    const { focused } = await ordinary(windowId);
    const { spaces } = await readAll();
    const target = pick(spaces, id);
    const from = live.windows[windowId];
    if (from === id) return { message: t("spaceAlready", target.name) };
    const home = await homeOf(id);
    if (home && !home.parked) {
      await chrome.windows.update(home.id, { focused: true });
      return { message: t("spaceElsewhere", target.name) };
    }
    if (from) await saveChecked(from);
    await keep({ ...live, switching: { created: [], before: [await snapshot(windowId), home && await snapshot(home.id)].filter(Boolean) } });
    let skipped;
    try {
      const layout = await layoutOf(windowId);
      const old = from ? mine(layout.tabs, from) : [];
      const leaving = openRuns({ ...layout, tabs: old });
      const kept = Boolean(home) && await hold(windowId, layout, leaving, home);
      const brought = await bring(target, windowId, home);
      skipped = brought.left?.length ?? 0;
      await chrome.tabs.update(brought.front, { active: true });
      const parked = !leaving.length ? null : kept ? home.id : await parkIn(leaving);
      if (kept) await lay(home.id, leaving);
      // Só aqui o espaço da janela muda: até este ponto, qualquer falha volta ao começo.
      const next = structuredClone(live);
      delete next.switching;
      if (home) { delete next.windows[home.id]; delete next.parked[home.id]; }
      next.windows[windowId] = id;
      if (parked !== null) { next.windows[parked] = from; next.parked[parked] = true; }
      for (const tabId of brought.ids) next.tabs[tabId] = id;
      if (brought.left) next.left[id] = brought.left;
      if (old.length) next.front[from] = (old.find((tab) => tab.active) || old.reduce((last, tab) => ((tab.lastAccessed || 0) > (last.lastAccessed || 0) ? tab : last))).id;
      await keep(next);
    } catch (error) {
      await undoSwitch().catch((error) => console.warn("Tab Harbor: a troca de espaço ainda não foi desfeita.", error.message));
      throw error;
    }
    if (focused && !(await chrome.windows.get(windowId)).focused) await chrome.windows.update(windowId, { focused: true }).catch(() => {});
    saveSoon(id);
    const old = from && spaces.find((item) => item.id === from);
    return { partial: skipped > 0, message: `${old ? t("spaceSwitchedFrom", target.name, old.name) : t("spaceSwitched", target.name)}${skippedText(skipped)}` };
  }

  // ---------- as outras ações ----------
  // loose: abas comuns desta janela que não são do espaço dela.
  async function list({ windowId } = {}) {
    const { spaces, unread } = await readAll();
    const shown = await Promise.all(spaces.map(async (space) => {
      const home = await homeOf(space.id);
      return { ...space, windowId: home?.id ?? null, parked: home?.parked ?? false };
    }));
    const loose = windowId && live.windows[windowId] ? looseIn(await chrome.tabs.query({ windowId })).length : 0;
    return { spaces: shown, unread: unread.length, loose };
  }
  async function own(tabs, id) { for (const tab of tabs) live.tabs[tab.id] = id; await keep(); }
  async function create({ name, color, windowId }) {
    await ordinary(windowId);
    const all = await readAll();
    if (all.spaces.length >= logic.MAX_SPACES) throw problem("spaceLimit", logic.MAX_SPACES);
    const space = logic.sanitizeSpace({ name: String(name || "").trim() || t("spaceNumber", all.spaces.length + 1), color: color || logic.nextColor(all.spaces), window: logic.nothing(), updatedAt: Date.now() });
    await write({ ...all, spaces: [...all.spaces, space] });
    // Em uma janela que já tem espaço, o novo começa vazio e entra no lugar dele.
    if (live.windows[windowId]) {
      try { return { id: space.id, ...await change({ id: space.id, windowId }) }; } catch (error) {
        const now = await readAll();
        await write({ ...now, spaces: now.spaces.filter((item) => item.id !== space.id) });
        throw error;
      }
    }
    const tabs = (await chrome.tabs.query({ windowId })).filter((tab) => !tab.pinned);
    live.windows[windowId] = space.id;
    await own(tabs, space.id);
    await save(space.id);
    return { id: space.id, message: t("spaceCreated", space.name, plural("countTabs", tabs.length)) };
  }
  async function include({ windowId }) {
    const id = live.windows[windowId];
    if (!id) throw problem("spaceGone");
    const tabs = looseIn(await chrome.tabs.query({ windowId }));
    await own(tabs, id);
    await save(id);
    return { message: `${plural("tabsIncluded", tabs.length)}.` };
  }
  async function edit({ id, name, color }) {
    const all = await readAll();
    const space = pick(all.spaces, id);
    if (!String(name || "").trim()) throw problem("nameNeeded");
    await write({ ...all, spaces: all.spaces.map((item) => (item === space ? logic.sanitizeSpace({ ...space, name, color }) : item)) });
    return { message: t("spaceUpdated") };
  }
  async function openWindow({ id }) {
    const { spaces } = await readAll();
    const space = pick(spaces, id);
    const home = await homeOf(id);
    if (home) {
      await chrome.windows.update(home.id, { focused: true, ...(home.parked && { state: "normal" }) });
      delete live.parked[home.id];
      await keep();
      return { message: t("spaceOpened", space.name) };
    }
    const tabs = space.window.tabs.filter((tab) => validUrl(tab.url));
    const created = await chrome.windows.create({ focused: true, ...(tabs.length && { url: tabs.map((tab) => tab.url) }) });
    live.windows[created.id] = id;
    live.left[id] = notOpen(space.window.tabs.filter((tab) => !validUrl(tab.url)), []);
    await own(created.tabs, id);
    const made = created.tabs.map((tab, index) => ({ id: tab.id, group: tabs[index]?.group }));
    await lay(created.id, logic.runsOf(made, ({ group }) => (group === undefined ? null : { key: `guardado ${group}`, look: lookOf(space.window.groups[group]) }))).catch((error) => console.warn("Tab Harbor: um grupo do espaço não foi refeito.", error.message));
    await chrome.tabs.update(made[0].id, { active: true }).catch(() => {});
    const skipped = live.left[id].length;
    return { partial: skipped > 0, message: `${t("spaceOpened", space.name)}${skippedText(skipped)}` };
  }
  // Excluir não fecha nada: as abas ficam soltas, e a janela minimizada volta a aparecer.
  async function remove({ id }) {
    const all = await readAll();
    const home = await homeOf(id);
    if (home) await save(id);
    const { spaces } = home ? await readAll() : all;
    const space = pick(spaces, id);
    const at = spaces.indexOf(space);
    const tabs = Object.keys(live.tabs).filter((tab) => live.tabs[tab] === id).map(Number);
    await write({ spaces: spaces.filter((item) => item !== space), unread: all.unread });
    for (const tab of tabs) delete live.tabs[tab];
    if (home) forgetWindow(home.id);
    delete live.left[id];
    await keep();
    if (home?.parked) await chrome.windows.update(home.id, { state: "normal", focused: false }).catch(() => {});
    return { removed: { space, at, tabs, windowId: home?.id ?? null }, message: t("spaceRemoved", space.name) };
  }
  async function restore({ removed: { space: raw, at, tabs, windowId } }) {
    const all = await readAll();
    const space = logic.sanitizeSpace(raw);
    if (!space || all.spaces.some((item) => item.id === space.id)) return {};
    await write({ ...all, spaces: all.spaces.toSpliced(at, 0, space) });
    const here = windowId !== null && !live.windows[windowId] ? await chrome.tabs.query({ windowId }).catch(() => []) : [];
    if (here.length) {
      live.windows[windowId] = space.id;
      live.left[space.id] = notOpen(space.window.tabs, here);
      await own(here.filter((tab) => tabs.includes(tab.id) && !tab.pinned && !live.tabs[tab.id]), space.id);
    }
    return { message: t("spaceRecovered", space.name) };
  }
  // Importar: entra só guardado, sem abrir nada. Um espaço que já existe aqui não é trocado pelo do arquivo.
  async function add({ spaces: incoming }) {
    const { spaces: valid, ignored } = logic.sanitizeSpaces(incoming);
    if (!valid.length) throw problem("importEmpty");
    const all = await readAll();
    const known = new Set(all.spaces.map((space) => space.id));
    const fresh = valid.filter((space) => !known.has(space.id));
    if (all.spaces.length + fresh.length > logic.MAX_SPACES) throw problem("spaceLimit", logic.MAX_SPACES);
    if (fresh.length) await write({ ...all, spaces: [...all.spaces, ...fresh] });
    const repeated = valid.length - fresh.length;
    return { message: withDetails(plural("spacesAdded", fresh.length), [repeated && plural("alreadyThere", repeated), ignored && plural("invalidIgnored", ignored)]) };
  }
  // As janelas que só guardam abas de um espaço: juntar janelas e fechar repetidas não mexem nelas.
  const parkedWindows = () => run(async () => new Set((await Promise.all(Object.values(live.windows).map(homeOf))).filter((home) => home?.parked).map((home) => home.id)));

  // ---------- reabrir o navegador ----------
  // O registro da sessão se perde. As janelas que voltaram são reconhecidas pelos endereços.
  async function recognize() {
    const taken = new Set(Object.values(live.windows));
    const free = (await readAll()).spaces.filter((space) => !taken.has(space.id) && space.window.tabs.length);
    if (!free.length) return;
    const tabs = (await chrome.tabs.query({ windowType: "normal" })).filter((tab) => !tab.incognito && !tab.pinned && !live.windows[tab.windowId]);
    const windows = [...Map.groupBy(tabs, (tab) => tab.windowId)].map(([id, items]) => ({ id, urls: items.map((tab) => tab.url || tab.pendingUrl) }));
    const found = logic.matchWindows(windows, free.map(({ id, window }) => ({ id, urls: window.tabs.map((tab) => tab.url) })));
    if (!found.length) return;
    for (const [windowId, id] of found) {
      const here = tabs.filter((tab) => tab.windowId === windowId);
      live.windows[windowId] = id;
      live.left[id] = notOpen(free.find((space) => space.id === id).window.tabs, here);
      for (const tab of here) live.tabs[tab.id] = id;
      saveSoon(id);
    }
    await keep();
  }
  let recognizing = null;
  function recognizeSoon() {
    recognizing ??= setTimeout(() => { recognizing = null; run(recognize).catch((error) => console.warn("Tab Harbor: não foi possível reconhecer os espaços.", error.message)); }, RECOGNIZE_WAIT_MS);
  }

  // ---------- acompanhar as abas ----------
  // Cada aviso lê a aba de novo: ele pode chegar depois de uma troca que já a levou para outra janela.
  const follow = (operation) => run(async () => {
    if (Date.now() < live.until) recognizeSoon();
    if (Object.keys(live.windows).length) await operation();
  }).catch((error) => console.warn("Tab Harbor: não foi possível acompanhar as abas dos espaços.", error.message));
  // adopt: a aba é nova na janela e passa a ser do espaço dela. Sem isso, uma aba solta continua solta.
  const place = (tabId, adopt) => follow(async () => {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || tab.incognito) return;
    const old = live.tabs[tabId];
    const here = tab.pinned ? undefined : live.windows[tab.windowId];
    const next = adopt || old ? here : undefined;
    saveSoon(next);
    if (old === next) return;
    saveSoon(old);
    if (next) live.tabs[tabId] = next; else delete live.tabs[tabId];
    await keep();
  });
  function watch() {
    chrome.tabs.onCreated.addListener((tab) => place(tab.id, true));
    chrome.tabs.onAttached.addListener((tabId) => place(tabId, true));
    chrome.tabs.onMoved.addListener((tabId) => place(tabId, false));
    chrome.tabs.onUpdated.addListener((tabId, changed) => {
      if (changed.pinned !== undefined) place(tabId, !changed.pinned);
      else if (changed.url || changed.groupId !== undefined || changed.status === "complete") place(tabId, false);
    });
    chrome.tabs.onReplaced.addListener((added, removed) => follow(async () => {
      if (!live.tabs[removed]) return;
      live.tabs[added] = live.tabs[removed];
      delete live.tabs[removed];
      await keep();
    }));
    // Fechar a janela inteira não regrava: o espaço fica com as abas que tinha.
    chrome.tabs.onRemoved.addListener((tabId, { isWindowClosing }) => follow(async () => {
      const old = live.tabs[tabId];
      if (!old) return;
      delete live.tabs[tabId];
      await keep();
      if (!isWindowClosing) saveSoon(old);
    }));
    chrome.windows.onRemoved.addListener((windowId) => follow(async () => {
      if (!live.windows[windowId]) return;
      forgetWindow(windowId);
      await keep();
    }));
    chrome.tabGroups.onUpdated.addListener(({ windowId }) => follow(async () => saveSoon(live.windows[windowId])));
    // Quem abre a janela minimizada pela barra do sistema passa a usá-la como qualquer outra.
    chrome.windows.onFocusChanged.addListener((windowId) => {
      if (windowId < 0) return;
      follow(async () => {
        if (!live.parked[windowId]) return;
        const window = await chrome.windows.get(windowId).catch(() => null);
        if (!window?.focused || window.state === "minimized") return;
        delete live.parked[windowId];
        await keep();
      });
    });
  }
  watch();
  run(async () => {}).catch((error) => console.warn("Tab Harbor: não foi possível preparar os espaços.", error.message));

  const queued = (operation) => (payload) => run(() => operation(payload));
  root.TabHarborSpacesService = {
    list: queued(list), change: queued(change), create: queued(create), include: queued(include), edit: queued(edit),
    openWindow: queued(openWindow), remove: queued(remove), restore: queued(restore), add: queued(add), parkedWindows, gather: (windowId, tabs) => run(() => gather(windowId, tabs)),
  };
})(globalThis);
