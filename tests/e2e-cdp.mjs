// Testes de ponta a ponta em Chrome e Edge de verdade, sobre os mesmos arquivos do pacote.
// Uso: node tests/e2e-cdp.mjs [--browser=chrome|edge] [--suite=basic|video]. Sem opções, roda tudo ao mesmo tempo.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { stage } from "../tools/package.mjs";
import { Browser, serve, silence, until } from "./support/browser.mjs";

function option(name, values) {
  const given = process.argv.filter((item) => item.startsWith(`--${name}=`)).map((item) => item.slice(name.length + 3));
  if (!given.length) return values;
  if (given.length > 1) throw new Error(`--${name} aparece ${given.length} vezes: use uma só, ou nenhuma para rodar tudo.`);
  const [picked] = given;
  if (!values.includes(picked)) throw new Error(`--${name} aceita ${values.join(" ou ")}, não “${picked}”.`);
  return [picked];
}
const unknown = process.argv.slice(2).find((item) => !/^--(browser|suite)=/.test(item));
if (unknown !== undefined) throw new Error(`Opção desconhecida: “${unknown}”. Use --browser=chrome ou --suite=basic, com o sinal de igual.`);
const BROWSERS = option("browser", ["chrome", "edge"]);
const CHOSEN = option("suite", ["basic", "video"]);
const { equal, deepEqual, ok, match } = assert;

const memory = {
  "long.wav": silence(60),
  "pixel.svg": Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'),
};
const server = await serve(import.meta.dirname, memory);
const SITE = `http://127.0.0.1:${server.port}`;
const OTHER = `http://localhost:${server.port}`;
const PLAYER = `${SITE}/test-page.html?src=long.wav`;
const blank = (name) => `${SITE}/iframe-video.html?${name}`;

// ---------- atalhos usados pelas duas suítes ----------
const RATE = "document.querySelector('video').playbackRate";
const settingsOf = (browser) => browser.worker.eval("TabHarborSettings.getStorage()");
const update = (page, patch) => page.eval((value) => TabHarborSettings.updateStorage(value), patch);
const tabsOf = (browser, part) => browser.worker.eval(`chrome.tabs.query({}).then((tabs) => tabs.filter((tab) => (tab.url || tab.pendingUrl || "").includes(${JSON.stringify(part)})))`);
const tabOf = async (browser, part) => (await tabsOf(browser, part))[0];
const activate = (browser, id) => browser.worker.eval(`chrome.tabs.update(${id}, { active: true }).then(() => true)`);
const section = async (page, id) => { await page.click(`[data-section="${id}"]`); await page.until(`document.querySelector('[data-section="${id}"]').hasAttribute("aria-current")`, `seção ${id}`); };
const toast = (page, text) => page.until(`document.querySelector("#toasts").textContent.includes(${JSON.stringify(text)})`, `aviso “${text}”`);
const ready = (page) => page.until("document.body.dataset.ready === 'true'", "tela pronta");
// O popup de verdade, aberto pelo ícone da extensão.
async function openPopup(browser, url) {
  const target = (await browser.targets()).find((item) => item.type === "tab" && item.url.startsWith(url));
  await browser.connection.send("Extensions.triggerAction", { id: browser.extensionId, targetId: target.targetId });
  const info = await until(async () => (await browser.targets()).find((item) => item.url.endsWith("/popup.html")), "popup aberto");
  const popup = await browser.attach(info.targetId);
  await ready(popup);
  return popup;
}
async function panel(browser) { const page = await browser.openExtension("sidepanel.html", { background: true }); await page.viewport(440, 640); await ready(page); return page; }
async function clear(page, selector, value) {
  await page.eval((query) => { const field = document.querySelector(query); field.focus(); field.select?.(); }, selector);
  await page.key("Backspace");
  if (value) await page.type(value);
}
// As listas se redesenham quando algo muda; clicar no meio acertaria a linha errada.
const settle = (page, area = "#app") => page.eval((query) => new Promise((resolve) => {
  let timer;
  const observer = new MutationObserver(arm);
  function arm() { clearTimeout(timer); timer = setTimeout(() => { observer.disconnect(); resolve(true); }, 200); }
  observer.observe(document.querySelector(query), { childList: true, subtree: true });
  arm();
}), area);
const select = async (page, ids) => {
  await settle(page);
  for (const id of ids) {
    await page.eval((tabId) => document.querySelector(`#tab-list [data-tab="${tabId}"] .row-main`).focus(), id);
    await page.key(" ");
  }
};
// Fecha as abas do teste mesmo se ele falhar: uma janela sobrando faria outros testes falharem também.
const tidy = (browser, part, action) => async () => {
  try { await action(); } finally {
    const ids = (await tabsOf(browser, part)).map((tab) => tab.id);
    if (ids.length) await browser.worker.eval(`chrome.tabs.remove(${JSON.stringify(ids)}).then(() => true)`);
  }
};
const scripts = (browser) => browser.worker.eval("scheduleVideoSync().then(() => chrome.scripting.getRegisteredContentScripts()).then((items) => items.length)");
async function rowMenu(page, tabId, item) {
  await settle(page);
  await page.eval((id) => document.querySelector(`#tab-list [data-tab="${id}"] [aria-haspopup=menu]`).setAttribute("data-menu", ""), tabId);
  await page.click(`#tab-list [data-tab="${tabId}"] [data-menu]`);
  await page.press(item, ".menu");
}

