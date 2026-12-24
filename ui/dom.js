// Peças comuns das telas: criação de elementos, ícones, avisos, diálogos e menus.
export const IS_MAC = /mac/i.test(navigator.userAgentData?.platform || navigator.platform);
export const { formatRate, formatDate, formatAgo, formatNumber, formatTime, plural } = globalThis.TabHarborFormat;

const ICONS = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM20 20l-4-4",
  tabs: "M4 8h16v11H4zM4 8V5h7l1.5 3",
  sessions: "M6 4h12v16l-6-4-6 4z",
  video: "M4 5h16v14H4zM10 9l5 3-5 3z",
  shield: "M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z",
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
  anchor: "M12 3.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM12 7.5V20M8 11h8M5 14c0 4 3 6 7 6s7-2 7-6",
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

// O ícone vem do cache do navegador, sem acessar a rede.
export function favicon(url) {
  const source = new URL(chrome.runtime.getURL("/_favicon/"));
  source.searchParams.set("pageUrl", url || "");
  source.searchParams.set("size", "32");
  return h("img", { class: "favicon", src: source.href, alt: "", width: 16, height: 16, loading: "lazy", draggable: false });
}

// Troca o conteúdo sem tirar o foco de quem está usando o teclado: volta ao mesmo controle da mesma linha
// ou, se a linha sumiu, à que ficou no lugar dela. Sem nenhum controle, vai para a busca.
const rowId = (row) => row.dataset.tab ?? row.dataset.session ?? row.dataset.row;
const nameOf = (control) => control.dataset.act || control.id || control.getAttribute("aria-label") || control.textContent;
export function swap(container, children) {
  const rows = () => [...container.querySelectorAll("[data-tab], [data-session], [data-row]")];
  const controls = (root) => [...root.querySelectorAll("button, input, select")].filter((item) => !item.disabled);
  const active = container.contains(document.activeElement) ? document.activeElement : null;
  const row = active?.closest("[data-tab], [data-session], [data-row]");
  const rowAt = row ? rows().indexOf(row) : -1;
  const at = active ? controls(row || container).indexOf(active) : -1;
  const scroll = container.scrollTop;
  container.replaceChildren(...children.filter(Boolean));
  container.scrollTop = scroll;
  if (!active) return;
  const now = rows();
  const home = row ? now.find((item) => rowId(item) === rowId(row)) || now[Math.min(rowAt, now.length - 1)] || container : container;
  const options = controls(home);
  // Controle sem nome próprio (uma chave sem id) só pode ser achado pela posição.
  const name = nameOf(active);
  const next = (name && options.find((item) => nameOf(item) === name)) || (row && home.querySelector(".row-main")) || options[Math.min(at, options.length - 1)];
  (next || document.querySelector("#search"))?.focus({ preventScroll: true });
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
    if (focused) (from?.isConnected ? from : document.querySelector("#search"))?.focus({ preventScroll: true });
  };
  const start = () => { clearTimeout(timer); timer = setTimeout(close, duration); };
  const hold = () => clearTimeout(timer);
  const enter = ({ relatedTarget }) => { hold(); if (relatedTarget && !toast.contains(relatedTarget)) from = relatedTarget; };
  // Sair com o mouse não vale se o teclado ainda está no aviso, e vice-versa.
  const resume = () => setTimeout(() => { if (!toast.matches(":hover, :focus-within")) start(); });
  const toast = h("div", { class: `toast${error ? " is-error" : ""}`, onpointerenter: hold, onpointerleave: resume, onfocusin: enter, onfocusout: resume },
    h("span", {}, message),
    action && h("button", { type: "button", class: "toast-action", onclick: () => { close(); action.run(); } }, action.label),
    button("Dispensar aviso", { name: "close", iconOnly: true, onclick: close }));
  region.replaceChildren(toast);
  start();
}
// As recusas do navegador vêm em inglês; as nossas já dizem o que fazer.
const BROWSER_ERRORS = [
  [/^No (tab|window|group) with id/i, "Esta aba, janela ou grupo não existe mais."],
  [/cannot be edited right now/i, "O navegador está movendo abas. Solte a aba e tente de novo."],
  [/quota|QUOTA_BYTES/i, "Não há espaço para gravar. Exclua sessões antigas e tente de novo."],
  [/receiving end does not exist|message (port|channel) closed|context invalidated/i, "A extensão não respondeu. Feche esta tela e abra de novo."],
];
// Toda mensagem nossa tem acento ou fala de aba; o que não tem veio do navegador, em inglês.
// O trecho entre aspas retas, simples ou duplas, é dado citado por ele, e não conta.
const OURS = /[à-ú]|\baba/i;
export function explain(error) {
  const message = error?.message || String(error);
  const known = BROWSER_ERRORS.find(([pattern]) => pattern.test(message))?.[1];
  return known || (OURS.test(message.replace(/"[^"]*"|'[^']*'/g, "")) ? message : `O navegador recusou a ação. Tente de novo. Detalhe: ${message}`);
}
export const fail = (error) => notify(explain(error), { error: true });

// ---------- diálogo ----------
// Devolve null ao cancelar; o texto digitado quando há campo; senão true.
export function ask({ title, text, field, confirm = "Confirmar", danger = false }) {
  return new Promise((resolve) => {
    const input = field && h("input", { type: "text", class: "input", value: field.value || "", maxLength: 120, "aria-label": field.label });
    const accept = h("button", { type: "submit", value: "ok", class: `btn ${danger ? "btn-danger" : "btn-primary"}` }, confirm);
    const form = h("form", { method: "dialog" },
      h("h2", {}, title), text && h("p", {}, text), input,
      h("div", { class: "actions" }, h("button", { type: "submit", value: "cancel", class: "btn btn-ghost", formNoValidate: true }, "Cancelar"), accept));
    const dialog = h("dialog", { class: "dialog", "aria-label": title }, form);
    dialog.addEventListener("close", () => {
      const accepted = dialog.returnValue === "ok";
      dialog.remove();
      resolve(accepted ? (input ? input.value.trim() : true) : null);
    });
    document.body.append(dialog);
    dialog.showModal();
    if (!input) return;
    // Só espaços não é um nome: o navegador mostra este aviso e mantém o diálogo aberto.
    const check = () => input.setCustomValidity(input.value.trim() ? "" : "Escreva um nome.");
    input.addEventListener("input", check);
    // Enter no campo confirma: sem isto o primeiro botão do formulário (Cancelar) venceria.
    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      form.requestSubmit(accept);
    });
    check();
    input.select();
  });
}

