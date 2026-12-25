// Página de configurações: cada campo salva sozinho, só o próprio valor.
import { KEYWORD, ask, button, download, explain, fail, favicon, formatList, formatNumber, h, notify, plural, problem, send, swap, t, tell } from "./ui/dom.js";

const settingsApi = globalThis.TabHarborSettings;
const client = globalThis.TabHarborVideoClient;
const { ALL_SITES, canonicalHostname, originsFor } = globalThis.TabHarborUrl;
const { fold } = globalThis.TabHarborTabs;
const $ = (selector) => document.querySelector(selector);
const main = $("#main");
const search = $("#search");
// Antes de ler os campos: o prazo escolhido precisa existir na lista.
$("#archive-days").append(...settingsApi.ARCHIVE_DAYS.map((days) => h("option", { value: days }, plural("countDays", days))));
const fields = [...document.querySelectorAll("[data-path]")];
const sections = [...main.querySelectorAll("section")];
let settings = settingsApi.getDefaults();
let loaded = false; // enquanto falso, o que está em settings é o padrão, não o que a pessoa escolheu

const readPath = (path) => path.split(".").reduce((value, key) => value?.[key], settings);
const patchFor = (path, value) => path.split(".").reduceRight((inner, key) => ({ [key]: inner }), value);

// ---------- campos ----------
// Campos com vários itens. parse devolve o item na forma em que ele é gravado; refused explica o que ficou de fora.
const TYPES = {
  list: {
    split: (text) => text.split(/[\s,;]+/), parse: canonicalHostname, show: (value) => value.join("\n"),
    refused: (items) => t("refusedDomains", items),
  },
  rates: {
    split: (text) => text.split(/[\s;]+/).flatMap(ratesIn), parse: (item) => Number(item.replace(",", ".").replace(/x$/i, "")), show: (value) => value.map((rate) => formatNumber(rate)).join(" "),
    refused: (items) => t("refusedRates", items),
  },
};
// A vírgula é decimal em "1,5" e separa em "1," e em "0.5,1,2". A que sobra no fim ("1,5, 2") só separa.
function ratesIn(word) {
  const bare = word.replace(/,+$/, "");
  const isDecimal = !bare.includes(".") && /^[^,]*,[^,]+$/.test(bare);
  return isDecimal ? [bare] : bare.split(",");
}
const itemsOf = (field) => TYPES[field.dataset.type].split(field.value).filter(Boolean);
function quote(items) {
  const shown = items.slice(0, 3).map((item) => `“${item.slice(0, 40)}”`).join(", ");
  return items.length > 3 ? t("andMore", shown, items.length - 3) : shown;
}
function fill() {
  for (const field of fields) {
    const value = readPath(field.dataset.path);
    if (field.type === "checkbox") field.checked = value;
    // Não apaga o que a pessoa está digitando quando outra tela muda uma opção.
    else if (field !== document.activeElement || field.dataset.saving) field.value = TYPES[field.dataset.type]?.show(value) ?? value;
  }
  for (const element of document.querySelectorAll("[data-needs]")) element.inert = !readPath(element.dataset.needs);
  globalThis.TabHarborTheme.set(settings.general.theme);
  renderSites();
}
async function save(field) {
  const { path } = field.dataset;
  const type = TYPES[field.dataset.type];
  const items = type && itemsOf(field);
  const value = field.type === "checkbox" ? field.checked : items?.map(type.parse).filter(Boolean) ?? (field.type === "number" ? Number(field.value) : field.value);
  const showSaved = () => { field.value = type?.show(readPath(path)) ?? readPath(path); };
  // Campo numérico com texto inválido chega aqui vazio.
  if (field.type === "number" && !field.value) { showSaved(); notify(t("needsNumber"), { error: true }); return; }
  if (type === TYPES.rates && !value.length) { showSaved(); notify(t("needsRate"), { error: true }); return; }
  field.dataset.saving = "true";
  try {
    settings = await settingsApi.updateStorage(patchFor(path, value));
    loaded = true;
    fill();
    const kept = readPath(path);
    const refused = type ? items.filter((item) => !kept.includes(type.parse(item))) : [];
    if (refused.length) notify(type.refused(quote(refused)), { duration: 8000 });
    else if (field.type === "number" && kept !== value) notify(t("adjusted", formatNumber(kept)));
    else notify(t("saved"), { duration: 1500 });
  } catch (error) { fail(error); fill(); } finally { delete field.dataset.saving; }
}
for (const field of fields) {
  field.addEventListener("change", () => {
    if (field.id === "persistent" && !field.checked) { save(field).then(giveBack).catch(fail); return; }
    if (field.id !== "persistent") { save(field); return; }
    // O pedido precisa sair direto do clique, antes de qualquer espera.
    chrome.permissions.request({ origins: ALL_SITES }).then((granted) => {
      if (granted) return save(field);
      field.checked = false;
      return notify(t("persistentDenied"), { error: true });
    }, (error) => { field.checked = false; fail(error); });
  });
}