// ---------- suíte 1: extensão como a pessoa instala, sem acesso a nenhum site ----------
async function basic(browser, test) {
  await test("instala sem acesso a nenhum site e sem nada automático ligado", async () => {
    const granted = await browser.worker.eval("chrome.permissions.getAll()");
    deepEqual(granted.origins, []);
    const { videoSpeed, adblock } = await settingsOf(browser);
    deepEqual([videoSpeed.persistent, videoSpeed.perSite, adblock.enabled], [false, {}, false]);
  });

  const page = await browser.open(PLAYER);
  // Uma regra que veio da versão anterior, com política própria para transmissões.
  await browser.worker.eval(`TabHarborSettings.updateStorage({ videoSpeed: { perSite: { "127.0.0.1": { rate: 3, enabled: true, livePolicy: "reset" } } } })`);
  await test("ícone abre o popup de verdade e ele controla o vídeo da aba", async () => {
    const popup = await openPopup(browser, PLAYER);
    await popup.until("innerWidth === 440 && innerHeight === 600", "popup de 440 x 600");
    await section(popup, "video");
    await popup.click("[data-rate='1.5']");
    await page.until(`${RATE} === 1.5`, "velocidade aplicada");
    deepEqual(popup.errors, []);
  });
  await test("aviso sobre o vídeo aparece na página", () => page.until("document.querySelector('tab-harbor-overlay')?.shadowRoot.textContent.includes('1,5x')", "aviso"));
  await test("mudar a velocidade atualiza a preferência do site sem apagar o resto dela", async () => {
    const rule = await until(async () => { const { perSite } = (await settingsOf(browser)).videoSpeed; return perSite["127.0.0.1"].rate === 1.5 && perSite["127.0.0.1"]; }, "1,5x gravado");
    deepEqual(rule, { rate: 1.5, enabled: true, livePolicy: "reset" });
    await browser.worker.eval("TabHarborSettings.removeStorageEntry('videoSpeed.perSite', '127.0.0.1')");
  });
  await test("sem permissão, nada roda sozinho em site nenhum", async () => {
    const save = (persistent) => browser.worker.eval(`TabHarborSettings.updateStorage({ videoSpeed: { persistent: ${persistent} } })`);
    await save(true);
    equal(await scripts(browser), 0);
    await save(false);
  });

  const ui = await panel(browser);
  await test("painel sem permissão explica e oferece permitir só este site", async () => {
    const other = await browser.open(`${OTHER}/test-page.html`);
    await section(ui, "video");
    await ui.until("document.querySelector('#allow-site')", "botão Permitir neste site");
    match(await ui.text(".empty"), /localhost/);
    await other.close();
    await section(ui, "tabs");
  });

  await test("lista acompanha as abas sem reabrir", async () => {
    const tab = await browser.open(blank("viva"), { background: true });
    const { id } = await tabOf(browser, "?viva");
    await ui.until(`document.querySelector('#tab-list [data-tab="${id}"]')`, "aba nova na lista");
    await tab.close();
    await ui.until(`!document.querySelector('#tab-list [data-tab="${id}"]')`, "aba sair da lista");
  });

  await test("fechar pela lista e desfazer", async () => {
    await browser.open(blank("desfazer"), { background: true });
    const { id } = await tabOf(browser, "?desfazer");
    await ui.until(`document.querySelector('#tab-list [data-tab="${id}"]')`, "aba na lista");
    await ui.click(`#tab-list [data-tab="${id}"] .btn-icon:last-child`);
    await toast(ui, "1 aba fechada");
    equal((await tabsOf(browser, "?desfazer")).length, 0);
    await ui.press("Desfazer", "#toasts");
    await until(async () => (await tabsOf(browser, "?desfazer")).length === 1, "aba reaberta");
  });

  await test("duplicadas: indicador no ícone, fechamento e desfazer", async () => {
    for (let index = 0; index < 3; index += 1) await browser.open(blank("dup"), { background: true });
    const [active] = await browser.worker.eval("chrome.tabs.query({ active: true })");
    const badge = () => browser.worker.eval(`chrome.action.getBadgeText({ tabId: ${active.id} })`);
    await until(async () => await badge() === "2", "indicador 2");
    await ui.until("document.querySelector('#close-duplicates').textContent.includes('2')", "botão com 2");
    await ui.click("#close-duplicates");
    await until(async () => (await tabsOf(browser, "?dup")).length === 1, "sobrar uma");
    await until(async () => await badge() === "", "indicador vazio");
    await ui.press("Desfazer", "#toasts");
    await until(async () => (await tabsOf(browser, "?dup")).length === 3, "voltarem as três");
    await browser.worker.eval("chrome.tabs.query({ active: true }).then(([tab]) => TabHarborTabsService.closeDuplicates({ windowId: tab.windowId })).then(() => true)");
  });

  await test("sinal de um atalho fica no ícone mesmo com a contagem agendada", async () => {
    const read = () => browser.worker.eval("chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => chrome.action.getBadgeText({ tabId: tab.id }))");
    await browser.worker.eval("scheduleBadgeUpdate(), flash('!')");
    await sleep(600);
    equal(await read(), "!");
    await until(async () => await read() !== "!", "contagem de volta");
  });

  await test("sinal de um atalho não some se a contagem já estava no meio", async () => {
    // A janela nova é a última da contagem e a que está em foco: o sinal entra enquanto a primeira ainda é gravada.
    const shown = await browser.worker.eval(async (url) => {
      const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const { id, tabs: [tab] } = await chrome.windows.create({ url, focused: true });
      await pause(600);
      const { setTitle } = chrome.action;
      chrome.action.setTitle = (details) => pause(150).then(() => setTitle.call(chrome.action, details));
      try {
        const counting = updateBadge();
        await pause(60);
        await flash("!");
        await counting;
        const [front] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        return [front.id === tab.id, await chrome.action.getBadgeText({ tabId: tab.id })];
      } finally {
        chrome.action.setTitle = setTitle;
        await chrome.windows.remove(id);
      }
    }, blank("sinal"));
    deepEqual(shown, [true, "!"]);
  });

  await test("lista se atualiza mesmo com eventos sem parar", async () => {
    const { id } = await tabOf(browser, "?dup");
    await settle(ui);
    await ui.eval(() => { window.held = document.querySelector("#tab-list .row"); });
    await browser.worker.eval(`(globalThis.burst = setInterval(() => chrome.tabs.update(${id}, { muted: (globalThis.flip = !globalThis.flip) }), 30), true)`);
    await sleep(900);
    const redrawn = await ui.eval("!window.held.isConnected");
    await browser.worker.eval(`(clearInterval(globalThis.burst), chrome.tabs.update(${id}, { muted: false }).then(() => true))`);
    ok(redrawn);
  });

  await test("segurar Delete fecha uma aba só", async () => {
    for (let index = 0; index < 3; index += 1) await browser.open(blank(`presa${index}`), { background: true });
    const [first] = await tabsOf(browser, "?presa");
    await ui.until(`document.querySelector('#tab-list [data-tab="${first.id}"]')`, "abas na lista");
    await settle(ui);
    await ui.eval((id) => document.querySelector(`#tab-list [data-tab="${id}"] .row-main`).focus(), first.id);
    const hold = (type, autoRepeat = false) => ui.send("Input.dispatchKeyEvent", { type, key: "Delete", code: "Delete", windowsVirtualKeyCode: 46, autoRepeat });
    await hold("rawKeyDown");
    await until(async () => (await tabsOf(browser, "?presa")).length === 2, "uma aba fechada");
    await settle(ui);
    ok(await ui.eval("document.activeElement.matches('.row-main')"));
    for (let index = 0; index < 3; index += 1) { await hold("rawKeyDown", true); await sleep(200); }
    await hold("keyUp");
    const left = await tabsOf(browser, "?presa");
    await browser.worker.eval(`TabHarborTabsService.close({ ids: ${JSON.stringify(left.map((tab) => tab.id))} }).then(() => true)`);
    equal(left.length, 2);
  });

  await test("preferência da lista vale na tela mesmo se não der para gravar", async () => {
    await ui.eval(() => { Storage.prototype.realSet = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new Error("cota"); }; });
    try {
      await ui.press("Organizar a lista", ".toolbar");
      await ui.press("Ordem no navegador", ".menu");
      await ui.until("document.querySelector('#tab-list .group-title').textContent.startsWith('Esta janela')", "lista por janela", 3000);
      await toast(ui, "não será lembrada");
    } finally { await ui.eval(() => { Storage.prototype.setItem = Storage.prototype.realSet; delete Storage.prototype.realSet; }); }
    await ui.press("Organizar a lista", ".toolbar");
    await ui.press("Site", ".menu");
  });

  await test("menu do botão direito não congela a lista", async () => {
    await settle(ui);
    const point = await ui.eval(() => { window.held = document.querySelector("#tab-list .row"); const box = window.held.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; });
    // Só o apertar: é o que a tela recebe no Mac quando o menu do navegador abre.
    await ui.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "right", clickCount: 1 });
    await ui.eval((at) => { document.elementFromPoint(at.x, at.y).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); }, point);
    const extra = await browser.open(blank("direito"), { background: true });
    await ui.until("!window.held.isConnected", "lista viva", 3000);
    await ui.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "right", clickCount: 1 });
    await extra.close();
  });

  await test("aba que ainda não tem endereço não oferece copiar", async () => {
    const { id } = await tabOf(browser, "?dup");
    await ui.eval((tabId) => {
      window.realQuery = chrome.tabs.query;
      chrome.tabs.query = (filter) => window.realQuery.call(chrome.tabs, filter).then((tabs) => tabs.map((tab) => (tab.id === tabId ? { ...tab, url: "", title: "Sem endereço" } : tab)));
    }, id);
    try {
      await browser.worker.eval(`chrome.tabs.update(${id}, { muted: true }).then(() => chrome.tabs.update(${id}, { muted: false })).then(() => true)`);
      await ui.until(`document.querySelector('#tab-list [data-tab="${id}"] .row-title').textContent === 'Sem endereço'`, "aba sem endereço");
      await settle(ui);
      await ui.eval((tabId) => document.querySelector(`#tab-list [data-tab="${tabId}"] [aria-haspopup=menu]`).click(), id);
      equal(await ui.eval(() => [...document.querySelectorAll(".menu button")].find((item) => item.textContent === "Copiar endereço").disabled), true);
      await ui.key("Escape");
    } finally {
      await ui.eval(() => { chrome.tabs.query = window.realQuery; });
      await browser.worker.eval(`chrome.tabs.update(${id}, { muted: true }).then(() => chrome.tabs.update(${id}, { muted: false })).then(() => true)`);
    }
    await ui.until("![...document.querySelectorAll('#tab-list .row-title')].some((item) => item.textContent === 'Sem endereço')", "lista normal");
  });

  await test("menu da aba: fixar, silenciar e soltar", async () => {
    const { id } = await tabOf(browser, "?dup");
    const read = () => browser.worker.eval(`chrome.tabs.get(${id})`);
    await rowMenu(ui, id, "Fixar");
    await until(async () => (await read()).pinned, "aba fixada");
    await rowMenu(ui, id, "Silenciar");
    await until(async () => (await read()).mutedInfo.muted, "aba sem som");
    await rowMenu(ui, id, "Soltar");
    await until(async () => !(await read()).pinned, "aba solta");
  });

  await test("agrupar por site, e ordenar sem desmanchar o grupo", async () => {
    await browser.open(`${OTHER}/iframe-video.html?z`, { background: true });
    await browser.open(`${OTHER}/iframe-video.html?a`, { background: true });
    await ui.click("#group-by-site");
    await toast(ui, "Abas organizadas em 2 grupos");
    const groups = () => browser.worker.eval("chrome.tabGroups.query({}).then((items) => items.map((item) => item.title).sort())");
    deepEqual(await groups(), ["127.0.0.1", "localhost"]);
    await browser.worker.eval("chrome.tabs.query({ active: true }).then(([tab]) => TabHarborTabsService.sort({ windowId: tab.windowId, by: 'title' })).then(() => true)");
    deepEqual(await groups(), ["127.0.0.1", "localhost"]);
    const ids = (await tabsOf(browser, "localhost")).map((tab) => tab.groupId);
    equal(new Set(ids).size, 1);
    ok(ids[0] >= 0);
  });

  await test("seleção múltipla pelo teclado e fechamento em lote", async () => {
    const wanted = await tabsOf(browser, "localhost");
    await select(ui, wanted.map((tab) => tab.id));
    await ui.until("document.querySelector('.bar-count')?.textContent === '2 selecionadas'", "contagem");
    await ui.click("#close-selected");
    await until(async () => (await tabsOf(browser, "localhost")).length === 0, "abas fechadas");
    await ui.until("!document.querySelector('.bar-count')", "seleção limpa");
  });

  await test("suspender, mover para outra janela e reunir", async () => {
    const { id } = await tabOf(browser, "?dup");
    const call = (name, payload) => browser.worker.eval(`TabHarborTabsService.${name}(${JSON.stringify(payload)})`);
    match((await call("suspend", { ids: [id] })).message, /1 aba suspensa/);
    const moved = await tabOf(browser, "?desfazer");
    const windows = () => browser.worker.eval("chrome.windows.getAll().then((all) => all.length)");
    const before = await windows();
    await call("toWindow", { ids: [moved.id] });
    equal(await windows(), before + 1);
    await call("merge", { windowId: moved.windowId });
    equal(await windows(), before);
  });

  await test("filtrar tira da seleção o que deixou de aparecer", async () => {
    const [sleeping] = await browser.worker.eval("chrome.tabs.query({ discarded: true })");
    await select(ui, [sleeping.id, (await tabOf(browser, "?desfazer")).id]);
    await ui.until("document.querySelector('.bar-count')?.textContent === '2 selecionadas'", "duas selecionadas");
    await ui.click("[data-filter='suspended']");
    await ui.until("document.querySelector('.bar-count')?.textContent === '1 selecionada'", "só a que aparece");
    await ui.press("Cancelar seleção", ".bar");
    await ui.click("[data-filter='all']");
  });
  await test("desfazer que falha em parte guarda o resto para uma nova tentativa", async () => {
    const closed = [{ url: blank("volta"), windowId: -5, index: 0 }, { url: "http://[", windowId: -5, index: 1 }];
    const undo = () => browser.worker.eval("TabHarborTabsService.undo()");
    await browser.worker.eval(`chrome.storage.session.set({ tabHarborLastClosed: ${JSON.stringify(closed)} })`);
    equal((await undo()).message, "1 aba reaberta; 1 não abriu.");
    await assert.rejects(undo, /não reabriu essas abas/);
    equal((await tabsOf(browser, "?volta")).length, 1);
    deepEqual(await browser.worker.eval("chrome.storage.session.get('tabHarborLastClosed')"), {});
  });

  await test("dois desfazer ao mesmo tempo não se atropelam", async () => {
    const closed = [{ url: blank("dupla"), windowId: -5, index: 0 }, { url: "http://[", windowId: -5, index: 1 }];
    const results = await browser.worker.eval(`chrome.storage.session.set({ tabHarborLastClosed: ${JSON.stringify(closed)} })
      .then(() => Promise.allSettled([TabHarborTabsService.undo(), TabHarborTabsService.undo()]))
      .then((all) => all.map(({ value, reason }) => value?.message || reason.message))`);
    deepEqual(results, ["1 aba reaberta; 1 não abriu.", "O navegador não reabriu essas abas. Procure no histórico."]);
    equal((await tabsOf(browser, "?dupla")).length, 1);
  });
  // Troca uma função do navegador só durante a ação, para imitar uma falha dele.
  const withStub = (path, stub, action) => browser.worker.eval(`(async () => {
    const [area, name] = ${JSON.stringify(path.split("."))};
    const real = chrome[area][name];
    chrome[area][name] = ${stub};
    try { return await ${action}; } finally { chrome[area][name] = real; }
  })()`);
  await test("mover aba fixada: continua fixada, e avisa se não der", async () => {
    const { id } = await tabOf(browser, "?dupla");
    const move = `TabHarborTabsService.toWindow({ ids: [${id}] }).then(({ message }) => message)`;
    await browser.worker.eval(`chrome.tabs.update(${id}, { pinned: true }).then(() => true)`);
    equal(await browser.worker.eval(move), "1 aba movida para outra janela.");
    equal((await tabOf(browser, "?dupla")).pinned, true);
    equal(await withStub("tabs.update", "() => Promise.reject(new Error('recusado'))", move), "1 aba movida para outra janela; 1 deixou de ser fixada.");
    await browser.worker.eval(`TabHarborTabsService.close({ ids: [${id}] }).then(() => true)`);
  });
  await test("aba escolhida na busca continua selecionada, mesmo de outra janela", async () => {
    const windowId = await browser.worker.eval(`chrome.windows.create({ url: ${JSON.stringify(blank("longe"))}, focused: false }).then((created) => created.id)`);
    const { id } = await tabOf(browser, "?longe");
    const badge = "document.querySelector('[data-section=tabs] b').textContent";
    const total = await ui.eval(badge);
    await clear(ui, "#search", "longe");
    await ui.until(`document.querySelector('.main [data-tab="${id}"]')`, "aba na busca");
    await settle(ui);
    await ui.eval((tabId) => document.querySelector(`.main [data-tab="${tabId}"] .row-main`).focus(), id);
    await ui.key(" ");
    await ui.until("document.querySelector('.main .is-selected')", "marcada na busca");
    await clear(ui, "#search");
    await ui.until("document.querySelector('.bar-count')?.textContent === '1 selecionada'", "seleção mantida na lista");
    ok(Number(await ui.eval(badge)) > Number(total));
    await ui.press("Cancelar seleção", ".bar");
    await ui.until(`!document.querySelector('#tab-list [data-tab="${id}"]')`, "lista de volta a esta janela");
    equal(await ui.eval(badge), total);
    await browser.worker.eval(`chrome.windows.remove(${windowId}).then(() => true)`);
  });
  await test("redesenho devolve o foco à mesma chave, mesmo sem nome próprio", async () => {
    equal(await ui.eval(async () => {
      const { swap, toggle } = await import("./ui/dom.js");
      const box = document.body.appendChild(document.createElement("div"));
      const draw = () => swap(box, [toggle("Uma", {}), toggle("Outra", {})]);
      draw();
      box.querySelectorAll("input")[1].focus();
      draw();
      const index = [...box.querySelectorAll("input")].indexOf(document.activeElement);
      box.remove();
      return index;
    }), 1);
  });
  await test("quando a última linha some, o foco vai para o que ficou no lugar", async () => {
    equal(await ui.eval(async () => {
      const { button, empty, h, swap } = await import("./ui/dom.js");
      const box = document.body.appendChild(document.createElement("div"));
      swap(box, [h("div", { "data-row": "1" }, button("Excluir"))]);
      box.querySelector("button").focus();
      swap(box, [empty("tabs", "Nada", "", button("Recomeçar"))]);
      const name = document.activeElement.textContent;
      box.remove();
      return name;
    }), "Recomeçar");
  });
  await test("se não sobrar nenhum controle, o foco vai para a busca", async () => {
    equal(await ui.eval(async () => {
      const { button, empty, h, swap } = await import("./ui/dom.js");
      const box = document.body.appendChild(document.createElement("div"));
      swap(box, [h("div", { "data-row": "1" }, button("Excluir"))]);
      box.querySelector("button").focus();
      swap(box, [empty("tabs", "Nada", "")]);
      box.remove();
      return document.activeElement.id;
    }), "search");
  });
  await test("dispensar um aviso devolve o foco a quem o tinha", async () => {
    deepEqual(await ui.eval(async () => {
      const { button, notify } = await import("./ui/dom.js");
      const before = document.body.appendChild(button("Antes"));
      const dismiss = () => { const item = document.querySelector("#toasts [aria-label='Dispensar aviso']"); item.focus(); return item; };
      before.focus();
      notify("um");
      dismiss().click();
      const kept = document.activeElement === before;
      notify("dois");
      const second = dismiss();
      // Voltar de outra janela com o foco no aviso não diz de onde ele veio.
      second.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      second.click();
      const returned = document.activeElement === before;
      notify("três");
      const third = dismiss();
      before.remove();
      third.click();
      return [kept, returned, document.activeElement.id];
    }), [true, true, "search"]);
  });
  await test("recusa do navegador em inglês chega explicada; as nossas, intactas", async () => {
    const explained = (texts) => ui.eval(async (list) => { const { explain } = await import("./ui/dom.js"); return list.map((text) => explain(new Error(text))); }, texts);
    const foreign = ["Tabs can only be moved to and from normal windows.", "No current window", "Unexpected end of JSON input", `Unexpected token 'S', "Sessões" is not valid JSON`, "Unexpected token 'ç', ...\"  açaí\" is not valid JSON"];
    deepEqual(await explained(foreign), foreign.map((text) => `O navegador recusou a ação. Tente de novo. Detalhe: ${text}`));
    // Todas as mensagens de erro escritas no código, para nenhuma nossa passar por recusa do navegador.
    const root = join(import.meta.dirname, "..");
    const files = ["background.js", "options.js", ...["lib", "ui", "content"].flatMap((folder) => readdirSync(join(root, folder)).map((file) => join(folder, file)))].filter((file) => file.endsWith(".js"));
    const own = files.flatMap((file) => [...readFileSync(join(root, file), "utf8").matchAll(/Error\(["`]([^"`]+)["`]/g)].map(([, text]) => text)).filter((text) => !text.startsWith("Lista de filtros"));
    ok(own.length > 20);
    deepEqual(await explained(own), own);
  });

  await test("busca acha abas e executa ações pelo teclado", async () => {
    await clear(ui, "#search", "teste de video");
    await ui.until("document.querySelector('.is-target .row-title')?.textContent.includes('Página de teste')", "aba encontrada sem acento");
    await clear(ui, "#search", ">tema claro");
    await ui.key("Enter");
    await until(async () => (await settingsOf(browser)).general.theme === "light", "tema gravado");
    await ui.until("document.documentElement.dataset.theme === 'light' && !document.querySelector('#search').value", "tema aplicado");
    await clear(ui, "#search", "nada-com-este-nome");
    await ui.until("document.querySelector('.main .empty')", "resultado vazio");
    await ui.key("Escape");
    await ui.until("!document.querySelector('#search').value", "busca limpa");
  });

  await test("sessão guarda fixadas e grupos, e reabre igual", tidy(browser, "?peca", async () => {
    const { windowId } = await browser.worker.eval(`chrome.windows.create({ url: ${JSON.stringify([blank("peca1"), blank("peca2"), blank("peca3")])} }).then(async (created) => {
      const tabs = await chrome.tabs.query({ windowId: created.id });
      await chrome.tabs.update(tabs[0].id, { pinned: true });
      const groupId = await chrome.tabs.group({ tabIds: [tabs[1].id, tabs[2].id], createProperties: { windowId: created.id } });
      await chrome.tabGroups.update(groupId, { title: "Estudo", color: "purple" });
      return { windowId: created.id };
    })`);
    await until(async () => (await tabsOf(browser, "?peca3"))[0]?.status === "complete", "abas carregadas");
    const { id } = await browser.worker.eval(`TabHarborSessionsService.save({ name: "Pesquisa", windowId: ${windowId} })`);
    const closeWindow = (id) => browser.worker.eval(`chrome.tabs.query({ windowId: ${id} }).then((tabs) => TabHarborTabsService.close({ ids: tabs.map((tab) => tab.id) }))`);
    equal((await closeWindow(windowId)).message, "3 abas fechadas.");
    await section(ui, "sessions");
    await ui.click(`[data-session="${id}"] .session-open`);
    const tabs = await until(async () => { const found = await tabsOf(browser, "?peca"); return found.length === 3 && found[2].groupId >= 0 && found; }, "sessão reaberta");
    deepEqual(tabs.map((tab) => tab.pinned), [true, false, false]);
    equal(tabs[1].groupId, tabs[2].groupId);
    const group = await browser.worker.eval(`chrome.tabGroups.get(${tabs[1].groupId})`);
    deepEqual([group.title, group.color], ["Estudo", "purple"]);
  }));

  await test("sessão: fechar uma aba no meio da reabertura não embaralha as outras", tidy(browser, "?meio", async () => {
    const names = ["meio1", "meio2", "meio3"];
    const session = { id: "meio", name: "Meio", createdAt: 1, windows: [{ groups: [{ title: "G", color: "red" }], tabs: names.map((name, index) => ({ url: blank(name), ...(index === 1 ? { pinned: true } : { group: 0 }) })) }] };
    await browser.worker.eval(`TabHarborSessionsService.add({ sessions: [${JSON.stringify(session)}] }).then(() => true)`);
    const closesFirst = "async (options) => { const made = await real.call(chrome.windows, options); await chrome.tabs.remove(made.tabs[0].id); return made; }";
    await withStub("windows.create", closesFirst, "TabHarborSessionsService.open({ id: 'meio' })");
    const tabs = await tabsOf(browser, "?meio");
    deepEqual(tabs.map((tab) => [(tab.url || tab.pendingUrl).split("?")[1], tab.pinned, tab.groupId >= 0]), [["meio2", true, false], ["meio3", false, true]]);
    const refused = await withStub("tabs.group", "() => Promise.reject(new Error('recusado'))", "TabHarborSessionsService.open({ id: 'meio' })");
    deepEqual(refused, { partial: true, message: "3 abas abertas; 1 grupo não foi refeito." });
    await browser.worker.eval("TabHarborSessionsService.remove({ id: 'meio' }).then(() => true)");
  }));

  await test("sessão reaberta pela metade: o popup fica aberto para o aviso ser lido", tidy(browser, "?metade", async () => {
    const session = { id: "metade", name: "Metade", createdAt: 1, windows: [{ groups: [{ title: "G", color: "red" }], tabs: [{ url: blank("metade"), group: 0 }] }] };
    await browser.worker.eval(`TabHarborSessionsService.add({ sessions: [${JSON.stringify(session)}] }).then(() => true)`);
    await activate(browser, (await tabOf(browser, "test-page.html?src=long.wav")).id);
    const popup = await openPopup(browser, PLAYER);
    await section(popup, "sessions");
    await browser.worker.eval("globalThis.realGroup = chrome.tabs.group; chrome.tabs.group = () => Promise.reject(new Error('recusado')); true");
    try {
      await popup.click("[data-session='metade'] .session-open");
      await toast(popup, "1 grupo não foi refeito");
      await sleep(300);
      ok((await browser.targets()).some((item) => item.url.endsWith("/popup.html")), "o popup se fechou");
      const { windowId } = await tabOf(browser, "?metade");
      equal(await browser.worker.eval(`chrome.windows.get(${windowId}).then((item) => item.focused)`), false);
      await browser.worker.eval(`chrome.windows.remove(${windowId}).then(() => true)`);
    } finally { await browser.worker.eval("chrome.tabs.group = globalThis.realGroup; true"); }
    // Reaberta inteira, a janela nova vem para a frente e o popup sai do caminho.
    await popup.click("[data-session='metade'] .session-open");
    await until(async () => !(await browser.targets()).some((item) => item.url.endsWith("/popup.html")), "popup fechado");
    const { windowId } = await until(() => tabOf(browser, "?metade"), "sessão reaberta");
    await browser.worker.until(`chrome.windows.get(${windowId}).then((item) => item.focused)`, "janela nova na frente");
    await browser.worker.eval(`chrome.windows.remove(${windowId}).then(() => TabHarborSessionsService.remove({ id: "metade" })).then(() => true)`);
  }));

  await test("sessão: salvar pela tela, renomear, excluir e desfazer", async () => {
    await clear(ui, "#session-name", "Trabalho");
    await ui.click("#save-session");
    await toast(ui, "Sessão salva");
    const list = () => browser.worker.eval("TabHarborSessionsService.list().then(({ sessions }) => sessions)");
    const saved = (await list()).find((item) => item.name === "Trabalho");
    await ui.click(`[data-session="${saved.id}"] [aria-haspopup=menu]`);
    await ui.press("Renomear", ".menu");
    await clear(ui, ".dialog input", "   ");
    await ui.key("Enter");
    ok(await ui.eval("document.querySelector('.dialog').open && !document.querySelector('.dialog input').checkValidity()"), "nome só com espaços foi aceito");
    await clear(ui, ".dialog input", "Trabalho novo");
    await ui.key("Enter");
    await until(async () => (await list()).some((item) => item.name === "Trabalho novo"), "nome novo");
    await ui.click(`[data-session="${saved.id}"] [aria-haspopup=menu]`);
    await ui.press("Excluir", ".menu");
    await until(async () => !(await list()).some((item) => item.id === saved.id), "sessão excluída");
    await ui.press("Desfazer", "#toasts");
    await until(async () => (await list()).some((item) => item.id === saved.id), "sessão de volta");
  });

  // Troca a resposta do service worker a um pedido da tela e anota o que foi pedido.
  const answer = (type, reply) => ui.eval(`{
    window.realSend ??= chrome.runtime.sendMessage;
    window.asked = [];
    chrome.runtime.sendMessage = (message) => message.type !== ${JSON.stringify(type)} ? window.realSend.call(chrome.runtime, message)
      : (window.asked.push(message.payload), new Promise((resolve) => setTimeout(resolve, 300, ${JSON.stringify(reply)})));
  }`);
  const answerForReal = () => ui.eval("{ chrome.runtime.sendMessage = window.realSend; }");
  await test("salvar e abrir sessão: clique repetido não duplica, e pedidos diferentes não se perdem", async () => {
    try {
      await answer("sessions.save", { ok: true, result: {} });
      await ui.eval("for (const id of ['save-session', 'save-session', 'save-all', 'save-all']) document.getElementById(id).click()");
      const { windowId } = await tabOf(browser, "sidepanel.html");
      deepEqual((await ui.eval("window.asked")).map((item) => item.windowId ?? "todas"), [windowId, "todas"]);
      await clear(ui, "#session-name", "Trabalho");
      await sleep(400);
      equal(await ui.eval("document.querySelector('#session-name').value"), "Trabalho", "o nome digitado durante a gravação sumiu");
      await clear(ui, "#session-name", "");
      await answer("sessions.open", { ok: true, result: {} });
      await ui.eval("{ const open = document.querySelector('.session-open:not(:disabled)'); open.click(); open.click(); }");
      equal(await ui.eval("window.asked.length"), 1);
      await sleep(400);
    } finally { await answerForReal(); }
  });
  await test("sessões ilegíveis: tentar de novo mostra que está tentando e que falhou", async () => {
    const retry = "[...document.querySelectorAll('.section .empty button')].at(-1)";
    try {
      await answer("sessions.list", { ok: false, error: "Falha de leitura." });
      await browser.worker.eval("TabHarborSessionsService.save({ name: 'Mais uma' }).then(() => true)");
      await ui.until("document.querySelector('.section .empty')?.textContent.includes('Não foi possível ler as sessões')", "tela de falha");
      ok(!(await ui.text(".section .empty")).includes("continuam guardadas"), "a tela promete o que não sabe");
      await ui.eval(`${retry}.focus()`);
      await ui.key("Enter", { text: "\r" });
      equal(await ui.eval(`${retry}.getAttribute("aria-busy")`), "true");
      await toast(ui, "Ainda não foi possível");
      ok(await ui.eval(`document.activeElement === ${retry} && !${retry}.hasAttribute("aria-busy")`), "o botão volta com o foco");
    } finally { await answerForReal(); }
    await ui.eval(`${retry}.click()`);
    await ui.until("Boolean(document.querySelector('[data-session]'))", "lista de volta");
  });
  await test("sessão com página interna: o cartão avisa antes de abrir", async () => {
    const session = { id: "interna", name: "Interna", createdAt: 1, windows: [{ groups: [], tabs: [{ url: blank("interna") }, { url: "chrome://settings/" }] }] };
    await browser.worker.eval(`TabHarborSessionsService.add({ sessions: [${JSON.stringify(session)}] }).then(() => true)`);
    await ui.until("document.querySelector('[data-session=interna] .row-sub')?.textContent.includes('2 abas · 1 não reabre')", "aviso no cartão");
    deepEqual(await browser.worker.eval("TabHarborSessionsService.open({ id: 'interna' })"), { partial: false, message: "1 aba aberta." });
    const { windowId } = await tabOf(browser, "?interna");
    await browser.worker.eval(`chrome.windows.remove(${windowId}).then(() => TabHarborSessionsService.remove({ id: "interna" })).then(() => true)`);
  });

  await test("sessão que esta versão não sabe ler: a tela avisa e nenhuma gravação a apaga", async () => {
    const stored = "chrome.storage.local.get('tabHarborSessionsV2').then((data) => data.tabHarborSessionsV2)";
    const keep = await browser.worker.eval(stored);
    const future = { id: "futura", formato: 3 };
    const put = (value) => browser.worker.eval(`chrome.storage.local.set({ tabHarborSessionsV2: ${JSON.stringify(value)} }).then(() => true)`);
    try {
      await put({ ...keep, sessions: [future, ...keep.sessions] });
      await ui.until("document.querySelector('.section')?.textContent.includes('1 sessão não pôde ser lida por esta versão e continua guardada')", "aviso na tela");
      for (const name of ["Um", "Dois"]) await browser.worker.eval(`TabHarborSessionsService.rename({ id: ${JSON.stringify(keep.sessions[0].id)}, name: "${name}" })`);
      const { sessions } = await browser.worker.eval(stored);
      deepEqual([sessions.length, sessions[0].name, sessions.at(-1)], [keep.sessions.length + 1, "Dois", future]);
    } finally { await put(keep); }
  });
  await test("sessões da versão 1.x entram na nova sem apagar a chave antiga", async () => {
    const old = [{ id: "antiga", name: "Da 1.2.0", createdAt: 1700000000000, tabs: [{ url: "https://example.com/", title: "Exemplo" }, { url: "chrome://settings/", title: "Interna" }] }];
    const sessions = await browser.worker.eval(`chrome.storage.local.get("tabHarborSessionsV2").then(async (keep) => {
      // A antiga primeiro, como em uma atualização: o painel aberto lê assim que a nova some.
      await chrome.storage.local.set({ tabHarborSessions: ${JSON.stringify(old)} });
      await chrome.storage.local.remove("tabHarborSessionsV2");
      const { sessions } = await TabHarborSessionsService.list();
      await chrome.storage.local.set(keep);
      return sessions;
    })`);
    deepEqual(sessions.map((item) => [item.id, item.name, item.windows[0].tabs.length]), [["antiga", "Da 1.2.0", 2]]);
    deepEqual((await browser.worker.eval("chrome.storage.local.get('tabHarborSessions')")).tabHarborSessions, old);
  });

  await test("cópia automática: alarme ligado e nada repetido", async () => {
    const minutes = await browser.worker.eval("chrome.alarms.get('tab-harbor-autosave').then((alarm) => alarm?.periodInMinutes)");
    equal(minutes, 10);
    const count = await browser.worker.eval("TabHarborSessionsService.autosave().then(() => TabHarborSessionsService.autosave()).then(() => TabHarborSessionsService.list()).then(({ sessions }) => sessions.filter((item) => item.kind === 'auto').length)");
    equal(count, 1);
  });
  await test("guardar uma cópia automática pergunta pelo nome certo", async () => {
    await browser.worker.eval("TabHarborSessionsService.autosave().then(() => true)");
    const auto = await until(() => browser.worker.eval("TabHarborSessionsService.list().then(({ sessions }) => sessions.find((item) => item.kind === 'auto')?.id)"), "cópia automática");
    await ui.click(`[data-session="${auto}"] [aria-haspopup=menu]`);
    await ui.press("Guardar com um nome", ".menu");
    equal(await ui.text(".dialog h2"), "Guardar com um nome");
    await ui.press("Cancelar", ".dialog");
  });

  const options = await browser.openExtension("options.html", { background: true });
  await ready(options);
  await test("configurações salvam só o campo mudado", async () => {
    await update(ui, { general: { theme: "dark" } });
    await options.eval(() => { const field = document.querySelector("[data-path='general.badgeMode']"); field.value = "total"; field.dispatchEvent(new Event("change")); });
    await until(async () => (await settingsOf(browser)).general.badgeMode === "total", "indicador salvo");
    equal((await settingsOf(browser)).general.theme, "dark");
  });
  await test("configurações avisam valor fora do limite e domínio inválido", async () => {
    await options.eval(() => { location.hash = "video"; });
    await clear(options, "[data-path='videoSpeed.max']", "99");
    await options.key("Tab");
    await toast(options, "Ajustado para 16");
    await options.eval(() => { location.hash = "bloqueio"; });
    await options.eval(() => { const field = document.querySelector("[data-path='adblock.customBlock']"); field.value = "localhost\n*\n"; field.dispatchEvent(new Event("change")); });
    await toast(options, "Salvo, menos “*”");
    deepEqual((await settingsOf(browser)).adblock.customBlock, ["localhost"]);
  });
  await test("velocidade digitada em um site é salva ao sair do campo, mesmo depois de um redesenho", async () => {
    await update(ui, { videoSpeed: { perSite: { "a.test": { rate: 2 } } } });
    await options.eval(() => { location.hash = "sites"; });
    const field = "[data-row='a.test'] input[type=number]";
    await options.until(`document.querySelector(${JSON.stringify(field)})`, "site na lista");
    const rate = async () => (await settingsOf(browser)).videoSpeed.perSite["a.test"].rate;
    await clear(options, field, "1.7");
    await options.eval((query) => { window.oldField = document.querySelector(query); }, field);
    await update(ui, { general: { autosaveMinutes: 15 } });
    await options.until("!window.oldField.isConnected", "lista refeita");
    equal(await options.eval((query) => document.querySelector(query).value, field), "1.7");
    equal(await rate(), 2);
    await options.key("Tab");
    await until(async () => await rate() === 1.7, "1,7x salvo");
    // Salvar também refaz a lista; apagar no meio disso perderia a seleção do texto.
    await toast(options, "Salvo.");
    await settle(options, "#site-list");
    await clear(options, field);
    await options.key("Tab");
    await toast(options, "Escreva um número");
    equal(await rate(), 1.7);
    await update(ui, { general: { autosaveMinutes: 10 } });
    await browser.worker.eval("TabHarborSettings.removeStorageEntry('videoSpeed.perSite', 'a.test').then(() => true)");
  });
  await test("importar que só entra em parte diz o que entrou", async () => {
    const sessions = Array.from({ length: 101 }, (_, index) => ({ id: `lote${index}`, name: `Lote ${index}`, createdAt: index + 1, tabs: [{ url: "https://example.com/" }] }));
    const settings = await settingsOf(browser);
    await options.eval((content) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([content], "copia.json"));
      const field = document.querySelector("#file");
      field.files = transfer.files;
      field.dispatchEvent(new Event("change"));
    }, JSON.stringify({ app: "tab-harbor", settings: { ...settings, general: { ...settings.general, autosaveMinutes: 20 } }, sessions }));
    await options.press("Importar", ".dialog");
    await toast(options, "As sessões não entraram: Limite de 100 sessões");
    match(await options.text("#toasts"), /Preferências importadas/);
    equal((await settingsOf(browser)).general.autosaveMinutes, 20);
    equal(await browser.worker.eval("TabHarborSessionsService.list().then(({ sessions }) => sessions.some((item) => item.id === 'lote0'))"), false);
  });
  await test("exportar antes de ler as preferências avisa em vez de gravar o padrão", async () => {
    const early = await browser.openExtension("options.html", { background: true });
    await early.send("Page.addScriptToEvaluateOnNewDocument", { source: "chrome.storage.local.get = () => {};" });
    await early.send("Page.reload");
    await early.until("document.body?.dataset.ready !== 'true' && document.querySelector('#version')?.textContent", "página sem preferências");
    await early.eval("document.querySelector('#export').click()");
    await toast(early, "ainda não foram lidas");
    await early.close();
  });
  await test("busca nas configurações filtra as opções", async () => {
    await clear(options, "#search", "automatica");
    await options.until("document.querySelector('#sessoes').getClientRects().length && !document.querySelector('#bloqueio').getClientRects().length", "só a seção certa");
    await clear(options, "#search");
  });
  await test("atalhos existem no navegador e aparecem nas configurações", async () => {
    const commands = await browser.worker.eval("chrome.commands.getAll()");
    equal(commands.length, 11);
    ok(commands.find((item) => item.name === "video-faster").shortcut, "atalho de velocidade sem tecla");
    equal(await options.eval("document.querySelectorAll('#shortcuts dt').length"), 11);
  });

  await test("bloqueio age, exceção vence e pausar no site libera", async () => {
    const loads = () => page.eval((source) => new Promise((resolve) => { const image = new Image(); image.onload = () => resolve(true); image.onerror = () => resolve(false); image.src = `${source}/pixel.svg?${Math.random()}`; }), OTHER);
    const wait = (expected, label) => until(async () => await loads() === expected, label);
    equal(await loads(), true);
    await update(ui, { adblock: { enabled: true } });
    await wait(false, "bloquear");
    await update(ui, { adblock: { customAllow: ["localhost"] } });
    await wait(true, "exceção vencer");
    await update(ui, { adblock: { customAllow: [] } });
    await wait(false, "voltar a bloquear");
    await activate(browser, (await tabOf(browser, "test-page")).id);
    await section(ui, "shield");
    await settle(ui);
    await ui.click("#pause-site");
    await wait(true, "pausar no site");
    await update(ui, { adblock: { pausedSites: ["localhost", "sub.localhost"] } });
    const child = await browser.open(`http://sub.localhost:${server.port}/iframe-video.html`);
    await ui.until("document.querySelector('#pause-site').checked && document.querySelector('.section').textContent.includes('sub.localhost, pausado junto com localhost')", "pausa do domínio pai");
    await ui.click("#pause-site");
    await until(async () => (await settingsOf(browser)).adblock.pausedSites.length === 0, "as duas pausas que valiam foram retiradas");
    await child.close();
    await wait(false, "bloquear sem pausa");
    await update(ui, { adblock: { enabled: false } });
    await wait(true, "desligar libera tudo");
  });

  await test("nenhum erro nas telas nem no service worker", () => deepEqual([ui, options, page, browser.worker].flatMap((item) => item.errors), []));

  await test("preferências, sessões e alarme sobrevivem a fechar o navegador", async () => {
    const before = await browser.worker.eval("TabHarborSessionsService.list().then(({ sessions }) => sessions.length)");
    ok(before >= 3);
    await browser.restart();
    equal(await browser.worker.eval("TabHarborSessionsService.list().then(({ sessions }) => sessions.length)"), before);
    equal((await settingsOf(browser)).general.badgeMode, "total");
    await browser.worker.until("chrome.alarms.get('tab-harbor-autosave').then(Boolean)", "alarme");
    deepEqual(browser.worker.errors, []);
  });
}

