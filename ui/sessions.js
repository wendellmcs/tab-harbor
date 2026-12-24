// Seção Sessões: salvar, reabrir, renomear e exportar conjuntos de abas.
import { ask, button, download, empty, fail, favicon, formatAgo, formatDate, h, icon, menu, notify, plural, run, send, swap } from "./dom.js";

const logic = globalThis.TabHarborSessions;
const { fold } = globalThis.TabHarborTabs;

export function createSessions(ctx) {
  let sessions = [];
  let unread = 0;
  let status = "loading";
  const busy = new Set();
  const open = new Set();

  const name = h("input", { type: "text", class: "input", id: "session-name", maxLength: 120, placeholder: "Nome da sessão (opcional)", "aria-label": "Nome da sessão", autocomplete: "off" });
  const form = h("form", { class: "save", onsubmit: (event) => { event.preventDefault(); save(ctx.windowId); } },
    name,
    h("button", { type: "submit", class: "btn btn-primary", id: "save-session" }, icon("sessions"), h("span", {}, "Salvar esta janela")),
    button("Salvar todas", { name: "window", id: "save-all", title: "Salvar todas as janelas em uma sessão", onclick: () => save() }));
  const list = h("div", { class: "list" });
  const element = h("section", { class: "section", "aria-label": "Sessões" }, form, list);

  // Não rejeita: a falha aparece na própria seção, com o botão para tentar de novo.
  async function load() {
    try {
      ({ sessions, unread } = await send("sessions.list"));
      status = "ready";
    } catch (error) {
      console.warn("Tab Harbor:", error);
      status = "failed";
    }
  }
  const reload = () => load().then(() => ctx.changed("sessions"));
  // A tela de falha fica igual se a nova tentativa também falhar: o botão mostra a espera, e um aviso, o fim dela.
  async function retry({ currentTarget: control }) {
    if (control.hasAttribute("aria-busy")) return;
    control.setAttribute("aria-busy", "true");
    control.lastChild.textContent = "Tentando…";
    await reload();
    if (status === "failed") notify("Ainda não foi possível ler as sessões.", { error: true });
  }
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
    const fallback = `${windowId ? "Janela" : "Todas as janelas"} de ${formatDate(Date.now())}`;
    if (await once(`save ${windowId}`, "sessions.save", { name: typed || fallback, windowId }) && name.value.trim() === typed) name.value = "";
  }
  async function reopen(session, windowId) {
    const result = await once(`open ${session.id} ${windowId}`, "sessions.open", { id: session.id, windowId });
    // Reaberta pela metade, a tela fica para o aviso ser lido.
    if (result && !result.partial && ctx.surface === "popup" && !windowId) window.close();
  }
  const renameLabel = (session) => (session.kind === "auto" ? "Guardar com um nome" : "Renomear");
  async function rename(session) {
    const value = await ask({ title: renameLabel(session), field: { label: "Nome da sessão", value: session.name }, confirm: "Salvar nome" });
    if (value) run("sessions.rename", { id: session.id, name: value });
  }
  async function remove(session) {
    try {
      const { removed } = await send("sessions.remove", { id: session.id });
      notify(`“${session.name}” foi excluída.`, { action: { label: "Desfazer", run: () => send("sessions.add", { sessions: [removed] }).then(() => notify("Sessão recuperada."), fail) } });
    } catch (error) { fail(error); }
  }
  function exportOne(session) {
    const slug = fold(session.name).replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-|-$/g, "") || "sessao";
    download(`tab-harbor-${slug}.json`, { app: "tab-harbor", version: 2, sessions: [session] });
  }
  function openMenu(anchor, session) {
    menu(anchor, [
      { label: "Abrir nesta janela", name: "tabs", disabled: !logic.countRestorable(session), run: () => reopen(session, ctx.windowId) },
      { label: renameLabel(session), name: "edit", run: () => rename(session) },
      { label: "Exportar", name: "download", run: () => exportOne(session) },
      { label: "Excluir", name: "trash", danger: true, run: () => remove(session) },
    ]);
  }

  function savedTab(tab) {
    const restorable = logic.validUrl(tab.url);
    const openTab = () => chrome.tabs.create({ url: tab.url, active: false, windowId: ctx.windowId }).then(() => notify("Aba aberta."), fail);
    return h("button", { type: "button", class: "saved-tab", disabled: !restorable, title: restorable ? tab.url : "Página interna do navegador: não pode ser reaberta", onclick: openTab },
      favicon(tab.url), h("span", {}, tab.title || tab.url), tab.pinned && icon("pin"));
  }
  function card(session) {
    const total = logic.countTabs(session);
    const restorable = logic.countRestorable(session);
    const internal = total - restorable;
    const windows = session.windows.length;
    const groups = session.windows.reduce((sum, item) => sum + item.groups.length, 0);
    const meta = [plural(total, "aba", "abas"), internal > 0 && plural(internal, "não reabre", "não reabrem"), windows > 1 && plural(windows, "janela", "janelas"), groups > 0 && plural(groups, "grupo", "grupos")].filter(Boolean).join(" · ");
    const details = h("div", { class: "saved-tabs", id: `session-${session.id}`, hidden: !open.has(session.id) });
    const heading = (index) => (windows > 1 ? [h("h3", { class: "group-title" }, `Janela ${index + 1}`)] : []);
    const fill = () => { if (!details.childElementCount) details.append(...session.windows.flatMap((item, index) => [...heading(index), ...item.tabs.map(savedTab)])); };
    if (open.has(session.id)) fill();
    const toggle = h("button", {
      type: "button", class: "row-main", "data-act": "main", "aria-expanded": String(open.has(session.id)), "aria-controls": details.id,
      onclick: () => {
        const expanded = !open.delete(session.id);
        if (expanded) { open.add(session.id); fill(); }
        details.hidden = !expanded;
        toggle.setAttribute("aria-expanded", String(expanded));
      },
    }, icon("chevron"), h("span", { class: "row-text" },
      h("span", { class: "row-title" }, session.name),
      h("span", { class: "row-sub" }, `${meta} · `, h("time", { dateTime: new Date(session.createdAt).toISOString(), title: formatDate(session.createdAt) }, formatAgo(session.createdAt)))));
    return h("article", { class: "session", "data-session": session.id },
      h("div", { class: "row" }, toggle,
        button("Abrir", { name: "open", class: "session-open", "data-act": "open", title: restorable ? `Abrir “${session.name}” em janela nova` : "Só tem páginas internas do navegador, que não podem ser reabertas", disabled: !restorable, onclick: () => reopen(session) }),
        button(`Mais ações para ${session.name}`, { name: "more", iconOnly: true, "data-act": "more", "aria-haspopup": "menu", onclick: (event) => openMenu(event.currentTarget, session) })),
      details);
  }
  function render() {
    if (status !== "ready") {
      swap(list, [status === "loading" ? empty("sessions", "Carregando sessões…")
        : empty("sessions", "Não foi possível ler as sessões", "Esta falha não apaga nada. Tente de novo ou reabra esta tela.", button("Tentar de novo", { name: "undo", kind: "primary", "data-act": "retry", onclick: retry }))]);
      return;
    }
    const block = (title, items) => items.length > 0 && h("div", { class: "group", role: "group", "aria-label": title }, h("h2", { class: "group-title" }, title, h("span", {}, String(items.length))), items.map(card));
    const manual = sessions.filter((item) => item.kind === "manual");
    const auto = sessions.filter((item) => item.kind === "auto");
    swap(list, [
      unread > 0 && h("div", { class: "notice", role: "status" }, `${plural(unread, "sessão não pôde ser lida por esta versão e continua guardada", "sessões não puderam ser lidas por esta versão e continuam guardadas")}. Atualize a extensão para ler tudo.`),
      !manual.length && empty("sessions", "Nenhuma sessão salva", "Salve as abas desta janela para fechar tudo agora e continuar depois de onde parou."),
      block("Salvas por você", manual),
      block("Cópias automáticas", auto),
    ]);
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[logic.STORAGE_KEY]) reload();
  });

  return {
    element, load, render, save, reopen,
    count: () => sessions.filter((item) => item.kind === "manual").length,
    search: (query) => sessions.filter((session) => fold(query).split(/\s+/).every((word) => fold(session.name).includes(word))),
  };
}
