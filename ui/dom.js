// Peças comuns das telas: criação de elementos, ícones, avisos, diálogos e menus.
export const IS_MAC = /mac/i.test(navigator.userAgentData?.platform || navigator.platform);
export const { t, problem, own, failure, isOurs } = globalThis.TabHarborI18n;
// A palavra que chama a extensão na barra de endereço, como está no manifesto.
export const KEYWORD = chrome.runtime.getManifest().omnibox.keyword;
export const { formatRate, formatDate, formatAgo, formatNumber, formatSince, formatTime, formatList, plural } = globalThis.TabHarborFormat;

const ICONS = {
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM20 20l-4.8-4.8",
  tabs: "M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5zM4 9.5h16",
  sessions: "M7 4h10v16l-5-4-5 4z",
  archive: "M4 5h16v4H4zM6 9v10h12V9M10 13h4",
  spaces: "M4 8h12v12H4zM8 8V4h12v12h-4",
  swap: "M4 9h15M15 5l4 4-4 4M20 16H5M9 12l-4 4 4 4",
  video: "M4 5h16v14H4zM10 9l5 3-5 3z",
  shield: "M12 3.5l7 2.8v5c0 4.6-3 7.6-7 9.2-4-1.6-7-4.6-7-9.2v-5z",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
  panel: "M4 5h16v14H4zM14 5v14",
  close: "M6 6l12 12M18 6L6 18",
  more: "M4 12a1.1 1.1 0 1 0 2.2 0 1.1 1.1 0 1 0-2.2 0M10.9 12a1.1 1.1 0 1 0 2.2 0 1.1 1.1 0 1 0-2.2 0M17.8 12a1.1 1.1 0 1 0 2.2 0 1.1 1.1 0 1 0-2.2 0",
  pin: "M9 4h6l-1 6 3 3H7l3-3zM12 13v7",
  sound: "M5 9.5v5h3l4 3.5V6L8 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11",
  mute: "M5 9.5v5h3l4 3.5V6L8 9.5zM16 9.5l5 5M21 9.5l-5 5",
  copy: "M9 9h11v11H9zM15 9V4H4v11h5",
  sleep: "M5 6h7l-7 8h7M15 12h5l-5 6h5",
  window: "M4 5h16v14H4zM4 9h16",
  group: "M4 6h7v5H4zM13 6h7v5h-7zM4 13h7v5H4zM13 13h7v5h-7z",
  sort: "M7 5v14M4 16l3 3 3-3M13 7h7M13 12h5M13 17h3",
  undo: "M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6",
  clock: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 8v4l3 2",
  deselect: "M5 5h14v14H5zM9 12h6",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  play: "M8 5l11 7-11 7z",
  pause: "M8 5v14M16 5v14",
  back: "M11 6l-6 6 6 6M19 6l-6 6 6 6",
  forward: "M13 6l6 6-6 6M5 6l6 6-6 6",
  pip: "M4 5h16v14H4zM12 12h6v5h-6z",
  loop: "M5 11a5 5 0 0 1 5-5h8M15 3l3 3-3 3M19 13a5 5 0 0 1-5 5H6M9 21l-3-3 3-3",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
  edit: "M5 19l1-4L16 5l3 3L9 18z",
  download: "M12 4v11M7 11l5 5 5-5M5 20h14",
  open: "M10 5H5v14h14v-5M14 5h5v5M19 5l-8 8",
  check: "M5 12l5 5 9-10",
  bolt: "M13 3L5 14h6l-1 7 8-11h-6z",
  chevron: "M9 6l6 6-6 6",
  moon: "M19 14.5A8 8 0 0 1 9.5 5 8 8 0 1 0 19 14.5z",
  globe: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM4 12h16M12 4c3 3 3 13 0 16M12 4c-3 3-3 13 0 16",
  layers: "M12 4l8 4.5-8 4.5-8-4.5zM4 13l8 4.5 8-4.5",
  up: "M7 14l5-5 5 5",
  down: "M7 10l5 5 5-5",
  left: "M14 6l-6 6 6 6",
  keyboard: "M4 7h16v10H4zM7.5 10.5h.01M12 10.5h.01M16.5 10.5h.01M8.5 14h7",
};
const SVG = "http://www.w3.org/2000/svg";
export function icon(name) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