// ---------- suíte 2: vídeo, com o acesso aos sites já concedido ----------
async function video(browser, test) {
  const page = await browser.open(PLAYER);
  const second = await browser.open(`${PLAYER}&segunda`, { background: true });
  const ui = await panel(browser);
  await section(ui, "video");
  await ui.until("document.querySelector('#rate-value')", "controles");
  const command = (name) => browser.worker.eval(`chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => handleCommand(${JSON.stringify(name)}, tab)).then(() => true)`);
  const press = (target, id) => target.eval((name) => document.getElementById(name).click(), id);

  await test("lembrar neste site vale na aba já aberta e depois de recarregar", async () => {
    await ui.click("[data-rate='2']");
    await page.until(`${RATE} === 2`, "2x na página");
    await ui.click("#remember-site");
    await toast(ui, "vai abrir em 2x");
    deepEqual((await settingsOf(browser)).videoSpeed.perSite, { "127.0.0.1": { rate: 2, enabled: true } });
    await second.until(`${RATE} === 2`, "2x na outra aba, sem recarregar");
    await page.send("Page.reload");
    await page.until(`${RATE} === 2`, "2x depois de recarregar");
  });

  await test("ajustar um site lembrado não troca o controle no meio do uso", async () => {
    await settle(ui);
    await ui.until("document.querySelector('#rate-value')?.textContent === '2x'", "painel em 2x");
    await ui.eval(() => { window.slider = document.querySelector("#rate-slider"); window.slider.focus(); });
    for (let index = 0; index < 4; index += 1) await ui.key("ArrowLeft");
    await until(async () => (await settingsOf(browser)).videoSpeed.perSite["127.0.0.1"].rate === 1.8, "1,8x gravado");
    await second.eval("document.title = 'outro título'");
    await settle(ui);
    ok(await ui.eval("window.slider.isConnected && document.activeElement === window.slider"));
    await ui.click("[data-rate='2']");
    const remembered = (rate) => until(async () => (await settingsOf(browser)).videoSpeed.perSite["127.0.0.1"].rate === rate, `${rate}x gravado`);
    await remembered(2);
    await ui.until("!document.querySelector('#toasts').textContent", "aviso sair da frente", 12000);
    await ui.click("#rate-reset");
    await remembered(1);
    await ui.click("[data-rate='2']");
    await remembered(2);
    await second.until(`${RATE} === 2`, "2x de volta na outra aba");
  });
  await test("redesenho da lista espera o botão do mouse soltar", async () => {
    await section(ui, "tabs");
    const { id } = await tabOf(browser, "&segunda");
    await settle(ui);
    const point = await ui.eval((tabId) => { const item = document.querySelector(`#tab-list [data-tab="${tabId}"] .btn-icon:last-child`); window.held = item; const box = item.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]; }, id);
    const mouse = (type) => ui.send("Input.dispatchMouseEvent", { type, x: point[0], y: point[1], button: "left", clickCount: 1 });
    await mouse("mousePressed");
    await second.eval("document.title = 'mudou de novo'");
    await sleep(300);
    ok(await ui.eval("window.held.isConnected"));
    await second.eval("document.title = 'Página de teste de vídeo'");
    // Solta fora do botão: a aba continua aberta e a lista se atualiza.
    await ui.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 1, y: 1, button: "left", clickCount: 1 });
    await ui.until("!window.held.isConnected", "lista atualizada ao soltar");
    await section(ui, "video");
    await ui.until("document.querySelector('#rate-value')", "controles");
  });

  await test("elemento de vídeo trocado pelo site mantém a velocidade", async () => {
    await press(page, "replace");
    await page.until(`${RATE} === 2`, "2x no elemento novo");
  });
  await test("site que volta a 1x é corrigido", async () => {
    await page.eval(() => { window.rates = []; document.querySelector("video").addEventListener("ratechange", (event) => window.rates.push(event.target.playbackRate)); });
    await press(page, "rewrite");
    await page.until(`window.rates.includes(1) && ${RATE} === 2`, "cair para 1x e voltar a 2x");
  });
  await test("com a opção desligada, quem manda é o site", async () => {
    await update(ui, { videoSpeed: { fightback: false } });
    const free = await browser.open(`${PLAYER}&livre`, { background: true });
    await free.until(`${RATE} === 2`, "2x ao abrir");
    await press(free, "rewrite");
    await sleep(600);
    equal(await free.eval(RATE), 1);
    equal(await free.eval("document.querySelector('video').defaultPlaybackRate"), 1);
    await free.close();
    await update(ui, { videoSpeed: { fightback: true } });
  });
  await test("site que insiste vence sem travar a página", async () => {
    await press(second, "insist");
    await press(second, "rewrite");
    await second.until("document.querySelector('tab-harbor-overlay')?.shadowRoot.textContent.includes('pausada')", "automação pausada", 10000);
    equal(await second.eval(RATE), 1);
  });
  await test("atalhos do navegador mudam velocidade e posição", async () => {
    await command("video-faster");
    await page.until(`${RATE} === 2.25`, "mais rápido");
    await command("video-reset");
    await page.until(`${RATE} === 1`, "normal");
    await command("video-forward");
    await page.until("document.querySelector('video').currentTime >= 9", "avançar 10 s");
  });

  await test("trecho repetido volta ao início", async () => {
    const seek = (time) => page.eval((value) => { document.querySelector("video").currentTime = value; }, time);
    await seek(20);
    await ui.click("#loop-a");
    await ui.until("document.querySelector('#loop-a').textContent.includes('0:20')", "início marcado");
    await seek(21);
    await ui.click("#loop-b");
    await ui.until("document.querySelector('#loop-b').textContent.includes('0:21')", "fim marcado");
    await page.eval(() => { const element = document.querySelector("video"); window.jumps = 0; element.addEventListener("seeked", () => { window.jumps += 1; }); return element.play(); });
    await page.until("window.jumps >= 2", "duas voltas", 6000);
    ok(await page.eval("document.querySelector('video').currentTime < 21.5"));
    await ui.click("#loop-clear");
    await ui.until("document.querySelector('#loop-clear').hidden", "trecho limpo");
    await ui.click("#loop-a");
    await ui.until("!document.querySelector('#loop-clear').hidden", "início marcado de novo");
    await page.eval("document.querySelector('video').src = 'long.wav?proximo'");
    await ui.until("document.querySelector('#loop-clear').hidden", "trecho não passa para o próximo vídeo");
  });

  await test("volume extra funciona no mesmo site e explica quando não pode", async () => {
    await ui.eval(() => { const field = document.querySelector("#video-gain"); field.value = "2"; field.dispatchEvent(new Event("input")); });
    await ui.until("document.querySelector('#video-gain').parentElement.textContent.includes('200%')", "200%");
    const race = await browser.open(`${PLAYER}&corrida`);
    await race.eval("document.querySelector('video').play().then(() => true)");
    const last = await browser.worker.eval(`TabHarborVideoClient.locate(${(await tabOf(browser, "&corrida")).id}).then(() => chrome.scripting.executeScript({ target: { tabId: ${(await tabOf(browser, "&corrida")).id} }, func: async () => {
      const { run } = globalThis.__tabHarborVideo;
      await Promise.all([run("setGain", [3]), run("setGain", [1])]);
      return (await run("state")).gain;
    } })).then(([item]) => item.result)`);
    equal(last, 1);
    await race.close();
    // Sem um clique na página o áudio não liga: o pedido de volume extra falha, o de volume normal não.
    const quiet = await browser.open(`${PLAYER}&quieto`);
    const { id: quietId } = await tabOf(browser, "&quieto");
    await quiet.eval("document.querySelector('video').play().then(() => true)");
    const outcome = await browser.worker.eval(`TabHarborVideoClient.locate(${quietId}).then(() => chrome.scripting.executeScript({ target: { tabId: ${quietId} }, func: async () => {
      globalThis.AudioContext = class { state = "suspended"; resume() { return new Promise(() => {}); } };
      const { run } = globalThis.__tabHarborVideo;
      const [loud, normal] = await Promise.all([run("setGain", [3]), run("setGain", [1])]);
      return [loud.error || "", normal.error || ""];
    } })).then(([item]) => item.result)`);
    deepEqual(outcome, ["Clique uma vez na página do vídeo e tente de novo.", ""]);
    await quiet.close();
    // Vídeo com imagem, gravado na hora: a prova de que dá para amplificar é outra quando há imagem.
    memory["clip.webm"] = Buffer.from(await page.eval(() => new Promise((resolve) => {
      const recorder = new MediaRecorder(capture());
      recorder.ondataavailable = async ({ data }) => resolve([...new Uint8Array(await data.arrayBuffer())]);
      recorder.start();
      setTimeout(() => recorder.stop(), 1500);
    })));
    const redirect = `${SITE}/redirect?to=${encodeURIComponent(`${OTHER}/clip.webm`)}`;
    for (const [index, [source, allowed]] of [[`${SITE}/clip.webm`, true], [`${OTHER}/long.wav`, false], [`${OTHER}/clip.webm`, false], [redirect, false], [`${SITE}/redirect?to=${encodeURIComponent(`${OTHER}/long.wav`)}`, false]].entries()) {
      const tab = await browser.open(`${SITE}/test-page.html?origem=${index}&src=${encodeURIComponent(source)}`);
      const { id } = await tabOf(browser, `?origem=${index}`);
      await tab.eval("document.querySelector('video').play().then(() => true)");
      const blocker = () => browser.worker.eval(`TabHarborVideoClient.locate(${id}).then(({ state }) => state.gainBlocker)`);
      if (allowed) await until(async () => await blocker() === "", `amplificar ${source}`);
      else {
        await until(async () => /serve este vídeo de outro endereço/.test(await blocker()), `recusar ${source}`);
        await ui.until("document.querySelector('#video-gain')?.disabled && document.body.textContent.includes('serve este vídeo de outro endereço')", "explicação na tela");
      }
      await tab.close();
    }
  });

  await test("janela flutuante abre pelo botão", async () => {
    const picture = await browser.open(`${SITE}/test-page.html?imagem`);
    await press(picture, "picture");
    await picture.until("document.querySelector('video').videoWidth > 0", "vídeo com imagem");
    await ui.until("document.querySelector('.now')?.textContent && document.querySelector('#video-pip')", "controles");
    await ui.click("[data-rate='1.5']");
    await toast(ui, "captura em tempo real");
    await ui.click("#video-pip");
    await picture.until("Boolean(document.pictureInPictureElement)", "janela flutuante");
    await picture.eval("document.exitPictureInPicture()");
    await picture.close();
  });

  await test("lembrar o site: só promete o que gravou, e desligar diz o que passa a valer", async () => {
    await activate(browser, (await tabOf(browser, "test-page.html?src=long.wav")).id);
    await settle(ui);
    await ui.eval("TabHarborSettings.removeStorageEntry('videoSpeed.perSite', '127.0.0.1')");
    await ui.until("document.querySelector('#remember-site')?.checked === false", "site não lembrado");
    await ui.eval("{ window.realUpdate = TabHarborSettings.updateStorage; TabHarborSettings.updateStorage = () => Promise.reject(new Error('Não deu para gravar a preferência.')); window.said = []; window.watch = new MutationObserver(() => window.said.push(document.querySelector('#toasts').textContent)); window.watch.observe(document.querySelector('#toasts'), { childList: true }); }");
    try {
      await ui.click("#remember-site");
      await toast(ui, "Não deu para gravar");
      await sleep(400);
      ok(!(await ui.eval("window.said.join()")).includes("vai abrir em"), "prometeu sem gravar");
      await ui.until("document.querySelector('#remember-site').checked === false", "chave desligada de novo");
    } finally { await ui.eval("{ TabHarborSettings.updateStorage = window.realUpdate; window.watch.disconnect(); }"); }
    await update(ui, { videoSpeed: { persistent: true, perSite: { "127.0.0.1": { rate: 1.5, enabled: false } } } });
    await ui.until("document.body.textContent.includes('já vale para todos os sites')", "todos os sites ligado");
    equal(await ui.eval("document.querySelector('#remember-site').checked"), false);
    await update(ui, { videoSpeed: { perSite: { "127.0.0.1": { rate: 1.5, enabled: true } } } });
    await ui.until("document.querySelector('#remember-site').checked", "site lembrado");
    await ui.click("#remember-site");
    await toast(ui, "velocidade padrão de todos os sites");
    await update(ui, { videoSpeed: { persistent: false } });
  });

  await test("transmissão ao vivo pergunta antes de acelerar", async () => {
    const live = await browser.open(`${OTHER}/test-page.html?ao-vivo`);
    await press(live, "endless");
    await ui.until("document.querySelector('.timeline')?.textContent.includes('ao vivo')", "ao vivo no painel");
    // Pedida pela busca, a pergunta espera na seção Vídeo.
    await section(ui, "tabs");
    await clear(ui, "#search", ">velocidade 1.5x");
    await ui.key("Enter");
    await toast(ui, "Abra a seção Vídeo");
    await section(ui, "video");
    await ui.until("document.querySelector('#apply-live')?.textContent.includes('1,5x')", "pergunta guardada");
    equal(await live.eval(RATE), 1);
    await ui.click("#apply-live");
    await live.until(`${RATE} === 1.5`, "aplicar depois do sim");
    const asks = (rate) => live.until(`${RATE} === 1 && document.querySelector('tab-harbor-overlay')?.shadowRoot.textContent.includes('Usar ${rate}?')`, `perguntar de novo por ${rate}`);
    await press(live, "endless");
    await asks("1,5x");
    // Velocidade lembrada: entra antes de se saber que é ao vivo e precisa recuar.
    await update(ui, { videoSpeed: { perSite: { localhost: { rate: 2 } } } });
    await live.send("Page.reload");
    await live.until(`${RATE} === 2`, "2x lembrado");
    await press(live, "endless");
    await asks("2x");
    await ui.eval("TabHarborSettings.removeStorageEntry('videoSpeed.perSite', 'localhost')");
    await live.close();
  });

  await test("ao vivo mantido em 1x: o painel explica mesmo com os avisos na página desligados", async () => {
    await update(ui, { videoSpeed: { livePolicy: "reset", showOverlay: false } });
    const live = await browser.open(`${OTHER}/test-page.html?mantido`);
    try {
      await press(live, "endless");
      await ui.until("document.querySelector('.timeline')?.textContent.includes('ao vivo')", "ao vivo no painel");
      await ui.click("[data-rate='2']");
      await toast(ui, "mantida em 1x");
      equal(await live.eval(RATE), 1);
      await ui.press("Dispensar aviso", "#toasts");
      await clear(ui, "#search", ">velocidade 2x");
      await ui.key("Enter");
      await toast(ui, "mantida em 1x");
    } finally {
      await live.close();
      await update(ui, { videoSpeed: { livePolicy: "suggest", showOverlay: true } });
    }
  });

  await test("velocidade escolhida antes de carregar também pergunta se o vídeo for ao vivo", async () => {
    const early = await browser.open(`${OTHER}/test-page.html?cedo`);
    const { id } = await tabOf(browser, "?cedo");
    await early.eval("new Promise((resolve) => { const video = document.querySelector('video'); video.addEventListener('emptied', () => resolve(true)); video.removeAttribute('src'); video.load(); })");
    await ui.until("document.querySelector('.timeline')?.textContent.endsWith('--:--')", "duração desconhecida não vira ao vivo");
    equal((await browser.worker.eval(`TabHarborVideoClient.run(${id}, 0, "setRate", 1.5)`)).outcome, "applied");
    await press(early, "endless");
    await early.until(`${RATE} === 1 && document.querySelector('tab-harbor-overlay')?.shadowRoot.textContent.includes('Usar 1,5x?')`, "voltar a 1x e perguntar");
    await early.close();
  });

  await test("painel acompanha a troca de aba", async () => {
    const plain = await browser.open(`${OTHER}/index.html?sem-video`);
    await ui.until("document.querySelector('#scan-video')", "aba sem vídeo");
    await plain.close();
    await activate(browser, (await tabOf(browser, "test-page.html?src=long.wav")).id);
    await ui.until("document.querySelector('#rate-value')", "voltar aos controles");
  });

  await test("vídeo em iframe de outro site segue o site da página", async () => {
    await update(ui, { videoSpeed: { perSite: { "127.0.0.1": { rate: 1.75 } } } });
    const outer = await browser.open(`${SITE}/test-page.html?frame=${encodeURIComponent(`${OTHER}/test-page.html?src=long.wav`)}`);
    await ui.until("document.querySelector('#rate-value')?.textContent === '1,75x'", "velocidade do iframe no painel");
    await outer.close();
  });
  await test("vídeo dentro de shadow root fechado é encontrado", async () => {
    const hidden = await browser.open(`${SITE}/test-page.html?src=long.wav&shadow=closed`);
    await ui.until("document.querySelector('#rate-value')?.textContent === '1,75x'", "velocidade no componente");
    await hidden.close();
  });

  await test("desligar as ferramentas solta o vídeo e some com os controles", async () => {
    await activate(browser, (await tabOf(browser, "test-page.html?src=long.wav")).id);
    await settle(ui);
    await ui.until("document.querySelector('#rate-value')", "controles");
    await ui.click("[data-rate='3']");
    await page.until(`${RATE} === 3`, "3x");
    // A página pode ser trocada entre injetar e perguntar: isso não é "sem vídeo".
    await assert.rejects(browser.worker.eval(`(async () => {
      const real = chrome.scripting.executeScript;
      chrome.scripting.executeScript = async () => [{ frameId: 0, result: null }];
      try { return await TabHarborVideoClient.locate(1); } finally { chrome.scripting.executeScript = real; }
    })()`), /página foi recarregada/);
    await update(ui, { videoSpeed: { enabled: false } });
    await ui.until("document.querySelector('#enable-video')", "tela de desligado");
    await browser.worker.until("chrome.scripting.getRegisteredContentScripts().then((items) => items.length === 0)", "script retirado");
    await page.until(`${RATE} === 1`, "voltar a 1x sozinho");
    await assert.rejects(command("video-faster"), /ferramentas de vídeo estão desligadas/);
    equal(await page.eval(RATE), 1);
    await ui.click("#enable-video");
    await ui.until("document.querySelector('#rate-value')", "controles de volta");
  });

  await test("todos os sites: velocidade padrão vale onde não há preferência", async () => {
    await update(ui, { videoSpeed: { persistent: true, defaultRate: 1.25 } });
    const fresh = await browser.open(`${OTHER}/test-page.html?src=long.wav&todos`);
    await fresh.until(`${RATE} === 1.25`, "1,25x automático");
    await fresh.close();
  });

  await test("página da web não consegue mandar ordens à extensão", async () => {
    const { id } = await tabOf(browser, "test-page.html?src=long.wav");
    const reply = await browser.worker.eval(`chrome.scripting.executeScript({ target: { tabId: ${id} }, func: () => chrome.runtime.sendMessage({ type: "tabs.close", payload: { ids: [1] } }) }).then(([item]) => item.result)`);
    deepEqual(reply, { ok: false, error: "Origem não autorizada." });
  });
  await test("nenhum erro nas telas, nas páginas nem no service worker", () => deepEqual([ui, page, second, browser.worker].flatMap((item) => item.errors), []));
}

