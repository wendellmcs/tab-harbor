// Seção Bloqueio: liga, pausa no site atual e mostra o tamanho da lista.
import { button, fail, h, notify, plural, swap, toggle } from "./dom.js";

const settingsApi = globalThis.TabHarborSettings;
const { hostOf } = globalThis.TabHarborUrl;

export function createShield(ctx) {
  let builtIn = null;
  const body = h("div", { class: "list" });
  const element = h("section", { class: "section", "aria-label": "Bloqueio" }, body);
  const site = () => hostOf(ctx.tab?.url);
  // Pausar um site pausa também os subdomínios dele; aqui saem os sites da lista que valem para esta página.
  const pausing = () => ctx.settings.adblock.pausedSites.filter((item) => site() === item || site().endsWith(`.${item}`));

  async function setPaused(paused) {
    const hosts = paused ? [site()] : pausing();
    const tabId = ctx.tab.id;
    try {
      for (const host of hosts) await settingsApi.setListEntry("adblock.pausedSites", host, paused);
      notify(`Bloqueio ${paused ? "pausado" : "ativo"} em ${hosts.join(" e ")}.`, { action: { label: "Recarregar página", run: () => chrome.tabs.reload(tabId).catch(fail) } });
    } catch (error) { fail(error); render(); }
  }
  const setEnabled = (enabled) => settingsApi.updateStorage({ adblock: { enabled } }).catch((error) => { fail(error); render(); });
  function render() {
    const { enabled, customBlock, customAllow, pausedSites } = ctx.settings.adblock;
    const host = site();
    const [paused] = pausing();
    const status = pausedSites.length ? `Ligado, menos em ${plural(pausedSites.length, "site pausado", "sites pausados")}.` : "Ligado em todas as abas.";
    const lists = [
      builtIn != null && plural(builtIn, "domínio na lista incluída", "domínios na lista incluída"),
      customBlock.length > 0 && plural(customBlock.length, "acrescentado por você", "acrescentados por você"),
      customAllow.length > 0 && plural(customAllow.length, "exceção", "exceções"),
    ].filter(Boolean);
    swap(body, [
      h("div", { class: "card" },
        toggle("Bloquear anúncios e rastreadores", { id: "adblock-toggle", checked: enabled, hint: enabled ? status : "Desligado.", onchange: (event) => setEnabled(event.target.checked) }),
        toggle("Pausar neste site", { id: "pause-site", checked: Boolean(paused), disabled: !enabled || !host, hint: paused && paused !== host ? `${host}, pausado junto com ${paused}` : host || "Abra um site para usar esta opção.", onchange: (event) => setPaused(event.target.checked) })),
      h("p", { class: "note" }, `${lists.length ? `${lists.join(" · ")}. ` : ""}É um bloqueio básico: age só neste navegador e não substitui um bloqueador completo.`),
      button("Editar listas", { name: "edit", onclick: () => ctx.openOptions("bloqueio") })]);
  }
  return {
    element, render,
    // Só alimenta a contagem: sem ela a seção continua funcionando.
    async load() {
      try {
        const response = await fetch(chrome.runtime.getURL("rules/filters.json"));
        builtIn = (await response.json()).domains.length;
      } catch (error) { console.warn("Tab Harbor: não foi possível contar a lista de bloqueio.", error.message); }
    },
    tabChanged: render,
    pauseHere: () => setPaused(!pausing().length),
    canPause: () => ctx.settings.adblock.enabled && Boolean(site()),
  };
}
