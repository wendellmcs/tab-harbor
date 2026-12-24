(function (root) {
  // Operações sobre abas. Rodam no service worker: o popup pode fechar no meio sem interromper nada.
  const CLOSED_KEY = "tabHarborLastClosed";
  const plural = root.TabHarborFormat.plural;

  // Uma aba que o navegador recusa não derruba o lote, mas também não some do aviso.
  async function each(tabs, action) {
    const results = await Promise.allSettled(tabs.map((tab) => action(tab.id)));
    const failed = results.filter((item) => item.status === "rejected");
    if (tabs.length && failed.length === tabs.length) throw failed[0].reason;
    return { done: tabs.length - failed.length, note: unchanged(failed.length) };
  }
  const unchanged = (count) => (count ? `; ${plural(count, "ficou como estava", "ficaram como estavam")}` : "");
  // Mover para outra janela solta as fixadas. A aba já mudou de lugar: não conseguir fixar é um aviso, não um erro.
  async function repin(tabs) {
    const results = await Promise.allSettled(tabs.filter((tab) => tab.pinned).map((tab) => chrome.tabs.update(tab.id, { pinned: true })));
    const lost = results.filter((item) => item.status === "rejected").length;
    return lost ? `; ${plural(lost, "deixou de ser fixada", "deixaram de ser fixadas")}` : "";
  }
  async function existing(ids) {
    const wanted = new Set(ids);
    const tabs = (await chrome.tabs.query({})).filter((tab) => wanted.has(tab.id));
    if (!tabs.length) throw new Error("Essas abas já foram fechadas.");
    return tabs;
  }

  async function close({ ids }) {
    const closing = await existing(ids);
    const all = await chrome.tabs.query({});
    // Fechar a última aba encerraria o navegador.
    if (closing.length === all.length) await chrome.tabs.create({ windowId: closing[0].windowId });
    await each(closing, (id) => chrome.tabs.remove(id));
    const left = new Set((await chrome.tabs.query({})).map((tab) => tab.id));
    const closed = closing.filter((tab) => !left.has(tab.id)).map(({ url, pendingUrl, windowId, index, pinned, groupId }) => ({ url: url || pendingUrl, windowId, index, pinned, groupId }));
    if (!closed.length) throw new Error("A página pediu confirmação antes de fechar. Responda na própria aba.");
    await exclusive(() => chrome.storage.session.set({ [CLOSED_KEY]: closed }));
    return { undo: true, message: `${plural(closed.length, "aba fechada", "abas fechadas")}${unchanged(closing.length - closed.length)}.` };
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

  // Prefere a restauração nativa, que devolve histórico, posição e grupo; ela só alcança as 25 últimas.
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
      if (!restored) throw new Error("Não há aba fechada para reabrir.");
      return { message: "Última aba reaberta." };
    }
    let done = 0;
    const failed = [];
    for (const tab of [...closed].sort((a, b) => a.windowId - b.windowId || a.index - b.index)) {
      const position = recent.findIndex((item) => item.sessionId && item.url === tab.url);
      const [match] = position >= 0 ? recent.splice(position, 1) : [];
      const restored = match && await chrome.sessions.restore(match.sessionId).catch(() => null);
      if (restored) { done += 1; continue; }
      const place = windows.has(tab.windowId) ? { windowId: tab.windowId, index: tab.index } : {};
      const created = await chrome.tabs.create({ url: tab.url, pinned: tab.pinned, active: false, ...place }).catch(() => null);
      if (!created) { failed.push(tab); continue; }
      done += 1;
      if (tab.groupId >= 0) await chrome.tabs.group({ groupId: tab.groupId, tabIds: created.id }).catch(() => {});
    }
    if (active) await chrome.tabs.update(active.id, { active: true }).catch(() => {});
    // Só uma nova chance: um endereço que o navegador nunca abre não pode prender o botão para sempre.
    const again = failed.filter((tab) => !tab.retried).map((tab) => ({ ...tab, retried: true }));
    if (again.length) await giveBack(again);
    if (!done) throw new Error("O navegador não reabriu essas abas. Procure no histórico.");
    return { message: `${plural(done, "aba reaberta", "abas reabertas")}${failed.length ? `; ${plural(failed.length, "não abriu", "não abriram")}` : ""}.` };
  }

  async function pin({ ids, value }) {
    const { done, note } = await each(await existing(ids), (id) => chrome.tabs.update(id, { pinned: value }));
    return { message: `${value ? plural(done, "aba fixada", "abas fixadas") : plural(done, "aba solta", "abas soltas")}${note}.` };
  }
  async function mute({ ids, value }) {
    const { note } = await each(await existing(ids), (id) => chrome.tabs.update(id, { muted: value }));
    return { message: `${value ? "Som desligado" : "Som ligado"}${note}.` };
  }
  async function duplicate({ id }) {
    await chrome.tabs.duplicate(id);
    return { message: "Aba duplicada." };
  }
  async function suspend({ ids }) {
    const all = await existing(ids);
    const tabs = all.filter((tab) => !tab.active && !tab.discarded && !tab.audible);
    if (!tabs.length) throw new Error("Nada para suspender: abas ativas, com som ou já suspensas ficam de fora.");
    // Sem devolver a aba, o navegador está dizendo que não a suspendeu.
    const { done } = await each(tabs, async (id) => { if (!await chrome.tabs.discard(id)) throw new Error("O navegador não suspendeu esta aba."); });
    return { message: `${plural(done, "aba suspensa", "abas suspensas")} para liberar memória${unchanged(all.length - done)}.` };
  }

  // Grupo só existe dentro de uma janela: a seleção vai para a janela da primeira aba.
  async function group({ ids, title = "" }) {
    const tabs = await existing(ids);
    const groupId = await chrome.tabs.group({ tabIds: tabs.map((tab) => tab.id), createProperties: { windowId: tabs[0].windowId } });
    if (title) await chrome.tabGroups.update(groupId, { title });
    return { message: `Grupo criado com ${plural(tabs.length, "aba", "abas")}.` };
  }
  async function ungroup({ ids }) {
    await chrome.tabs.ungroup((await existing(ids)).map((tab) => tab.id));
    return { message: "Abas fora do grupo." };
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
    if (!count) throw new Error("Nenhum site tem duas ou mais abas soltas nesta janela.");
    return { message: `Abas organizadas em ${plural(count, "grupo", "grupos")}.` };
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
    if (order.length < 2) return { message: "Nada para ordenar." };
    await chrome.tabs.move(order, { index: tabs.length - order.length });
    for (const item of groups) {
      const tabIds = order.filter((id) => byId.get(id).groupId === item.id);
      const now = await chrome.tabs.query({ windowId });
      if (tabIds.every((id) => now.find((tab) => tab.id === id)?.groupId === item.id)) continue;
      const alive = now.some((tab) => tab.groupId === item.id);
      const groupId = await chrome.tabs.group(alive ? { groupId: item.id, tabIds } : { tabIds, createProperties: { windowId } });
      await chrome.tabGroups.update(groupId, { title: item.title, color: item.color, collapsed: item.collapsed });
    }
    return { message: "Abas ordenadas." };
  }

  async function toWindow({ ids }) {
    const tabs = await existing(ids);
    const [first, ...rest] = tabs;
    const created = await chrome.windows.create({ tabId: first.id, focused: true });
    if (rest.length) await chrome.tabs.move(rest.map((tab) => tab.id), { windowId: created.id, index: -1 });
    const note = await repin(tabs);
    return { message: `${plural(tabs.length, "aba movida", "abas movidas")} para outra janela${note}.` };
  }
  async function merge({ windowId }) {
    // O navegador não mistura abas anônimas com as comuns.
    const { incognito } = await chrome.windows.get(windowId);
    const tabs = (await chrome.tabs.query({ windowType: "normal" })).filter((tab) => tab.windowId !== windowId && tab.incognito === incognito);
    if (!tabs.length) throw new Error("Não há outra janela para reunir nesta.");
    // Grupos atravessam a janela inteiros; depois vão as abas soltas.
    for (const id of new Set(tabs.map((tab) => tab.groupId).filter((id) => id >= 0))) await chrome.tabGroups.move(id, { windowId, index: -1 });
    const loose = tabs.filter((tab) => tab.groupId < 0);
    if (loose.length) await chrome.tabs.move(loose.map((tab) => tab.id), { windowId, index: -1 });
    const note = await repin(loose);
    return { message: `${plural(tabs.length, "aba reunida", "abas reunidas")} nesta janela${note}.` };
  }
  async function closeDuplicates({ windowId } = {}) {
    const tabs = await chrome.tabs.query(windowId ? { windowId } : { windowType: "normal" });
    const ids = root.TabHarborTabs.duplicateTabs(tabs).map((tab) => tab.id);
    if (!ids.length) throw new Error("Nenhuma aba duplicada.");
    return close({ ids });
  }

  root.TabHarborTabsService = { close, undo, pin, mute, duplicate, suspend, group, ungroup, groupBySite, sort, toWindow, merge, closeDuplicates };
})(globalThis);
