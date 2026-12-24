// Página de configurações: cada campo salva sozinho, só o próprio valor.
import { ask, button, download, explain, fail, favicon, formatNumber, h, notify, plural, send, swap } from "./ui/dom.js";

const settingsApi = globalThis.TabHarborSettings;
const client = globalThis.TabHarborVideoClient;
const { ALL_SITES, canonicalHostname, originsFor } = globalThis.TabHarborUrl;
const { fold } = globalThis.TabHarborTabs;
const $ = (selector) => document.querySelector(selector);
const main = $("#main");
const search = $("#search");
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
    separator: /[\s,;]+/, parse: canonicalHostname, show: (value) => value.join("\n"),
    refused: (items) => `Salvo, menos ${items}: escreva só o domínio, como exemplo.com.`,
  },
  rates: {
    separator: /[\s;]+/, parse: (item) => Number(item.replace(",", ".").replace(/x$/i, "")), show: (value) => value.map((rate) => formatNumber(rate)).join(" "),
    refused: (items) => `Salvo, menos ${items}: cabem até 8 números, entre a velocidade mínima e a máxima.`,
  },
};
const NEEDS_NUMBER = "Escreva um número. O valor anterior continua.";
const itemsOf = (field) => field.value.split(TYPES[field.dataset.type].separator).filter(Boolean);
function quote(items) {
  const shown = items.slice(0, 3).map((item) => `“${item.slice(0, 40)}”`).join(", ");
  return items.length > 3 ? `${shown} e mais ${items.length - 3}` : shown;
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
  if (field.type === "number" && !field.value) { showSaved(); notify(NEEDS_NUMBER, { error: true }); return; }
  if (type === TYPES.rates && !value.length) { showSaved(); notify("Escreva pelo menos uma velocidade, como 1,5. As anteriores continuam.", { error: true }); return; }
  field.dataset.saving = "true";
  try {
    settings = await settingsApi.updateStorage(patchFor(path, value));
    loaded = true;
    fill();
    const kept = readPath(path);
    const refused = type ? items.filter((item) => !kept.includes(type.parse(item))) : [];
    if (refused.length) notify(type.refused(quote(refused)), { duration: 8000 });
    else if (field.type === "number" && kept !== value) notify(`Ajustado para ${formatNumber(kept)}, dentro do limite.`);
    else notify("Salvo.", { duration: 1500 });
  } catch (error) { fail(error); fill(); } finally { delete field.dataset.saving; }
}
for (const field of fields) {
  field.addEventListener("change", () => {
    if (field.id !== "persistent" || !field.checked) { save(field); return; }
    // O pedido precisa sair direto do clique, antes de qualquer espera.
    chrome.permissions.request({ origins: ALL_SITES }).then((granted) => {
      if (granted) return save(field);
      field.checked = false;
      return notify("Sem o acesso aos sites, a opção continua desligada.", { error: true });
    }, (error) => { field.checked = false; fail(error); });
  });
}

// ---------- sites lembrados ----------
let drawing = 0;
async function renderSites() {
  const mine = ++drawing;
  const entries = Object.entries(settings.videoSpeed.perSite).sort(([a], [b]) => a.localeCompare(b));
  const access = await Promise.all(entries.map(([site]) => client.hasSite(site)));
  if (mine !== drawing) return;
  const list = $("#site-list");
  if (!entries.length) { swap(list, [h("p", { class: "note" }, "Nenhum site ainda. Abra um vídeo, escolha a velocidade na extensão e ligue “Lembrar neste site”.")]); return; }
  // O número digitado e ainda não confirmado sobrevive quando outra tela muda uma opção.
  const field = list.contains(document.activeElement) ? document.activeElement : null;
  const typing = field?.dataset.typing;
  // Sair da página não é confirmar: sem a marca, o campo antigo não salva ao perder o foco.
  if (field) delete field.dataset.typing;
  swap(list, entries.map(([site, rule], index) => siteRow(site, rule, access[index])));
  const next = document.activeElement;
  if (typing != null && next.getAttribute("aria-label") === field.getAttribute("aria-label")) { next.value = typing; next.dataset.typing = typing; }
}
const LIVE_OPTIONS = [["", "Igual ao geral"], ["suggest", "Perguntar antes"], ["reset", "Manter em 1x"], ["ignore", "Aplicar mesmo assim"]];
function siteRow(site, rule, granted) {
  async function patch(change) {
    try {
      const next = await settingsApi.updateStorage({ videoSpeed: { perSite: { [site]: change } } });
      const { rate } = next.videoSpeed.perSite[site];
      if (change.rate && rate !== change.rate) notify(`Ajustado para ${formatNumber(rate)}, dentro do limite.`); else notify("Salvo.", { duration: 1500 });
    } catch (error) { fail(error); renderSites(); }
  }
  const allow = () => client.requestSite(site).then((yes) => { if (yes) renderSites(); else notify(`Sem a permissão, a velocidade não é aplicada sozinha em ${site}.`, { error: true }); }, fail);
  // O navegador só avisa "change" do que foi digitado: um valor devolvido depois de um redesenho é salvo ao sair do campo.
  function commit() {
    if (rate.dataset.typing == null) return;
    delete rate.dataset.typing;
    if (rate.value) { patch({ rate: Number(rate.value) }); return; }
    notify(NEEDS_NUMBER, { error: true });
    renderSites();
  }
  const rate = h("input", {
    type: "number", class: "input", min: settings.videoSpeed.min, max: settings.videoSpeed.max, step: 0.05, value: rule.rate, "aria-label": `Velocidade em ${site}`,
    oninput: () => { rate.dataset.typing = rate.value; },
    onchange: commit, onblur: commit,
  });
  const live = h("select", { class: "input", "aria-label": `Transmissão ao vivo em ${site}`, onchange: (event) => patch({ livePolicy: event.target.value }) },
    LIVE_OPTIONS.map(([value, label]) => h("option", { value, selected: (rule.livePolicy || "") === value }, label)));
  return h("div", { class: "site", "data-row": site },
    favicon(`https://${site}/`), h("strong", {}, site),
    button(`Esquecer ${site}`, { name: "trash", iconOnly: true, onclick: () => forget(site) }),
    h("div", { class: "site-fields" },
      h("label", {}, "Velocidade", rate),
      h("label", {}, "Ao vivo", live),
      !granted && button("Permitir acesso", { name: "check", kind: "accent", onclick: allow })));
}
async function forget(site) {
  try {
    await settingsApi.removeStorageEntry("videoSpeed.perSite", site);
    // Devolve também o acesso; falha é normal quando ele veio da opção "todos os sites".
    await chrome.permissions.remove({ origins: originsFor(site) }).catch(() => {});
    notify(`${site} foi esquecido.`);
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
    h("dt", {}, name === "_execute_action" ? "Abrir o Tab Harbor" : description),
    h("dd", {}, shortcut ? h("kbd", {}, shortcut) : h("span", { class: "note" }, "sem atalho")),
  ]));
}
$("#edit-shortcuts").addEventListener("click", () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }).catch(fail));
document.addEventListener("visibilitychange", () => { if (!document.hidden) renderShortcuts().catch(fail); });

