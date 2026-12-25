// Seção Sessões: salvar, reabrir, renomear e exportar conjuntos de abas.
import { ask, button, createBlocks, createSource, describe, download, empty, fail, favicon, formatAgo, formatDate, formatNumber, formatSince, h, icon, line, menu, notify, plural, run, send, swap, t } from "./dom.js";

const logic = globalThis.TabHarborSessions;
const { fold, searchInside } = globalThis.TabHarborTabs;
const { hostOf } = globalThis.TabHarborUrl;
const SHOWN_SITES = 3;

export function createSessions(ctx) {
  let sessions = [];
  let unread = 0;
  const busy = new Set();
  const open = new Set();

  const name = h("input", { type: "text", class: "input", id: "session-name", maxLength: 120, placeholder: t("sessionNameOptional"), "aria-label": t("sessionName"), autocomplete: "off" });
  const form = h("form", { class: "save", onsubmit: (event) => { event.preventDefault(); save(ctx.windowId); } },
    name,
    h("button", { type: "submit", class: "btn btn-primary", id: "save-session" }, h("span", {}, t("actSaveWindow"))),
    button(t("saveAll"), { id: "save-all", title: t("saveAllHint"), onclick: () => save() }));
  const blocks = createBlocks();
  const list = h("div", { class: "list", id: "session-list" });
  const element = h("section", { class: "section", "aria-label": t("sessions") }, form, list);

  const source = createSource({
    type: "sessions.list", accept: (answer) => { ({ sessions, unread } = answer); }, changed: () => ctx.changed("sessions"),
    texts: { name: "sessions", loading: t("sessionsLoading"), unreadable: t("sessionsUnreadable") },
  });
  const { load, reload } = source;
  // Clique repetido no mesmo pedido não o duplica; run() não rejeita.
  async function once(key, type, payload) {
    if (busy.has(key)) return null;
    busy.add(key);
    const result = await run(type, payload);
    busy.delete(key);
    return result;
  }
  async function save(windowId) {
    const typed = name.value.trim();
    const fallback = t(windowId ? "windowOf" : "allWindowsOf", formatDate(Date.now()));
    if (await once(`save ${windowId}`, "sessions.save", { name: typed || fallback, windowId }) && name.value.trim() === typed) name.value = "";
  }
  async function reopen(session, windowId) {
    const result = await once(`open ${session.id} ${windowId}`, "sessions.open", { id: session.id, windowId });
    // Reaberta pela metade, a tela fica para o aviso ser lido.
    if (result && !result.partial && ctx.surface === "popup" && !windowId) window.close();
  }
  const renameLabel = (session) => t(session.kind === "auto" ? "keepWithName" : "rename");
  async function rename(session) {
    const value = await ask({ title: renameLabel(session), field: { label: t("sessionName"), value: session.name }, confirm: t("saveName") });
    if (value) run("sessions.rename", { id: session.id, name: value });
  }
  // A cópia automática que não coube de volta (já há 10 mais novas) não voltou: a tela diz o que o serviço respondeu.
  const recovered = ({ added, message }) => notify(added ? t("sessionRecovered") : message, { error: !added });
  async function remove(session) {
    try {
      const { removed } = await send("sessions.remove", { id: session.id });
      notify(t("sessionRemoved", session.name), { action: { label: t("undo"), run: () => send("sessions.add", { sessions: [removed] }).then(recovered, fail) } });
    } catch (error) { fail(error); }
  }
  function exportOne(session) {
    const slug = fold(session.name).replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-|-$/g, "") || t("fileSlug");
    download(`tab-harbor-${slug}.json`, { app: "tab-harbor", version: 2, sessions: [session] });
  }
  // Editar uma sessão sempre dá para desfazer: o serviço devolve como ela estava.
  // O clique repetido no mesmo pedido não tira duas abas nem deixa um só desfazer para as duas.
  async function edit(type, payload) {
    const key = `${type} ${JSON.stringify(payload)}`;
    if (busy.has(key)) return;
    busy.add(key);
    try {
      const { before, message } = await send(type, payload);
      notify(message, { action: { label: t("undo"), run: () => run("sessions.revert", { sessions: before }) } });
    } catch (error) { fail(error); } finally { busy.delete(key); }
  }
  const manual = () => sessions.filter((item) => item.kind === "manual");
  // Escolhe onde guardar abas abertas: uma sessão nova ou uma das que já existem.
  function keep(anchor, ids) {
    const saved = manual();
    menu(anchor, [
      { heading: t("keepHeading") },
      { label: t("newSession"), name: "plus", run: () => run("sessions.save", { name: t("windowOf", formatDate(Date.now())), ids }) },
      saved.length > 0 && { separator: true },
      ...saved.map((session) => ({ label: session.name, name: "sessions", note: plural("countTabs", logic.countTabs(session)), run: () => edit("sessions.addTabs", { id: session.id, ids }) })),
    ]);
  }
  function chooseMerge(session) {
    const others = manual().filter((item) => item.id !== session.id);
    // A linha que está à vista: a do cartão ou, na busca, a do resultado. O id de um arquivo importado pode trazer aspas.
    const id = CSS.escape(session.id);
    menu(document.querySelector(`.main [data-session="${id}"] .row-main, .main [data-row="sessao-${id}"] .row-main`) || document.querySelector("#open-actions"), [
      { heading: t("mergeHeading", session.name) },
      ...others.map((other) => ({ label: other.name, name: "sessions", note: plural("countTabs", logic.countTabs(other)), run: () => edit("sessions.merge", { id: other.id, from: session.id }) })),
    ]);
  }
  const canOpen = (session) => logic.countRestorable(session) > 0;
  const actionsOf = (session) => [
    { label: t("openNewWindow"), name: "open", keys: "enter", disabled: !canOpen(session), run: () => reopen(session) },
    { label: t("openHere"), name: "tabs", keys: "mod+enter", disabled: !canOpen(session), run: () => reopen(session, ctx.windowId) },
    { separator: true },
    { label: renameLabel(session), name: "edit", keys: "mod+e", run: () => rename(session) },
    session.kind === "manual" && { label: t("refreshSession"), name: "undo", run: () => edit("sessions.refresh", { id: session.id, windowId: ctx.windowId }) },
    session.kind === "manual" && { label: t("mergeInto"), name: "layers", disabled: manual().length < 2, run: () => chooseMerge(session) },
    { label: t("export"), name: "download", keys: "mod+s", run: () => exportOne(session) },
    { separator: true },
    { label: t("delete"), name: "trash", keys: "delete", danger: true, run: () => remove(session) },
  ].filter(Boolean);
  const openTab = (tab) => chrome.tabs.create({ url: tab.url, active: false, windowId: ctx.windowId }).then(() => notify(t("tabOpened")), fail);

  function savedTab(session, window, tab, index) {
    const restorable = logic.validUrl(tab.url);
    const title = tab.title || tab.url;
    return h("div", { class: "saved" },
      h("button", { type: "button", class: "saved-tab", disabled: !restorable, title: restorable ? tab.url : t("internalPage"), onclick: () => openTab(tab) },
        favicon(tab.url), h("span", {}, title), tab.pinned && icon("pin")),
      session.kind === "manual" && button(t("takeOut", title), { name: "minus", iconOnly: true, "data-act": `out-${window}-${index}`, onclick: () => edit("sessions.removeTab", { id: session.id, window, tab: index, url: tab.url }) }));
  }
  function sitesOf(session) {
    const seen = new Map(session.windows.flatMap((item) => item.tabs).filter((tab) => hostOf(tab.url)).map((tab) => [hostOf(tab.url), tab.url]));
    return [...seen.values()].slice(0, SHOWN_SITES);
  }
  function card(session) {
    const total = logic.countTabs(session);
    const internal = total - logic.countRestorable(session);
    const windows = session.windows.length;
    const restorable = canOpen(session);
    const meta = [plural("countTabs", total), windows > 1 && plural("countWindows", windows)].filter(Boolean).join(" · ");
    // Páginas internas do navegador não reabrem: a dica da linha avisa, e a lista aberta também.
    const missing = internal > 0 && `${plural("countTabs", total)} · ${plural("countInternal", internal)}`;
    const inside = h("div", { class: "saved-tabs", id: `session-${session.id}`, hidden: true });
    const heading = (index) => (windows > 1 ? [h("h3", { class: "group-title" }, t("windowNumber", index + 1))] : []);
    const expander = button("", { name: "chevron", iconOnly: true, "data-act": "toggle", "aria-controls": inside.id, onclick: () => expand(inside.hidden) });
    function expand(on) {
      if (on && !inside.childElementCount) inside.append(...(missing ? [h("p", { class: "note" }, missing)] : []), ...session.windows.flatMap((item, index) => [...heading(index), ...item.tabs.map((tab, place) => savedTab(session, index, tab, place))]));
      if (on) open.add(session.id); else open.delete(session.id);
      inside.hidden = !on;
      expander.setAttribute("aria-expanded", String(on));
      expander.title = t(on ? "hideTabs" : "showTabs", session.name);
      expander.setAttribute("aria-label", expander.title);
    }
    expand(open.has(session.id));
    const items = () => actionsOf(session);
    const row = h("div", { class: "row" },
      h("button", {
        type: "button", class: `row-main${restorable ? " session-open" : ""}`, "data-act": "main",
        title: [restorable ? t("openNamed", session.name) : t("onlyInternal"), missing, `${formatAgo(session.createdAt)} (${formatDate(session.createdAt)})`].filter(Boolean).join("\n"),
        // Sem nada que possa reabrir, a linha ainda serve para ver o que ela guarda.
        onclick: () => (restorable ? reopen(session) : expand(inside.hidden)),
      },
        icon(session.kind === "auto" ? "layers" : "sessions"),
        h("span", { class: "row-text" }, h("span", { class: "row-title" }, session.name),
          h("span", { class: "row-sites" }, sitesOf(session).map(favicon)),
          h("span", { class: "row-sub" }, meta))),
      h("div", { class: "row-end" },
        h("time", { class: "row-time", dateTime: new Date(session.createdAt).toISOString() }, formatSince(session.createdAt)),
        h("div", { class: "row-actions" }, expander,
          button(t("moreActions", session.name), { name: "more", iconOnly: true, "data-act": "more", "aria-haspopup": "menu", onclick: (event) => menu(event.currentTarget, items()) }))));
    return h("article", { class: "session", "data-session": session.id }, describe(row, { verb: restorable ? t("openNewWindow") : t("seeTabs"), items, expand }), inside);
  }
  function render() {
    if (!source.ready()) { swap(list, [source.screen()]); return; }
    const block = (key, title, items) => items.length > 0 && blocks.draw({ key, title, total: items.length, rows: items.map(card) });
    swap(list, [
      unread > 0 && h("div", { class: "notice", role: "status" }, plural("sessionsNewer", unread)),
      !manual().length && !unread && empty("sessions", t("noSessions"), t("noSessionsHint")),
      block("manual", t("savedByYou"), manual()),
      block("auto", t("autosaves"), sessions.filter((item) => item.kind === "auto")),
    ]);
  }
  // Sem nada que possa reabrir, resta ver o que a sessão guarda: sai da busca e mostra o cartão aberto.
  function look(session) {
    open.add(session.id);
    ctx.reveal("sessions");
    list.querySelector(`[data-session="${CSS.escape(session.id)}"] .row-main`)?.focus();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[logic.STORAGE_KEY]) reload();
  });

  return {
    element, load, render, save, keep, source,
    // Na busca, a sessão é uma linha simples, com as mesmas ações.
    found({ session, inside }) {
      const [tab] = inside;
      const title = tab && (tab.title || tab.url);
      const sub = !tab ? plural("countTabs", logic.countTabs(session)) : inside.length > 1 ? t("foundInsideMore", title, formatNumber(inside.length - 1)) : t("foundInside", title);
      // A página achada que não pode ser reaberta não ganha item, nem o separador que viria depois dele.
      const alone = tab && logic.validUrl(tab.url);
      const items = () => [alone && { label: t("openOnly", title), name: "tabs", run: () => openTab(tab) }, alone && { separator: true }, ...actionsOf(session)].filter(Boolean);
      return line(`sessao-${session.id}`, { name: "sessions", label: session.name, sub, inside: Boolean(tab), items, ...(canOpen(session) ? { verb: t("openNewWindow"), run: () => reopen(session) } : { verb: t("seeTabs"), run: () => look(session) }) });
    },
    count: () => manual().length,
    // Acha pelo nome ou pelo que está dentro. Primeiro as que combinam pelo nome, e as salvas pela pessoa antes das cópias automáticas.
    search(query) {
      const byHand = ({ session }) => Number(session.kind === "manual");
      return searchInside(sessions, query, (session) => session.windows.flatMap((item) => item.tabs)).map(({ item, ...how }) => ({ session: item, ...how }))
        .sort((a, b) => Number(b.named) - Number(a.named) || byHand(b) - byHand(a));
    },
  };
}