// Texto sempre entra como texto: títulos de abas e nomes de sessão são dados de terceiros.
export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    // Falso só importa quando o padrão do navegador é verdadeiro, como em draggable e spellcheck.
    if (value == null || (value === false && (key.startsWith("on") || !(key in element)))) continue;
    if (key.startsWith("on")) element.addEventListener(key.slice(2), value);
    else if (key === "class") element.className = value;
    else if (key in element && !["list", "role", "popover"].includes(key)) element[key] = value;
    else element.setAttribute(key, value === true ? "" : value);
  }
  element.append(...children.flat().filter((child) => child != null && child !== false));
  return element;
}
export function button(label, { name, kind = "ghost", iconOnly = false, ...props } = {}) {
  const content = [name && icon(name), !iconOnly && h("span", {}, label)];
  const hint = iconOnly ? { "aria-label": label, title: label } : {};
  return h("button", { type: "button", ...hint, ...props, class: `btn btn-${kind}${iconOnly ? " btn-icon" : ""} ${props.class || ""}`.trim() }, content);
}
export function toggle(label, { checked, hint, onchange, ...props }) {
  return h("label", { class: "switch" },
    h("span", { class: "switch-text" }, h("span", {}, label), hint && h("small", {}, hint)),
    h("input", { type: "checkbox", role: "switch", checked, onchange, ...props }));
}
export function empty(name, title, text, ...actions) {
  return h("div", { class: "empty" }, h("span", { class: "empty-mark" }, icon(name)), h("strong", {}, title), text && h("p", {}, text), actions.length > 0 && h("div", { class: "actions" }, actions));
}

// ---------- teclas ----------
// Um atalho é escrito como "mod+p", "delete" ou "r". "mod" é Command no Mac e Ctrl nos outros.
const KEY_SIGNS = { mod: IS_MAC ? "⌘" : "Ctrl", alt: IS_MAC ? "⌥" : "Alt", shift: IS_MAC ? "⇧" : "Shift", enter: "↵", delete: IS_MAC ? "⌫" : "Del", escape: "Esc", space: t("keySpace"), arrowup: "↑", arrowdown: "↓", arrowleft: "←", arrowright: "→" };
const KEY_NAMES = { mod: IS_MAC ? "Meta" : "Control", alt: "Alt", shift: "Shift", enter: "Enter", delete: "Delete", escape: "Escape", space: "Space", arrowup: "ArrowUp", arrowdown: "ArrowDown", arrowleft: "ArrowLeft", arrowright: "ArrowRight" };
const spell = (keys, names, glue) => keys.split("+").map((key) => names[key] || key.toUpperCase()).join(glue);
export const keyHint = (keys) => h("kbd", { "aria-hidden": "true" }, spell(keys, KEY_SIGNS, IS_MAC ? "" : " "));
export const spokenKeys = (keys) => spell(keys, KEY_NAMES, "+");
export function matches(event, keys) {
  const parts = keys.split("+");
  const key = parts.pop();
  const [mod, other] = IS_MAC ? [event.metaKey, event.ctrlKey] : [event.ctrlKey, event.metaKey];
  if (mod !== parts.includes("mod") || event.altKey !== parts.includes("alt") || other) return false;
  // Shift muda o que a tecla faz, menos quando é ele que escreve o sinal, como em "?".
  if (event.shiftKey && !/^[^\w\s]$/.test(key)) return false;
  const pressed = event.key === " " ? "space" : event.key.toLowerCase();
  return pressed === key || (key === "delete" && pressed === "backspace");
}