// ---------- menu ----------
let dismissed = null;
export function menu(anchor, items) {
  // O clique no botão do menu aberto já o fechou por ser "fora" dele; não pode abrir de novo.
  if (dismissed?.anchor === anchor && performance.now() - dismissed.at < 300) { dismissed = null; return; }
  const element = h("div", { class: "menu", role: "menu", popover: "auto" }, items.filter(Boolean).map((item) => {
    if (item.heading) return h("div", { class: "menu-heading", role: "presentation" }, item.heading);
    const radio = "checked" in item;
    return h("button", {
      type: "button", role: radio ? "menuitemradio" : "menuitem", "aria-checked": radio ? String(item.checked) : null,
      class: `menu-item${item.danger ? " is-danger" : ""}`, disabled: Boolean(item.disabled), tabIndex: -1,
      onclick: () => { element.hidePopover(); dismissed = null; item.run(); },
    }, radio ? (item.checked ? icon("check") : h("span", { class: "icon" })) : icon(item.name), h("span", {}, item.label));
  }));
  const options = () => [...element.querySelectorAll("button:not(:disabled)")];
  element.addEventListener("keydown", (event) => {
    const list = options();
    const index = list.indexOf(document.activeElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: list.length - 1 }[event.key];
    if (event.key === "Escape") event.stopPropagation();
    if (event.key === "Tab") element.hidePopover();
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    list.at(next % list.length).focus();
  });
  element.addEventListener("beforetoggle", (event) => { if (event.newState === "closed") dismissed = { anchor, at: performance.now() }; });
  element.addEventListener("toggle", (event) => {
    if (event.newState !== "closed") return;
    anchor.setAttribute("aria-expanded", "false");
    if (element.contains(document.activeElement) || document.activeElement === document.body) anchor.focus();
    element.remove();
  });
  document.body.append(element);
  element.showPopover();
  anchor.setAttribute("aria-expanded", "true");
  const box = anchor.getBoundingClientRect();
  const size = element.getBoundingClientRect();
  const below = box.bottom + 4 + size.height <= innerHeight;
  element.style.left = `${Math.max(8, Math.min(box.right - size.width, innerWidth - size.width - 8))}px`;
  element.style.top = `${below ? box.bottom + 4 : Math.max(8, box.top - size.height - 4)}px`;
  options()[0]?.focus();
}

// ---------- operações no service worker ----------
export async function send(type, payload) {
  const response = await chrome.runtime.sendMessage({ type, payload });
  if (!response?.ok) throw new Error(response?.error || "A extensão não respondeu. Tente de novo.");
  return response.result;
}
export async function run(type, payload) {
  try {
    const result = await send(type, payload);
    if (result?.message) notify(result.message, result.undo ? { action: { label: "Desfazer", run: () => run("tabs.undo") } } : {});
    return result;
  } catch (error) {
    fail(error);
    return null;
  }
}
export function download(name, data) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
