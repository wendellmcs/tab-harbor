(function (root) {
  // Operações sobre abas. Rodam no service worker: o popup pode fechar no meio sem interromper nada.
  const CLOSED_KEY = "tabHarborLastClosed";
  const { t, problem } = root.TabHarborI18n;
  const { plural } = root.TabHarborFormat;

  // Uma aba que o navegador recusa não derruba o lote, mas também não some do aviso.
  async function each(tabs, action) {
    const results = await Promise.allSettled(tabs.map((tab) => action(tab.id)));
    const failed = results.filter((item) => item.status === "rejected");
    if (tabs.length && failed.length === tabs.length) throw failed[0].reason;
    return { done: tabs.length - failed.length, note: unchanged(failed.length) };
  }
  const unchanged = (count) => (count ? `; ${plural("unchanged", count)}` : "");
  // Mover para outra janela solta as fixadas. A aba já mudou de lugar: não conseguir fixar é um aviso, não um erro.
  async function repin(tabs) {
    const results = await Promise.allSettled(tabs.filter((tab) => tab.pinned).map((tab) => chrome.tabs.update(tab.id, { pinned: true })));
    const lost = results.filter((item) => item.status === "rejected").length;
    return lost ? `; ${plural("unpinned", lost)}` : "";
  }
  async function existing(ids) {
    const wanted = new Set(ids);
    const tabs = (await chrome.tabs.query({})).filter((tab) => wanted.has(tab.id));
    if (!tabs.length) throw problem("tabsGone");
    return tabs;
  }

  // O navegador só responde depois que a aba fecha. Se a página pede confirmação e a pessoa decide ficar, a resposta
  // nunca chega: passado o prazo, quem chamou confere o que continua aberto. Devolve as que o navegador recusou, com o erro.
  // late recebe a aba que fechou depois do prazo, uma vez só: todos os pedidos antigos respondem juntos, e vale o último.
  // atalho: vale por um minuto, e enquanto o serviço de fundo estiver de pé. limite: depois disso a página fica só nas
  // fechadas há pouco do navegador, porque a resposta de um pedido antigo também chega quando a pessoa ficou e fechou a aba
  // mais tarde. trocar quando: o navegador disser qual foi.
  const CLOSE_WAIT_MS = 1500;
  const LATE_MS = 60000;
  const asked = new Map();
  const forget = (ids, late) => { for (const id of ids) if (asked.get(id) === late) asked.delete(id); };
  async function shut(ids, late) {
    let waiting = true;
    const refused = new Map();
    for (const id of ids) asked.set(id, late);
    const closing = ids.map((id) => chrome.tabs.remove(id).then(() => {
      const tell = asked.get(id);
      asked.delete(id);
      if (!waiting) tell?.(id);
    }, (error) => { refused.set(id, error); forget([id], late); }));
    await Promise.race([Promise.all(closing), new Promise((resolve) => setTimeout(resolve, CLOSE_WAIT_MS))]);
    waiting = false;
    setTimeout(forget, LATE_MS, ids, late);
    return refused;
  }
  // O pedido de fechar que gravou a lista de desfazer por último.
  let lastBatch = null;
  async function close({ ids }) {
    const closing = await existing(ids);
    const all = await chrome.tabs.query({});
    // Fechar a última aba encerraria o navegador.
    if (closing.length === all.length) await chrome.tabs.create({ windowId: closing[0].windowId });
    const groups = new Map((await chrome.tabGroups.query({})).map(({ id, title, color }) => [id, { title, color }]));
    const saved = new Map(closing.map(({ id, url, pendingUrl, windowId, index, pinned, groupId }) => [id, { url: url || pendingUrl, windowId, index, pinned, groupId, group: groups.get(groupId) }]));
    const noted = new Set();
    // A primeira que fecha neste pedido começa uma lista nova; as seguintes entram nela,
    // a não ser que outro pedido tenha trocado a lista no meio: aí a que saiu tarde começa outra.
    const keep = (gone) => exclusive(async () => {
      const fresh = gone.filter((id) => !noted.has(id));
      if (!fresh.length) return;
      await chrome.storage.session.set({ [CLOSED_KEY]: [...(lastBatch === noted ? await readClosed() : []), ...fresh.map((id) => saved.get(id))] });
      lastBatch = noted;
      fresh.forEach((id) => noted.add(id));
    });
    // Quem demora a responder e escolhe sair também entra no desfazer.
    const refused = await shut([...saved.keys()], (id) => { keep([id]).catch((error) => console.warn("Tab Harbor: uma aba fechada ficou fora do desfazer.", error.message)); });
    const left = new Set((await chrome.tabs.query({})).map((tab) => tab.id));
    await keep([...saved.keys()].filter((id) => !left.has(id)));
    if (!noted.size) throw refused.size === closing.length ? [...refused.values()][0] : problem("tabNeedsConfirm");
    return { undo: true, message: `${plural("tabsClosed", noted.size)}${unchanged(closing.length - noted.size)}.` };
  }

  // A lista do que foi fechado muda uma operação por vez: fechar e desfazer podem se cruzar.
  function inOrder() {
    let last = Promise.resolve();
    return (operation) => (last = last.then(operation, operation));
  }
  const exclusive = inOrder();
  const readClosed = async () => (await chrome.storage.session.get(CLOSED_KEY))[CLOSED_KEY] || [];
  // Sai da lista antes de reabrir: dois cliques seguidos não abrem tudo em dobro.
  const takeClosed = () => exclusive(async () => {
    const closed = await readClosed();
    await chrome.storage.session.remove(CLOSED_KEY);
    return closed;
  });
  // O que falhou volta para o fim da lista, sem apagar o que foi fechado nesse meio-tempo.
  const giveBack = (tabs) => exclusive(async () => chrome.storage.session.set({ [CLOSED_KEY]: [...await readClosed(), ...tabs] }));

  // O navegador nem sempre devolve a aba ao grupo, e o grupo some quando a última aba dele fecha.
  // made: os grupos refeitos, pelo número antigo, para que as outras abas dele não criem mais um.
  async function regroup(id, { groupId, group }, made = new Map()) {
    if (!(groupId >= 0)) return;
    const { groupId: now, windowId } = await chrome.tabs.get(id);
    if (now >= 0) { made.set(groupId, now); return; }
    const joined = await chrome.tabs.group({ groupId: made.get(groupId) ?? groupId, tabIds: id }).catch(() => null);
    if (joined !== null) return;
    const created = await chrome.tabs.group({ tabIds: id, createProperties: { windowId } });
    made.set(groupId, created);
    if (group) await chrome.tabGroups.update(created, group);
  }

  // Prefere a restauração nativa, que devolve histórico e posição; ela só alcança as 25 últimas.
  const undoing = inOrder();
  const undo = () => undoing(reopen);
  async function reopen() {
    // As consultas vêm antes: se uma falhar, a lista continua guardada.
    const [entries, openWindows, [active]] = await Promise.all([
      chrome.sessions.getRecentlyClosed({ maxResults: chrome.sessions.MAX_SESSION_RESULTS }),
      chrome.windows.getAll(),
      chrome.tabs.query({ active: true, lastFocusedWindow: true }),
    ]);
    const recent = entries.flatMap((entry) => (entry.tab ? [entry.tab] : entry.window?.tabs || []));
    const windows = new Set(openWindows.map((item) => item.id));
    const closed = await takeClosed();
    if (!closed.length) {
      const restored = await chrome.sessions.restore().catch(() => null);
      if (!restored) throw problem("nothingToReopen");
      return { message: t("lastReopened") };
    }
    let done = 0;
    const failed = [];
    const made = new Map();
    const without = [];
    // Da última fechada para a primeira: é a ordem em que os lugares guardados pelo navegador valem.
    for (const tab of [...closed].reverse()) {
      const position = recent.findIndex((item) => item.sessionId && item.url === tab.url);
      const [match] = position >= 0 ? recent.splice(position, 1) : [];
      const restored = match && await chrome.sessions.restore(match.sessionId).catch(() => null);
      if (!restored) { without.push(tab); continue; }
      done += 1;
      if (restored.tab) await regroup(restored.tab.id, tab, made).catch(() => {});
    }
    for (const tab of without.sort((a, b) => a.windowId - b.windowId || a.index - b.index)) {
      const place = windows.has(tab.windowId) ? { windowId: tab.windowId, index: tab.index } : {};
      const created = await chrome.tabs.create({ url: tab.url, pinned: tab.pinned, active: false, ...place }).catch(() => null);
      if (!created) { failed.push(tab); continue; }
      done += 1;
      await regroup(created.id, tab, made).catch(() => {});
    }
    if (active) await chrome.tabs.update(active.id, { active: true }).catch(() => {});
    // Só uma nova chance: um endereço que o navegador nunca abre não pode prender o botão para sempre.
    const again = failed.filter((tab) => !tab.retried).map((tab) => ({ ...tab, retried: true }));
    if (again.length) await giveBack(again);
    if (!done) throw problem("reopenFailed");
    return { message: `${plural("tabsReopened", done)}${failed.length ? `; ${plural("notOpened", failed.length)}` : ""}.` };
  }

  async function pin({ ids, value }) {
    const { done, note } = await each(await existing(ids), (id) => chrome.tabs.update(id, { pinned: value }));
    return { message: `${plural(value ? "tabsPinned" : "tabsUnpinned", done)}${note}.` };
  }
  async function mute({ ids, value }) {
    const { note } = await each(await existing(ids), (id) => chrome.tabs.update(id, { muted: value }));
    return { message: `${t(value ? "soundOff" : "soundOn")}${note}.` };
  }
  async function duplicate({ id }) {
    await chrome.tabs.duplicate(id);
    return { message: t("tabDuplicated") };
  }
  async function suspend({ ids }) {
    const all = await existing(ids);
    const tabs = all.filter((tab) => !tab.active && !tab.discarded && !tab.audible);
    if (!tabs.length) throw problem("nothingToSuspend");
    // Sem devolver a aba, o navegador está dizendo que não a suspendeu.
    const { done } = await each(tabs, async (id) => { if (!await chrome.tabs.discard(id)) throw problem("notSuspended"); });
    return { message: `${plural("tabsSuspended", done)}${unchanged(all.length - done)}.` };
  }

  // Grupo só existe dentro de uma janela: a seleção vai para a janela da primeira aba.
  async function group({ ids, title = "" }) {
    const tabs = await existing(ids);
    const groupId = await chrome.tabs.group({ tabIds: tabs.map((tab) => tab.id), createProperties: { windowId: tabs[0].windowId } });
    if (title) await chrome.tabGroups.update(groupId, { title });
    return { message: plural("groupCreated", tabs.length) };
  }
  async function ungroup({ ids }) {
    await chrome.tabs.ungroup((await existing(ids)).map((tab) => tab.id));
    return { message: t("ungrouped") };
  }
  async function groupBySite({ windowId }) {
    const tabs = (await chrome.tabs.query({ windowId })).filter((tab) => !tab.pinned && tab.groupId === -1);
    const groups = await chrome.tabGroups.query({ windowId });
    let count = 0;
    for (const [site, items] of root.TabHarborTabs.groupByDomain(tabs)) {
      if (site === "Outros") continue;
      const current = groups.find((item) => item.title === site);
      if (!current && items.length < 2) continue;
      const tabIds = items.map((tab) => tab.id);
      const groupId = await chrome.tabs.group(current ? { groupId: current.id, tabIds } : { tabIds, createProperties: { windowId } });
      if (!current) await chrome.tabGroups.update(groupId, { title: site, color: colorFor(site) });
      count += 1;
    }
    if (!count) throw problem("nothingToGroup");
    return { message: plural("tabsGrouped", count) };
  }
  function colorFor(site) {
    const colors = ["blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"];
    return colors[[...site].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)) % 997, 7) % colors.length];
  }

  // Ordena mantendo cada grupo inteiro: o grupo entra na posição da sua primeira aba na nova ordem.
  async function sort({ windowId, by }) {
    const tabs = await chrome.tabs.query({ windowId });
    const groups = await chrome.tabGroups.query({ windowId });
    const byId = new Map(tabs.map((tab) => [tab.id, tab]));
    const sorted = root.TabHarborTabs.sortedIds(tabs, by);
    const order = [];
    const placed = new Set();
    for (const id of sorted) {
      const { groupId } = byId.get(id);
      if (groupId < 0) { order.push(id); continue; }
      if (placed.has(groupId)) continue;
      placed.add(groupId);
      order.push(...sorted.filter((other) => byId.get(other).groupId === groupId));
    }
    if (order.length < 2) return { message: t("nothingToSort") };
    await chrome.tabs.move(order, { index: tabs.length - order.length });
    for (const item of groups) {
      const tabIds = order.filter((id) => byId.get(id).groupId === item.id);
      const now = await chrome.tabs.query({ windowId });
      if (tabIds.every((id) => now.find((tab) => tab.id === id)?.groupId === item.id)) continue;
      const alive = now.some((tab) => tab.groupId === item.id);
      const groupId = await chrome.tabs.group(alive ? { groupId: item.id, tabIds } : { tabIds, createProperties: { windowId } });
      await chrome.tabGroups.update(groupId, { title: item.title, color: item.color, collapsed: item.collapsed });
    }
    return { message: t("tabsSorted") };
  }

  async function toWindow({ ids }) {
    const tabs = await existing(ids);
    const [first, ...rest] = tabs;
    const created = await chrome.windows.create({ tabId: first.id, focused: true });
    if (rest.length) await chrome.tabs.move(rest.map((tab) => tab.id), { windowId: created.id, index: -1 });
    const note = await repin(tabs);
    return { message: `${plural("tabsMoved", tabs.length)}${note}.` };
  }
  async function merge({ windowId }) {
    // O navegador não mistura abas anônimas com as comuns.
    const { incognito } = await chrome.windows.get(windowId);
    const parked = await root.TabHarborSpacesService.parkedWindows();
    const tabs = (await chrome.tabs.query({ windowType: "normal" })).filter((tab) => tab.windowId !== windowId && tab.incognito === incognito && !parked.has(tab.windowId));
    if (!tabs.length) throw problem("nothingToMerge");
    await root.TabHarborSpacesService.gather(windowId, tabs);
    const note = await repin(tabs);
    return { message: `${plural("tabsMerged", tabs.length)}${note}.` };
  }
  // Muda abas de lugar, dentro da janela ou vindo de outra. O navegador às vezes põe ou tira uma aba de um grupo
  // por conta própria ao mover: por isso acerta, confere e tenta de novo antes de desistir.
  async function place({ ids, windowId, before = null, groupId = -1 }) {
    const tabs = (await existing(ids)).sort((a, b) => a.windowId - b.windowId || a.index - b.index);
    const away = tabs.filter((tab) => tab.windowId !== windowId);
    if (away.length) await chrome.tabs.move(away.map((tab) => tab.id), { windowId, index: -1 });
    const note = await repin(away);
    const moving = new Set(ids);
    const plan = root.TabHarborTabs.planMove(await chrome.tabs.query({ windowId }), ids, { before, groupId });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const now = await chrome.tabs.query({ windowId });
      const alive = new Set(now.map((tab) => tab.id));
      const order = plan.order.filter((id) => alive.has(id));
      const known = new Set(order);
      const current = now.map((tab) => tab.id).filter((id) => known.has(id));
      const strays = now.filter((tab) => moving.has(tab.id) && !tab.pinned && tab.groupId !== plan.groupId).map((tab) => tab.id);
      if (!strays.length && order.every((id, index) => id === current[index])) {
        const at = now.findIndex((tab) => moving.has(tab.id));
        return { position: at + 1, total: now.length, groupId: now[at]?.groupId ?? -1, ...(note && { message: `${plural("tabsMoved", away.length)}${note}.` }) };
      }
      if (strays.length && plan.groupId >= 0) await chrome.tabs.group({ groupId: plan.groupId, tabIds: strays });
      else if (strays.length) await chrome.tabs.ungroup(strays);
      const line = (await chrome.tabs.query({ windowId })).map((tab) => tab.id);
      for (const id of order.filter((item) => moving.has(item))) {
        const from = line.indexOf(id);
        if (from < 0) continue;
        line.splice(from, 1);
        const above = order[order.indexOf(id) - 1];
        const to = above === undefined ? 0 : line.indexOf(above) + 1;
        line.splice(to, 0, id);
        if (to !== from) await chrome.tabs.move(id, { index: to });
      }
    }
    throw problem("moveRefused");
  }
  async function editGroup({ groupId, title, color }) {
    await chrome.tabGroups.update(groupId, { title, color });
    return { message: t("groupUpdated") };
  }
  async function collapse({ groupId, value }) {
    await chrome.tabGroups.update(groupId, { collapsed: value });
    return {};
  }
  // Reabre uma das fechadas há pouco. O "desfazer" guardado não pode abri-la de novo depois.
  async function restore({ sessionId }) {
    const restored = await chrome.sessions.restore(sessionId).catch(() => null);
    if (!restored) throw problem("closedGone");
    const urls = (restored.tab ? [restored.tab] : restored.window.tabs).map((tab) => tab.url || tab.pendingUrl);
    await exclusive(async () => {
      const closed = await readClosed();
      const made = new Map();
      for (const url of urls) {
        const at = closed.findIndex((tab) => tab.url === url);
        if (at < 0) continue;
        const [tab] = closed.splice(at, 1);
        if (restored.tab) await regroup(restored.tab.id, tab, made).catch(() => {});
      }
      // As que ainda não voltaram passam a apontar para o grupo refeito.
      await chrome.storage.session.set({ [CLOSED_KEY]: closed.map((tab) => ({ ...tab, groupId: made.get(tab.groupId) ?? tab.groupId })) });
    });
    return { message: `${plural("tabsReopened", urls.length)}.` };
  }
  async function closeDuplicates({ windowId } = {}) {
    const parked = windowId ? new Set() : await root.TabHarborSpacesService.parkedWindows();
    const tabs = (await chrome.tabs.query(windowId ? { windowId } : { windowType: "normal" })).filter((tab) => !parked.has(tab.windowId));
    const ids = root.TabHarborTabs.duplicateTabs(tabs).map((tab) => tab.id);
    if (!ids.length) throw problem("noDuplicates");
    return close({ ids });
  }

  root.TabHarborTabsService = { close, shut, undo, pin, mute, duplicate, suspend, group, ungroup, groupBySite, sort, toWindow, merge, closeDuplicates, place, editGroup, collapse, restore };
})(globalThis);