// ---------- linhas de lista ----------
// O que a tecla Enter faz em uma linha (verb), as ações dela (items), como abrir o que ela guarda (expand),
// como mudá-la de lugar (nudge) e como selecionar até ela (range).
const details = new WeakMap();
export function describe(node, about) { details.set(node, about); return node; }
export const detailsOf = (node) => details.get(node) || null;
export function line(id, { name, image, label, sub, keys, verb, items, run, time, current = false, inside = false }) {
  return describe(h("div", { class: `row${current ? " is-active" : ""}${inside ? " is-inside" : ""}`, "data-row": id },
    h("button", { type: "button", class: "row-main", "data-act": "main", "aria-current": current ? "true" : null, "aria-keyshortcuts": keys ? spokenKeys(keys) : null, onclick: run }, image || icon(name),
      h("span", { class: "row-text" }, h("span", { class: "row-title" }, label), sub && h("span", { class: "row-sub" }, sub))),
    keys && keyHint(keys),
    items && h("div", { class: `row-end${time ? "" : " is-single"}` },
      time && h("time", { class: "row-time", dateTime: new Date(time).toISOString() }, formatSince(time)), h("div", { class: "row-actions" },
      button(t("moreActions", label), { name: "more", iconOnly: true, "data-act": "more", "aria-haspopup": "menu", onclick: (event) => menu(event.currentTarget, items()) })))), { verb: verb || label, items });
}
// Blocos com título e contagem. O mesmo bloco volta de um desenho para o outro: as linhas não saem do lugar.
export function createBlocks() {
  const made = new Map();
  function makeBlock(key, about) {
    const parts = { dot: h("i", { class: "dot", hidden: true }), name: h("bdi", {}), count: h("span", {}) };
    const words = [parts.dot, parts.name, parts.count];
    const now = () => made.get(key).about;
    const fold = about?.toggle && h("button", { type: "button", class: "group-fold", "data-act": `fold-${key}`, onclick: () => now().toggle() }, words, icon("chevron"));
    const more = about && button("", { name: "more", iconOnly: true, "data-act": `group-${key}`, "aria-haspopup": "menu", onclick: (event) => menu(event.currentTarget, now().items()) });
    const heading = h("h2", { class: "group-title" }, fold || words, more);
    if (about) describe(heading, { items: () => now().items() });
    return { ...parts, fold, more, heading, node: h("div", { class: `group${fold ? " is-railed" : ""}`, role: "group" }) };
  }
  return {
    // about: o que dá para fazer com um grupo do navegador: ações (items) e recolher (toggle, folded).
    // Sem título, o bloco só separa as linhas; label é o nome que o leitor de tela ouve.
    draw({ key, title = "", label = title, total, color, rows, about, data }) {
      if (!made.has(key)) made.set(key, makeBlock(key, about));
      const block = made.get(key);
      const { dot, name, count, heading, node, fold, more } = block;
      const shown = total == null ? "" : formatNumber(total);
      block.about = about;
      if (name.textContent !== title) name.textContent = title;
      if (node.getAttribute("aria-label") !== label) node.setAttribute("aria-label", label);
      if (count.textContent !== shown) count.textContent = shown;
      heading.hidden = !title;
      dot.hidden = !color;
      for (const part of [dot, node]) if (color) part.dataset.color = color; else delete part.dataset.color;
      if (data) Object.assign(heading.dataset, data);
      if (fold) { fold.setAttribute("aria-expanded", String(!about.folded)); node.classList.toggle("is-folded", about.folded); }
      if (more) { const text = t("groupActions", title); if (more.title !== text) { more.title = text; more.setAttribute("aria-label", text); } }
      return [node, [heading, ...rows]];
    },
    // O que saiu da tela não fica guardado.
    keep(keys) { const alive = new Set(keys); for (const key of made.keys()) if (!alive.has(key)) made.delete(key); },
  };
}

// O ícone vem do cache do navegador, sem acessar a rede.
const FAVICONS = chrome.runtime.getURL("/_favicon/");
export function favicon(url) {
  return h("img", { class: "favicon", src: `${FAVICONS}?pageUrl=${encodeURIComponent((url || "").toWellFormed())}&size=32`, alt: "", width: 16, height: 16, loading: "lazy", draggable: false });
}

// Deixa em parent exatamente estes filhos, nesta ordem, mexendo só no que mudou de lugar.
// Um filho pode vir como [elemento, filhos dele].
function arrange(parent, children) {
  const nodes = children.map((child) => (Array.isArray(child) ? child[0] : child));
  const keep = new Set(nodes);
  for (const node of [...parent.childNodes]) if (!keep.has(node)) node.remove();
  let at = parent.firstChild;
  for (const node of nodes) {
    if (at && at !== node && at.nextSibling === node) {
      // Quem estava aqui desceu na lista: sai agora e volta na posição nova, em vez de mover todos os outros.
      const moved = at;
      at = node;
      moved.remove();
    }
    if (at === node) at = node.nextSibling; else parent.insertBefore(node, at);
  }
  for (const child of children) if (Array.isArray(child)) arrange(...child);
}

