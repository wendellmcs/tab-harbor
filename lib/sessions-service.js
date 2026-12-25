(function (root) {
  // Única porta de escrita das sessões. Roda no service worker, em fila, para não perder gravações.
  const logic = root.TabHarborSessions;
  const { t, own, problem } = root.TabHarborI18n;
  const { plural, withDetails } = root.TabHarborFormat;
  let queue = Promise.resolve();
  function serialize(operation) {
    const next = queue.then(operation, operation);
    queue = next.catch(() => {});
    return next;
  }

  // unread: o que esta versão não sabe ler (gravado por uma mais nova, por exemplo). Volta inteiro em cada gravação.
  async function readAll() {
    const data = await chrome.storage.local.get([logic.STORAGE_KEY, logic.LEGACY_KEY]);
    const stored = data[logic.STORAGE_KEY]?.sessions;
    if (stored) return { sessions: logic.sanitizeSessions(stored).sessions, unread: logic.unreadable(stored, logic.sanitizeSession) };
    // Primeira leitura após a 1.x: converte a lista crua e deixa a chave antiga como está.
    const { sessions, ignored } = logic.sanitizeSessions(data[logic.LEGACY_KEY]);
    await write(sessions);
    // Esta conversão acontece uma vez só, então o aviso também.
    if (ignored) await root.TabHarborNotice.leave(plural("legacyUnread", ignored));
    return { sessions, unread: [] };
  }
  const write = (sessions) => chrome.storage.local.set({ [logic.STORAGE_KEY]: { version: logic.VERSION, sessions } });
  const change = (operation) => serialize(async () => {
    const { sessions, unread } = await readAll();
    const result = await operation(sessions);
    if (result.sessions !== sessions) await write([...result.sessions, ...unread]);
    return result;
  });

  async function capture({ windowId, ids } = {}) {
    const query = windowId ? { windowId } : { windowType: "normal" };
    const [tabs, groups] = await Promise.all([chrome.tabs.query(query), chrome.tabGroups.query({})]);
    return logic.captureWindows(ids ? tabs.filter((tab) => ids.includes(tab.id)) : tabs, groups);
  }
  const droppedText = (count) => count > 0 && plural("pagesLeftOut", count);
  const internalIn = (session) => logic.countTabs(session) - logic.countRestorable(session);
  const internalText = (count) => count > 0 && plural("internalPages", count);

  const list = () => serialize(readAll).then(({ sessions, unread }) => ({ sessions, unread: unread.length }));
  async function save({ name, windowId, ids }) {
    const { windows, dropped } = await capture({ windowId, ids });
    const session = logic.sanitizeSession({ id: logic.newId(), name, kind: "manual", createdAt: Date.now(), windows });
    if (!session || !logic.countRestorable(session)) throw problem("nothingToSave");
    await change((sessions) => ({ sessions: logic.addManual(sessions, session) }));
    const details = [internalText(internalIn(session)), droppedText(dropped)].filter(Boolean);
    return { id: session.id, message: `${[plural("sessionSaved", logic.countRestorable(session)), ...details].join("; ")}.` };
  }
  async function autosave() {
    const { windows } = await capture();
    const session = logic.sanitizeSession({ id: logic.newId(), name: t("autosaveName"), kind: "auto", createdAt: Date.now(), windows });
    if (!session || !logic.countRestorable(session)) return {};
    return change((sessions) => ({ sessions: logic.addAuto(sessions, session) }));
  }
  async function rename({ id, name }) {
    if (!String(name || "").trim()) throw problem("nameNeeded");
    // Dar nome a uma cópia automática a promove: ela deixa de ser descartada.
    await change((sessions) => {
      const session = sessions.find((item) => item.id === id);
      if (!session) throw problem("sessionGone");
      const renamed = logic.sanitizeSession({ ...session, name, kind: "manual" });
      if (session.kind === "manual") return { sessions: sessions.map((item) => (item.id === id ? renamed : item)) };
      return { sessions: logic.addManual(sessions.filter((item) => item.id !== id), renamed) };
    });
    return { message: t("nameUpdated") };
  }
  async function remove({ id }) {
    const { removed } = await change((sessions) => {
      const found = sessions.find((item) => item.id === id);
      if (!found) throw problem("sessionGone");
      return { sessions: sessions.filter((item) => item !== found), removed: found };
    });
    return { removed, message: t("sessionDeleted") };
  }
  // ---------- editar ----------
  // Toda edição devolve como as sessões estavam (before): é o que Desfazer grava de volta.
  async function edit(id, operation) {
    return change((sessions) => {
      const session = sessions.find((item) => item.id === id);
      if (!session) throw problem("sessionGone");
      // As cópias automáticas são trocadas sozinhas: uma edição nelas sumiria sem aviso.
      if (session.kind !== "manual") throw problem("autoNotEditable");
      const { windows, gone = [], ...answer } = operation(session, sessions);
      const next = logic.sanitizeSession({ ...session, windows });
      if (!next) throw problem("sessionWouldBeEmpty");
      // O que não cabe seria cortado sem aviso, e ao juntar a outra sessão já teria saído.
      if (logic.countTabs(next) < logic.countTabs({ windows })) throw problem("sessionTooBig");
      const before = sessions.filter((item) => item.id === id || gone.includes(item.id));
      return { ...answer, session: next, before, sessions: sessions.filter((item) => !gone.includes(item.id)).map((item) => (item.id === id ? next : item)) };
    });
  }
  async function addTabs({ id, windowId, ids }) {
    const { windows, dropped } = await capture({ windowId, ids });
    if (!logic.countRestorable({ windows })) throw problem("nothingToSave");
    const { added, session, before } = await edit(id, (current) => {
      // Uma seleção vinda de várias janelas entra toda na primeira da sessão.
      const joined = windows.reduce((sum, item) => { const step = logic.joinWindows(sum.windows, [item]); return { windows: step.windows, added: sum.added + step.added }; }, { windows: current.windows, added: 0 });
      if (!joined.added) throw dropped > 0 ? own([t("alreadyInSession", current.name), `${droppedText(dropped)}.`].join(" ")) : problem("alreadyInSession", current.name);
      return joined;
    });
    const details = [internalText(internalIn(session) - internalIn(before[0])), droppedText(dropped)].filter(Boolean);
    return { before, message: `${[`${plural("tabsAdded", added)} (${session.name})`, ...details].join("; ")}.` };
  }
  async function removeTab({ id, window, tab, url }) {
    const { before } = await edit(id, (current) => {
      const windows = logic.withoutTab(current.windows, window, tab, url);
      if (!windows) throw problem("sessionChanged");
      return { windows };
    });
    return { before, message: t("tabLeftSession") };
  }
  // A sessão de uma janela só é atualizada com a janela atual; a de várias, com todas.
  async function refresh({ id, windowId }) {
    const [one, every] = await Promise.all([capture({ windowId }), capture()]);
    const { before, session, dropped } = await edit(id, (current) => {
      const now = current.windows.length > 1 ? every : one;
      // Só páginas internas não substituem o que a sessão tem: ela ficaria sem nada para reabrir.
      if (!logic.countRestorable(now)) throw problem("nothingToSave");
      return now;
    });
    return { before, message: `${[plural("sessionRefreshed", logic.countTabs(session)), internalText(internalIn(session)), droppedText(dropped)].filter(Boolean).join("; ")}.` };
  }
  async function merge({ id, from }) {
    const { before, session } = await edit(id, (current, sessions) => {
      const other = sessions.find((item) => item.id === from);
      if (!other || other === current) throw problem("sessionGone");
      return { windows: logic.joinWindows(current.windows, other.windows).windows, gone: [from] };
    });
    return { before, message: t("sessionsMerged", session.name, plural("countTabs", logic.countTabs(session))) };
  }
  async function revert({ sessions: old }) {
    const { sessions: valid } = logic.sanitizeSessions(old);
    if (!valid.length) throw problem("sessionGone");
    const known = new Set(valid.map((item) => item.id));
    await change((sessions) => ({ sessions: [...sessions.filter((item) => !known.has(item.id)), ...valid].sort((a, b) => b.createdAt - a.createdAt) }));
    return { message: t("sessionRecovered") };
  }

  // Importar e desfazer exclusão: ids repetidos são a mesma sessão e não entram de novo.
  async function add({ sessions: incoming }) {
    const { sessions: valid, ignored, dropped } = logic.sanitizeSessions(incoming);
    if (!valid.length) throw problem("importEmpty");
    const { added, repeated, older } = await change((sessions) => {
      const known = new Set(sessions.map((item) => item.id));
      const fresh = valid.filter((item) => !known.has(item.id));
      const next = fresh.reduce((all, item) => (item.kind === "manual" ? logic.addManual(all, item) : [item, ...all]), sessions);
      if (!fresh.length) return { sessions, added: 0, repeated: valid.length, older: 0 };
      const kept = logic.newestAuto([...next].sort((a, b) => b.createdAt - a.createdAt));
      return { sessions: kept, added: fresh.filter((item) => kept.includes(item)).length, repeated: valid.length - fresh.length, older: next.length - kept.length };
    });
    const details = [repeated && plural("alreadyThere", repeated), older && plural("autoLeftOut", older), ignored && plural("invalidIgnored", ignored), droppedText(dropped)];
    return { added, message: withDetails(plural("sessionsAdded", added), details) };
  }

  // Um id que não existe mais faria o navegador recusar o grupo inteiro: entram só as abas ainda abertas.
  async function regroup(ids, windowId, group) {
    const open = new Set((await chrome.tabs.query({ windowId })).map((tab) => tab.id));
    const tabIds = ids.filter((id) => open.has(id));
    if (!tabIds.length) return true;
    try {
      await chrome.tabGroups.update(await chrome.tabs.group({ tabIds, createProperties: { windowId } }), group);
      return true;
    } catch { return false; }
  }
  async function open({ id, windowId }) {
    const session = (await serialize(readAll)).sessions.find((item) => item.id === id);
    if (!session) throw problem("sessionGone");
    const total = logic.countRestorable(session);
    if (!total) throw problem("sessionNothingToOpen");
    // Uma aba que falha (ou que a pessoa fecha no meio) não pode impedir as outras de abrir.
    let opened = 0;
    let ungrouped = 0;
    let front;
    for (const item of session.windows) {
      const tabs = item.tabs.filter((tab) => logic.validUrl(tab.url));
      if (!tabs.length) continue;
      const made = [];
      let destination = windowId;
      if (windowId) {
        for (const tab of tabs) {
          const created = await chrome.tabs.create({ windowId, url: tab.url, active: false }).catch(() => null);
          if (created) made.push({ id: created.id, tab });
        }
      } else {
        const created = await chrome.windows.create({ url: tabs.map((tab) => tab.url), focused: false }).catch(() => null);
        if (!created) continue;
        destination = created.id;
        front = created.id;
        // As abas vêm da própria criação: consultar depois trocaria os pares se a pessoa já tivesse fechado uma.
        made.push(...created.tabs.slice(0, tabs.length).map(({ id: tabId }, index) => ({ id: tabId, tab: tabs[index] })));
      }
      opened += made.length;
      for (const { id: tabId, tab } of made) if (tab.pinned) await chrome.tabs.update(tabId, { pinned: true }).catch(() => {});
      for (const [index, group] of item.groups.entries()) {
        const tabIds = made.filter(({ tab }) => tab.group === index && !tab.pinned).map(({ id: tabId }) => tabId);
        if (!tabIds.length) continue;
        if (!await regroup(tabIds, destination, group)) ungrouped += 1;
      }
    }
    if (!opened) throw problem("sessionNotOpened");
    const failed = total - opened;
    const details = [failed > 0 && plural("notOpened", failed), ungrouped && plural("groupsNotRestored", ungrouped)].filter(Boolean);
    const partial = failed > 0 || ungrouped > 0;
    // Trazer a janela para a frente fecha o popup: só quando não há aviso para ler. As páginas internas,
    // que nunca reabrem, a lista mostra antes do clique.
    if (front && !partial) await chrome.windows.update(front, { focused: true }).catch(() => {});
    return { partial, message: `${[plural("tabsOpened", opened), ...details].join("; ")}.` };
  }

  root.TabHarborSessionsService = { list, save, autosave, rename, remove, add, open, addTabs, removeTab, refresh, merge, revert };
})(globalThis);
