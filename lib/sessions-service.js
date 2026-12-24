(function (root) {
  // Única porta de escrita das sessões. Roda no service worker, em fila, para não perder gravações.
  const logic = root.TabHarborSessions;
  const plural = root.TabHarborFormat.plural;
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
    if (stored) return { sessions: logic.sanitizeSessions(stored).sessions, unread: Array.isArray(stored) ? stored.filter((item) => !logic.sanitizeSession(item)) : [] };
    // Primeira leitura após a 1.x: converte a lista crua e deixa a chave antiga como está.
    const { sessions } = logic.sanitizeSessions(data[logic.LEGACY_KEY]);
    await write(sessions);
    return { sessions, unread: [] };
  }
  const write = (sessions) => chrome.storage.local.set({ [logic.STORAGE_KEY]: { version: logic.VERSION, sessions } });
  const change = (operation) => serialize(async () => {
    const { sessions, unread } = await readAll();
    const result = await operation(sessions);
    if (result.sessions !== sessions) await write([...result.sessions, ...unread]);
    return result;
  });

  async function capture(windowId) {
    const query = windowId ? { windowId } : { windowType: "normal" };
    const [tabs, groups] = await Promise.all([chrome.tabs.query(query), chrome.tabGroups.query({})]);
    return logic.captureWindows(tabs, groups);
  }
  const droppedText = (count) => count > 0 && plural(count, "página ficou de fora por ter endereço longo demais ou passar do limite", "páginas ficaram de fora por ter endereço longo demais ou passar do limite");

  const list = () => serialize(readAll).then(({ sessions, unread }) => ({ sessions, unread: unread.length }));
  async function save({ name, windowId }) {
    const { windows, dropped } = await capture(windowId);
    const session = logic.sanitizeSession({ id: logic.newId(), name, kind: "manual", createdAt: Date.now(), windows });
    if (!session || !logic.countRestorable(session)) throw new Error("Não há páginas da web abertas para salvar.");
    await change((sessions) => ({ sessions: logic.addManual(sessions, session) }));
    const skipped = logic.countTabs(session) - logic.countRestorable(session);
    const details = [skipped && plural(skipped, "página interna não reabre", "páginas internas não reabrem"), droppedText(dropped)].filter(Boolean);
    return { id: session.id, message: `${[`Sessão salva com ${plural(logic.countRestorable(session), "aba", "abas")}`, ...details].join("; ")}.` };
  }
  async function autosave() {
    const { windows } = await capture();
    const session = logic.sanitizeSession({ id: logic.newId(), name: "Cópia automática", kind: "auto", createdAt: Date.now(), windows });
    if (!session || !logic.countRestorable(session)) return {};
    return change((sessions) => ({ sessions: logic.addAuto(sessions, session) }));
  }
  async function rename({ id, name }) {
    if (!String(name || "").trim()) throw new Error("Escreva um nome para a sessão.");
    // Dar nome a uma cópia automática a promove: ela deixa de ser descartada.
    await change((sessions) => {
      const session = sessions.find((item) => item.id === id);
      if (!session) throw new Error("Esta sessão não existe mais.");
      const renamed = logic.sanitizeSession({ ...session, name, kind: "manual" });
      if (session.kind === "manual") return { sessions: sessions.map((item) => (item.id === id ? renamed : item)) };
      return { sessions: logic.addManual(sessions.filter((item) => item.id !== id), renamed) };
    });
    return { message: "Nome atualizado." };
  }
  async function remove({ id }) {
    const { removed } = await change((sessions) => {
      const found = sessions.find((item) => item.id === id);
      if (!found) throw new Error("Esta sessão não existe mais.");
      return { sessions: sessions.filter((item) => item !== found), removed: found };
    });
    return { removed, message: "Sessão excluída." };
  }
  // Importar e desfazer exclusão: ids repetidos são a mesma sessão e não entram de novo.
  async function add({ sessions: incoming }) {
    const { sessions: valid, ignored, dropped } = logic.sanitizeSessions(incoming);
    if (!valid.length) throw new Error("O arquivo não tem nenhuma sessão que possa ser lida.");
    const { added } = await change((sessions) => {
      const known = new Set(sessions.map((item) => item.id));
      const fresh = valid.filter((item) => !known.has(item.id));
      const next = fresh.reduce((all, item) => (item.kind === "manual" ? logic.addManual(all, item) : [item, ...all]), sessions);
      return { sessions: fresh.length ? [...next].sort((a, b) => b.createdAt - a.createdAt) : sessions, added: fresh.length };
    });
    const repeated = valid.length - added;
    const details = [repeated && plural(repeated, "já existia", "já existiam"), ignored && plural(ignored, "inválida ignorada", "inválidas ignoradas"), droppedText(dropped)].filter(Boolean);
    return { added, message: `${plural(added, "sessão adicionada", "sessões adicionadas")}${details.length ? ` (${details.join("; ")})` : ""}.` };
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
    if (!session) throw new Error("Esta sessão não existe mais.");
    const total = logic.countRestorable(session);
    if (!total) throw new Error("Esta sessão não tem páginas que possam ser reabertas.");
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
    if (!opened) throw new Error("O navegador não abriu nenhuma página desta sessão. Tente de novo.");
    const failed = total - opened;
    const details = [failed > 0 && plural(failed, "não abriu", "não abriram"), ungrouped && plural(ungrouped, "grupo não foi refeito", "grupos não foram refeitos")].filter(Boolean);
    const partial = failed > 0 || ungrouped > 0;
    // Trazer a janela para a frente fecha o popup: só quando não há aviso para ler. As páginas internas,
    // que nunca reabrem, a lista mostra antes do clique.
    if (front && !partial) await chrome.windows.update(front, { focused: true }).catch(() => {});
    return { partial, message: `${[plural(opened, "aba aberta", "abas abertas"), ...details].join("; ")}.` };
  }

  root.TabHarborSessionsService = { list, save, autosave, rename, remove, add, open };
})(globalThis);