// Troca o conteúdo sem tirar o foco de quem está usando o teclado: volta ao mesmo controle da mesma linha
// ou, se a linha sumiu, à que ficou no lugar dela. Sem nenhum controle, vai para a busca.
export const rowId = (row) => row.dataset.tab ?? row.dataset.session ?? row.dataset.row;
const nameOf = (control) => control.dataset.act || control.id || control.getAttribute("aria-label") || control.textContent;
export function swap(container, children) {
  const rows = () => [...container.querySelectorAll("[data-tab], [data-session], [data-row]")];
  const controls = (root) => [...root.querySelectorAll("button, input, select")].filter((item) => !item.disabled);
  const active = container.contains(document.activeElement) ? document.activeElement : null;
  const row = active?.closest("[data-tab], [data-session], [data-row]");
  const rowAt = row ? rows().indexOf(row) : -1;
  const at = active ? controls(row || container).indexOf(active) : -1;
  const scroll = container.scrollTop;
  arrange(container, children.filter(Boolean));
  if (container.scrollTop !== scroll) container.scrollTop = scroll;
  if (!active || document.activeElement === active) return;
  const now = rows();
  const home = row ? now.find((item) => rowId(item) === rowId(row)) || now[Math.min(rowAt, now.length - 1)] || container : container;
  const options = controls(home);
  // Controle sem nome próprio (uma chave sem id) só pode ser achado pela posição.
  const name = nameOf(active);
  const next = (name && options.find((item) => nameOf(item) === name)) || (row && home.querySelector(".row-main")) || options[Math.min(at, options.length - 1)];
  if (next) next.focus({ preventScroll: true }); else focusHome();
}
// O lugar de onde sempre dá para continuar pelo teclado: a busca ou, dentro de uma ferramenta, o botão de voltar.
export function focusHome() {
  const search = document.querySelector("#search");
  (search?.getClientRects().length ? search : document.querySelector("#back") || search)?.focus({ preventScroll: true });
}

// ---------- avisos ----------
export function notify(message, { error = false, action, duration = action ? 9000 : 4500 } = {}) {
  const region = document.querySelector("#toasts");
  let timer;
  let from = null;
  // Fechar com o teclado no aviso devolve o foco a quem o tinha; se aquele controle já saiu da tela, à busca.
  const close = () => {
    clearTimeout(timer);
    const focused = toast.contains(document.activeElement);
    toast.remove();
    if (!focused) return;
    if (from?.isConnected) from.focus({ preventScroll: true }); else focusHome();
  };
  const start = () => { clearTimeout(timer); timer = setTimeout(close, duration); };
  const hold = () => clearTimeout(timer);
  const enter = ({ relatedTarget }) => { hold(); if (relatedTarget && !toast.contains(relatedTarget)) from = relatedTarget; };
  // Sair com o mouse não vale se o teclado ainda está no aviso, e vice-versa.
  const resume = () => setTimeout(() => { if (!toast.matches(":hover, :focus-within")) start(); });
  const toast = h("div", { class: `toast${error ? " is-error" : ""}`, onpointerenter: hold, onpointerleave: resume, onfocusin: enter, onfocusout: resume },
    h("span", {}, message),
    action && h("button", { type: "button", class: "toast-action", onclick: () => { close(); action.run(); } }, action.label),
    button(t("dismiss"), { name: "close", iconOnly: true, onclick: close }));
  region.replaceChildren(toast);
  start();
}
// As recusas do navegador vêm em inglês; as nossas já dizem o que fazer.
const BROWSER_ERRORS = [
  [/^No (tab|window|group) with id/i, "errGone"],
  [/cannot be edited right now/i, "errMoving"],
  [/quota|QUOTA_BYTES/i, "errQuota"],
  [/receiving end does not exist|message (port|channel) closed|context invalidated/i, "errDisconnected"],
];
export function explain(error) {
  const message = error?.message || String(error);
  if (isOurs(error)) return message;
  const known = BROWSER_ERRORS.find(([pattern]) => pattern.test(message))?.[1];
  return known ? t(known) : t("errRefused", message);
}
export const fail = (error) => notify(explain(error), { error: true });
// Recado deixado para as telas (lib/notice.js).
export const tell = (notice) => notify(notice.error ? explain(failure({ error: notice.text, ours: notice.ours })) : notice.text, { error: notice.error, duration: 12000 });

