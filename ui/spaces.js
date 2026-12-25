// Lista Espaços: conjuntos de abas com nome e cor que se revezam nesta janela.
import { ask, createBlocks, createSource, empty, fail, formatNumber, h, line, notify, plural, run, send, swap, swatches, t } from "./dom.js";

const { STORAGE_KEY } = globalThis.TabHarborSpaces;
const { searchInside } = globalThis.TabHarborTabs;
const LIVE_KEY = "tabHarborSpacesLive";
const IN_MENU = 8;
const PACE_MS = 80;

export const spaceMark = (color) => h("i", { class: "space-mark", "data-color": color });

export function createSpaces(ctx) {
  let spaces = [];
  let unread = 0;
  let loose = 0;
  let busy = false;

  const name = h("input", { type: "text", class: "input", id: "space-name", maxLength: 120, placeholder: t("sessionNameOptional"), "aria-label": t("spaceName"), autocomplete: "off" });
  const form = h("form", { class: "save", onsubmit: (event) => { event.preventDefault(); create(); } },
    name, h("button", { type: "submit", class: "btn btn-primary", id: "new-space" }, h("span", {}, t("newSpace"))));
  const blocks = createBlocks();
  const list = h("div", { class: "list", id: "space-list" });
  const element = h("section", { class: "section", "aria-label": t("spaces") }, form, list);

  const source = createSource({
    type: "spaces.list", payload: () => ({ windowId: ctx.windowId }), accept: (answer) => { ({ spaces, unread, loose } = answer); },
    // O nome do espaço aparece também no rodapé, em Tudo e nos títulos das janelas: redesenha tudo.
    changed: () => ctx.changed(),
    texts: { name: "spaces", loading: t("spacesLoading"), unreadable: t("spacesUnreadable") },
  });
  const { load, reload } = source;
  let timer = null;
  function reloadSoon() { timer ??= setTimeout(() => { timer = null; reload(); }, PACE_MS); }
  chrome.storage.onChanged.addListener((changes, area) => {
    if ((area === "local" && changes[STORAGE_KEY]) || (area === "session" && changes[LIVE_KEY])) reloadSoon();
  });

  const isHere = (space) => space.windowId === ctx.windowId;
  // Aberto em uma janela só dele: nesta, não há troca a fazer.
  const isAway = (space) => space.windowId !== null && !space.parked && !isHere(space);
  const here = () => spaces.find(isHere);
  const others = () => spaces.filter((space) => !isHere(space));

  // Uma troca por vez: clique repetido não pede duas.
  async function once(type, payload) {
    if (busy) return null;
    busy = true;
    try { return await run(type, payload); } finally { busy = false; }
  }
  // Nos dois casos o navegador fecha o popup sozinho, porque a aba ou a janela da frente muda.
  const enter = (space) => once("spaces.change", { id: space.id, windowId: ctx.windowId });
  const openWindow = (space) => once("spaces.openWindow", { id: space.id });
  async function create() {
    const typed = name.value.trim();
    if (await once("spaces.create", { name: typed, windowId: ctx.windowId }) && name.value.trim() === typed) name.value = "";
  }
  async function edit(space) {
    const color = swatches(t("spaceColor"), space.color);
    const value = await ask({ title: t("groupEdit"), confirm: t("save"), field: { label: t("spaceName"), value: space.name }, content: color.element });
    if (value) run("spaces.edit", { id: space.id, name: value, color: color.value() });
  }
  async function remove(space) {
    try {
      const { removed, message } = await send("spaces.remove", { id: space.id });
      notify(message, { action: { label: t("undo"), run: () => run("spaces.restore", { removed }) } });
    } catch (error) { fail(error); }
  }
  const include = () => once("spaces.include", { windowId: ctx.windowId });
  const mainOf = (space) => (isHere(space) ? { label: t("groupEdit"), name: "edit", run: () => edit(space) }
    : { label: t(isAway(space) ? "spaceGo" : "spaceEnter"), name: isAway(space) ? "window" : "swap", run: () => enter(space) });
  const actionsOf = (space) => [
    { ...mainOf(space), keys: "enter" },
    !isHere(space) && !isAway(space) && { label: t("spaceOpenWindow"), name: "open", keys: "mod+enter", run: () => openWindow(space) },
    isHere(space) && loose > 0 && { label: plural("includeLoose", loose), name: "plus", run: include },
    !isHere(space) && { label: t("groupEdit"), name: "edit", keys: "mod+e", run: () => edit(space) },
    { separator: true },
    { label: t("spaceDelete"), name: "trash", keys: "delete", danger: true, run: () => remove(space) },
  ].filter(Boolean);

  // inside: a linha explica por que apareceu na busca.
  function row(space, { sub, inside = false } = {}) {
    const where = isHere(space) ? t("spaceHere") : isAway(space) ? t("spaceAway") : "";
    const main = mainOf(space);
    return line(`espaco-${space.id}`, {
      image: spaceMark(space.color), label: space.name, current: isHere(space), inside, verb: main.label, run: main.run,
      sub: sub || [plural("countTabs", space.window.tabs.length), where].filter(Boolean).join(" · "), items: () => actionsOf(space),
    });
  }
  function render() {
    if (!source.ready()) { swap(list, [source.screen()]); return; }
    const mine = here();
    const rest = others();
    swap(list, [
      unread > 0 && h("div", { class: "notice", role: "status" }, plural("spacesNewer", unread)),
      !spaces.length && !unread && empty("spaces", t("noSpaces"), t("noSpacesHint")),
      mine && blocks.draw({ key: "here", title: t("thisWindow"), rows: [row(mine, { sub: plural("countTabs", mine.window.tabs.length) }), loose > 0 && line("incluir-soltas", { name: "plus", label: plural("includeLoose", loose), run: include })].filter(Boolean) }),
      rest.length > 0 && blocks.draw({ key: "others", title: t(mine ? "otherSpaces" : "spaces"), total: rest.length, rows: rest.map((space) => row(space)) }),
    ]);
  }

  return {
    element, load, render, row, others, here, source,
    count: () => spaces.length,
    of: (windowId) => spaces.find((space) => space.windowId === windowId),
    isParked: (windowId) => spaces.some((space) => space.parked && space.windowId === windowId),
    startNew: () => { ctx.go("spaces"); name.focus(); },
    // Os espaços no menu do rodapé, com o desta janela marcado.
    choices() {
      const instead = source.failed() ? { label: t("spacesUnreadable"), name: "spaces", run: () => ctx.go("spaces") } : !source.ready() && { label: t("spacesLoading"), name: "spaces", disabled: true };
      if (instead) return [{ heading: t("spaces") }, instead, { separator: true }];
      if (!spaces.length) return [];
      const mine = here();
      const shown = [mine, ...others()].filter(Boolean).slice(0, IN_MENU);
      return [
        { heading: t("spaces") },
        ...shown.map((space) => ({ label: space.name, checked: space === mine, image: spaceMark(space.color), run: () => { if (space !== mine) enter(space); } })),
        spaces.length > shown.length && { label: t("spacesAll", formatNumber(spaces.length)), name: "spaces", run: () => ctx.go("spaces") },
        { separator: true },
      ];
    },
    // Na busca: pelo nome ou pelas abas de dentro. As que combinam pelo nome vêm primeiro.
    found({ space, inside: [tab, ...more] }) {
      if (!tab) return row(space);
      const title = tab.title || tab.url;
      return row(space, { inside: true, sub: more.length ? t("foundInsideMore", title, formatNumber(more.length)) : t("foundInside", title) });
    },
    search(query) {
      return searchInside(spaces, query, (space) => space.window.tabs).map(({ item, inside }) => ({ space: item, inside }));
    },
  };
}
