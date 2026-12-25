// Fechadas há pouco: o que o navegador ainda sabe reabrir, com histórico, até 25 itens.
import { fail, favicon, formatSince, line, menu, notify, plural, run, t } from "./dom.js";

const { searchTabs } = globalThis.TabHarborTabs;
const { hostOf, isNewTab } = globalThis.TabHarborUrl;
const RELOAD_MS = 200;

export function createClosed(ctx) {
  let entries = [];
  let failed = false;
  let timer = null;

  function entryOf({ lastModified, tab, window }) {
    const tabs = tab ? [tab] : window?.tabs || [];
    // Guias vazias não são algo que alguém queira de volta.
    const first = tabs.find(({ url }) => url && !isNewTab(url));
    if (!first) return null;
    const name = first.title || first.url;
    return {
      id: (tab || window).sessionId, url: first.url,
      title: tab ? name : `${plural("closedWindow", tabs.length)}: ${name}`,
      tabs,
      // O navegador conta em segundos, embora a documentação fale em milésimos.
      at: lastModified < 1e11 ? lastModified * 1000 : lastModified,
    };
  }
  // Rejeita, para quem abriu o menu saber por quê; failed fica para a busca avisar que não procurou aqui.
  async function load() {
    try {
      entries = (await chrome.sessions.getRecentlyClosed({ maxResults: chrome.sessions.MAX_SESSION_RESULTS })).map(entryOf).filter((entry) => entry?.id);
      failed = false;
    } catch (error) { failed = true; throw error; }
  }
  const redraw = () => { if (ctx.searching()) ctx.changed("closed"); };
  // Fechar muitas abas de uma vez gera um aviso por aba: uma leitura basta para todas.
  chrome.sessions.onChanged.addListener(() => {
    timer ??= setTimeout(() => { timer = null; load().then(redraw, redraw); }, RELOAD_MS);
  });

  const reopen = (entry) => () => run("tabs.restore", { sessionId: entry.id });
  async function open(anchor) {
    try { await load(); } catch (error) { fail(error); return; }
    if (!entries.length) { notify(t("closedNone")); return; }
    menu(anchor, [{ heading: t("recentlyClosed") }, ...entries.map((entry) => ({ label: entry.title, image: favicon(entry.url), note: formatSince(entry.at), run: reopen(entry) }))]);
  }
  return {
    load, open,
    source: { failed: () => failed },
    // Uma janela fechada é achada por qualquer aba dela; hit é a que casou.
    search: (query) => entries.map((entry) => ({ ...entry, hit: searchTabs(entry.tabs, query)[0] })).filter(({ hit }) => hit),
    found: (entry) => {
      const inside = entry.hit.url !== entry.url;
      return line(`fechada-${entry.id}`, { image: favicon(entry.url), label: entry.title, sub: inside ? t("foundInside", entry.hit.title || entry.hit.url) : hostOf(entry.url), inside, verb: t("reopen"), run: reopen(entry) });
    },
  };
}