// ---------- execução ----------
async function suite(name, label, body, change = (manifest) => manifest) {
  const directory = mkdtempSync(join(os.tmpdir(), "tab-harbor-ext-"));
  const lines = [];
  const started = Date.now();
  const test = async (title, action) => {
    const from = Date.now();
    try { await action(); lines.push({ title, ms: Date.now() - from }); } catch (error) { lines.push({ title, ms: Date.now() - from, error }); }
  };
  let browser;
  try {
    stage(directory);
    const path = join(directory, "manifest.json");
    writeFileSync(path, JSON.stringify(change(JSON.parse(readFileSync(path, "utf8")))));
    browser = await Browser.launch(name, directory);
    await body(browser, test);
  } catch (error) {
    lines.push({ title: "a suíte parou no meio", ms: 0, error });
  } finally {
    // Uma falha na limpeza entra no relatório; não pode apagar os resultados.
    for (const clean of [() => browser?.close(), () => rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })]) {
      try { await clean(); } catch (error) { lines.push({ title: "limpeza", ms: 0, error }); }
    }
  }
  const failed = lines.filter((line) => line.error);
  console.log(`\n${name} · ${label} · ${lines.length - failed.length}/${lines.length} em ${((Date.now() - started) / 1000).toFixed(1)} s`);
  for (const { title, ms, error } of lines) console.log(`  ${error ? "FALHOU" : "ok    "} ${title} (${ms} ms)${error ? `\n         ${error.message.split("\n").slice(0, 6).join("\n         ")}` : ""}`);
  return failed.length;
}

// Em modo headless ninguém responde ao pedido de permissão; esta cópia já nasce com o acesso.
const withAccess = (manifest) => ({ ...manifest, host_permissions: manifest.optional_host_permissions, optional_host_permissions: undefined });
const SUITES = { basic: (name) => suite(name, "instalação comum", basic), video: (name) => suite(name, "vídeo com acesso", video, withAccess) };
const runs = await Promise.all(BROWSERS.flatMap((name) => CHOSEN.map((key) => SUITES[key](name))));
server.close();
const failures = runs.reduce((sum, count) => sum + count, 0);
console.log(failures ? `\n${failures} teste(s) falharam` : "\nTudo passou");
process.exitCode = failures ? 1 : 0;