// "Todos os sites" desligado: o acesso amplo volta para o navegador. Ele leva junto o de cada site lembrado, que é pedido
// de volta em seguida (o navegador costuma devolver sem perguntar o que já tinha sido dado); o que faltar fica com o botão do site.
async function giveBack() {
  if (settings.videoSpeed.persistent) return; // a gravação falhou, e a opção voltou a aparecer ligada
  // Recusa é normal quando o acesso veio com a instalação, e não desta opção.
  if (!await chrome.permissions.remove({ origins: ALL_SITES }).catch(() => false)) return;
  const sites = Object.keys(settings.videoSpeed.perSite);
  const origins = sites.flatMap(originsFor);
  if (origins.length && !await chrome.permissions.contains({ origins })) await chrome.permissions.request({ origins }).catch(() => false);
  const kept = await Promise.all(sites.map((site) => client.hasSite(site).catch(() => false)));
  await renderSites();
  const lost = kept.filter((has) => !has).length;
  if (lost) notify(plural("sitesNeedAccess", lost), { duration: 8000 });
}

// ---------- sites lembrados ----------
let drawing = 0;
async function renderSites() {
  const mine = ++drawing;
  const entries = Object.entries(settings.videoSpeed.perSite).sort(([a], [b]) => a.localeCompare(b));
  const access = await Promise.all(entries.map(([site]) => client.hasSite(site).catch(() => false)));
  if (mine !== drawing) return;
  const list = $("#site-list");
  if (!entries.length) { swap(list, [h("p", { class: "note" }, t("noSites"))]); return; }
  // O número digitado e ainda não confirmado sobrevive quando outra tela muda uma opção.
  const field = list.contains(document.activeElement) ? document.activeElement : null;
  const typing = field?.dataset.typing;
  // Sair da página não é confirmar: sem a marca, o campo antigo não salva ao perder o foco.
  if (field) delete field.dataset.typing;
  swap(list, entries.map(([site, rule], index) => siteRow(site, rule, access[index])));
  const next = document.activeElement;
  if (typing != null && next.getAttribute("aria-label") === field.getAttribute("aria-label")) { next.value = typing; next.dataset.typing = typing; }
}
const LIVE_OPTIONS = [["", t("liveSame")], ["suggest", t("liveSuggest")], ["reset", t("liveReset")], ["ignore", t("liveIgnore")]];
function siteRow(site, rule, granted) {
  async function patch(change) {
    try {
      const next = await settingsApi.updateStorage({ videoSpeed: { perSite: { [site]: change } } });
      const { rate } = next.videoSpeed.perSite[site];
      if ("rate" in change && rate !== change.rate) notify(t("adjusted", formatNumber(rate))); else notify(t("saved"), { duration: 1500 });
    } catch (error) { fail(error); renderSites(); }
  }
  const allow = () => client.requestSite(site).then((yes) => { if (yes) renderSites(); else notify(t("siteDenied", site), { error: true }); }, fail);
  // O navegador só avisa "change" do que foi digitado: um valor devolvido depois de um redesenho é salvo ao sair do campo.
  function commit() {
    if (rate.dataset.typing == null) return;
    delete rate.dataset.typing;
    if (rate.value) { patch({ rate: Number(rate.value) }); return; }
    notify(t("needsNumber"), { error: true });
    renderSites();
  }
  const rate = h("input", {
    type: "number", class: "input", min: settings.videoSpeed.min, max: settings.videoSpeed.max, step: 0.05, value: rule.rate, "aria-label": t("speedOn", site),
    oninput: () => { rate.dataset.typing = rate.value; },
    onchange: commit, onblur: commit,
  });
  const live = h("select", { class: "input", "aria-label": t("liveOn", site), onchange: (event) => patch({ livePolicy: event.target.value }) },
    LIVE_OPTIONS.map(([value, label]) => h("option", { value, selected: (rule.livePolicy || "") === value }, label)));
  return h("div", { class: "site", "data-row": site },
    favicon(`https://${site}/`), h("strong", {}, site),
    button(t("forgetSite", site), { name: "trash", iconOnly: true, onclick: () => forget(site) }),
    h("div", { class: "site-fields" },
      h("label", {}, t("speed"), rate),
      h("label", {}, t("liveShort"), live),
      !granted && button(t("allowAccess"), { name: "check", kind: "accent", onclick: allow })));
}
async function forget(site) {
  try {
    await settingsApi.removeStorageEntry("videoSpeed.perSite", site);
    // Devolve também o acesso; falha é normal quando ele veio da opção "todos os sites".
    await chrome.permissions.remove({ origins: originsFor(site) }).catch(() => {});
    notify(t("siteForgotten", site));
  } catch (error) { fail(error); }
}

