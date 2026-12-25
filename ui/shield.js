// Seção Bloqueio: liga, pausa no site atual e mostra o tamanho da lista.
import { fail, formatList, h, icon, notify, plural, swap, t, toggle } from "./dom.js";

const settingsApi = globalThis.TabHarborSettings;
const { hostOf } = globalThis.TabHarborUrl;

export function createShield(ctx) {
  let builtIn = null;
  const body = h("div", { class: "list" });
  const element = h("section", { class: "section", "aria-label": t("blocking") }, body);
  const site = () => hostOf(ctx.tab?.url);
  // Pausar um site pausa também os subdomínios dele; aqui saem os sites da lista que valem para esta página.
  const pausing = () => ctx.settings.adblock.pausedSites.filter((item) => site() === item || site().endsWith(`.${item}`));

  async function setPaused(paused) {
    const hosts = paused ? [site()] : pausing();
    const tabId = ctx.tab.id;
    try {
      for (const host of hosts) await settingsApi.setListEntry("adblock.pausedSites", host, paused);
      notify(t(paused ? "blockPausedOn" : "blockActiveOn", formatList(hosts)), { action: { label: t("reloadPage"), run: () => chrome.tabs.reload(tabId).catch(fail) } });
    } catch (error) { fail(error); render(); }
  }
  const setEnabled = (enabled) => settingsApi.updateStorage({ adblock: { enabled } }).catch((error) => { fail(error); render(); });
  function render() {
    const { enabled, customBlock, customAllow, pausedSites } = ctx.settings.adblock;
    const host = site();
    const [paused] = pausing();
    const status = pausedSites.length ? plural("blockOnExcept", pausedSites.length) : t("blockOnAll");
    const lists = [
      builtIn != null && plural("listBuiltIn", builtIn),
      customBlock.length > 0 && plural("listAdded", customBlock.length),
      customAllow.length > 0 && plural("listAllowed", customAllow.length),
    ].filter(Boolean);
    swap(body, [h("div", { class: "tool" },
      h("div", { class: "options" },
        toggle(t("blockAds"), { id: "adblock-toggle", checked: enabled, hint: enabled ? status : t("off"), onchange: (event) => setEnabled(event.target.checked) }),
        toggle(t("pauseHere"), { id: "pause-site", checked: Boolean(paused), disabled: !enabled || !host, hint: paused && paused !== host ? t("pausedWith", host, paused) : host || t("openSiteFirst"), onchange: (event) => setPaused(event.target.checked) }),
        h("button", { type: "button", class: "line-button", id: "edit-lists", onclick: editLists }, icon("edit"), h("span", {}, t("editLists")))),
      h("p", { class: "note" }, `${lists.length ? `${lists.join(" · ")}. ` : ""}${t("blockNote")}`))]);
    ctx.primaryChanged();
  }
  const editLists = () => ctx.openOptions("bloqueio");
  const canPause = () => ctx.settings.adblock.enabled && Boolean(site());
  const pauseHere = () => setPaused(!pausing().length);
  const pauseLabel = () => t(pausing().length ? "resumeHere" : "pauseHere");
  return {
    element, render, pauseHere, canPause,
    primary: () => (canPause() ? { verb: pauseLabel(), run: pauseHere } : null),
    actions: () => [
      { label: pauseLabel(), name: "shield", keys: "p", disabled: !canPause(), run: pauseHere },
      { label: t(ctx.settings.adblock.enabled ? "turnOffBlocking" : "turnOnBlocking"), name: "bolt", run: () => setEnabled(!ctx.settings.adblock.enabled) },
      { separator: true },
      { label: t("editLists"), name: "edit", run: editLists },
    ],
    // Só alimenta a contagem: sem ela a seção continua funcionando.
    async load() {
      try {
        const response = await fetch(chrome.runtime.getURL("rules/filters.json"));
        builtIn = (await response.json()).count;
      } catch (error) { console.warn("Tab Harbor: não foi possível contar a lista de bloqueio.", error.message); }
    },
    tabChanged: render,
  };
}
