// Lista Tudo: as abas desta janela por uso recente, o que vale a pena arrumar e as ferramentas.
import { button, createBlocks, formatNumber, h, keyHint, line, plural, run, swap, t } from "./dom.js";
import { firstRows } from "./tabs.js";

const { duplicateTabs } = globalThis.TabHarborTabs;
const WELCOME_KEY = "tabHarborWelcome";
const SHOWN_SPACES = 5;

export function createHome(ctx, tabs) {
  const list = h("div", { class: "list", id: "home-list" });
  const element = h("section", { class: "section", "aria-label": t("everything") }, list);
  const rows = tabs.createRows();
  const blocks = createBlocks();
  let opened = false;
  let order = [];
  let blockOrder = [];

  // ---------- ordem ----------
  // A lista não se mexe debaixo do mouse nem do teclado: a ordem nova espera a pessoa sair dela.
  const inUse = () => list.matches(":hover") || (document.hasFocus() && list.contains(document.activeElement));
  function released(event) { if (!list.contains(event.relatedTarget)) setTimeout(() => ctx.changed("tabs")); }
  list.addEventListener("pointerleave", released);
  list.addEventListener("focusout", released);

  // Primeiro o bloco da aba usada antes desta: é para ela que o Enter volta.
  function parts() {
    const recent = (tab) => tab.lastAccessed || 0;
    const byGroup = Map.groupBy(tabs.here(), (tab) => tabs.groupOf(tab)?.id ?? -1);
    const newest = (items) => Math.max(0, ...items.filter((tab) => !tab.active).map(recent));
    const keep = inUse() && order.length > 0;
    const place = (known, value) => { const at = known.indexOf(value); return at < 0 ? known.length : at; };
    const found = [...byGroup].map(([id, items]) => {
      const group = id < 0 ? null : tabs.groupOf(items[0]);
      items.sort((a, b) => (keep ? place(order, a.id) - place(order, b.id) : Number(b.active) - Number(a.active) || recent(b) - recent(a)));
      return { key: id, title: group ? group.title || t("untitled") : t(byGroup.size > 1 ? "otherTabs" : "thisWindow"), color: group?.color, about: group && { items: () => tabs.groupActions(id) }, items, shape: { tag: false } };
    });
    found.sort((a, b) => (keep ? place(blockOrder, a.key) - place(blockOrder, b.key) : newest(b.items) - newest(a.items)));
    if (!keep) { order = found.flatMap(({ items }) => items.map((tab) => tab.id)); blockOrder = found.map(({ key }) => key); }
    // O que está selecionado aparece sempre: uma ação em lote não pode levar uma aba que ninguém vê.
    const away = tabs.elsewhere().filter((tab) => tabs.chosen().includes(tab));
    return away.length ? [...found, { key: "away", title: t("otherWindows"), items: away }] : found;
  }

  // ---------- primeira abertura ----------
  let welcomed = Boolean(localStorage.getItem(WELCOME_KEY));
  function finishWelcome() {
    if (welcomed) return;
    welcomed = true;
    localStorage.setItem(WELCOME_KEY, "1");
  }
  const start = () => { finishWelcome(); ctx.changed(); };
  // Aqui a tecla é a informação: o leitor de tela também a diz.
  const lesson = (sign, text) => { sign.removeAttribute("aria-hidden"); return [h("dt", {}, text), h("dd", {}, sign)]; };
  const welcome = () => h("div", { class: "welcome" },
    h("h2", {}, t("welcomeTitle")),
    h("p", {}, t("welcomeText")),
    h("dl", { class: "keys" }, lesson(keyHint("enter"), t("welcomeEnter")), lesson(keyHint("mod+k"), t("welcomeActions")), lesson(h("kbd", {}, ">"), t("welcomeCommands")), lesson(h("kbd", {}, "?"), t("welcomeKeys"))),
    h("p", { class: "note" }, t("welcomePrivacy")),
    button(t("start"), { kind: "primary", id: "start", onclick: start }));

  function suggestions() {
    const windowId = ctx.windowId;
    const duplicates = duplicateTabs(tabs.here()).length;
    const away = tabs.elsewhere().filter((tab) => !ctx.spaces.isParked(tab.windowId)).length;
    return [
      duplicates > 0 && line("fechar-duplicadas", { name: "copy", label: plural("closeDuplicates", duplicates), run: () => run("tabs.closeDuplicates", { windowId }) }),
      away > 0 && line("outras-janelas", { name: "window", label: plural("seeOtherWindows", away), run: () => { tabs.showAllWindows(); ctx.go("tabs"); } }),
    ].filter(Boolean);
  }
  const toolRow = (id, label) => line(`ferramenta-${id}`, { name: id, label, keys: ctx.keysOf(id), run: () => ctx.go(id) });

  function render() {
    if (!welcomed) { swap(list, [welcome()]); return; }
    const found = parts();
    const shown = found.flatMap(({ items }) => items);
    const partial = opened ? found : firstRows(found);
    const isPartial = partial.reduce((sum, part) => sum + (part.shown || part.items).length, 0) < shown.length;
    opened = true;
    if (isPartial) setTimeout(() => ctx.changed("tabs"));
    list.classList.toggle("is-selecting", tabs.chosen().length > 0);
    const hints = suggestions();
    const spaces = ctx.spaces.others();
    const tools = [toolRow("video", t("video")), toolRow("shield", t("blocking"))];
    swap(list, [
      ...partial.map(({ key, title, color, about, items, shape, shown: some = items }) => blocks.draw({ key, title, color, about, rows: some.map((tab) => rows.draw(tab, shape)) })),
      ...(isPartial ? [] : [
        spaces.length > 0 && blocks.draw({ key: "spaces", title: t(ctx.spaces.here() ? "otherSpaces" : "spaces"), rows: [...spaces.slice(0, SHOWN_SPACES).map((space) => ctx.spaces.row(space)),
          ...(spaces.length > SHOWN_SPACES ? [line("todos-espacos", { name: "spaces", label: t("spacesAll", formatNumber(ctx.spaces.count())), run: () => ctx.go("spaces") })] : [])] }),
        hints.length > 0 && blocks.draw({ key: "hints", title: t("suggestions"), rows: hints }), blocks.draw({ key: "tools", title: t("tools"), rows: tools })]),
    ]);
    rows.keep(shown);
    blocks.keep([...found.map(({ key }) => key), "spaces", "hints", "tools"]);
  }
  return {
    element, render, finishWelcome,
    // Enquanto as boas-vindas estão na tela, Enter começa.
    primary: () => (welcomed ? null : { verb: t("start"), run: start }),
  };
}