// ---------- navegação e busca ----------
const nav = $("#nav");
const links = sections.map((section) => {
  // Clicar na seção que já está no endereço não muda o endereço: sem isto a busca continuaria na tela.
  const link = h("a", { href: `#${section.id}`, onclick: () => { if (link.hash === location.hash) showSection(); } }, section.querySelector("h2").textContent);
  nav.append(link);
  return link;
});
function showSection() {
  const current = sections.find((section) => `#${section.id}` === location.hash) || sections[0];
  search.value = "";
  for (const item of main.querySelectorAll("[hidden]:not(input)")) item.hidden = false;
  for (const [index, section] of sections.entries()) {
    section.hidden = section !== current;
    if (section === current) links[index].setAttribute("aria-current", "page"); else links[index].removeAttribute("aria-current");
  }
  $("#nothing").hidden = true;
}
search.addEventListener("input", () => {
  const words = fold(search.value).split(/\s+/).filter(Boolean);
  if (!words.length) { showSection(); return; }
  let total = 0;
  for (const [index, section] of sections.entries()) {
    links[index].removeAttribute("aria-current");
    const title = fold(section.querySelector("h2").textContent);
    let shown = 0;
    for (const card of section.querySelectorAll(".card")) {
      const items = [...card.children];
      const matches = items.map((item) => words.every((word) => `${title} ${fold(item.textContent)}`.includes(word)));
      items.forEach((item, position) => { if (item.id !== "file") item.hidden = !matches[position]; });
      card.hidden = !matches.some(Boolean);
      shown += matches.filter(Boolean).length;
    }
    section.hidden = !shown;
    total += shown;
  }
  $("#nothing").hidden = total > 0;
});
window.addEventListener("hashchange", showSection);

// ---------- atalhos ----------
async function renderShortcuts() {
  const commands = await chrome.commands.getAll();
  $("#shortcuts").replaceChildren(...commands.flatMap(({ name, description, shortcut }) => [
    h("dt", {}, name === "_execute_action" ? t("openApp") : description),
    h("dd", {}, shortcut ? h("kbd", {}, shortcut) : h("span", { class: "note" }, t("noShortcut"))),
  ]), h("dt", {}, t("keyAddress", KEYWORD)), h("dd", {}, h("kbd", {}, KEYWORD)));
}
$("#edit-shortcuts").addEventListener("click", () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }).catch(fail));
document.addEventListener("visibilitychange", () => { if (!document.hidden) renderShortcuts().catch(fail); });