// ---------- dados ----------
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isSettings = (value) => isRecord(value) && ["general", "videoSpeed", "adblock"].some((area) => isRecord(value[area]));
$("#export").addEventListener("click", async () => {
  try {
    if (!loaded) throw new Error("Suas preferências ainda não foram lidas. Recarregue esta página e exporte de novo.");
    const { sessions } = await send("sessions.list");
    download(`tab-harbor-${new Date().toISOString().slice(0, 10)}.json`, { app: "tab-harbor", version: 2, settings, sessions });
    notify("Cópia exportada.");
  } catch (error) { fail(error); }
});
$("#import").addEventListener("click", () => $("#file").click());
$("#file").addEventListener("change", async (event) => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  try {
    const content = await file.text().catch(() => { throw new Error("Não foi possível ler o arquivo. Confira se ele ainda está na pasta."); });
    let data = null;
    try { data = JSON.parse(content); } catch { /* cai no aviso de arquivo desconhecido, logo abaixo */ }
    // Aceita a cópia completa, uma sessão exportada e o arquivo de configurações da 1.x.
    const incoming = [data?.settings, data].find(isSettings);
    const sessions = Array.isArray(data?.sessions) ? data.sessions : [];
    if (!incoming && !sessions.length) throw new Error("Este arquivo não é uma cópia do Tab Harbor.");
    const parts = [incoming && "substituir suas preferências", sessions.length && `acrescentar ${plural(sessions.length, "sessão", "sessões")}`].filter(Boolean).join(" e ");
    if (!await ask({ title: "Importar este arquivo?", text: `Isto vai ${parts}.`, confirm: "Importar" })) return;
    let message = "Preferências importadas.";
    if (incoming) {
      const clean = settingsApi.migrate(incoming);
      const allowed = await chrome.permissions.contains({ origins: ALL_SITES });
      if (clean.videoSpeed.persistent && !allowed) { clean.videoSpeed.persistent = false; message = "Preferências importadas. Ligue de novo a opção “todos os sites”, que precisa da sua permissão."; }
      await settingsApi.setStorage(clean);
    }
    if (!sessions.length) { notify(message, { duration: 8000 }); return; }
    try {
      const result = await send("sessions.add", { sessions });
      notify(incoming ? `${message} ${result.message}` : result.message, { duration: 8000 });
    } catch (error) {
      if (!incoming) throw error;
      // As preferências já entraram: dizer só "falhou" faria a pessoa repetir tudo.
      notify(`${message} As sessões não entraram: ${explain(error)}`, { error: true, duration: 12000 });
    }
  } catch (error) { fail(error); }
});
$("#reset").addEventListener("click", async () => {
  if (!await ask({ title: "Voltar tudo ao padrão?", text: "Isto desfaz todas as opções, inclusive os sites lembrados e as listas de bloqueio. Suas sessões ficam.", confirm: "Voltar ao padrão", danger: true })) return;
  settingsApi.setStorage(settingsApi.getDefaults()).then(() => notify("As opções voltaram ao padrão."), fail);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[settingsApi.STORAGE_KEY]) return;
  settings = settingsApi.migrate(changes[settingsApi.STORAGE_KEY].newValue);
  loaded = true;
  fill();
});
chrome.permissions.onAdded.addListener(renderSites);
chrome.permissions.onRemoved.addListener(renderSites);

$("#version").textContent = `Versão ${chrome.runtime.getManifest().version}`;
showSection();
renderShortcuts().catch(fail);
settingsApi.getStorage().then((stored) => { settings = stored; loaded = true; fill(); document.body.dataset.ready = "true"; }, fail);