// As cores são as dos grupos do navegador. value() é a escolhida até agora.
const COLORS = { grey: t("colorGrey"), blue: t("colorBlue"), red: t("colorRed"), yellow: t("colorYellow"), green: t("colorGreen"), pink: t("colorPink"), purple: t("colorPurple"), cyan: t("colorCyan"), orange: t("colorOrange") };
export function swatches(legend, now) {
  let color = now;
  const choice = ([value, label]) => h("label", { class: "swatch", "data-color": value, title: label },
    h("input", { type: "radio", name: "color", value, checked: value === color, "aria-label": label, onchange: () => { color = value; } }));
  return { element: h("fieldset", { class: "swatches" }, h("legend", { class: "sr-only" }, legend), Object.entries(COLORS).map(choice)), value: () => color };
}

// ---------- diálogo ----------
// Devolve null ao cancelar; o texto digitado quando há campo; senão true.
export function ask({ title, text, content, field, confirm = t("confirm"), cancel = t("cancel"), danger = false }) {
  return new Promise((resolve) => {
    const input = field && h("input", { type: "text", class: "input", value: field.value || "", maxLength: 120, "aria-label": field.label });
    const accept = h("button", { type: "submit", value: "ok", class: `btn ${danger ? "btn-danger" : "btn-primary"}` }, confirm);
    const form = h("form", { method: "dialog" },
      h("h2", {}, title), text && h("p", {}, text), input, content,
      h("div", { class: "actions" }, h("button", { type: "submit", value: "cancel", class: "btn btn-ghost", formNoValidate: true }, cancel), accept));
    const dialog = h("dialog", { class: "dialog", "aria-label": title }, form);
    dialog.addEventListener("close", () => {
      const accepted = dialog.returnValue === "ok";
      dialog.remove();
      resolve(accepted ? (input ? input.value.trim() : true) : null);
    });
    document.body.append(dialog);
    dialog.showModal();
    // Enter em qualquer campo confirma: sem isto o primeiro botão do formulário (Cancelar) venceria.
    form.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing || !event.target.matches("input")) return;
      event.preventDefault();
      form.requestSubmit(accept);
    });
    if (!input) return;
    // Só espaços não é um nome: o navegador mostra este aviso e mantém o diálogo aberto.
    const check = () => input.setCustomValidity(field.optional || input.value.trim() ? "" : t("writeName"));
    input.addEventListener("input", check);
    check();
    input.select();
  });
}

// ---------- menu ----------
let dismissed = null;
const openAt = new WeakMap(); // o menu mais novo de cada botão
// point abre o menu onde o mouse está; sem ele, junto do botão.
export function menu(anchor, items, point = null) {
  // O clique no botão do menu aberto já o fechou por ser "fora" dele; não pode abrir de novo.
  // O botão direito em outro ponto da mesma linha pode.
  if (!point && dismissed?.anchor === anchor && performance.now() - dismissed.at < 300) { dismissed = null; return; }
  const entries = items.filter(Boolean);
  const before = document.activeElement;
  const choose = (item) => { element.hidePopover(); dismissed = null; item.run(); };
  const element = h("div", { class: "menu", role: "menu", popover: "auto" }, entries.map((item) => {
    if (item.separator) return h("hr", {});
    if (item.heading) return h("div", { class: "menu-heading", role: "presentation" }, item.heading);
    const radio = "checked" in item;
    return h("button", {
      type: "button", id: item.id, "data-section": item.section, role: radio ? "menuitemradio" : "menuitem", "aria-checked": radio ? String(item.checked) : null,
      "aria-label": item.note ? `${item.label}, ${item.note}` : item.label, "aria-keyshortcuts": item.keys ? spokenKeys(item.keys) : null,
      class: `menu-item${item.danger ? " is-danger" : ""}`, disabled: Boolean(item.disabled), tabIndex: -1, onclick: () => choose(item),
    }, radio ? (item.checked ? icon("check") : item.image || h("span", { class: "icon" })) : item.image || icon(item.name), h("span", {}, item.label), item.note && h("small", {}, item.note), item.keys && keyHint(item.keys));
  }));
  const options = () => [...element.querySelectorAll("button:not(:disabled)")];
  element.addEventListener("keydown", (event) => {
    const list = options();
    const index = list.indexOf(document.activeElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: list.length - 1 }[event.key];
    event.stopPropagation();
    if (event.key === "Tab") element.hidePopover();
    if (next !== undefined) {
      event.preventDefault();
      list.at(next % list.length).focus();
      return;
    }
    // As teclas escritas ao lado valem com o menu aberto. Enter e espaço são da opção em foco.
    const hit = entries.find((item) => item.keys && !item.disabled && !/^(enter|space|arrow\w+)$/.test(item.keys) && matches(event, item.keys));
    if (!hit) return;
    event.preventDefault();
    if (!event.repeat) choose(hit);
  });
  element.addEventListener("beforetoggle", (event) => { if (event.newState === "closed") dismissed = { anchor, at: performance.now() }; });
  element.addEventListener("toggle", (event) => {
    if (event.newState !== "closed") return;
    // Este aviso chega depois: o botão pode já ter outro menu aberto, em outro ponto da linha.
    if (openAt.get(anchor) === element) anchor.setAttribute("aria-expanded", "false");
    const lost = element.contains(document.activeElement) || document.activeElement === document.body;
    element.remove();
    if (!lost) return;
    const back = [before, anchor].find((item) => item !== document.body && item?.getClientRects().length);
    if (back) back.focus({ preventScroll: true }); else focusHome();
  });
  document.body.append(element);
  element.showPopover();
  openAt.set(anchor, element);
  anchor.setAttribute("aria-expanded", "true");
  const box = point ? { left: point.x, right: point.x, top: point.y, bottom: point.y } : anchor.getBoundingClientRect();
  const size = element.getBoundingClientRect();
  const below = box.bottom + 4 + size.height <= innerHeight;
  element.style.left = `${Math.max(8, Math.min(point ? box.left : box.right - size.width, innerWidth - size.width - 8))}px`;
  element.style.top = `${below ? box.bottom + 4 : Math.max(8, box.top - size.height - 4)}px`;
  options()[0]?.focus();
}