// ---------- dados ----------
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isSettings = (value) => isRecord(value) && ["general", "videoSpeed", "adblock"].some((area) => isRecord(value[area]));
// O que a cópia leva além das preferências. As cópias da 2.0 só têm sessões.
const PARTS = [
  { key: "sessions", type: "sessions.add", payload: "sessions", copied: "copySessions", asked: "importSessions", refused: "sessionsNotIn" },
  { key: "spaces", type: "spaces.add", payload: "spaces", copied: "copySpaces", asked: "importSpaces", refused: "spacesNotIn" },
  { key: "archive", type: "archive.add", payload: "entries", copied: "copyArchive", asked: "importArchive", refused: "archiveNotIn" },
];
$("#export").addEventListener("click", async () => {
  try {
    if (!loaded) throw problem("notLoaded");
    const lists = await Promise.all([send("sessions.list"), send("spaces.list"), send("archive.list")]);
    const [{ sessions }, { spaces: listed }, { entries: archive }] = lists;
    const unread = lists.reduce((sum, list) => sum + (list.unread || 0), 0);
    // Em que janela o espaço está só vale neste navegador e agora.
    const spaces = listed.map(({ windowId, parked, ...space }) => space);
    const data = { sessions, spaces, archive };
    download(`tab-harbor-${new Date().toISOString().slice(0, 10)}.json`, { app: "tab-harbor", version: 3, settings, ...data });
    notify(t("exported", formatList([t("copySettings"), ...PARTS.filter(({ key }) => data[key].length).map(({ key, copied }) => plural(copied, data[key].length))]))
      // O que esta versão não lê continua guardado, mas não vai no arquivo: sem dizer, a cópia pareceria completa.
      + (unread ? ` ${plural("exportLeftOut", unread)}` : ""), { duration: unread ? 12000 : 8000 });
  } catch (error) { fail(error); }
});
$("#import").addEventListener("click", () => $("#file").click());
$("#file").addEventListener("change", async (event) => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  try {
    const content = await file.text().catch(() => { throw problem("fileUnreadable"); });
    let data = null;
    try { data = JSON.parse(content); } catch { /* cai no aviso de arquivo desconhecido, logo abaixo */ }
    // Aceita a cópia completa, uma sessão exportada e o arquivo de configurações da 1.x.
    const incoming = [data?.settings, data].find(isSettings);
    const parts = PARTS.filter(({ key }) => Array.isArray(data?.[key]) && data[key].length);
    if (!incoming && !parts.length) throw problem("fileUnknown");
    const asked = formatList([...(incoming ? [t("importSettings")] : []), ...parts.map(({ key, asked: text }) => plural(text, data[key].length))]);
    if (!await ask({ title: t("importTitle"), text: t("importText", asked), confirm: t("importConfirm") })) return;
    const done = [];
    const refused = [];
    if (incoming) {
      const clean = settingsApi.migrate(incoming);
      const allowed = await chrome.permissions.contains({ origins: ALL_SITES });
      const asking = clean.videoSpeed.persistent && !allowed;
      if (asking) clean.videoSpeed.persistent = false;
      await settingsApi.setStorage(clean);
      done.push(t(asking ? "settingsImportedAsk" : "settingsImported"));
    }
    // Uma parte recusada não impede as outras, e o aviso diz o que entrou e o que não.
    for (const { key, type, payload, refused: text } of parts) {
      try { done.push((await send(type, { [payload]: data[key] })).message); } catch (error) { refused.push(t(text, explain(error))); }
    }
    notify([...done, ...refused].join(" "), { error: refused.length > 0, duration: refused.length ? 12000 : 8000 });
  } catch (error) { fail(error); }
});
$("#reset").addEventListener("click", async () => {
  if (!await ask({ title: t("resetTitle"), text: t("resetText"), confirm: t("resetConfirm"), danger: true })) return;
  settingsApi.setStorage(settingsApi.getDefaults()).then(() => notify(t("resetDone")), fail);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[settingsApi.STORAGE_KEY]) return;
  settings = settingsApi.migrate(changes[settingsApi.STORAGE_KEY].newValue);
  loaded = true;
  fill();
});
chrome.permissions.onAdded.addListener(renderSites);
chrome.permissions.onRemoved.addListener(renderSites);

$("#version").textContent = t("optVersion", chrome.runtime.getManifest().version);
showSection();
renderShortcuts().catch(fail);
settingsApi.getStorage().then((stored) => { settings = stored; loaded = true; fill(); document.body.dataset.ready = "true"; }, fail);
// Falha que só o serviço de fundo vê (o bloqueio que não foi aplicado) aparece aqui também.
globalThis.TabHarborNotice.watch(tell);
