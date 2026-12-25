// Lista Arquivo: as abas sem uso que foram guardadas, e a escolha de quando guardar.
import { button, createBlocks, createSource, empty, fail, favicon, formatNumber, formatSince, h, line, notify, plural, run, send, swap, t, toggle } from "./dom.js";

const { STORAGE_KEY } = globalThis.TabHarborArchive;
const { ARCHIVE_DAYS, updateStorage } = globalThis.TabHarborSettings;
const { searchTabs } = globalThis.TabHarborTabs;
const { hostOf } = globalThis.TabHarborUrl;
// Com milhares guardadas, a lista mostra as mais novas; a busca alcança todas.
const SHOWN = 200;
const PACE_MS = 80;

export function createArchive(ctx) {
  let entries = [];
  let state = { unread: 0, waiting: 0, full: false };

  const blocks = createBlocks();
  const setup = h("div", { class: "setup" });
  const list = h("div", { class: "list", id: "archive-list" });
  const element = h("section", { class: "section", "aria-label": t("archive") }, setup, list);

  const source = createSource({
    type: "archive.list", accept: (answer) => { ({ entries, ...state } = answer); }, changed: () => ctx.changed("archive"),
    texts: { name: "archive", loading: t("archiveLoading"), unreadable: t("archiveUnreadable") },
  });
  const { load, reload } = source;
  let timer = null;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[STORAGE_KEY]) timer ??= setTimeout(() => { timer = null; reload(); }, PACE_MS);
  });

  const set = (archive) => updateStorage({ archive }).then(reload, (error) => { fail(error); ctx.changed("archive"); });
  const reopen = (entry) => run("archive.open", { id: entry.id, windowId: ctx.windowId });
  async function remove(type, payload) {
    try {
      const { removed, message } = await send(type, payload);
      notify(message, { action: { label: t("undo"), run: () => run("archive.restore", { removed }) } });
    } catch (error) { fail(error); }
  }
  const actionsOf = (entry) => [
    { label: t("reopen"), name: "open", keys: "enter", run: () => reopen(entry) },
    { label: t("openBackground"), name: "tabs", keys: "mod+enter", run: () => run("archive.open", { id: entry.id, windowId: ctx.windowId, active: false }) },
    { separator: true },
    { label: t("archiveDelete"), name: "trash", keys: "delete", danger: true, run: () => remove("archive.remove", { ids: [entry.id] }) },
  ];
  const row = (entry) => line(`arquivo-${entry.id}`, {
    image: favicon(entry.url), label: entry.title || entry.url, sub: hostOf(entry.url), time: entry.at, verb: t("reopen"), items: () => actionsOf(entry), run: () => reopen(entry),
  });

  function drawSetup() {
    const { enabled, days } = ctx.settings.archive;
    swap(setup, [
      toggle(t("archiveSwitch"), { id: "archive-toggle", checked: enabled, hint: t("archiveSwitchHint"), onchange: (event) => set({ enabled: event.target.checked }) }),
      h("div", { class: "segments", role: "group", "aria-label": t("archiveAfter") }, ARCHIVE_DAYS.map((count) => h("button", { type: "button", class: "segment", "data-act": `days-${count}`, "aria-pressed": String(count === days), onclick: () => set({ days: count }) }, plural("countDays", count)))),
      h("div", { class: "setup-now" }, h("p", { class: "note" }, state.waiting ? plural("archiveWaiting", state.waiting) : t("archiveNoneWaiting")),
        enabled && state.waiting > 0 && !state.full && button(t("archiveNow"), { id: "archive-now", onclick: () => run("archive.sweep") })),
    ]);
  }
  function render() {
    if (!source.ready()) {
      setup.replaceChildren();
      swap(list, [source.screen()]);
      return;
    }
    drawSetup();
    const about = { items: () => [{ label: t("archiveEmpty"), name: "trash", danger: true, run: () => remove("archive.empty") }] };
    swap(list, [
      state.unread > 0 && h("div", { class: "notice", role: "status" }, plural("archiveNewer", state.unread)),
      state.full && h("div", { class: "notice", role: "status" }, t("archiveFull", formatNumber(entries.length))),
      !entries.length && !state.unread && empty("archive", t("archiveNone"), t("archiveNoneHint")),
      entries.length > 0 && blocks.draw({ key: "all", title: t("archiveKept"), total: entries.length, about, rows: entries.slice(0, SHOWN).map(row) }),
      entries.length > SHOWN && h("p", { class: "note" }, t("showingSome", SHOWN, formatNumber(entries.length))),
    ]);
  }

  return {
    element, load, render, source,
    // Entre uma visita e outra, mais abas passam do prazo sem nenhum aviso do navegador.
    show: () => { if (source.ready()) reload(); },
    count: () => entries.length,
    search: (query) => searchTabs(entries, query),
    found: row,
  };
}