// ---------- operações no service worker ----------
export async function send(type, payload) {
  const response = await chrome.runtime.sendMessage({ type, payload });
  if (!response?.ok) throw failure(response, "errNoAnswer");
  // O service worker deixou recado para o caso de esta tela já ter fechado: ela está aqui e vai mostrar. Sai só esse:
  // se a vaga estava com uma falha que ninguém leu, o recado nem entrou, e a falha continua guardada.
  if (response.result?.partial) globalThis.TabHarborNotice.drop("", response.result.message).catch(() => {});
  return response.result;
}
export async function run(type, payload) {
  try {
    const result = await send(type, payload);
    if (result?.message) notify(result.message, result.undo ? { action: { label: t("undo"), run: () => run("tabs.undo") } } : {});
    return result;
  } catch (error) {
    fail(error);
    return null;
  }
}
// Uma lista que vive no service worker: lê, sabe em que pé está e, se a leitura falha, oferece tentar de novo.
// accept guarda a resposta; changed redesenha quem a mostra.
export function createSource({ type, payload = () => undefined, accept, changed, texts: { name, loading, unreadable } }) {
  let status = "loading";
  let latest = 0;
  // Não rejeita: a falha aparece na própria lista. Uma resposta atrasada não cobre a mais nova. Devolve se esta leitura deu certo.
  async function load() {
    const mine = ++latest;
    try {
      const answer = await send(type, payload());
      if (mine === latest) { accept(answer); status = "ready"; }
      return true;
    } catch (error) {
      console.warn("Tab Harbor:", error);
      if (mine === latest) status = "failed";
      return false;
    }
  }
  const reload = () => load().then((read) => { changed(); return read; });
  // A tela de falha fica igual se a nova tentativa também falhar: o botão mostra a espera, e um aviso, o fim dela.
  async function retry({ currentTarget: control }) {
    if (control.hasAttribute("aria-busy")) return;
    control.setAttribute("aria-busy", "true");
    control.lastChild.textContent = t("trying");
    if (!await reload() && status === "failed") notify(t("stillUnreadable"), { error: true });
  }
  return {
    load, reload,
    ready: () => status === "ready",
    failed: () => status === "failed",
    // O que a lista mostra enquanto não há o que listar.
    screen: () => (status === "loading" ? empty(name, loading)
      : empty(name, unreadable, t("unreadableHint"), button(t("tryAgain"), { name: "undo", kind: "primary", "data-act": "retry", onclick: retry }))),
  };
}
export function download(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
