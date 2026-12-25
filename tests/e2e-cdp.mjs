// Testes de ponta a ponta em Chrome e Edge de verdade, sobre os mesmos arquivos do pacote.
// Uso: node tests/e2e-cdp.mjs [--browser=chrome|edge] [--suite=lean|basic|order|saved|video|groups|spaces|swaps|rooms|kept|live|english]. Sem opções, roda tudo, várias partes ao mesmo tempo.
// Os testes dos espaços são divididos em duas partes: spaces e swaps.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { stage } from "../tools/package.mjs";
import { Browser, section, serve, silence, until } from "./support/browser.mjs";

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
// Da parte mais longa para a mais curta. A lista é conferida com SUITES, no fim do arquivo.
const NAMED = ["lean", "basic", "order", "saved", "video", "swaps", "spaces", "rooms", "kept", "groups", "live", "english"];
const CHOSEN = option("suite", NAMED);
const { equal, deepEqual, ok, match } = assert;

// Um endereço da lista de bloqueio incluída.
const LISTED = "static.hotjar.com";
const memory = {
  "long.wav": silence(60),
  "short.wav": silence(30),
  "sample.html": Buffer.from('<!doctype html><meta charset="utf-8"><title>Sample page</title><video src="long.wav" width="640" height="360" controls></video>'),
  ...Object.fromEntries(["frente", "nova", "velha-1", "velha-2", "velha-3", "velha-4", "fixa-velha", "grupo-velha", "cheia-velha", "cheia-2-velha", "guardada-velha", "solta", "solta-2", "recusada-velha"].map((name) => [`${name}.html`, Buffer.from(`<!doctype html><meta charset="utf-8"><title>Página ${name}</title>`)])),
  "estranha.html": Buffer.from('<!doctype html><meta charset="utf-8"><title>estranha &lt;b&gt;&amp;"&#39; \u0007 fim</title>'),
  "presa-velha.html": Buffer.from('<!doctype html><meta charset="utf-8"><title>Página presa-velha</title><button>digitar</button><script>window.onbeforeunload = () => "fica";</script>'),
  "com-quadro.html": Buffer.from('<!doctype html><meta charset="utf-8"><title>Com quadro</title><script>addEventListener("message", ({ data }) => { window.answer = data; }); document.write(`<iframe src="http://localhost:${location.port}/quadro.html"></iframe>`);</script>'),
  "quadro.html": Buffer.from(`<!doctype html><script>const image = new Image(); image.onload = () => parent.postMessage("abriu", "*"); image.onerror = () => parent.postMessage("barrado", "*"); image.src = "http://${LISTED}:" + location.port + "/pixel.svg?" + Math.random();</script>`),
  "pixel.svg": Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'),
};
const server = await serve(import.meta.dirname, memory);
const SITE = `http://127.0.0.1:${server.port}`;
const OTHER = `http://localhost:${server.port}`;
const PLAYER = `${SITE}/test-page.html?src=long.wav`;
const blank = (name) => `${SITE}/iframe-video.html?${name}`;

// ---------- atalhos usados pelas suítes ----------
const RATE = "document.querySelector('video').playbackRate";
const settingsOf = (browser) => browser.worker.eval("TabHarborSettings.getStorage()");
const update = (page, patch) => page.eval((value) => TabHarborSettings.updateStorage(value), patch);
const tabsOf = (browser, part) => browser.worker.eval(`chrome.tabs.query({}).then((tabs) => tabs.filter((tab) => (tab.url || tab.pendingUrl || "").includes(${JSON.stringify(part)})))`);
const tabOf = async (browser, part) => (await tabsOf(browser, part))[0];
const activate = (browser, id) => browser.worker.eval(`chrome.tabs.update(${id}, { active: true }).then(() => true)`);
// Tecla de comando do sistema: Command no Mac, Ctrl nos outros. O número é o que o protocolo do navegador usa.
const MOD = { modifiers: process.platform === "darwin" ? 4 : 2 };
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
async function panel(browser) {
  const page = await browser.openExtension("sidepanel.html", { background: true });
  await page.viewport(440, 640);
  await ready(page);
  if (await page.eval("Boolean(document.querySelector('#start'))")) await page.click("#start");
  await section(page, "tabs");
  return page;
}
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
// Troca a resposta do service worker a um pedido da tela e anota o que foi pedido.
const answerWith = (page, type, reply) => page.eval(`{
  window.realSend ??= chrome.runtime.sendMessage;
  window.asked = [];
  chrome.runtime.sendMessage = (message) => message.type !== ${JSON.stringify(type)} ? window.realSend.call(chrome.runtime, message)
    : (window.asked.push(message.payload), new Promise((resolve) => setTimeout(resolve, 300, ${JSON.stringify(reply)})));
}`);
const answerForReal = (page) => page.eval("{ chrome.runtime.sendMessage = window.realSend; }");
const scripts = (browser) => browser.worker.eval("scheduleVideoSync().then(() => chrome.scripting.getRegisteredContentScripts()).then((items) => items.length)");
async function rowMenu(page, tabId, item) {
  await settle(page);
  await page.eval((id) => document.querySelector(`#tab-list [data-tab="${id}"] [aria-haspopup=menu]`).setAttribute("data-menu", ""), tabId);
  await page.click(`#tab-list [data-tab="${tabId}"] [data-menu]`);
  await page.press(item, ".menu");
}

// Troca uma função do navegador só durante a ação, para imitar uma falha dele.
const withStub = (browser, path, stub, action) => browser.worker.eval(`(async () => {
  const [area, name] = ${JSON.stringify(path.split("."))};
  const real = chrome[area][name];
  chrome[area][name] = ${stub};
  try { return await ${action}; } finally { chrome[area][name] = real; }
})()`);
// Conta as conversas com o navegador durante uma ação.
const countCalls = (browser, names, action, note = "name") => browser.worker.eval(`(async () => {
  const pause = (time) => new Promise((resolve) => setTimeout(resolve, time));
  await pause(400);
  const calls = [];
  const restore = ${JSON.stringify(names)}.map((path) => {
    const [area, name] = path.split(".");
    const real = chrome[area][name];
    chrome[area][name] = (...given) => { calls.push(${note}); return real.apply(chrome[area], given); };
    return () => { chrome[area][name] = real; };
  });
  try { await ${action}; await pause(500); return calls; } finally { restore.forEach((undo) => undo()); }
})()`);
const HEAVY = ["declarativeNetRequest.getDynamicRules", "declarativeNetRequest.updateDynamicRules", "declarativeNetRequest.updateEnabledRulesets", "scripting.getRegisteredContentScripts", "alarms.get", "action.setBadgeText"];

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
  await test("o apoio dos testes: botão desativado diz por quê; clique solto em outro lugar, ou lido tarde, não conta", async () => {
    const lab = await browser.open(blank("apoio"), { background: true });
    await lab.eval(() => {
      document.body.insertAdjacentHTML("beforeend", '<button id="off" disabled>Desativado</button><fieldset disabled><a id="solto" href="#aqui">Link</a><button id="preso">Preso</button></fieldset><button id="foge" style="position:fixed;z-index:9;left:20px;top:200px;width:120px;height:40px">Foge</button>');
      window.clicks = 0;
      document.addEventListener("click", () => { window.clicks += 1; });
      // Some ao ser apertado: o soltar cai em outro lugar.
      const runaway = document.getElementById("foge");
      runaway.addEventListener("pointerdown", () => { runaway.style.left = "300px"; });
    });
    await assert.rejects(lab.click("#off"), /desativado/);
    // Dentro de um grupo desativado, o botão não recebe clique e o link recebe.
    await assert.rejects(lab.click("#preso"), /desativado/);
    await lab.click("#solto");
    equal(await lab.eval("window.clicks"), 1);
    // Daqui em diante a página demora mais de um segundo para dizer se o clique chegou.
    await lab.eval(() => { let landed; Object.defineProperty(window, "e2eClicked", { configurable: true, set(value) { landed = value; }, get() { const end = performance.now() + 1400; while (performance.now() < end); return landed; } }); });
    equal(await lab.tryClick("#foge"), false);
    equal(await lab.eval("window.clicks"), 1);
    // E se ela não responde no prazo, o clique não é dado por certo.
    lab.patience = 500;
    await assert.rejects(lab.tryClick("#foge"), /sem resposta/);
    lab.patience = undefined;
    await lab.close();
  });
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

  await test("primeira abertura dá as boas-vindas uma vez só, e Enter começa", async () => {
    // O popup acima já abriu, mas ninguém dispensou as boas-vindas.
    const fresh = await browser.openExtension("sidepanel.html", { background: true });
    await ready(fresh);
    match(await fresh.text(".welcome h2"), /Suas abas em uma busca só/);
    equal(await fresh.text("#primary span"), "Começar");
    equal(await fresh.eval("document.querySelectorAll('.welcome kbd').length - document.querySelectorAll('.welcome kbd:not([aria-hidden])').length"), 0, "o leitor de tela não diria a tecla");
    await fresh.key("Enter");
    await fresh.until("!document.querySelector('.welcome') && document.querySelector('#home-list [data-tab]')", "lista no lugar das boas-vindas");
    await fresh.send("Page.reload");
    await fresh.until("document.body?.dataset.ready === 'true' && document.querySelector('#home-list [data-tab]')", "lista ao reabrir");
    equal(await fresh.eval("Boolean(document.querySelector('.welcome'))"), false);
    deepEqual(fresh.errors, []);
    await fresh.close();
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

  await test("a contagem do ícone chega a todas as janelas mesmo com eventos sem parar e gravação lenta", async () => {
    const texts = await browser.worker.eval(async (url) => {
      const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const { badgeMode } = (await TabHarborSettings.getStorage()).general;
      await TabHarborSettings.updateStorage({ general: { badgeMode: "total" } });
      const made = [await chrome.windows.create({ url }), await chrome.windows.create({ url })];
      await pause(800);
      const { setTitle } = chrome.action;
      chrome.action.setTitle = (details) => pause(250).then(() => setTitle.call(chrome.action, details));
      const storm = setInterval(() => scheduleBadgeUpdate(), 120);
      const read = () => Promise.all(made.map(({ tabs: [tab] }) => chrome.action.getBadgeText({ tabId: tab.id })));
      try {
        for (const { tabs: [tab] } of made) await chrome.action.setBadgeText({ tabId: tab.id, text: "?" });
        const limit = Date.now() + 6000;
        while ((await read()).join() !== "1,1" && Date.now() < limit) await pause(100);
        return await read();
      } finally {
        clearInterval(storm);
        chrome.action.setTitle = setTitle;
        for (const { id } of made) await chrome.windows.remove(id);
        await TabHarborSettings.updateStorage({ general: { badgeMode } });
      }
    }, blank("fila"));
    deepEqual(texts, ["1", "1"]);
  });

  await test("lista se atualiza mesmo com eventos sem parar", async () => {
    const { id } = await tabOf(browser, "?dup");
    await settle(ui);
    await ui.eval((tabId) => { window.held = document.querySelector(`#tab-list [data-tab="${tabId}"]`); }, id);
    await browser.worker.eval(`(globalThis.burst = setInterval(() => chrome.tabs.update(${id}, { muted: (globalThis.flip = !globalThis.flip) }), 30), true)`);
    try {
      await sleep(900);
      ok(await ui.eval("!window.held.isConnected"));
    } finally { await browser.worker.eval(`(clearInterval(globalThis.burst), chrome.tabs.update(${id}, { muted: false }).then(() => true))`); }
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
    await ui.eval((at) => { document.elementFromPoint(at.x, at.y).dispatchEvent(new PointerEvent("contextmenu", { bubbles: true, cancelable: true, pointerType: "mouse", buttons: 2, clientX: at.x, clientY: at.y })); }, point);
    const extra = await browser.open(blank("direito"), { background: true });
    const { id } = await tabOf(browser, "?direito");
    await ui.until(`document.querySelector('#tab-list [data-tab="${id}"]')`, "lista viva", 3000);
    equal(await ui.eval("document.querySelectorAll('.menu').length"), 0, "o menu abriu com o botão ainda apertado: soltar o fecharia");
    await ui.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "right", clickCount: 1 });
    await ui.until("document.querySelector('.menu [aria-label=\"Ir para a aba\"]')", "menu da linha depois de soltar");
    await sleep(200);
    equal(await ui.eval("document.querySelectorAll('.menu').length"), 1);
    await ui.key("Escape");
    await ui.until("!document.querySelector('.menu')", "menu fechado");
    await extra.close();
    // De novo na mesma linha, em outro ponto: o menu muda de lugar em vez de só fechar.
    deepEqual(await ui.eval(async () => {
      const { menu } = await import("./ui/dom.js");
      const items = [{ label: "Uma", name: "open", note: "nota", run() {} }];
      const row = document.querySelector("#tab-list .row-main");
      menu(row, items, { x: 40, y: 200 });
      document.querySelector(".menu").hidePopover();
      menu(row, items, { x: 90, y: 260 });
      const found = [...document.querySelectorAll(".menu:popover-open")].map((item) => [Math.round(item.getBoundingClientRect().left), item.querySelector("button").getAttribute("aria-label")]);
      // O aviso de que o primeiro fechou chega depois de o segundo abrir: a linha continua dizendo que tem menu aberto.
      const later = () => new Promise((resolve) => setTimeout(() => resolve(row.getAttribute("aria-expanded")), 80));
      const open = await later();
      document.querySelector(".menu:popover-open")?.hidePopover();
      return [found, open, await later()];
    }), [[[90, "Uma, nota"]], "true", "false"]);
  });

  await test("aba que ainda não tem endereço não oferece copiar", async () => {
    const { id } = await tabOf(browser, "?dup");
    // Outra aba que abre e fecha faz a lista consultar tudo de novo. Mexer nesta traria o endereço real pelo evento.
    const reread = () => browser.worker.eval(`chrome.tabs.create({ url: "about:blank", active: false }).then((tab) => chrome.tabs.remove(tab.id)).then(() => true)`);
    await ui.eval((tabId) => {
      window.realQuery = chrome.tabs.query;
      chrome.tabs.query = (filter) => window.realQuery.call(chrome.tabs, filter).then((tabs) => tabs.map((tab) => (tab.id === tabId ? { ...tab, url: "", title: "Sem endereço" } : tab)));
    }, id);
    try {
      await reread();
      await ui.until(`document.querySelector('#tab-list [data-tab="${id}"] .row-title').textContent === 'Sem endereço'`, "aba sem endereço");
      await settle(ui);
      await ui.eval((tabId) => document.querySelector(`#tab-list [data-tab="${tabId}"] [aria-haspopup=menu]`).click(), id);
      equal(await ui.eval(() => [...document.querySelectorAll(".menu button")].find((item) => item.getAttribute("aria-label") === "Copiar endereço").disabled), true);
      await ui.key("Escape");
    } finally {
      await ui.eval(() => { chrome.tabs.query = window.realQuery; });
      await reread();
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
    await rowMenu(ui, id, "Desafixar");
    await until(async () => !(await read()).pinned, "aba solta");
  });

  await test("agrupar por site, e ordenar sem desmanchar o grupo", async () => {
    await browser.open(`${OTHER}/iframe-video.html?z`, { background: true });
    await browser.open(`${OTHER}/iframe-video.html?a`, { background: true });
    await ui.press("Organizar a lista", ".toolbar");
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
  await test("mover aba fixada: continua fixada, e avisa se não der", async () => {
    const { id } = await tabOf(browser, "?dupla");
    const move = `TabHarborTabsService.toWindow({ ids: [${id}] }).then(({ message }) => message)`;
    await browser.worker.eval(`chrome.tabs.update(${id}, { pinned: true }).then(() => true)`);
    equal(await browser.worker.eval(move), "1 aba movida para outra janela.");
    equal((await tabOf(browser, "?dupla")).pinned, true);
    equal(await withStub(browser, "tabs.update", "() => Promise.reject(new Error('recusado'))", move), "1 aba movida para outra janela; 1 deixou de ser fixada.");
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
    // Todo erro nosso usado no código, feito na tela e vindo do service worker, com o texto que ele tem no idioma.
    const root = join(import.meta.dirname, "..");
    const files = ["background.js", "options.js", ...["lib", "ui", "content"].flatMap((folder) => readdirSync(join(root, folder)).map((file) => join(folder, file)))].filter((file) => file.endsWith(".js"));
    const keys = files.flatMap((file) => [...readFileSync(join(root, file), "utf8").matchAll(/problem\("(\w+)"/g)].map(([, key]) => key));
    const messages = JSON.parse(readFileSync(join(root, "_locales", "pt_BR", "messages.json"), "utf8"));
    ok(keys.length > 20, `só ${keys.length} erros nossos no código`);
    const own = await ui.eval(async (list) => {
      const { explain, failure, problem } = await import("./ui/dom.js");
      return list.map((key) => [explain(problem(key, "9")), explain(failure({ error: problem(key, "9").message, ours: true }))]);
    }, keys);
    deepEqual(own, keys.map((key) => { const text = messages[key].message.replace("$1", "9"); return [text, text]; }));
  });

  await test("busca acha abas e executa ações pelo teclado", async () => {
    await section(ui, "all");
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

  await test("Tudo: Enter volta para a aba usada antes desta", async () => {
    await section(ui, "all");
    const target = "Number(document.querySelector('#home-list .is-target')?.dataset.tab)";
    const { id: before } = await tabOf(browser, "?desfazer");
    const { id: now } = await tabOf(browser, "test-page.html?src=long.wav");
    await activate(browser, before);
    await sleep(50);
    await activate(browser, now);
    await ui.eval("document.querySelector('#search').focus()");
    await ui.until(`${target} === ${before}`, "a aba anterior marcada");
    equal(await ui.text("#primary span"), "Ir para a aba");
    await ui.key("Enter");
    await until(async () => (await browser.worker.eval(`chrome.tabs.get(${before})`)).active, "aba anterior na frente");
    await ui.until(`${target} === ${now}`, "a marca passa para a outra");
    // Todas em um bloco só: a ativa vem primeiro, e mesmo assim não é ela que o Enter abre.
    await browser.worker.eval("chrome.tabs.query({ windowType: 'normal' }).then((tabs) => chrome.tabs.ungroup(tabs.map((tab) => tab.id))).then(() => true)");
    await ui.until(`document.querySelector('#home-list [data-tab]')?.dataset.tab === "${before}" && ${target} === ${now}`, "ativa em primeiro, a anterior marcada");
  });
  await test("Tudo: a ordem espera o mouse sair da lista", async () => {
    const order = () => ui.eval("[...document.querySelectorAll('#home-list [data-tab]')].map((row) => Number(row.dataset.tab))");
    await settle(ui);
    const before = await order();
    const point = await ui.eval(() => { const box = document.querySelector("#home-list .row").getBoundingClientRect(); return { x: box.x + 60, y: box.y + 10 }; });
    await ui.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
    await activate(browser, (await tabOf(browser, "test-page.html?src=long.wav")).id);
    await settle(ui);
    await sleep(300);
    deepEqual(await order(), before);
    await ui.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 200, y: 20 });
    await until(async () => (await order())[0] !== before[0], "ordem nova depois que o mouse saiu");
  });
  await test("ações da linha marcada abrem com ⌘K e as teclas escritas nelas funcionam", async () => {
    const { id } = await tabOf(browser, "?desfazer");
    const pinned = () => browser.worker.eval(`chrome.tabs.get(${id}).then((tab) => tab.pinned)`);
    await clear(ui, "#search", "desfazer");
    await ui.until(`document.querySelector('.is-target')?.dataset.tab === "${id}"`, "aba achada pelo endereço");
    await ui.key("k", MOD);
    await ui.until("document.activeElement.getAttribute('aria-label') === 'Ir para a aba'", "menu aberto na primeira ação");
    await ui.key("p", MOD);
    await until(pinned, "fixada com o menu aberto");
    await ui.until("!document.querySelector('.menu') && document.activeElement.id === 'search'", "foco de volta à busca");
    await settle(ui);
    // Sem abrir menu nenhum, a mesma tecla vale para a linha marcada.
    await ui.key("p", MOD);
    await until(async () => !(await pinned()), "solta direto da busca");
    await ui.key("Escape");
  });
  await test("os botões do rodapé agem na linha que estava em foco, e não na primeira", async () => {
    await section(ui, "tabs");
    await settle(ui);
    const id = await ui.eval("Number([...document.querySelectorAll('#tab-list [data-tab]')].at(-1).dataset.tab)");
    const pinned = () => browser.worker.eval(`chrome.tabs.get(${id}).then((tab) => tab.pinned)`);
    await ui.eval((tab) => document.querySelector(`#tab-list [data-tab="${tab}"] .row-main`).focus(), id);
    await ui.click("#open-actions");
    equal(await ui.eval("document.querySelector('.is-target').dataset.tab"), String(id));
    await ui.press("Fixar", ".menu");
    await until(pinned, "a linha em foco foi fixada");
    await browser.worker.eval(`chrome.tabs.update(${id}, { pinned: false }).then(() => true)`);
    await ui.eval("document.querySelector('#search').focus()");
    ok(await ui.eval("document.querySelector('.is-target').dataset.tab") !== String(id), "voltar à busca não soltou a linha");
  });
  await test("a tela que não conseguiu abrir continua dizendo isso, e Enter tenta de novo", async () => {
    const stuck = await browser.openExtension("sidepanel.html", { background: true });
    const { identifier } = await stuck.send("Page.addScriptToEvaluateOnNewDocument", { source: "chrome.windows.getCurrent = () => Promise.reject(new Error('sem janela'));" });
    await stuck.send("Page.reload");
    await stuck.until("document.querySelector('.main .empty')?.textContent.includes('Não foi possível abrir')", "tela de falha");
    await stuck.eval("document.querySelector('#search').focus()");
    await stuck.type("teste");
    await sleep(100);
    ok((await stuck.text(".main")).includes("Não foi possível abrir"), "a busca cobriu a falha");
    equal(await stuck.text("#primary span"), "Tentar de novo");
    await stuck.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    await stuck.key("Enter");
    await stuck.until("document.body?.dataset.ready === 'true'", "tela aberta na nova tentativa");
    await stuck.close();
  });
  await test("o popup abre em uma lista, mesmo com o painel parado em uma ferramenta", async () => {
    await activate(browser, (await tabOf(browser, "test-page.html?src=long.wav")).id);
    await section(ui, "video");
    const popup = await openPopup(browser, PLAYER);
    equal(await popup.eval("document.body.dataset.place"), "all");
    equal(await ui.eval("localStorage.getItem('tabHarborPanelPlace')"), "video", "o popup trocou o lugar guardado do painel");
    // Andar pelas listas do popup também não tira o painel de onde ele estava.
    await section(popup, "sessions");
    deepEqual(await ui.eval("[localStorage.getItem('tabHarborPanelPlace'), localStorage.getItem('tabHarborPlace')]"), ["video", "sessions"]);
    await section(popup, "all");
    await popup.close();
    await section(ui, "tabs");
  });
  await test("busca fica na lista escolhida e oferece procurar em tudo", async () => {
    await section(ui, "sessions");
    await clear(ui, "#search", "teste de video");
    await ui.until("document.querySelector('.main .empty')?.textContent.includes('Nenhuma sessão')", "nada nas sessões");
    equal(await ui.text("#primary span"), "Buscar em tudo");
    await ui.key("Enter");
    await ui.until("document.body.dataset.place === 'all' && document.querySelector('.is-target .row-title')?.textContent.includes('Página de teste')", "aba achada em tudo");
    equal(await ui.eval("document.querySelector('#search').value"), "teste de video");
    await ui.key("Escape");
  });
  await test("? mostra os atalhos, e fechar devolve o foco à busca", async () => {
    await ui.eval("document.querySelector('#search').focus()");
    await ui.key("?", { text: "?" });
    await ui.until("document.querySelector('.dialog[open]')?.textContent.includes('Atalhos do teclado')", "ajuda aberta");
    ok(await ui.eval("document.querySelectorAll('.dialog dt').length") >= 10);
    await ui.key("Escape");
    await ui.until("!document.querySelector('.dialog') && document.activeElement.id === 'search' && !document.querySelector('#search').value", "de volta à busca");
    // Com o menu aberto, "?" também vale, e em muitos teclados ele pede Shift.
    await ui.click("#open-menu");
    await ui.key("?", { text: "?", modifiers: 8 });
    await ui.until("document.querySelector('.dialog[open]')?.textContent.includes('Atalhos do teclado')", "ajuda aberta pelo menu");
    await ui.key("Escape");
    await ui.until("!document.querySelector('.dialog')", "ajuda fechada");
  });
  await test("teclas trocam de lista e de ferramenta, e Escape volta", async () => {
    for (const [key, place] of [["2", "tabs"], ["4", "spaces"], ["5", "archive"], ["2", "tabs"], ["6", "video"], ["7", "shield"]]) { await ui.key(key, MOD); await ui.until(`document.body.dataset.place === "${place}"`, place); }
    await ui.key("Escape");
    await ui.until("document.body.dataset.place === 'tabs' && document.activeElement.id === 'search'", "de volta à lista de antes");
    // A tecla que vem logo depois da escolha já vale: o menu fechado não segura o teclado.
    await ui.click("#open-menu");
    equal(await ui.eval(() => {
      document.querySelector(".menu:popover-open [data-section=shield]").click();
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      return document.body.dataset.place;
    }), "tabs");
  });

  await test("a página dos testes de lógica, aberta do disco, passa inteira", async () => {
    const specs = await browser.open(pathToFileURL(join(import.meta.dirname, "index.html")).href);
    await specs.until("document.querySelector('#summary').textContent.includes('passaram')", "resumo");
    deepEqual(await specs.eval("[...document.querySelectorAll('.fail')].map((item) => item.textContent)"), []);
    await specs.close();
  });

  await test("nenhum erro na tela nem no service worker, nas abas", () => deepEqual([ui, page, browser.worker].flatMap((item) => item.errors), []));
}

// ---------- suíte 2: o que fica guardado: sessões, configurações e bloqueio, na mesma instalação comum ----------
async function saved(browser, test) {
  const page = await browser.open(PLAYER);
  const notice = () => browser.worker.eval("chrome.storage.session.get('tabHarborNotice').then((data) => data.tabHarborNotice ?? null)");
  const block = (adblock) => browser.worker.eval(`TabHarborSettings.updateStorage({ adblock: ${JSON.stringify(adblock)} }).then(() => true)`);
  const failing = async (run) => {
    await browser.worker.eval("TabHarborNotice.drop().then(() => { const rules = chrome.declarativeNetRequest; globalThis.realUpdate = rules.updateDynamicRules; rules.updateDynamicRules = () => Promise.reject(new Error('de propósito')); return true; })");
    try { await run(); } finally { await browser.worker.eval("chrome.declarativeNetRequest.updateDynamicRules = globalThis.realUpdate, true"); }
  };
  // Antes de qualquer tela da extensão: com uma aberta, o recado do bloqueio aparece nela na hora.
  await test("sem tela aberta, a falha do bloqueio espera a próxima abertura, e sai quando as regras voltam a ser aplicadas", async () => {
    const { enabled, customBlock } = (await settingsOf(browser)).adblock;
    const applied = (domain) => browser.worker.until(`chrome.declarativeNetRequest.getDynamicRules().then((rules) => JSON.stringify(rules).includes("${domain}"))`, `regra de ${domain}`);
    try {
      await failing(async () => {
        await block({ enabled: true, customBlock: [...customBlock, "recado.example"] });
        const left = await until(notice, "recado guardado");
        deepEqual([left.error, left.ours, left.tag, /bloqueio não foi atualizado/.test(left.text)], [true, true, "block", true], left.text);
      });
      await block({ enabled: true, customBlock: [...customBlock, "aplicada.example"] });
      await applied("aplicada.example");
      await until(async () => await notice() === null, "recado da falha tirado pelas regras aplicadas");
      await browser.worker.eval("TabHarborNotice.leave('outro assunto').then(() => true)");
      await block({ enabled: true, customBlock: [...customBlock, "segunda.example"] });
      await applied("segunda.example");
      await sleep(300);
      equal((await notice())?.text, "outro assunto", "o recado de outro assunto saiu junto");
    } finally {
      await block({ enabled, customBlock });
      await browser.worker.eval("TabHarborNotice.drop().then(() => true)");
    }
  });
  await test("a tela de configurações aberta também mostra na hora a falha do bloqueio", async () => {
    const { enabled, customBlock } = (await settingsOf(browser)).adblock;
    const settingsPage = await browser.openExtension("options.html", { background: true });
    try {
      await settingsPage.until("document.body.dataset.ready === 'true'", "configurações prontas");
      await failing(async () => {
        await block({ enabled: true, customBlock: [...customBlock, "recado.example"] });
        await settingsPage.until("document.querySelector('#toasts .toast.is-error')?.textContent.includes('O bloqueio não foi atualizado')", "aviso nas configurações");
        equal(await notice(), null, "mostrado, o recado sai");
        // Escondida (aba em segundo plano), a tela não pega o recado: ele espera a pessoa voltar.
        await settingsPage.eval(() => { document.querySelector("#toasts").replaceChildren(); Object.defineProperty(document, "visibilityState", { get: () => window.seen || "hidden", configurable: true }); });
        await block({ enabled: true, customBlock: [...customBlock, "escondida.example"] });
        await until(notice, "recado guardado");
        await sleep(300);
        deepEqual([Boolean(await notice()), await settingsPage.text("#toasts")], [true, ""], "tela escondida pegou o recado");
        await settingsPage.eval(() => { window.seen = "visible"; document.dispatchEvent(new Event("visibilitychange")); });
        await settingsPage.until("document.querySelector('#toasts .toast.is-error')?.textContent.includes('O bloqueio não foi atualizado')", "aviso ao voltar");
        equal(await notice(), null, "mostrado ao voltar, o recado sai");
      });
    } finally {
      await settingsPage.close();
      await block({ enabled, customBlock });
      await browser.worker.eval("TabHarborNotice.drop().then(() => true)");
    }
  });
  const ui = await panel(browser);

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
    await withStub(browser, "windows.create", closesFirst, "TabHarborSessionsService.open({ id: 'meio' })");
    const tabs = await tabsOf(browser, "?meio");
    deepEqual(tabs.map((tab) => [(tab.url || tab.pendingUrl).split("?")[1], tab.pinned, tab.groupId >= 0]), [["meio2", true, false], ["meio3", false, true]]);
    const refused = await withStub(browser, "tabs.group", "() => Promise.reject(new Error('recusado'))", "TabHarborSessionsService.open({ id: 'meio' })");
    deepEqual(refused, { partial: true, message: "3 abas abertas; 1 grupo não foi refeito." });
    await browser.worker.eval("TabHarborSessionsService.remove({ id: 'meio' }).then(() => true)");
  }));

  await test("sessão reaberta pela metade: o popup fica aberto para o aviso ser lido", tidy(browser, "?metade", async () => {
    const session = { id: "metade", name: "Metade", createdAt: 1, windows: [{ groups: [{ title: "G", color: "red" }], tabs: [{ url: blank("metade"), group: 0 }] }] };
    await browser.worker.eval(`TabHarborSessionsService.add({ sessions: [${JSON.stringify(session)}] }).then(() => true)`);
    try {
      await activate(browser, (await tabOf(browser, "test-page.html?src=long.wav")).id);
      const popup = await openPopup(browser, PLAYER);
      await section(popup, "sessions");
      await browser.worker.eval("globalThis.realGroup = chrome.tabs.group; chrome.tabs.group = () => Promise.reject(new Error('recusado')); true");
      try {
        await popup.click("[data-session='metade'] .session-open");
        await toast(popup, "1 grupo não foi refeito");
        await sleep(300);
        equal(await browser.worker.eval("TabHarborNotice.take()"), null, "o aviso já lido voltaria na próxima abertura");
        ok((await browser.targets()).some((item) => item.url.endsWith("/popup.html")), "o popup se fechou");
        const { windowId } = await tabOf(browser, "?metade");
        equal(await browser.worker.eval(`chrome.windows.get(${windowId}).then((item) => item.focused)`), false);
        await browser.worker.eval(`chrome.windows.remove(${windowId}).then(() => true)`);
        // Com uma falha que ninguém leu na vaga, o aviso desta tela nem entrou: ela não pode apagar a falha no lugar dele.
        await until(async () => !(await tabOf(browser, "?metade")), "janela da primeira reabertura fechada");
        await popup.eval("document.querySelector('#toasts').replaceChildren()");
        await browser.worker.eval("TabHarborNotice.leave('falha sem leitor', { error: true }).then(() => true)");
        await popup.click("[data-session='metade'] .session-open");
        await toast(popup, "1 grupo não foi refeito");
        await sleep(300);
        equal((await browser.worker.eval("TabHarborNotice.take()"))?.text, "falha sem leitor");
        const again = await tabOf(browser, "?metade");
        await browser.worker.eval(`chrome.windows.remove(${again.windowId}).then(() => true)`);
        await until(async () => !(await tabOf(browser, "?metade")), "janela da segunda reabertura fechada");
      } finally { await browser.worker.eval("chrome.tabs.group = globalThis.realGroup; TabHarborNotice.drop().then(() => true)"); }
      // Reaberta inteira, a janela nova vem para a frente e o popup sai do caminho.
      await popup.click("[data-session='metade'] .session-open");
      await until(async () => !(await browser.targets()).some((item) => item.url.endsWith("/popup.html")), "popup fechado");
      const { windowId } = await until(() => tabOf(browser, "?metade"), "sessão reaberta");
      await browser.worker.until(`chrome.windows.get(${windowId}).then((item) => item.focused)`, "janela nova na frente");
      await browser.worker.eval(`chrome.windows.remove(${windowId}).then(() => true)`);
      // A sessão de teste sai mesmo quando o teste falha no meio: os testes seguintes desta suíte contam as sessões.
    } finally { await browser.worker.eval('TabHarborSessionsService.remove({ id: "metade" }).then(() => true, () => true)'); }
  }));

  await test("bloqueio que não pôde ser aplicado avisa na hora a tela que estiver aberta, uma vez só", async () => {
    const { enabled, customBlock } = (await settingsOf(browser)).adblock;
    const shown = () => ui.eval("[...document.querySelectorAll('#toasts .toast.is-error')].filter((item) => item.textContent.includes('O bloqueio não foi atualizado')).length");
    try {
      await failing(async () => {
        await block({ enabled: true, customBlock: [...customBlock, "recado.example"] });
        await until(async () => await shown() === 1, "aviso na tela aberta");
        equal(await notice(), null, "mostrado, o recado sai");
        // Recado sem assunto (o de um atalho que falhou, por exemplo) espera a próxima abertura.
        await browser.worker.eval("TabHarborNotice.leave('fica para depois').then(() => true)");
        await sleep(300);
        deepEqual([(await notice())?.text, await ui.eval("document.querySelector('#toasts').textContent.includes('fica para depois')")], ["fica para depois", false]);
      });
    } finally {
      await browser.worker.eval("TabHarborNotice.drop().then(() => true)");
      await block({ enabled, customBlock });
    }
    await sleep(300);
    deepEqual([await notice(), await shown()], [null, 1], "com as regras aplicadas não há recado nem aviso novo");
  });

  await test("o motivo de um atalho que falhou aparece na próxima abertura, uma vez só", async () => {
    const opened = async () => { const page = await browser.openExtension("sidepanel.html", { background: true }); await ready(page); await sleep(200); return page; };
    await browser.worker.eval("chrome.commands.onCommand.dispatch('save-session', { id: 1, windowId: -5 }), true");
    await browser.worker.until("chrome.storage.session.get('tabHarborNotice').then((data) => Boolean(data.tabHarborNotice))", "recado guardado");
    const first = await opened();
    ok(await first.eval("document.querySelector('.toast.is-error')?.textContent.length > 10"), await first.text("#toasts"));
    await first.close();
    const next = await opened();
    equal(await next.text("#toasts"), "");
    await next.close();
    // Um aviso que chegou com o popup já fechado também espera; o esquecido não aparece.
    await browser.worker.eval("TabHarborNotice.leave('2 páginas ficaram de fora.').then(() => true)");
    const late = await opened();
    await toast(late, "2 páginas ficaram de fora.");
    await late.close();
    await browser.worker.eval("chrome.storage.session.set({ tabHarborNotice: { text: 'velho', ours: true, at: Date.now() - 300000 } }).then(() => true)");
    equal(await browser.worker.eval("TabHarborNotice.take()"), null);
    // Uma vaga só: a falha que ninguém viu não dá lugar a um aviso comum; entre iguais, vale o mais novo.
    const texts = (script) => browser.worker.eval(`(async () => { const { leave, take, drop } = TabHarborNotice; await drop(); return ${script}; })()`);
    deepEqual(await texts("[(await leave('falhou', { error: true }), await leave('feito'), await take())?.text, (await leave('um'), await leave('dois'), await take())?.text, (await leave('falhou', { error: true }), await leave('falhou de novo', { error: true }), await take())?.text]"), ["falhou", "dois", "falhou de novo"]);
    // A tela que já mostrou o aviso dela apaga só esse: a falha que ninguém leu continua na vaga.
    deepEqual(await texts("[(await leave('falhou', { error: true }), await leave('pela metade'), await drop('', 'pela metade'), await take())?.text, (await leave('pela metade'), await drop('', 'pela metade'), await take()), (await leave('outro'), await drop('', 'pela metade'), await take())?.text]"), ["falhou", null, "outro"]);
    // Quem só quer o recado com assunto deixa o outro guardado.
    deepEqual(await texts("[(await leave('sem assunto'), await take({ tagged: true })), (await take())?.text]"), [null, "sem assunto"]);
    // Duas telas abertas ao mesmo tempo: só uma mostra.
    equal(await browser.worker.eval("TabHarborNotice.leave('um só').then(() => Promise.all([TabHarborNotice.take(), TabHarborNotice.take()])).then((all) => all.filter(Boolean).length)"), 1);
  });

  await test("sessão da 1.x que não pode ser lida é avisada na conversão", async () => {
    const answer = await browser.worker.eval(async () => {
      const { tabHarborSessionsV2, tabHarborSessions } = await chrome.storage.local.get(["tabHarborSessionsV2", "tabHarborSessions"]);
      try {
        await chrome.storage.local.remove("tabHarborSessionsV2");
        await chrome.storage.local.set({ tabHarborSessions: [{ id: "boa", name: "Boa", createdAt: 1, tabs: [{ url: "https://example.com/" }] }, { id: "ruim", tabs: "texto" }] });
        const { sessions } = await TabHarborSessionsService.list();
        const first = (await TabHarborNotice.take())?.text;
        await TabHarborSessionsService.list();
        return [sessions.map(({ id }) => id), first, await TabHarborNotice.take(), (await chrome.storage.local.get("tabHarborSessions")).tabHarborSessions.length];
      } finally {
        await chrome.storage.local.remove("tabHarborSessions");
        await chrome.storage.local.set({ ...(tabHarborSessionsV2 && { tabHarborSessionsV2 }), ...(tabHarborSessions && { tabHarborSessions }) });
      }
    });
    deepEqual(answer, [["boa"], "1 sessão da versão antiga não pôde ser lida e ficou de fora.", null, 2]);
  });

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

  // ---------- editar sessões ----------
  const make = (id, name, urls, extra = {}) => ({ id, name, kind: "manual", createdAt: 5, windows: [{ groups: [], tabs: urls.map((url) => ({ url, title: url.split("?")[1] || url })) }], ...extra });
  const put = (...sessions) => browser.worker.eval(`TabHarborSessionsService.add({ sessions: ${JSON.stringify(sessions)} }).then(() => true)`);
  const inside = (id) => browser.worker.eval(`TabHarborSessionsService.list().then(({ sessions }) => sessions.find((item) => item.id === ${JSON.stringify(id)})?.windows.map((item) => item.tabs.map((tab) => tab.url.split("?")[1] || tab.url)) ?? null)`);
  const holds = (id, expected) => until(async () => { const now = await inside(id); return JSON.stringify(now) === JSON.stringify(expected) || (holds.last = now, false); }, `sessão ${id} com ${JSON.stringify(expected)}`).catch((error) => { throw new Error(`${error.message}; está com ${JSON.stringify(holds.last)}`); });
  const drop = (...ids) => browser.worker.eval(`Promise.allSettled(${JSON.stringify(ids)}.map((id) => TabHarborSessionsService.remove({ id }))).then(() => true)`);
  const undo = async () => { await ui.press("Desfazer", "#toasts"); await toast(ui, "Sessão recuperada"); };
  async function sessionMenu(id, item) {
    await settle(ui);
    await ui.click(`[data-session="${id}"] [aria-haspopup=menu]`);
    await ui.press(item, ".menu");
  }
  await test("editar sessão: guardar abas nela não repete, e desfazer tira só o que entrou", tidy(browser, "?guarda", async () => {
    await put(make("guarda", "Guarda", [blank("guarda1")]));
    try {
      const { windowId } = await tabOf(browser, "sidepanel.html");
      await browser.worker.eval(`Promise.all(${JSON.stringify([blank("guarda1"), blank("guarda2")])}.map((url) => chrome.tabs.create({ windowId: ${windowId}, url, active: false }))).then(() => true)`);
      const second = await until(async () => { const found = await tabOf(browser, "?guarda2"); return found?.status === "complete" && found; }, "aba carregada");
      const first = await tabOf(browser, "?guarda1");
      await section(ui, "tabs");
      await rowMenu(ui, second.id, "Guardar em uma sessão");
      await ui.press("Guarda, 1 aba", ".menu");
      await toast(ui, "1 aba acrescentada (Guarda)");
      await holds("guarda", [["guarda1", "guarda2"]]);
      await undo();
      await holds("guarda", [["guarda1"]]);
      // A que já está lá não entra de novo, e a tela diz isso.
      await rowMenu(ui, first.id, "Guardar em uma sessão");
      await ui.press("Guarda, 1 aba", ".menu");
      await toast(ui, "já estão em");
      await holds("guarda", [["guarda1"]]);
      // Várias de uma vez, pela barra da seleção.
      await select(ui, [first.id, second.id]);
      await ui.press("Guardar em uma sessão", ".bar");
      await ui.press("Guarda, 1 aba", ".menu");
      await holds("guarda", [["guarda1", "guarda2"]]);
      await ui.key("Escape");
    } finally { await drop("guarda"); await section(ui, "sessions"); }
  }));
  await test("editar sessão: tirar uma aba, desfazer, e a última não sai", async () => {
    await put(make("tira", "Tira", [blank("tira1"), blank("tira2")]));
    try {
      await ui.until("Boolean(document.querySelector('[data-session=tira]'))", "sessão na tela");
      await settle(ui);
      await ui.eval("document.querySelector('[data-session=tira] .row-main').focus()");
      await ui.key("ArrowRight");
      const out = (index) => ui.click(`[data-session=tira] [data-act=out-0-${index}]`);
      await ui.eval("document.querySelector('[data-session=tira] [data-act=out-0-0]').focus()");
      await ui.key("Enter", { text: "\r" });
      await holds("tira", [["tira2"]]);
      await ui.until("document.querySelectorAll('[data-session=tira] .saved').length === 1 && !document.querySelector('[data-session=tira] .saved-tabs').hidden", "lista segue aberta");
      await undo();
      await holds("tira", [["tira1", "tira2"]]);
      await settle(ui);
      await out(1);
      await holds("tira", [["tira1"]]);
      await settle(ui);
      await out(0);
      await toast(ui, "ficaria vazia");
      await holds("tira", [["tira1"]]);
      const stale = await browser.worker.eval("TabHarborSessionsService.removeTab({ id: 'tira', window: 0, tab: 0, url: 'https://outra.test/' }).then(() => 'saiu', (error) => error.message)");
      ok(stale !== "saiu", "tirou outra aba com a lista desatualizada");
    } finally { await drop("tira"); }
  });
  await test("editar sessão: juntar duas em uma, desfazer traz as duas de volta", async () => {
    await put(make("um", "Primeira", [blank("j1"), blank("j2")]), make("dois", "Segunda", [blank("j2"), blank("j3")]));
    try {
      await ui.until("Boolean(document.querySelector('[data-session=dois]'))", "sessões na tela");
      // Pela busca, e com a lista relida enquanto o menu está aberto: ela não se oferece para juntar a si mesma.
      await clear(ui, "#search", "segunda");
      await ui.until("document.querySelector('.main [data-row=\"sessao-dois\"]')", "sessão na busca");
      await ui.key("k", MOD);
      await browser.worker.eval("TabHarborSessionsService.rename({ id: 'um', name: 'Primeira de todas' }).then(() => true)");
      await sleep(300);
      await ui.press("Juntar a outra sessão", ".menu");
      ok(!(await ui.eval("[...document.querySelectorAll('.menu:popover-open button span:not(.icon)')].map((item) => item.textContent)")).includes("Segunda"));
      ok(await ui.eval("document.querySelector('.menu:popover-open').getBoundingClientRect().top") > 60, "menu fora do lugar");
      await ui.press("Primeira de todas, 2 abas", ".menu");
      await clear(ui, "#search");
      await holds("um", [["j1", "j2", "j3"]]);
      equal(await inside("dois"), null, "a juntada continua à parte");
      await undo();
      await holds("um", [["j1", "j2"]]);
      await holds("dois", [["j2", "j3"]]);
      // Não cabe: nenhuma das duas muda.
      await browser.worker.eval(`TabHarborSessionsService.add({ sessions: [{ id: "cheia", name: "Cheia", kind: "manual", createdAt: 4, windows: [{ groups: [], tabs: Array.from({ length: 2000 }, (_, index) => ({ url: "https://a.test/" + index })) }] }] }).then(() => true)`);
      const refused = await browser.worker.eval("TabHarborSessionsService.merge({ id: 'cheia', from: 'dois' }).then(() => 'juntou', (error) => error.message)");
      ok(refused !== "juntou", "juntou além do limite");
      await holds("dois", [["j2", "j3"]]);
    } finally { await drop("um", "dois", "cheia"); }
  });
  await test("editar sessão: atualizar com as abas de agora troca o conteúdo, e desfazer devolve", tidy(browser, "?agora", async () => {
    await put(make("agora", "Agora", [blank("antiga")]));
    try {
      const { windowId } = await browser.worker.eval(`chrome.windows.create({ url: ${JSON.stringify([blank("agora1"), blank("agora2")])}, focused: false }).then(({ id }) => ({ windowId: id }))`);
      await until(async () => (await tabsOf(browser, "?agora")).every((tab) => tab.status === "complete"), "abas carregadas");
      const { before, message } = await browser.worker.eval(`TabHarborSessionsService.refresh({ id: "agora", windowId: ${windowId} })`);
      ok(message.includes("2"), message);
      await holds("agora", [["agora1", "agora2"]]);
      await browser.worker.eval(`TabHarborSessionsService.revert({ sessions: ${JSON.stringify(before)} })`);
      await holds("agora", [["antiga"]]);
      // Só páginas internas não trocam o conteúdo; e cópia automática não se edita nem por pedido direto.
      const inner = await browser.worker.eval("chrome.windows.create({ url: 'about:blank', focused: false }).then(({ id }) => id)");
      const refusal = (id) => browser.worker.eval(`TabHarborSessionsService.refresh({ id: "${id}", windowId: ${inner} }).then(() => "trocou", (error) => error.message)`);
      match(await refusal("agora"), /Não há páginas da web/);
      await browser.worker.eval(`chrome.windows.remove(${inner}).then(() => true)`);
      await put(make("sozinha", "Sozinha", [blank("sozinha")], { kind: "auto" }));
      match(await refusal("sozinha"), /automáticas não são editadas/);
      await holds("agora", [["antiga"]]);
      match(await browser.worker.eval("TabHarborSessionsService.revert({ sessions: [null] }).then(() => 'recuperou', (error) => error.message)"), /não existe mais/);
      // As internas entram na lista, e o aviso conta quantas não reabrem.
      const mixed = await browser.worker.eval(`chrome.windows.create({ url: ["about:blank", ${JSON.stringify(blank("agora3"))}], focused: false }).then(({ id }) => id)`);
      await until(async () => (await tabsOf(browser, "?agora3"))[0]?.status === "complete", "aba carregada");
      const added = await browser.worker.eval(`TabHarborSessionsService.addTabs({ id: "agora", windowId: ${mixed} })`);
      equal(added.message, "2 abas acrescentadas (Agora); 1 página interna não reabre.");
      await browser.worker.eval(`Promise.all([chrome.windows.remove(${mixed}), TabHarborSessionsService.revert({ sessions: ${JSON.stringify(before)} })]).then(() => true)`);
      // Pela tela vale a janela em que o painel está.
      await sessionMenu("agora", "Atualizar com as abas de agora");
      await until(async () => { const [tabs] = await inside("agora"); return tabs.length && !tabs.includes("antiga") && !tabs.includes("agora1"); }, "conteúdo trocado pela tela");
      await undo();
      await holds("agora", [["antiga"]]);
    } finally { await drop("agora", "sozinha"); }
  }));
  await test("editar sessão: cópia automática não oferece edição", async () => {
    await put(make("auto", "Automática", [blank("auto1"), blank("auto2")], { kind: "auto" }));
    try {
      await ui.until("Boolean(document.querySelector('[data-session=auto]'))", "cópia na tela");
      await settle(ui);
      await ui.eval("document.querySelector('[data-session=auto] .row-main').focus()");
      await ui.key("ArrowRight");
      equal(await ui.eval("document.querySelectorAll('[data-session=auto] .saved').length"), 2);
      equal(await ui.eval("document.querySelectorAll('[data-session=auto] .saved > [data-act]').length"), 0);
      await ui.click("[data-session=auto] [aria-haspopup=menu]");
      const items = await ui.text(".menu");
      ok(items.includes("Exportar") && !items.includes("Juntar") && !items.includes("Atualizar"), items);
      await ui.key("Escape");
    } finally { await drop("auto"); }
  });
  await test("desfazer a exclusão de uma cópia automática que não coube de volta diz que ela não voltou", async () => {
    const before = await browser.worker.eval("chrome.storage.local.get('tabHarborSessionsV2').then((data) => data.tabHarborSessionsV2 ?? null)");
    // Mais novas que qualquer cópia de verdade: são elas as 10 que ficam.
    const copy = (index) => make(`limite${index}`, `Limite ${index}`, [blank(`limite${index}`)], { kind: "auto", createdAt: Date.now() + 100000 + index });
    const ids = () => browser.worker.eval("TabHarborSessionsService.list().then(({ sessions }) => sessions.filter((item) => item.id.startsWith('limite')).map((item) => item.id).sort())");
    const all = Array.from({ length: 11 }, (_, index) => `limite${index + 1}`).sort();
    try {
      await put(...Array.from({ length: 10 }, (_, index) => copy(index + 1)));
      await section(ui, "sessions");
      await ui.until("Boolean(document.querySelector('[data-session=limite1]'))", "cópia mais antiga na tela");
      await sessionMenu("limite1", "Excluir");
      await toast(ui, "foi excluída");
      // Enquanto o aviso está na tela, outra cópia chega e o limite fica cheio de novo: a mais antiga é a que foi excluída.
      await put(copy(11));
      await ui.press("Desfazer", "#toasts");
      await toast(ui, "só as 10 últimas ficam");
      deepEqual([await ui.eval("document.querySelector('#toasts .toast').classList.contains('is-error')"), await ui.text("#toasts").then((text) => text.includes("Sessão recuperada")), await ids()], [true, false, all.filter((id) => id !== "limite1")]);
      // Com lugar, ela volta e a tela diz que voltou.
      await ui.press("Dispensar aviso", "#toasts");
      await sessionMenu("limite2", "Excluir");
      await toast(ui, "foi excluída");
      await undo();
      deepEqual(await ids(), all.filter((id) => id !== "limite1"));
    } finally {
      await browser.worker.eval(`chrome.storage.local.${before ? `set({ tabHarborSessionsV2: ${JSON.stringify(before)} })` : "remove('tabHarborSessionsV2')"}.then(() => true)`);
    }
  });

  await test("busca acha a sessão pelo que está dentro dela e abre só aquela aba", tidy(browser, "?agulha", async () => {
    await put(make("palheiro", "Palheiro", [blank("feno"), blank("agulha")]));
    try {
      await ui.until("Boolean(document.querySelector('[data-session=palheiro]'))", "sessão na tela");
      await clear(ui, "#search", "agulha");
      await ui.until("document.querySelector('.section')?.textContent.includes('Dentro: agulha')", "sessão achada");
      await settle(ui);
      await ui.eval("[...document.querySelectorAll('.row')].find((item) => item.textContent.includes('Dentro: agulha')).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 200 }))");
      await ui.press("Abrir só “agulha”", ".menu");
      const tab = await until(() => tabOf(browser, "?agulha"), "aba aberta");
      ok(!tab.active, "a aba tomou a frente");
      equal((await tabsOf(browser, "?feno")).length, 0, "abriu a sessão inteira");
    } finally { await clear(ui, "#search", ""); await drop("palheiro"); }
  }));

  await test("salvar e abrir sessão: clique repetido não duplica, e pedidos diferentes não se perdem", async () => {
    try {
      await answerWith(ui, "sessions.save", { ok: true, result: {} });
      await ui.eval("for (const id of ['save-session', 'save-session', 'save-all', 'save-all']) document.getElementById(id).click()");
      const { windowId } = await tabOf(browser, "sidepanel.html");
      deepEqual((await ui.eval("window.asked")).map((item) => item.windowId ?? "todas"), [windowId, "todas"]);
      await clear(ui, "#session-name", "Trabalho");
      await sleep(400);
      equal(await ui.eval("document.querySelector('#session-name').value"), "Trabalho", "o nome digitado durante a gravação sumiu");
      await clear(ui, "#session-name", "");
      await answerWith(ui, "sessions.open", { ok: true, result: {} });
      await ui.eval("{ const open = document.querySelector('.session-open:not(:disabled)'); open.click(); open.click(); }");
      equal(await ui.eval("window.asked.length"), 1);
      await sleep(400);
    } finally { await answerForReal(ui); }
  });
  await test("sessões ilegíveis: tentar de novo mostra que está tentando e que falhou", async () => {
    const retry = "[...document.querySelectorAll('.section .empty button')].at(-1)";
    try {
      await answerWith(ui, "sessions.list", { ok: false, error: "Falha de leitura." });
      await browser.worker.eval("TabHarborSessionsService.save({ name: 'Mais uma' }).then(() => true)");
      await ui.until("document.querySelector('.section .empty')?.textContent.includes('Não foi possível ler as sessões')", "tela de falha");
      ok(!(await ui.text(".section .empty")).includes("continuam guardadas"), "a tela promete o que não sabe");
      await ui.eval(`${retry}.focus()`);
      await ui.key("Enter", { text: "\r" });
      equal(await ui.eval(`${retry}.getAttribute("aria-busy")`), "true");
      await toast(ui, "Ainda não foi possível");
      ok(await ui.eval(`document.activeElement === ${retry} && !${retry}.hasAttribute("aria-busy")`), "o botão volta com o foco");
      // A busca não diz "nada encontrado" do que ela não leu.
      await clear(ui, "#search", "zzqx");
      ok((await ui.text(".main .empty")).includes("Não foi possível ler as sessões"));
      await ui.eval("document.querySelector('.nav [data-section=all]').click()");
      match(await ui.text(".main .notice"), /Não foi possível ler: Sessões/);
      await ui.eval("document.querySelector('.nav [data-section=sessions]').click()");
      await clear(ui, "#search");
    } finally { await answerForReal(ui); }
    await ui.eval(`${retry}.click()`);
    await ui.until("Boolean(document.querySelector('[data-session]'))", "lista de volta");
  });
  await test("sessões ilegíveis: a tentativa que deu certo, mas foi coberta por outra leitura, não diz que falhou", async () => {
    const retry = "[...document.querySelectorAll('.section .empty button')].at(-1)";
    const names = ["Coberta", "Coberta de novo"];
    try {
      await answerWith(ui, "sessions.list", { ok: false, error: "Falha de leitura." });
      await browser.worker.eval(`TabHarborSessionsService.save({ name: ${JSON.stringify(names[0])} }).then(() => true)`);
      await ui.until("document.querySelector('.section .empty')?.textContent.includes('Não foi possível ler as sessões')", "tela de falha");
      await ui.eval("document.querySelectorAll(\"#toasts [aria-label='Dispensar aviso']\").forEach((item) => item.click())");
      await ui.until("!document.querySelector('#toasts').textContent.includes('Ainda não foi possível')", "avisos antigos dispensados");
      // A leitura do botão demora e dá certo; outra, pedida no meio, responde antes e falha.
      await ui.eval(`{ let turn = 0; chrome.runtime.sendMessage = (message) => (message.type !== "sessions.list" ? window.realSend.call(chrome.runtime, message)
        : (turn += 1) === 1 ? new Promise((resolve) => setTimeout(resolve, 1500)).then(() => window.realSend.call(chrome.runtime, message))
          : new Promise((resolve) => setTimeout(resolve, 300, { ok: false, error: "Falha de leitura." }))); window.turns = () => turn; }`);
      await ui.eval(`${retry}.click()`);
      await browser.worker.eval(`TabHarborSessionsService.save({ name: ${JSON.stringify(names[1])} }).then(() => true)`);
      await ui.until("window.turns() >= 2", "segunda leitura pedida");
      await sleep(2200);
      ok(!(await ui.text("#toasts")).includes("Ainda não foi possível"), "avisou a falha de outra leitura");
    } finally { await answerForReal(ui); }
    await ui.until(`Boolean(${retry})`, "botão de tentar de novo");
    await ui.eval(`${retry}.click()`);
    await ui.until("Boolean(document.querySelector('[data-session]'))", "lista de volta");
    await browser.worker.eval(`TabHarborSessionsService.list().then(({ sessions }) => Promise.all(sessions.filter((item) => ${JSON.stringify(names)}.includes(item.name)).map(({ id }) => TabHarborSessionsService.remove({ id })))).then(() => true)`);
  });
  await test("guardar em uma sessão o que já está nela diz também o que ficou de fora", tidy(browser, "?sobra", async () => {
    const add = { id: "sobra", name: "Sobra", kind: "manual", createdAt: 5, windows: [{ groups: [], tabs: [{ url: blank("sobra1"), title: "sobra1" }] }] };
    await browser.worker.eval(`TabHarborSessionsService.add({ sessions: [${JSON.stringify(add)}] }).then(() => true)`);
    try {
      const long = blank(`sobra2${"x".repeat(8300)}`);
      const ids = await browser.worker.eval(`Promise.all(${JSON.stringify([blank("sobra1"), long])}.map((url) => chrome.tabs.create({ url, active: false }))).then((tabs) => tabs.map((tab) => tab.id))`);
      await until(async () => (await tabsOf(browser, "?sobra")).every((tab) => tab.status === "complete"), "abas carregadas");
      const said = await browser.worker.eval(`TabHarborSessionsService.addTabs({ id: "sobra", ids: ${JSON.stringify(ids)} }).then(() => "entrou", (error) => error.message)`);
      equal(said, "Essas abas já estão em “Sobra”. 1 página ficou de fora por ter endereço longo demais ou passar do limite.");
    } finally { await browser.worker.eval('TabHarborSessionsService.remove({ id: "sobra" }).then(() => true, () => true)'); }
  }));
  await test("sessão sem nada para reabrir: a busca mostra o que ela guarda, em vez de abrir", async () => {
    await put({ id: "oca", name: "Oca", createdAt: 1, windows: [{ groups: [], tabs: [{ url: "chrome://settings/" }] }] });
    try {
      await clear(ui, "#search", "oca");
      await ui.until("document.querySelector('.main [data-row=\"sessao-oca\"]')", "sessão na busca");
      equal(await ui.text("#primary span"), "Ver as abas");
      await ui.key("Enter");
      await ui.until("!document.querySelector('#search').value && document.activeElement.closest('[data-session=oca]')?.querySelector('.saved-tabs:not([hidden]) .saved')", "cartão aberto");
    } finally { await drop("oca"); }
  });
  await test("sessão de arquivo importado, com aspas no id e uma página que não reabre: menu, ver as abas e juntar funcionam", async () => {
    const id = 'as"pas';
    const quoted = JSON.stringify(id);
    await put({ id, name: "Aspas", createdAt: 1, windows: [{ groups: [], tabs: [{ url: "chrome://settings/", title: "Zarabatana interna" }] }] }, make("par", "Par", [blank("par1")]));
    try {
      await clear(ui, "#search", "zarabatana");
      await ui.until(`document.querySelector('.main [data-row="sessao-' + CSS.escape(${quoted}) + '"]')?.textContent.includes('Dentro: Zarabatana interna')`, "sessão achada pelo que guarda");
      equal(await ui.eval("document.querySelectorAll('.main .row').length"), 1, "a palavra buscada tem de achar só esta sessão");
      // A página achada não reabre: o menu começa pelas ações da sessão, sem um separador solto no topo.
      await ui.key("k", MOD);
      deepEqual(await ui.eval("(({ firstElementChild, textContent }) => [firstElementChild.tagName, textContent.includes('Abrir só')])(document.querySelector('.menu:popover-open'))"), ["BUTTON", false]);
      await ui.key("Escape");
      await ui.key("Enter");
      await ui.until(`!document.querySelector('#search').value && document.activeElement.closest('[data-session]')?.dataset.session === ${quoted}`, "cartão aberto e com o foco");
      await settle(ui);
      await ui.click('[data-session="as\\"pas"] [aria-haspopup=menu]');
      await ui.press("Juntar a outra sessão", ".menu");
      await ui.until("[...document.querySelectorAll('.menu:popover-open button span:not(.icon)')].some((item) => item.textContent === 'Par')", "menu de juntar");
      await ui.key("Escape");
    } finally { await clear(ui, "#search", ""); await drop(id, "par"); }
  });
  await test("sessão com página interna: o cartão avisa antes de abrir", async () => {
    const session = { id: "interna", name: "Interna", createdAt: 1, windows: [{ groups: [], tabs: [{ url: blank("interna") }, { url: "chrome://settings/" }] }] };
    await browser.worker.eval(`TabHarborSessionsService.add({ sessions: [${JSON.stringify(session)}] }).then(() => true)`);
    await ui.until("document.querySelector('[data-session=interna] .row-main')?.title.includes('2 abas · 1 não reabre')", "aviso no cartão");
    // As setas abrem e fecham a lista de abas da sessão sem sair da linha.
    await settle(ui);
    await ui.eval("document.querySelector('[data-session=interna] .row-main').focus()");
    await ui.key("ArrowRight");
    await ui.until("document.querySelectorAll('[data-session=interna] .saved-tabs:not([hidden]) .saved-tab').length === 2 && document.querySelector('[data-session=interna] .saved-tabs').textContent.includes('1 não reabre')", "abas da sessão à vista");
    await ui.key("ArrowLeft");
    await ui.until("document.querySelector('[data-session=interna] .saved-tabs').hidden", "abas recolhidas");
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
    // Vírgula decimal ou separando: o jeito de escrever de cada idioma.
    for (const [typed, expected] of [["1, 1.5, 2", [1, 1.5, 2]], ["1,1.5,2.5", [1, 1.5, 2.5]], ["1,5 2 2,5", [1.5, 2, 2.5]], ["0.5,1,2", [0.5, 1, 2]], ["1,2,1.5", [1, 1.5, 2]], ["1, 3 4", [1, 3, 4]], ["1,5, 2", [1.5, 2]]]) {
      await clear(options, "[data-path='videoSpeed.presets']", typed);
      await options.key("Tab");
      await until(async () => JSON.stringify((await settingsOf(browser)).videoSpeed.presets) === JSON.stringify(expected), `velocidades “${typed}”`);
    }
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
    await settle(options, "#site-list");
    await clear(options, field, "0");
    await options.key("Tab");
    await toast(options, "Ajustado para");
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
  await test("a cópia leva espaços e arquivo, e a importação devolve os dois", async () => {
    const state = () => browser.worker.eval(() => Promise.all([TabHarborSpacesService.list(), TabHarborArchiveService.list(), TabHarborSessionsService.list()]).then(([{ spaces }, { entries }, { sessions }]) => ({ spaces, entries, sessions })));
    const put = (values) => browser.worker.eval((data) => chrome.storage.local.set(data).then(() => true), values);
    const space = { id: "copiado", name: "Viagem", color: "red", updatedAt: 5, window: { tabs: [{ url: "https://example.com/hotel", title: "Hotel" }], groups: [] } };
    const page = { id: "guardada", url: "https://example.com/lida", title: "Lida", at: 1000 };
    await put({ tabHarborSpaces: { version: 1, spaces: [space] }, tabHarborArchive: { version: 1, entries: [page, { deUmaVersao: "mais nova" }] } });
    await options.eval(() => { location.hash = "dados"; const make = URL.createObjectURL; URL.createObjectURL = (blob) => { window.saved = blob; URL.createObjectURL = make; return make.call(URL, blob); }; HTMLAnchorElement.prototype.click = () => {}; });
    await options.click("#export");
    await toast(options, "Cópia exportada com suas preferências");
    match(await options.text("#toasts"), /1 espaço e 1 página do arquivo\. 1 item que esta versão não lê ficou fora da cópia e continua guardado\./);
    const copy = JSON.parse(await options.eval("window.saved.text()"));
    deepEqual([copy.version, copy.spaces, copy.archive], [3, [{ ...space, window: { ...space.window } }], [page]]);
    await put({ tabHarborSpaces: { version: 1, spaces: [] }, tabHarborArchive: { version: 1, entries: [{ ...page, id: "daqui", url: "https://example.com/daqui" }] } });
    const load = async () => {
      await options.eval((content) => { const transfer = new DataTransfer(); transfer.items.add(new File([content], "copia.json")); const field = document.querySelector("#file"); field.files = transfer.files; field.dispatchEvent(new Event("change")); }, JSON.stringify({ ...copy, sessions: [] }));
      await options.until("document.querySelector('.dialog[open]')", "pergunta");
    };
    await load();
    match(await options.text(".dialog"), /substituir suas preferências, acrescentar 1 espaço e acrescentar 1 página ao arquivo\./);
    await options.press("Importar", ".dialog");
    await toast(options, "1 espaço adicionado");
    match(await options.text("#toasts"), /1 página adicionada ao arquivo\./);
    const after = await state();
    deepEqual(after.spaces.map(({ name, windowId }) => [name, windowId]), [["Viagem", null]]);
    deepEqual(after.entries.map(({ id }) => id).sort(), ["daqui", "guardada"]);
    // De novo, nada se repete.
    await load();
    await options.press("Importar", ".dialog");
    await toast(options, "0 espaços adicionados (1 já existia)");
    equal((await state()).entries.length, 2);
    await put({ tabHarborSpaces: { version: 1, spaces: [] }, tabHarborArchive: { version: 1, entries: [] } });
  });
  await test("importar respeita os limites: cópias automáticas, espaços e arquivo", async () => {
    const answer = await browser.worker.eval(async () => {
      const before = await chrome.storage.local.get(["tabHarborSessionsV2", "tabHarborSpaces", "tabHarborArchive"]);
      const tabs = [{ url: "https://example.com/" }];
      const many = (count, make) => Array.from({ length: count }, (_, index) => make(index));
      try {
        await chrome.storage.local.set({ tabHarborSessionsV2: { version: 2, sessions: many(10, (index) => ({ id: `aqui${index}`, name: "Cópia", kind: "auto", createdAt: 100 + index, windows: [{ tabs, groups: [] }] })) } });
        const autos = await TabHarborSessionsService.add({ sessions: many(3, (index) => ({ id: `fora${index}`, name: "Cópia", kind: "auto", createdAt: [50, 105.5, 200][index], windows: [{ tabs, groups: [] }] })) });
        const kept = (await TabHarborSessionsService.list()).sessions.map(({ id }) => id);
        await chrome.storage.local.set({ tabHarborSpaces: { version: 1, spaces: many(29, (index) => ({ id: `e${index}`, name: "E", window: { tabs, groups: [] } })) } });
        const rooms = await TabHarborSpacesService.add({ spaces: many(2, (index) => ({ id: `n${index}`, name: "N", window: { tabs, groups: [] } })) }).catch((error) => error.message);
        await chrome.storage.local.set({ tabHarborArchive: { version: 1, entries: many(1999, (index) => ({ id: `p${index}`, url: "https://example.com/", at: 5000 })) } });
        const pages = await TabHarborArchiveService.add({ entries: many(3, (index) => ({ id: `q${index}`, url: "https://example.com/", at: 1000 + index })) });
        const stored = (await TabHarborArchiveService.list()).entries.map(({ id }) => id);
        return { autos: autos.message, kept, rooms, spaces: (await TabHarborSpacesService.list()).spaces.length, pages: pages.message, total: stored.length, added: stored.filter((id) => id.startsWith("q")) };
      } finally { await chrome.storage.local.remove(["tabHarborSpaces", "tabHarborArchive"]); await chrome.storage.local.set(before); }
    });
    deepEqual(answer.kept, ["fora2", "aqui9", "aqui8", "aqui7", "aqui6", "fora1", "aqui5", "aqui4", "aqui3", "aqui2"]);
    match(answer.autos, /^2 sessões adicionadas \(3 cópias automáticas mais antigas saíram/);
    match(answer.rooms, /limite é de 30 espaços/);
    equal(answer.spaces, 29);
    match(answer.pages, /^1 página adicionada ao arquivo \(2 não couberam/);
    deepEqual([answer.total, answer.added], [2000, ["q2"]]);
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
  await test("desligar “todos os sites” devolve o acesso amplo e pede de volta o dos sites lembrados", async () => {
    const before = (await settingsOf(browser)).videoSpeed;
    const speed = (change) => browser.worker.eval(`TabHarborSettings.updateStorage({ videoSpeed: ${JSON.stringify(change)} }).then(() => true)`);
    // refuse: o navegador recusa devolver (o acesso veio com a instalação).
    const stub = (refuse) => options.eval((no) => {
      window.realPermissions ??= { remove: chrome.permissions.remove, contains: chrome.permissions.contains, request: chrome.permissions.request };
      window.asked = [];
      chrome.permissions.remove = async ({ origins }) => { window.asked.push(["remove", origins]); if (no) throw new Error("recusado"); return true; };
      chrome.permissions.contains = async () => false;
      chrome.permissions.request = async ({ origins }) => { window.asked.push(["request", origins]); return false; };
    }, refuse);
    const turnOff = async () => {
      await options.until("document.querySelector('#persistent').checked && !document.querySelector('#persistent').disabled", "opção ligada");
      await options.click("#persistent");
      await until(async () => (await settingsOf(browser)).videoSpeed.persistent === false, "opção gravada");
    };
    try {
      await speed({ enabled: true, persistent: true, perSite: { "lembrado.example": { rate: 1.5 } } });
      await options.eval(() => { location.hash = document.querySelector("#persistent").closest("section").id; });
      await stub(false);
      await turnOff();
      await toast(options, "1 site lembrado ficou sem acesso");
      const all = ["http://*/*", "https://*/*"];
      deepEqual(await options.eval("window.asked"), [["remove", all], ["request", ["https://lembrado.example/*", "http://lembrado.example/*", "https://www.lembrado.example/*", "http://www.lembrado.example/*"]]]);
      ok(await options.eval("Boolean(document.querySelector('[data-row=\"lembrado.example\"] .site-fields button'))"), "botão para permitir de novo");
      await speed({ persistent: true });
      await stub(true);
      await options.eval("document.querySelector('#toasts').replaceChildren()");
      await turnOff();
      await sleep(400);
      deepEqual([await options.eval("window.asked"), await options.eval("document.querySelector('#toasts').textContent.includes('ficou sem acesso')")], [[["remove", all]], false], "recusado, nada mais é pedido");
    } finally {
      await options.eval(() => { Object.assign(chrome.permissions, window.realPermissions); });
      await speed({ enabled: before.enabled, persistent: before.persistent });
      await browser.worker.eval("TabHarborSettings.removeStorageEntry('videoSpeed.perSite', 'lembrado.example').then(() => true)");
    }
  });
  await test("atalhos existem no navegador e aparecem nas configurações", async () => {
    const commands = await browser.worker.eval("chrome.commands.getAll()");
    equal(commands.length, 11);
    ok(commands.find((item) => item.name === "video-faster").shortcut, "atalho de velocidade sem tecla");
    equal(await options.eval("document.querySelectorAll('#shortcuts dt').length"), 12, "os 11 do navegador e a palavra da barra de endereço");
    match(await options.text("#shortcuts"), /barra de endereço.*th$/);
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

  // LISTED aponta para o servidor dos testes: sem o bloqueio, o arquivo abre.
  await test("lista incluída: barra o que as páginas chamam, nunca abrir um site, e a pausa e a exceção vencem", async () => {
    const lists = () => browser.worker.eval("chrome.declarativeNetRequest.getEnabledRulesets()");
    const seen = page.eval((source) => new Promise((resolve) => { const image = new Image(); image.onload = () => resolve(true); image.onerror = () => resolve(false); image.src = source; }), `http://${LISTED}:${server.port}/pixel.svg?1`);
    deepEqual([await lists(), await seen], [[], true]);
    const fate = (url, type, initiator) => browser.worker.eval(`chrome.declarativeNetRequest.testMatchOutcome(${JSON.stringify({ url: `https://${url}/x`, type, initiator: `https://${initiator}` })}).then(({ matchedRules }) => matchedRules.map((rule) => rule.rulesetId).join())`);
    await update(ui, { adblock: { enabled: true, customBlock: [] } });
    await until(async () => (await lists()).length === 1, "lista ligada");
    await page.eval(`{ const image = new Image(); image.onerror = () => { window.refused = true; }; image.src = "http://${LISTED}:${server.port}/pixel.svg?2"; }`);
    await page.until("window.refused === true", "arquivo da lista barrado");
    const opened = await browser.open(`http://${LISTED}:${server.port}/sample.html`, { background: true });
    equal(await opened.eval("document.title"), "Sample page", "abrir o endereço pela barra");
    await opened.close();
    const site = "www.newsbreak.com";
    deepEqual([await fate(site, "script", "noticias.test"), await fate(site, "script", site), await fate(site, "main_frame", "noticias.test"), await fate("ads.yahoo.com", "script", "www.yahoo.com"), await fate("noticias.test", "script", "noticias.test")], ["blocklist", "", "", "blocklist", ""]);
    await update(ui, { adblock: { customAllow: ["ads.yahoo.com"], pausedSites: ["pausado.test"] } });
    await until(async () => (await fate("ads.yahoo.com", "script", "www.yahoo.com")) === "_dynamic", "exceção vence a lista");
    deepEqual([await fate(site, "script", "pausado.test"), await fate(site, "script", "outro.test")], ["_dynamic", "blocklist"]);
    // Atualizar a extensão desliga a lista e apaga a marca; ao acordar, ela volta a ser ligada.
    await browser.worker.eval("chrome.declarativeNetRequest.updateEnabledRulesets({ disableRulesetIds: ['blocklist'] }).then(() => chrome.storage.session.remove(SYNCED_KEY)).then(syncOnce).then(() => true)");
    deepEqual(await lists(), ["blocklist"]);
    await section(ui, "shield");
    const { count } = JSON.parse(readFileSync(new URL("../rules/filters.json", import.meta.url), "utf8"));
    const size = new Intl.NumberFormat("pt-BR").format(count);
    await ui.until(`document.querySelector('.tool .note').textContent.includes(${JSON.stringify(`${size} domínios na lista incluída`)})`, `tamanho da lista: ${size}`);
    // A pausa alcança o que um quadro de outro site pede dentro da página pausada.
    const framed = async () => { const opener = await browser.open(`${SITE}/com-quadro.html`, { background: true }); await opener.until("Boolean(window.answer)", "resposta do quadro"); const answer = await opener.eval("window.answer"); await opener.close(); return answer; };
    equal(await framed(), "barrado");
    await update(ui, { adblock: { customAllow: [], pausedSites: ["127.0.0.1"] } });
    await until(async () => (await framed()) === "abriu", "quadro na página pausada");
    // Ao desligar, a lista sai antes das pausas: no sentido contrário, o site pausado seria barrado por um instante.
    const order = await countCalls(browser, ["declarativeNetRequest.updateEnabledRulesets", "declarativeNetRequest.updateDynamicRules"], "TabHarborSettings.updateStorage({ adblock: { enabled: false } })");
    deepEqual(order, ["updateEnabledRulesets", "updateDynamicRules"]);
    await update(ui, { adblock: { customAllow: [], pausedSites: [] } });
    await until(async () => (await lists()).length === 0, "lista desligada");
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

// ---------- suíte 3: nada é refeito sem necessidade, e nada se perde no caminho ----------
async function lean(browser, test) {
  await browser.open(blank("dup"), { background: true });
  await browser.open(blank("depois"), { background: true });
  const ui = await panel(browser);

  await test("mudar uma aba recria só a linha dela, e o foco de outra linha não se mexe", async () => {
    const changing = await browser.open(blank("titulo"), { background: true });
    const { id } = await tabOf(browser, "?titulo");
    await ui.until(`document.querySelector('#tab-list [data-tab="${id}"]')`, "aba na lista");
    await settle(ui);
    await ui.eval((tabId) => {
      const rows = [...document.querySelectorAll("#tab-list [data-tab]")];
      window.kept = rows.filter((row) => row.dataset.tab !== String(tabId));
      window.kept[0].querySelector(".row-main").focus();
      window.moves = 0;
      window.kept[0].addEventListener("focusin", () => { window.moves += 1; });
    }, id);
    await changing.eval("document.title = 'Título trocado'");
    await ui.until(`document.querySelector('#tab-list [data-tab="${id}"] .row-title').textContent === 'Título trocado'`, "título novo");
    await settle(ui);
    deepEqual(await ui.eval(() => [window.kept.length > 0, window.kept.every((row) => row.isConnected), window.kept[0].contains(document.activeElement), window.moves]), [true, true, true, 0]);
    await changing.close();
  });

  await test("depois de centenas de mudanças sorteadas, a lista é igual ao navegador", async () => {
    const seed = 20261224;
    await ui.press("Organizar a lista", ".toolbar");
    await ui.press("Ordem no navegador", ".menu");
    const { id } = await tabOf(browser, "?dup");
    await browser.worker.eval(`(async () => {
      let state = ${seed};
      const pick = (limit) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 65536) % limit; };
      const { windowId } = await chrome.tabs.get(${id});
      const mine = [];
      for (let index = 0; index < 8; index += 1) mine.push((await chrome.tabs.create({ windowId, url: ${JSON.stringify(blank("sorteio"))} + index, active: false })).id);
      const steps = [
        (tab) => chrome.tabs.update(tab, { muted: pick(2) === 1 }),
        (tab) => chrome.tabs.update(tab, { pinned: pick(2) === 1 }),
        (tab) => chrome.tabs.move(tab, { index: pick(12) }),
        (tab) => chrome.tabs.group({ tabIds: [tab] }),
        (tab) => chrome.tabs.ungroup(tab),
        async (tab) => { const made = await chrome.tabs.create({ windowId, url: ${JSON.stringify(blank("sorteio"))} + pick(100), active: false }); await chrome.tabs.remove(tab); mine[mine.indexOf(tab)] = made.id; },
      ];
      globalThis.shuffle = async (turns) => { while (turns--) await steps[pick(steps.length)](mine[pick(mine.length)]).catch(() => null); return true; };
    })()`);
    // Em partes: com a máquina ocupada, as 300 de uma vez passariam do tempo de uma resposta.
    for (let part = 0; part < 10; part += 1) await browser.worker.eval("shuffle(30)");
    const shown = () => ui.eval(() => [...document.querySelectorAll("#tab-list [data-tab]")].map((row) => [Number(row.dataset.tab), row.querySelector(".row-title").textContent, Boolean(row.querySelector("[aria-label^='Ligar o som']")), row.querySelector(".sr-only")?.textContent.includes("fixada") || false, row.querySelector(".sr-only")?.textContent.includes("grupo") || false]));
    const real = () => browser.worker.eval(`chrome.tabs.get(${id}).then(({ windowId }) => chrome.tabs.query({ windowId })).then((tabs) => tabs.map((tab) => [tab.id, tab.title, tab.mutedInfo.muted, tab.pinned, tab.groupId >= 0]))`);
    try {
      await until(async () => (await browser.worker.eval("chrome.tabs.query({ status: 'loading' })")).length === 0, "abas carregadas");
      await sleep(1500);
      await settle(ui);
      deepEqual(await shown(), await real());
    } finally {
      await browser.worker.eval(`chrome.tabs.query({}).then((tabs) => chrome.tabs.remove(tabs.filter((tab) => (tab.url || tab.pendingUrl || "").includes("?sorteio")).map((tab) => tab.id))).then(() => true)`);
      await ui.press("Organizar a lista", ".toolbar");
      await ui.press("Site", ".menu");
    }
  });

  await test("aba marcada enquanto uma ação em lote roda continua marcada", async () => {
    const [chosen, later] = await tabsOf(browser, "?d");
    ok(chosen && later, "faltam abas para o teste");
    await select(ui, [chosen.id]);
    await ui.eval(() => {
      const real = chrome.runtime.sendMessage;
      chrome.runtime.sendMessage = async (...given) => {
        chrome.runtime.sendMessage = real;
        await new Promise((resolve) => { window.release = resolve; });
        return real.apply(chrome.runtime, given);
      };
    });
    await ui.click("[aria-label='Fixar']");
    await ui.until("Boolean(window.release)", "ação em andamento");
    await select(ui, [later.id]);
    await ui.eval("window.release()");
    await until(async () => (await tabsOf(browser, "?d")).find((tab) => tab.id === chosen.id).pinned, "aba fixada");
    await ui.until("document.querySelector('.bar-count')?.textContent === '1 selecionada'", "seleção nova mantida");
    await browser.worker.eval(`chrome.tabs.update(${chosen.id}, { pinned: false }).then(() => true)`);
    await ui.click("[aria-label='Cancelar seleção']");
    await ui.until("!document.querySelector('.bar-count')", "seleção limpa");
  });

  await test("endereço com caractere quebrado ainda ganha um ícone", async () => {
    match(await ui.eval("import('/ui/dom.js').then(({ favicon }) => favicon('https://a.test/\\ud800').src)"), /_favicon.*a\.test/);
  });

  await test("mudar só o tema não refaz bloqueio, vídeo, alarme nem indicador", async () => {
    deepEqual(await countCalls(browser, HEAVY, "TabHarborSettings.updateStorage({ general: { theme: 'light' } })"), []);
    ok((await countCalls(browser, HEAVY, "TabHarborSettings.updateStorage({ adblock: { customAllow: ['example.org'] } })")).includes("getDynamicRules"));
    await browser.worker.eval("TabHarborSettings.updateStorage({ general: { theme: 'auto' }, adblock: { customAllow: [] } }).then(() => true)");
  });

  await test("acordar de novo na mesma sessão do navegador não refaz a sincronização, e uma falha a refaz", async () => {
    deepEqual(await countCalls(browser, HEAVY.slice(0, 4), "syncOnce()"), []);
    // O bloqueio não gravou: a próxima vez que o serviço acordar tenta de novo.
    await withStub(browser, "declarativeNetRequest.getDynamicRules", "() => Promise.reject(new Error('recusado'))", "TabHarborSettings.updateStorage({ adblock: { customAllow: ['example.org'] } }).then(() => new Promise((resolve) => setTimeout(resolve, 400)))");
    ok((await countCalls(browser, HEAVY.slice(0, 4), "syncOnce()")).includes("getDynamicRules"));
    deepEqual(await countCalls(browser, HEAVY.slice(0, 4), "syncOnce()"), []);
    await browser.worker.eval("TabHarborSettings.updateStorage({ adblock: { customAllow: [] } }).then(() => true)");
  });

  await test("falha no meio da primeira sincronização não fica escondida por ela", async () => {
    const marked = await browser.worker.eval(`(async () => {
      const pause = (time) => new Promise((resolve) => setTimeout(resolve, time));
      const { scripting, declarativeNetRequest: rules } = chrome;
      const [realScripts, realRules] = [scripting.getRegisteredContentScripts, rules.getDynamicRules];
      await chrome.storage.session.remove(SYNCED_KEY);
      // O vídeo demora; enquanto isso, uma troca no bloqueio falha.
      scripting.getRegisteredContentScripts = async (...given) => { await pause(600); return realScripts.apply(scripting, given); };
      try {
        const first = syncOnce();
        await dnrSync;
        await pause(100);
        rules.getDynamicRules = () => Promise.reject(new Error("recusado"));
        await scheduleDnrSync();
        await first;
        return (await chrome.storage.session.get(SYNCED_KEY))[SYNCED_KEY] === true;
      } finally { scripting.getRegisteredContentScripts = realScripts; rules.getDynamicRules = realRules; }
    })()`);
    equal(marked, false);
    ok((await countCalls(browser, HEAVY.slice(0, 4), "syncOnce()")).includes("getDynamicRules"));
  });

  await test("indicador: um evento conta só a janela dele", async () => {
    await browser.worker.eval("TabHarborSettings.updateStorage({ general: { badgeMode: 'total' } }).then(() => true)");
    const other = await browser.worker.eval(`chrome.windows.create({ url: ${JSON.stringify(blank("contar"))}, focused: false }).then((made) => made.id)`);
    const { id } = await tabOf(browser, "?contar");
    const shown = (text) => until(async () => await browser.worker.eval(`chrome.action.getBadgeText({ tabId: ${id} })`) === text, `indicador em ${text}`);
    // A troca de modo conta todas as janelas: só depois dela dá para ver o que um evento sozinho faz.
    await until(async () => (await tabOf(browser, "?contar")).status === "complete", "página carregada");
    await shown("1");
    // Com a máquina ocupada os avisos chegam separados e a conta se repete: o que não pode é olhar outra janela.
    const written = await countCalls(browser, ["action.setBadgeText"], `chrome.tabs.create({ windowId: ${other}, url: "about:blank", active: false })`, "given[0].tabId");
    deepEqual([...new Set(written)], [id]);
    await shown("2");
    await browser.worker.eval(`chrome.windows.remove(${other}).then(() => true)`);
  });

  await test("nenhum erro na tela nem no service worker", () => deepEqual([ui, browser.worker].flatMap((item) => item.errors), []));
}

// ---------- suíte 4: vídeo, com o acesso aos sites já concedido ----------
async function videoScreen(browser) {
  const page = await browser.open(PLAYER);
  const second = await browser.open(`${PLAYER}&segunda`, { background: true });
  const ui = await panel(browser);
  await section(ui, "video");
  await ui.until("document.querySelector('#rate-value')", "controles");
  const command = (name) => browser.worker.eval(`chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => handleCommand(${JSON.stringify(name)}, tab)).then(() => true)`);
  const press = (target, id) => target.eval((name) => document.getElementById(name).click(), id);
  return { page, second, ui, command, press };
}
async function video(browser, test) {
  const { page, second, ui, command, press } = await videoScreen(browser);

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
    ok(!(await ui.text("#tab-list")).includes("mudou de novo"));
    // Solta fora do botão: a aba continua aberta e a lista se atualiza.
    await ui.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 1, y: 1, button: "left", clickCount: 1 });
    await ui.until("!window.held.isConnected && document.querySelector('#tab-list').textContent.includes('mudou de novo')", "lista atualizada ao soltar");
    await second.eval("document.title = 'Página de teste de vídeo'");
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
  const control = (part, name, ...args) => browser.worker.eval(`chrome.tabs.query({}).then((tabs) => tabs.find((tab) => tab.url.includes(${JSON.stringify(part)})).id).then((id) => TabHarborVideoClient.locate(id).then(({ frameId }) => TabHarborVideoClient.run(id, frameId, ${[name, ...args].map((item) => JSON.stringify(item)).join()})))`);
  await test("o site volta a 1x duas vezes com muito tempo no meio: não é insistência", async () => {
    const calm = await browser.open(`${PLAYER}&calmo`);
    await calm.until(`${RATE} === 2`, "2x ao abrir");
    await calm.eval(() => { window.rates = []; document.querySelector("video").addEventListener("ratechange", (event) => window.rates.push(event.target.playbackRate)); });
    // Clique de verdade: só ele conta como a pessoa mexendo no player do site.
    const backTo = async (times) => { await calm.click("#rewrite"); await calm.until(`window.rates.filter((rate) => rate === 1).length === ${times} && ${RATE} === 2`, `volta ${times} a 2x`); };
    await backTo(1);
    // Adianta o relógio do controlador em nove segundos.
    const { id } = await tabOf(browser, "&calmo");
    await browser.worker.eval(`chrome.scripting.executeScript({ target: { tabId: ${id} }, func: () => { const real = performance.now.bind(performance); performance.now = () => real() + 9000; } }).then(() => true)`);
    await backTo(2);
    await calm.close();
    await activate(browser, (await tabOf(browser, "test-page.html?src=long.wav")).id);
  });
  await test("o site segura o vídeo em zero logo depois de mexer nele: a correção marcada não o solta", async () => {
    const held = await browser.open(`${PLAYER}&segura`, { background: true });
    await held.until(`${RATE} === 2`, "2x ao abrir");
    await held.eval(() => { const video = document.querySelector("video"); const next = { 1.5: 1, 1: 0 }; video.addEventListener("ratechange", () => { const rate = video.playbackRate; const to = next[rate]; delete next[rate]; if (to !== undefined) video.playbackRate = to; }); });
    await control("&segura", "setRate", 1.5);
    await sleep(500);
    equal(await held.eval(RATE), 0);
    await held.close();
  });
  await test("voltar ao normal alcança todos os vídeos que a extensão mudou", async () => {
    const many = await browser.open(`${PLAYER}&varios`, { background: true });
    await many.until(`${RATE} === 2`, "2x ao abrir");
    await many.eval(() => { const more = document.querySelector("video").cloneNode(); more.width = 900; more.height = 600; document.body.append(more); });
    const rates = () => many.eval("[...document.querySelectorAll('video')].map((video) => video.playbackRate)");
    await until(async () => (await rates()).join() === "2,2", "os dois em 2x");
    await control("&varios", "reset");
    deepEqual(await rates(), [1, 1]);
    await many.close();
  });
  await test("voltar ao normal não solta um vídeo que o site segura em zero", async () => {
    const many = await browser.open(`${PLAYER}&zero`, { background: true });
    await many.until(`${RATE} === 2`, "2x ao abrir");
    await many.eval(() => { const more = document.querySelector("video").cloneNode(); more.width = 900; more.height = 600; document.body.append(more); });
    const rates = () => many.eval("[...document.querySelectorAll('video')].map((video) => video.playbackRate)");
    await until(async () => (await rates()).join() === "2,2", "os dois em 2x");
    await many.eval("document.querySelector('video').playbackRate = 0");
    await sleep(300);
    deepEqual(await rates(), [0, 2]);
    await control("&zero", "reset");
    deepEqual(await rates(), [0, 1]);
    // O site solta o vídeo na velocidade que a extensão tinha posto: ele também volta a 1x, uma vez só.
    await many.eval("document.querySelector('video').playbackRate = 2");
    await until(async () => (await rates()).join() === "1,1", "o que estava em zero também volta");
    await many.eval("document.querySelector('video').playbackRate = 2");
    await sleep(300);
    deepEqual(await rates(), [2, 1], "depois disso a velocidade é do site");
    // Solto em outra velocidade, a escolha foi do site: a volta a 1x deixa de ser devida ali mesmo.
    await many.close();
    const other = await browser.open(`${PLAYER}&outrozero`, { background: true });
    await other.until(`${RATE} === 2`, "2x ao abrir");
    await other.eval("document.querySelector('video').playbackRate = 0");
    await sleep(300);
    await control("&outrozero", "reset");
    equal(await other.eval(RATE), 0, "o vídeo principal, segurado em zero, foi posto para andar");
    for (const [rate, why] of [[1.5, "solto pelo site em 1,5x"], [2, "o site escolheu 2x depois"]]) {
      await other.eval(`document.querySelector('video').playbackRate = ${rate}`);
      await sleep(300);
      equal(await other.eval(RATE), rate, why);
    }
    await other.close();
  });
  await test("mais rápido, com o vídeo segurado em zero e já sem velocidade da extensão, parte de 1x", async () => {
    const held = await browser.open(`${PLAYER}&passozero`, { background: true });
    await held.until(`${RATE} === 2`, "2x ao abrir");
    await held.eval("document.querySelector('video').playbackRate = 0");
    await sleep(300);
    await control("&passozero", "reset");
    equal(await held.eval(RATE), 0, "segue segurado");
    const { videoSpeed: { step } } = await browser.worker.eval("TabHarborSettings.getStorage()");
    await control("&passozero", "step", 1);
    equal(await held.eval(RATE), 1 + step, "um passo acima do normal, e não acima de zero");
    await control("&passozero", "reset");
    await held.close();
  });
  await test("a pessoa volta a 1x no player do site: os outros vídeos da página também são devolvidos", async () => {
    const many = await browser.open(`${PLAYER}&devolve`);
    await many.until(`${RATE} === 2`, "2x ao abrir");
    await many.eval(() => { const more = document.querySelector("video").cloneNode(); more.width = 900; more.height = 600; document.body.append(more); window.rates = []; document.querySelector("video").addEventListener("ratechange", (event) => window.rates.push(event.target.playbackRate)); });
    const rates = () => many.eval("[...document.querySelectorAll('video')].map((video) => video.playbackRate)");
    await until(async () => (await rates()).join() === "2,2", "os dois em 2x");
    await many.click("#rewrite");
    await many.until(`window.rates.includes(1) && ${RATE} === 2`, "a primeira volta é corrigida");
    await many.click("#rewrite");
    await until(async () => (await rates()).join() === "1,1", "os dois devolvidos");
    await many.close();
    await activate(browser, (await tabOf(browser, "test-page.html?src=long.wav")).id);
  });
  await test("mídia nova no mesmo elemento: a insistência do site começa do zero", async () => {
    const fresh = await browser.open(`${PLAYER}&midia`);
    await fresh.until(`${RATE} === 2`, "2x ao abrir");
    await fresh.eval(() => { window.rates = []; document.querySelector("video").addEventListener("ratechange", (event) => window.rates.push(event.target.playbackRate)); });
    const backTo = async (times) => { await fresh.click("#rewrite"); await fresh.until(`window.rates.filter((rate) => rate === 1).length >= ${times} && ${RATE} === 2`, `volta ${times} a 2x`); };
    await backTo(1);
    await fresh.eval(() => { const video = document.querySelector("video"); video.src = "long.wav?outra"; });
    await fresh.until(`document.querySelector("video").readyState > 0 && ${RATE} === 2`, "mídia nova em 2x");
    await fresh.eval("window.rates = []");
    await backTo(1);
    await fresh.close();
    await activate(browser, (await tabOf(browser, "test-page.html?src=long.wav")).id);
  });
  await test("tocar um vídeo que ainda não tem o que tocar responde sem esperar por ele", async () => {
    const empty = await browser.open(`${PLAYER}&vazio`, { background: true });
    await empty.eval("document.querySelector('video').src = URL.createObjectURL(new MediaSource())");
    const start = Date.now();
    equal((await control("&vazio", "togglePlay")).playing, true);
    ok(Date.now() - start < 5000, "a tela ficou esperando a rede");
    await empty.close();
  });
  await test("com a opção desligada, quem manda é o site", async () => {
    await update(ui, { videoSpeed: { fightback: false } });
    const free = await browser.open(`${PLAYER}&livre`, { background: true });
    await free.until(`${RATE} === 2`, "2x ao abrir");
    // Zero é o site segurando o vídeo: não vira a velocidade escolhida nem é desfeito.
    const { id: freeId } = await tabOf(browser, "&livre");
    await browser.worker.eval(`TabHarborVideoClient.locate(${freeId}).then(({ frameId }) => TabHarborVideoClient.run(${freeId}, frameId, "setRate", 2.5)).then(() => true)`);
    await free.until(`${RATE} === 2.5`, "2,5x escolhido");
    await free.eval("document.querySelector('video').playbackRate = 0");
    await free.eval("document.body.append(document.createElement('p'))");
    await sleep(600);
    equal(await free.eval(RATE), 0);
    await free.eval("document.querySelector('video').playbackRate = 2.5");
    await free.eval("document.body.append(document.createElement('p'))");
    await sleep(400);
    equal(await free.eval(RATE), 2.5);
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
    // O trecho aparece na linha do tempo, entre as posições das duas pontas.
    const drawn = await ui.eval(() => { const [mark, track] = [".track-mark", "#video-time"].map((query) => document.querySelector(query).getBoundingClientRect()); const line = document.querySelector("#video-time"); const place = (time) => track.left + 8 + (track.width - 16) * time / line.max; return { left: mark.left - place(20), right: mark.right - place(21) }; });
    ok(Math.abs(drawn.left) <= 3 && Math.abs(drawn.right) <= 3, JSON.stringify(drawn));
    await page.eval(() => { const element = document.querySelector("video"); window.jumps = 0; element.addEventListener("seeked", () => { window.jumps += 1; }); return element.play(); });
    await page.until("window.jumps >= 2", "duas voltas", 6000);
    ok(await page.eval("document.querySelector('video').currentTime < 21.5"));
    await ui.click("#loop-clear");
    await ui.until("document.querySelector('#loop-clear').hidden", "trecho limpo");
    ok(await ui.eval("document.querySelector('.track-mark').hidden"), "a marca ficou na linha do tempo");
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
    // Um arquivo por navegador: as duas suítes rodam lado a lado e uma trocaria a gravação que a outra está carregando.
    const clip = `clip-${browser.name}.webm`;
    memory[clip] = Buffer.from(await page.eval(() => new Promise((resolve) => {
      const recorder = new MediaRecorder(capture());
      recorder.ondataavailable = async ({ data }) => resolve([...new Uint8Array(await data.arrayBuffer())]);
      recorder.start();
      setTimeout(() => recorder.stop(), 1500);
    })));
    const redirect = `${SITE}/redirect?to=${encodeURIComponent(`${OTHER}/${clip}`)}`;
    for (const [index, [source, allowed]] of [[`${SITE}/${clip}`, true], [`${OTHER}/long.wav`, false], [`${OTHER}/${clip}`, false], [redirect, false], [`${SITE}/redirect?to=${encodeURIComponent(`${OTHER}/long.wav`)}`, false]].entries()) {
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

  await test("teclas da tela de vídeo: tocar, avançar, marcar trecho e voltar a 1x", async () => {
    await activate(browser, (await tabOf(browser, "test-page.html?src=long.wav")).id);
    await page.eval("{ const video = document.querySelector('video'); video.pause(); video.currentTime = 5; }");
    await section(ui, "tabs");
    await section(ui, "video");
    await ui.until("document.querySelector('#rate-value') && document.querySelector('#primary span').textContent === 'Reproduzir'", "controles e rodapé");
    ok(await ui.eval("document.activeElement.matches('main')"), "o foco não foi para a tela da ferramenta");
    await ui.key("Enter");
    await page.until("!document.querySelector('video').paused", "tocando");
    await ui.until("document.querySelector('#primary span').textContent === 'Pausar'", "rodapé acompanha");
    await ui.key("Enter");
    await page.until("document.querySelector('video').paused", "pausado");
    const time = await page.eval("document.querySelector('video').currentTime");
    await ui.key("ArrowRight");
    await page.until(`document.querySelector('video').currentTime >= ${time + 9}`, "10 s adiante");
    await ui.key("r");
    await ui.until("document.querySelector('#loop-a').getAttribute('aria-label') !== 'Marcar início'", "início marcado");
    await page.eval("{ document.querySelector('video').currentTime += 3; }");
    await sleep(100);
    await ui.key("r");
    await ui.until("document.querySelector('#loop-b').getAttribute('aria-label') !== 'Marcar fim'", "fim marcado");
    await ui.key("r");
    await ui.until("document.querySelector('#loop-clear').hidden", "trecho limpo");
    await ui.click("[data-rate='2']");
    await page.until(`${RATE} === 2`, "2x");
    await ui.eval("document.querySelector('main').focus()");
    await ui.key("0");
    await page.until(`${RATE} === 1`, "1x pela tecla");
  });

  await test("janela flutuante abre pelo botão", async () => {
    const picture = await browser.open(`${SITE}/test-page.html?imagem`);
    await press(picture, "picture");
    await picture.until("document.querySelector('video').videoWidth > 0", "vídeo com imagem");
    await ui.until("document.querySelector('.timeline') && !document.querySelector('.timeline').textContent.endsWith('1:00')", "controles deste vídeo");
    // Pausado e recém-aberto na tela: a miniatura não pode esperar o vídeo tocar.
    await picture.eval("document.querySelector('video').pause()");
    await activate(browser, (await tabOf(browser, "?src=long.wav")).id);
    await ui.until("document.querySelector('.timeline')?.textContent.endsWith('1:00')", "controles do outro vídeo");
    await activate(browser, (await tabOf(browser, "?imagem")).id);
    await ui.until("document.querySelector('.now')?.textContent && document.querySelector('#video-pip')", "controles");
    await ui.until("document.querySelector('.thumb img')?.src.startsWith('data:image/jpeg')", "miniatura do vídeo", 12000);
    equal(await picture.eval("document.querySelector('video').paused"), true);
    // Outra página do mesmo site: a miniatura antiga sai, e a que não veio é pedida de novo mesmo com o vídeo parado.
    // As trocas de TabHarborVideoClient.run são desfeitas mesmo se o teste falhar: a tela serve aos testes seguintes.
    // O relógio adiantado fica: voltar atrás faria a tela achar que acabou de pedir tudo.
    await ui.eval("window.firstRun = TabHarborVideoClient.run, true");
    try {
      await ui.eval("{ const client = TabHarborVideoClient; window.realRun = client.run; window.denied = 0; client.run = (...given) => (given[2] === 'frame' ? Promise.resolve('').finally(() => { window.denied += 1; }) : window.realRun(...given)); }");
      await picture.eval("history.pushState(null, '', '?imagem&outra')");
      await ui.until("Boolean(document.querySelector('.thumb svg'))", "miniatura antiga retirada");
      await ui.until("window.denied > 0", "miniatura pedida e recusada");
      await ui.eval("{ TabHarborVideoClient.run = window.realRun; const real = performance.now.bind(performance); performance.now = () => real() + 6000; }");
      await ui.until("document.querySelector('.thumb img')?.src.startsWith('data:image/jpeg')", "miniatura pedida de novo");
      await ui.click("[data-rate='1.5']");
      await toast(ui, "captura em tempo real");
      await ui.click("#video-pip");
      await picture.until("Boolean(document.pictureInPictureElement)", "janela flutuante");
      await picture.eval("document.exitPictureInPicture()");
      // Outra mídia no mesmo endereço, com o vídeo parado: a miniatura é pedida de novo.
      await ui.eval("{ const client = TabHarborVideoClient; window.trueRun = client.run; window.frames = 0; client.run = (...given) => { if (given[2] === 'frame') { window.frames += 1; if (window.fixed) return Promise.resolve(window.fixed); } return window.trueRun(...given); }; const now = performance.now.bind(performance); window.ahead = 6000; performance.now = () => now() + window.ahead; }");
      await sleep(1500);
      equal(await ui.eval("window.frames"), 0, "vídeo parado e já fotografado pediu miniatura de novo");
      await picture.eval(() => { const video = document.querySelector("video"); video.srcObject = null; video.src = "long.wav"; });
      await ui.until("window.frames > 0", "miniatura da mídia nova pedida");
      // A mídia também pode trocar com a seção fechada: ao reabrir, a miniatura é pedida de novo.
      // Som não tem imagem: daqui em diante a miniatura vem pronta, e o relógio anda para que só a troca de mídia a peça.
      await ui.eval("window.fixed = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', window.ahead += 6000");
      await sleep(1500);
      const asked = await ui.eval("window.frames");
      ok(asked > 1, "a miniatura pronta não foi pedida");
      await ui.eval("window.ahead += 6000");
      await sleep(1500);
      equal(await ui.eval("window.frames"), asked, "mídia parada e já fotografada pediu miniatura de novo");
      await section(ui, "all");
      await picture.eval(() => { document.querySelector("video").src = "short.wav"; });
      await picture.until("document.querySelector('video').duration === 30", "outra mídia, parada");
      await ui.eval("window.ahead += 6000");
      await section(ui, "video");
      await ui.until("Number(document.querySelector('#video-time')?.max) === 30", "controles da mídia trocada");
      await ui.until(`window.frames > ${asked}`, "miniatura da mídia trocada com a seção fechada");
      // Pela busca, com a seção fechada e outro endereço: a miniatura do vídeo de antes sai na hora.
      await ui.until("Boolean(document.querySelector('.thumb img'))", "miniatura da mídia de agora");
      await section(ui, "all");
      await ui.eval("TabHarborVideoClient.run = (...given) => (given[2] === 'frame' ? Promise.resolve('') : window.trueRun(...given))");
      await picture.eval("history.pushState(null, '', '?imagem&terceira')");
      await until(async () => Boolean(await tabOf(browser, "&terceira")), "endereço novo");
      await sleep(300);
      await ui.eval("document.querySelectorAll(\"#toasts [aria-label='Dispensar aviso']\").forEach((item) => item.click())");
      await clear(ui, "#search", ">velocidade 1.5x");
      await ui.key("Enter");
      await toast(ui, "Velocidade 1,5x");
      await clear(ui, "#search");
      await section(ui, "video");
      await ui.until("Boolean(document.querySelector('.thumb'))", "controles");
      equal(await ui.eval("Boolean(document.querySelector('.thumb img'))"), false, "a miniatura do vídeo de antes ficou");
    } finally { await ui.eval("TabHarborVideoClient.run = window.firstRun, true"); }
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

  await test("nenhum erro nas telas, nas páginas nem no service worker", () => deepEqual([ui, page, second, browser.worker].flatMap((item) => item.errors), []));
}

// ---------- suíte 5: transmissões ao vivo e páginas que escondem o vídeo, com o mesmo acesso ----------
async function live(browser, test) {
  const { page, second, ui, command, press } = await videoScreen(browser);

  await test("transmissão ao vivo pergunta antes de acelerar", async () => {
    const live = await browser.open(`${OTHER}/test-page.html?ao-vivo`);
    await press(live, "endless");
    await ui.until("document.querySelector('.timeline')?.textContent.includes('ao vivo')", "ao vivo no painel");
    // Pedida pela busca, a pergunta espera na seção Vídeo.
    await section(ui, "tabs");
    await clear(ui, "#search", ">velocidade 1.5x");
    await ui.key("Enter");
    await toast(ui, "Abra Vídeo");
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
    // Outro vídeo virou o principal antes da resposta: o sim vale para o da pergunta.
    await live.eval(() => { const more = document.createElement("video"); more.src = "long.wav"; more.width = 900; more.height = 600; more.style.display = "block"; document.body.append(more); });
    await sleep(300);
    await live.eval("document.querySelector('tab-harbor-overlay').shadowRoot.querySelector('button').click()");
    await live.until(`${RATE} === 2`, "2x no vídeo da pergunta");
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
      await section(ui, "all");
      await clear(ui, "#search", ">velocidade 2x");
      await ui.key("Enter");
      await toast(ui, "mantida em 1x");
      await section(ui, "video");
    } finally {
      await live.close();
      await update(ui, { videoSpeed: { livePolicy: "suggest", showOverlay: true } });
    }
  });

  await test("a resposta a uma pergunta cujo vídeo sumiu explica na página, mesmo com os avisos desligados", async () => {
    await update(ui, { videoSpeed: { showOverlay: false, perSite: { localhost: { rate: 2 } } } });
    const live = await browser.open(`${OTHER}/test-page.html?sumiu`);
    try {
      await live.until(`${RATE} === 2`, "2x lembrado");
      await press(live, "endless");
      await live.until(`${RATE} === 1 && document.querySelector('tab-harbor-overlay')?.shadowRoot.textContent.includes('Usar 2x?')`, "pergunta na página");
      await live.eval("document.querySelector('video').remove()");
      await live.eval("document.querySelector('tab-harbor-overlay').shadowRoot.querySelector('button').click()");
      await live.until("document.querySelector('tab-harbor-overlay').shadowRoot.textContent.includes('Nenhum vídeo nesta página')", "motivo na página");
    } finally {
      await live.close();
      await ui.eval("TabHarborSettings.removeStorageEntry('videoSpeed.perSite', 'localhost')");
      await update(ui, { videoSpeed: { showOverlay: true } });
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

  await test("componente que se monta depois também é encontrado, sem percorrer a página a cada consulta", async () => {
    const late = await browser.open(`${SITE}/test-page.html?src=long.wav&shadow=late`);
    const { id } = await tabOf(browser, "shadow=late");
    // O site cria o componente vazio e só mais tarde põe o vídeo dentro dele, sem mexer na página.
    await sleep(300);
    await late.eval("window.mount()");
    await late.until("window.hidden.playbackRate === 1.75", "velocidade no componente tardio", 6000);
    const walks = await browser.worker.eval(`chrome.scripting.executeScript({ target: { tabId: ${id} }, func: async () => {
      let walks = 0;
      const real = Document.prototype.querySelectorAll;
      Document.prototype.querySelectorAll = function (query) { walks += Number(query === "*"); return real.call(this, query); };
      for (let turn = 0; turn < 20; turn += 1) await globalThis.__tabHarborVideo.run("state");
      Document.prototype.querySelectorAll = real;
      return walks;
    } }).then(([item]) => item.result)`);
    ok(walks <= 1, `a página foi percorrida ${walks} vezes em 20 consultas`);
    await late.close();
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
    deepEqual(reply, { ok: false, error: "Origem não autorizada.", ours: true });
  });
  await test("nenhum erro nas telas, nas páginas nem no service worker", () => deepEqual([ui, page, second, browser.worker].flatMap((item) => item.errors), []));
}

// ---------- suíte 6: a extensão em inglês ----------
async function english(browser, test) {
  const messages = JSON.parse(readFileSync(join(import.meta.dirname, "..", "_locales", "en", "messages.json"), "utf8"));
  const page = await browser.open(`${SITE}/sample.html`);
  for (let copy = 0; copy < 2; copy += 1) await browser.open(`${SITE}/sample.html?again`, { background: true });
  const ui = await browser.openExtension("sidepanel.html", { background: true });
  await ui.viewport(440, 640);
  await ready(ui);
  // Tudo que a pessoa lê ou ouve na tela, menos os títulos e endereços das páginas abertas.
  const spoken = (target) => target.eval(() => {
    const copy = document.body.cloneNode(true);
    for (const item of copy.querySelectorAll("script, style, [data-tab] .row-text, .saved-tab, kbd")) item.remove();
    const texts = [];
    for (const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT); walker.nextNode();) texts.push(walker.currentNode.data);
    for (const item of copy.querySelectorAll("*")) for (const name of ["aria-label", "title", "placeholder", "aria-valuetext"]) texts.push(item.getAttribute(name) || "");
    return [...new Set(texts.map((text) => text.trim()).filter(Boolean))];
  });
  const keys = new Set(Object.keys(messages).map((key) => key.replace(/_(one|other)$/, "")).filter((key) => /[A-Z]/.test(key)));
  async function readsWell(target, place) {
    const texts = await spoken(target);
    ok(texts.length > 5, `${place} sem textos: ${texts}`);
    deepEqual(texts.filter((text) => /[à-ú]/i.test(text) || keys.has(text) || /\b(aba|abas|sessão|salvar|fechar|abrir|vídeo|velocidade|bloqueio|janela)\b/i.test(text)), [], place);
  }

  await test("as boas-vindas falam inglês", async () => {
    await readsWell(ui, "boas-vindas");
    await ui.click("#start");
  });
  await test("as listas, as ferramentas, a busca e os menus falam inglês", async () => {
    equal(await ui.eval("document.documentElement.lang"), "en");
    await browser.worker.eval("TabHarborSessionsService.save({ name: 'Trip' }).then(() => TabHarborSessionsService.autosave()).then(() => true)");
    for (const [id, sign] of [["all", "[data-row='ferramenta-video']"], ["tabs", "#close-duplicates"], ["sessions", "[data-session]"], ["spaces", "#space-list .empty"], ["archive", "#archive-toggle"], ["shield", "#adblock-toggle"], ["video", "#rate-value"]]) {
      await section(ui, id);
      await ui.until(`document.querySelector(${JSON.stringify(sign)})`, id);
      await readsWell(ui, id);
    }
    await section(ui, "tabs");
    const { id } = await tabOf(browser, "sample.html?again");
    await ui.eval((tabId) => document.querySelector(`#tab-list [data-tab="${tabId}"] [data-act=more]`).click(), id);
    await ui.until("document.querySelector('.menu')", "menu");
    await readsWell(ui, "menu");
    await ui.key("Escape");
    await ui.click("#open-menu");
    await readsWell(ui, "menu do rodapé");
    await ui.key("Escape");
    await ui.key("?", { text: "?" });
    await ui.until("document.querySelector('.dialog[open]')", "ajuda");
    await readsWell(ui, "atalhos");
    await ui.key("Escape");
    await section(ui, "all");
    await clear(ui, "#search", "close");
    await ui.until("document.querySelector('[data-row^=\"acao-\"]')", "ações");
    await readsWell(ui, "busca");
    await clear(ui, "#search", "");
  });
  await test("espaços falam inglês com espaço criado, nas ações, no menu do rodapé e nos avisos", async () => {
    await section(ui, "spaces");
    await clear(ui, "#space-name", "Trip");
    await ui.click("#new-space");
    await toast(ui, "Space “Trip” created with");
    await ui.until("document.querySelector('#space-list .is-active')", "espaço criado");
    await readsWell(ui, "espaços");
    await settle(ui);
    await ui.click("#space-list .is-active [aria-haspopup=menu]");
    await readsWell(ui, "ações do espaço");
    await ui.key("Escape");
    await ui.click("#open-menu");
    await readsWell(ui, "menu com espaços");
    await ui.key("Escape");
    await browser.worker.eval("TabHarborSpacesService.list().then(({ spaces }) => TabHarborSpacesService.remove({ id: spaces[0].id })).then(() => true)");
    await ui.until("document.querySelector('#space-list .empty')", "sem espaços");
  });
  await test("plural, número e data saem no formato do idioma", async () => {
    await section(ui, "tabs");
    await ui.click("#close-duplicates");
    await toast(ui, "1 tab closed");
    deepEqual(await browser.worker.eval("[0, 1, 2, 1500].map((count) => TabHarborFormat.plural('countTabs', count)).concat(TabHarborFormat.formatRate(1.25))"), ["0 tabs", "1 tab", "2 tabs", "1,500 tabs", "1.25x"]);
    match(await browser.worker.eval("TabHarborFormat.formatAgo(Date.now() - 3 * 3600000)"), /hours ago|yesterday/);
  });
  await test("grupos, mudança de lugar e fechadas há pouco falam inglês", async () => {
    await browser.worker.eval("chrome.tabs.query({ url: '*://*/sample.html*' }).then((tabs) => chrome.tabs.group({ tabIds: tabs.map((tab) => tab.id) })).then((id) => chrome.tabGroups.update(id, { title: 'Trip' })).then(() => true)");
    const more = "#tab-list .group-title[data-group] [aria-haspopup=menu]";
    await ui.until(`document.querySelector(${JSON.stringify(more)})`, "título do grupo");
    await readsWell(ui, "grupo");
    await settle(ui, "#tab-list");
    await ui.click(more);
    await readsWell(ui, "menu do grupo");
    await ui.press(messages.groupEdit.message, ".menu:popover-open");
    await ui.until("document.querySelector('.dialog[open] .swatch')", "nome e cor");
    await readsWell(ui, "nome e cor");
    await ui.key("Escape");
    await ui.until("!document.querySelector('.dialog[open]')", "diálogo fechado");
    await ui.eval(() => document.querySelector("#tab-list .is-railed .row-main").focus());
    await ui.key("ArrowDown", { modifiers: 1 });
    await ui.until("/^Position \\d+ of \\d+/.test(document.querySelector('#said').textContent)", "posição anunciada");
    await ui.click("#open-menu");
    await ui.click(".menu:popover-open #recently-closed");
    await ui.until(`document.querySelector('.menu:popover-open .menu-heading')?.textContent === ${JSON.stringify(messages.recentlyClosed.message)}`, "fechadas há pouco");
    await readsWell(ui, "fechadas há pouco");
    await ui.key("Escape");
    await browser.worker.eval("chrome.tabs.query({}).then((tabs) => chrome.tabs.ungroup(tabs.map((tab) => tab.id))).then(() => true)");
  });
  await test("avisos e erros do serviço chegam em inglês, sem virar recusa do navegador", async () => {
    const answers = await ui.eval(async () => {
      const ask = (type, payload) => chrome.runtime.sendMessage({ type, payload });
      return [await ask("tabs.close", { ids: [987654321] }), await ask("sessions.rename", { id: "x", name: " " }), await ask("nada.disso")];
    });
    deepEqual(answers, ["tabsGone", "nameNeeded", "errUnknown"].map((key) => ({ ok: false, error: messages[key].message, ours: true })));
    await section(ui, "all");
    await clear(ui, "#search", "group tabs");
    await ui.until("document.querySelector('.is-target')", "ação");
    await browser.worker.eval("chrome.tabs.query({}).then((tabs) => chrome.tabs.group({ tabIds: tabs.map((tab) => tab.id) })).then(() => true)");
    await ui.key("Enter");
    await toast(ui, messages.nothingToGroup.message);
  });
  await test("o aviso sobre o vídeo sai em inglês", async () => {
    await browser.worker.eval(`chrome.tabs.query({}).then((tabs) => handleCommand("video-faster", tabs.find((tab) => tab.url.endsWith("/sample.html")))).then(() => true)`);
    equal(await page.eval(() => document.querySelector("tab-harbor-overlay").shadowRoot.querySelector(".box").textContent), "Speed 1.25x");
  });
  await test("configurações em inglês, com a busca", async () => {
    const options = await browser.openExtension("options.html", { background: true });
    await ready(options);
    for (const id of await options.eval("[...document.querySelectorAll('main section')].map((item) => item.id)")) {
      await options.eval((hash) => { location.hash = hash; }, id);
      await options.until(`!document.getElementById("${id}").hidden`, id);
      await readsWell(options, `configurações: ${id}`);
    }
    equal(await options.eval(() => [...document.querySelectorAll("#shortcuts dt")].some((item) => item.textContent === "Close duplicate tabs")), true);
    // A palavra da barra de endereço é a do manifesto (esta suíte a troca), e não uma escrita à mão.
    match(await options.text("#shortcuts"), /Search from the address bar: type hb and press space\s*hb$/);
    await clear(options, "#search", "theme");
    equal(await options.eval("[...document.querySelectorAll('main section')].filter((item) => !item.hidden).map((item) => item.id).join()"), "geral");
    deepEqual(options.errors, []);
  });
  await test("nenhum erro nas telas em inglês", () => deepEqual([ui, page, browser.worker].flatMap((item) => item.errors), []));
}

// ---------- suíte 7: mudar abas de lugar ----------
// Seis abas com nome, e jeitos de ler, arrumar e arrastar a fila delas.
async function sixTabs(browser) {
  const ui = await panel(browser);
  const NAMES = ["o1", "o2", "o3", "o4", "o5", "o6"];
  for (const name of NAMES) await browser.open(blank(name), { background: true });
  const idOf = {};
  for (const name of NAMES) idOf[name] = (await tabOf(browser, `?${name}`)).id;
  const { windowId } = await tabOf(browser, "?o1");
  const nameOf = (id) => NAMES.find((name) => idOf[name] === id);
  // A janela em texto: "o1 o2A o3A o4" são quatro abas, as do meio no mesmo grupo.
  const strip = async (window = windowId) => {
    const letters = [];
    return (await browser.worker.eval(`chrome.tabs.query({ windowId: ${window} })`)).filter((tab) => nameOf(tab.id)).map((tab) => {
      if (tab.groupId >= 0 && !letters.includes(tab.groupId)) letters.push(tab.groupId);
      return `${nameOf(tab.id)}${tab.pinned ? "p" : ""}${tab.groupId >= 0 ? String.fromCharCode(65 + letters.indexOf(tab.groupId)) : ""}`;
    }).join(" ");
  };
  const becomes = async (expected, window) => {
    let last;
    await until(async () => (last = await strip(window)) === expected, `ordem “${expected}”`).catch((error) => { throw new Error(`${error.message}; ficou “${last}”`); });
    // Só depois de a tela mostrar a mesma ordem dá para medir a próxima linha.
    await ui.until(`[...document.querySelectorAll('#tab-list [data-tab]')].map((row) => Number(row.dataset.tab)).filter((id) => ${JSON.stringify(expected.split(" ").map((item) => idOf[item.slice(0, 2)]))}.includes(id)).join() === ${JSON.stringify(expected.split(" ").map((item) => idOf[item.slice(0, 2)]).join())}`, "tela na mesma ordem");
    await settle(ui, "#tab-list");
  };
  const reset = async (groups = []) => {
    await browser.worker.eval(`(async () => {
      const ids = ${JSON.stringify(NAMES.map((name) => idOf[name]))};
      for (const id of ids) await chrome.tabs.update(id, { pinned: false });
      await chrome.tabs.ungroup(ids);
      await chrome.tabs.move(ids, { windowId: ${windowId}, index: -1 });
      for (const { names, title, color } of ${JSON.stringify(groups.map((group) => ({ ...group, names: group.names.map((name) => idOf[name]) })))}) await chrome.tabGroups.update(await chrome.tabs.group({ tabIds: names, createProperties: { windowId: ${windowId} } }), { title, color });
      return true;
    })()`);
    await becomes(NAMES.map((name) => { const at = groups.findIndex((group) => group.names.includes(name)); return `${name}${at >= 0 ? String.fromCharCode(65 + at) : ""}`; }).join(" "));
  };
  const rowOf = (name) => `#tab-list [data-tab="${idOf[name]}"] .row-main`;
  const placeOf = (selector, part = 0.5) => ui.eval((query, share) => {
    const node = document.querySelector(query);
    node.scrollIntoView({ block: "nearest" });
    const box = node.getBoundingClientRect();
    return { x: box.x + Math.min(60, box.width / 2), y: box.y + box.height * share };
  }, selector, part);
  const mouse = (type, { x, y }) => ui.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
  // Segura from e leva até a altura pedida de to, sem soltar.
  const carry = async (from, to, part) => {
    const start = await placeOf(from);
    const end = await placeOf(to, part);
    await mouse("mousePressed", start);
    await mouse("mouseMoved", { x: start.x, y: start.y + (end.y > start.y ? 8 : -8) });
    await mouse("mouseMoved", end);
    return end;
  };
  const dragTo = async (from, to, part) => mouse("mouseReleased", await carry(from, to, part));
  const activeId = () => browser.worker.eval(`chrome.tabs.query({ active: true, windowId: ${windowId} }).then(([tab]) => tab.id)`);
  const titleOf = (name) => `#tab-list .group-title[data-group="${name}"]`;
  return { ui, NAMES, idOf, windowId, nameOf, strip, becomes, reset, rowOf, placeOf, mouse, carry, dragTo, activeId, titleOf };
}
const ESTUDO = { names: ["o3", "o4"], title: "Estudo", color: "purple" };

async function order(browser, test) {
  const { ui, NAMES, idOf, windowId, strip, becomes, reset, rowOf, placeOf, mouse, carry, dragTo, activeId, titleOf } = await sixTabs(browser);

  await test("Abas mostra a ordem do navegador, com cada grupo no lugar dele", async () => {
    await reset([ESTUDO]);
    equal(await ui.eval("[...document.querySelectorAll('#tab-list .group-title')].filter((item) => !item.hidden).map((item) => item.querySelector('bdi').textContent).join()"), "Esta janela,Estudo");
    equal(await ui.eval(`document.querySelector('#tab-list .is-railed').getAttribute('aria-label')`), "Estudo");
    equal(await ui.eval("document.querySelectorAll('#tab-list .is-railed [data-tab]').length"), 2);
  });

  await test("arrastar muda a ordem, entra no grupo e sai dele, sem abrir a aba", async () => {
    await reset([ESTUDO]);
    const active = await activeId();
    await dragTo(rowOf("o1"), rowOf("o2"), 0.8);
    await becomes("o2 o1 o3A o4A o5 o6");
    await dragTo(rowOf("o1"), rowOf("o3"), 0.8);
    await becomes("o2 o3A o1A o4A o5 o6");
    await dragTo(rowOf("o3"), rowOf("o6"), 0.2);
    await becomes("o2 o1A o4A o5 o3 o6");
    await dragTo(rowOf("o6"), rowOf("o2"), 0.2);
    await becomes("o6 o2 o1A o4A o5 o3");
    equal(await activeId(), active, "arrastar abriu a aba");
    // Ir e voltar para a mesma linha: soltar nela gera um clique, que não pode valer.
    await carry(rowOf("o4"), rowOf("o5"), 0.8);
    const home = await placeOf(rowOf("o4"));
    await mouse("mouseMoved", home);
    await mouse("mouseReleased", home);
    await settle(ui);
    equal(await activeId(), active, "voltar ao mesmo lugar abriu a aba");
    await becomes("o6 o2 o1A o4A o5 o3");
    const { groupId } = await tabOf(browser, "?o4");
    await dragTo(rowOf("o3"), titleOf(groupId), 0.8);
    await becomes("o6 o2 o3A o1A o4A o5");
    await dragTo(rowOf("o3"), titleOf(groupId), 0.2);
    await becomes("o6 o2 o3 o1A o4A o5");
  });

  await test("arrastar mostra o destino; Escape desiste, e soltar depois não abre a aba", async () => {
    await reset([ESTUDO]);
    const active = await activeId();
    const end = await carry(rowOf("o1"), rowOf("o3"), 0.8);
    await ui.until("document.querySelector('.drop-line.is-inside') && document.querySelectorAll('.is-moving').length === 1", "linha de destino recuada");
    await ui.key("Escape");
    equal(await ui.eval("document.querySelector('.drop-line, .is-moving, .is-dragging')"), null);
    await mouse("mouseReleased", end);
    await settle(ui);
    equal(await strip(), "o1 o2 o3A o4A o5 o6");
    equal(await activeId(), active);
    // Depois de desistir, um clique comum volta a valer.
    await ui.click(rowOf("o2"));
    await until(async () => await activeId() === idOf.o2, "aba aberta pelo clique");
    await activate(browser, active);
  });

  await test("arraste interrompido pelo sistema não engole o clique seguinte, e outro ponteiro não o interrompe", async () => {
    await reset();
    const before = await activeId();
    const result = await ui.eval((query, other) => {
      const row = document.querySelector(query);
      const { x, y } = row.getBoundingClientRect();
      const fire = (target, type, down, more = {}) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: "mouse", button: type === "pointermove" ? -1 : 0, buttons: down, clientX: x + 40, clientY: y + 10, ...more }));
      fire(row, "pointerdown", 1);
      fire(window, "pointermove", 1, { clientY: y + 60 });
      fire(window, "pointercancel", 0, { pointerId: 9 });
      fire(document.querySelector(other), "pointerdown", 1, { pointerId: 9 });
      const kept = Boolean(document.querySelector(".drop-line"));
      fire(window, "pointercancel", 0);
      // O outro ponteiro também solta: sem isto o gesto dele ficava aberto para os testes seguintes.
      fire(window, "pointerup", 0, { pointerId: 9 });
      return new Promise((resolve) => setTimeout(() => { row.click(); resolve([kept, Boolean(document.querySelector(".drop-line"))]); }, 50));
    }, rowOf("o2"), rowOf("o5"));
    deepEqual(result, [true, false]);
    await until(async () => await activeId() === idOf.o2, "clique valeu");
    // Botão solto fora da janela: ninguém avisa, e o próximo aperto já é outro clique.
    await ui.eval((query) => {
      const row = document.querySelector(query);
      const { x, y } = row.getBoundingClientRect();
      const fire = (target, type, more = {}) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: "mouse", button: 0, buttons: 1, clientX: x + 40, clientY: y + 10, ...more }));
      fire(row, "pointerdown");
      fire(window, "pointermove", { clientY: y + 60 });
      window.dispatchEvent(new Event("blur"));
    }, rowOf("o3"));
    await settle(ui);
    // Enter não é o clique que sobrou do arraste: vale.
    await ui.eval((query) => document.querySelector(query).focus(), rowOf("o3"));
    await ui.key("Enter", { text: "\r" });
    await until(async () => await activeId() === idOf.o3, "Enter depois de perder a janela");
    await ui.click(rowOf("o4"));
    await until(async () => await activeId() === idOf.o4, "clique depois de perder a janela");
    // Outro ponteiro aperta no meio do arraste: o clique que sobra ao soltar continua sem abrir a aba.
    await settle(ui);
    await ui.eval((query, other) => {
      const row = document.querySelector(query);
      const { x, y } = row.getBoundingClientRect();
      const fire = (target, type, down, more = {}) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: "mouse", button: type === "pointermove" ? -1 : 0, buttons: down, clientX: x + 40, clientY: y + 10, ...more }));
      fire(row, "pointerdown", 1);
      fire(window, "pointermove", 1, { clientY: y + 60 });
      fire(document.querySelector(other), "pointerdown", 1, { pointerId: 9 });
      fire(window, "pointerup", 0, { clientY: y + 60 });
      row.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
      fire(window, "pointerup", 0, { pointerId: 9 });
    }, rowOf("o5"), rowOf("o1"));
    await sleep(400);
    equal(await activeId(), idOf.o4, "o clique que sobrou do arraste abriu a aba");
    // O clique inteiro de outro ponteiro no meio do arraste, e outro ponteiro apertando depois de Escape com o
    // botão ainda preso: nos dois casos o clique que sobra ao soltar continua sem abrir a aba.
    for (const between of ["click", "escape"]) {
      await settle(ui);
      await ui.eval((query, other, between) => {
        const row = document.querySelector(query);
        const { x, y } = row.getBoundingClientRect();
        const fire = (target, type, down, more = {}) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: "mouse", button: type === "pointermove" ? -1 : 0, buttons: down, clientX: x + 40, clientY: y + 10, ...more }));
        fire(row, "pointerdown", 1);
        fire(window, "pointermove", 1, { clientY: y + 60 });
        if (between === "click") fire(document.body, "click", 0, { pointerId: 9, detail: 1 });
        else { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); fire(document.querySelector(other), "pointerdown", 1, { pointerId: 9 }); }
        fire(window, "pointerup", 0, { clientY: y + 60 });
        fire(row, "click", 0, { detail: 1 });
        if (between !== "click") fire(window, "pointerup", 0, { pointerId: 9 });
      }, rowOf("o5"), rowOf("o1"), between);
      await sleep(400);
      equal(await activeId(), idOf.o4, `o clique que sobrou do arraste abriu a aba (${between})`);
    }
    await activate(browser, before);
  });

  await test("arrastar perto da borda rola a lista", async () => {
    await ui.viewport(440, 330);
    let held = null;
    try {
      await settle(ui);
      await ui.eval("document.querySelector('#tab-list').scrollTop = 0");
      const start = await placeOf("#tab-list [data-tab] .row-main");
      const bottom = await ui.eval("document.querySelector('#tab-list').getBoundingClientRect().bottom");
      await mouse("mousePressed", start);
      held = { x: start.x, y: bottom - 6 };
      await mouse("mouseMoved", { x: start.x, y: start.y + 8 });
      await mouse("mouseMoved", { x: start.x, y: bottom - 60 });
      // Rolar pela roda, com o mouse parado, também muda o destino.
      const spot = () => ui.eval("document.querySelector('.drop-line').style.top");
      const first = await spot();
      await ui.eval("document.querySelector('#tab-list').scrollTop = 80");
      await until(async () => await spot() !== first, "destino refeito depois de rolar", 2000);
      await ui.eval("document.querySelector('#tab-list').scrollTop = 0");
      await mouse("mouseMoved", { x: start.x, y: bottom - 6 });
      await ui.until("document.querySelector('#tab-list').scrollTop > 60", "lista rolando");
    } finally {
      // Solta também quando algo falha: um arraste aberto estragaria os testes seguintes desta tela.
      if (held) { await ui.key("Escape"); await mouse("mouseReleased", held); }
      await ui.viewport(440, 640);
    }
  });

  await test("arrastar uma aba selecionada leva todas, na ordem delas", async () => {
    await reset();
    await select(ui, [idOf.o5, idOf.o2]);
    await dragTo(rowOf("o5"), rowOf("o1"), 0.2);
    await becomes("o2 o5 o1 o3 o4 o6");
    await ui.eval("document.querySelector('.row-main').focus()");
    await ui.key("Escape");
    await ui.until("!document.querySelector('.is-selected')", "seleção limpa");
  });

  await test("Alt com setas muda de lugar, o foco vai junto e a posição é anunciada", async () => {
    await reset([ESTUDO]);
    await ui.eval((query) => document.querySelector(query).focus(), rowOf("o2"));
    const ALT = { modifiers: 1 };
    for (const expected of ["o1 o2A o3A o4A o5 o6", "o1 o3A o2A o4A o5 o6"]) { await ui.key("ArrowDown", ALT); await becomes(expected); }
    match(await ui.text("#said"), /Posição \d+ de \d+, grupo Estudo/);
    equal(await ui.eval("document.activeElement.closest('[data-tab]').dataset.tab"), String(idOf.o2));
    // Três toques seguidos valem os três, um depois do outro.
    for (let turn = 0; turn < 3; turn += 1) await ui.key("ArrowUp", ALT);
    await becomes("o2 o1 o3A o4A o5 o6");
    equal(await ui.eval("document.activeElement.closest('[data-tab]').dataset.tab"), String(idOf.o2));
    await rowMenu(ui, idOf.o2, "Mover para baixo");
    await becomes("o1 o2 o3A o4A o5 o6");
  });

  await test("lugar pedido é lugar cumprido: quarenta mudanças sorteadas", async () => {
    await reset([ESTUDO]);
    const wrong = await browser.worker.eval(`(async () => {
      const ids = ${JSON.stringify(NAMES.map((name) => idOf[name]))};
      let seed = 7;
      const pick = (list) => { seed = (seed * 48271) % 2147483647; return list[seed % list.length]; };
      const read = () => chrome.tabs.query({ windowId: ${windowId} });
      for (let turn = 0; turn < 40; turn += 1) {
        const tabs = await read();
        if (turn % 10 === 5) await chrome.tabs.update(pick(ids), { pinned: turn % 20 === 5 });
        const now = await read();
        const moving = [...new Set([pick(ids), pick([null, ...ids])])].filter(Boolean);
        const spot = { before: pick([null, ...now.map((tab) => tab.id)]), groupId: pick(now.map((tab) => tab.groupId)) };
        const plan = TabHarborTabs.planMove(now, moving, spot);
        await TabHarborTabsService.place({ ids: moving, windowId: ${windowId}, ...spot });
        const after = await read();
        const good = after.map((tab) => tab.id).join() === plan.order.join()
          && after.every((tab) => moving.includes(tab.id) ? tab.pinned || tab.groupId === plan.groupId : tab.groupId === now.find((item) => item.id === tab.id).groupId);
        if (!good) return { turn, moving, spot, plan, before: now.map((tab) => [tab.id, tab.groupId]), after: after.map((tab) => [tab.id, tab.groupId]) };
      }
      return null;
    })()`);
    deepEqual(wrong, null);
    const refused = await withStub(browser, "tabs.move", "() => Promise.resolve()", `TabHarborTabsService.place({ ids: [${idOf.o1}], windowId: ${windowId}, before: (await chrome.tabs.query({ windowId: ${windowId} }))[0].id }).then(() => "aceitou", (error) => error.message)`);
    match(refused, /não deixou a aba nesse lugar/);
    // Um movimento que o navegador ignorou é repetido, sem incomodar a pessoa.
    await reset();
    const insisted = await withStub(browser, "tabs.move", "((ignored) => (...change) => (ignored++ ? real.apply(chrome.tabs, change) : Promise.resolve()))(0)", `TabHarborTabsService.place({ ids: [${idOf.o1}], windowId: ${windowId}, before: ${idOf.o4} }).then(() => "aceitou", (error) => error.message)`);
    equal(insisted, "aceitou");
    await becomes("o2 o3 o1 o4 o5 o6");
  });

  await test("arrastar para outra janela leva a aba, e a fixada continua fixada", async () => {
    await reset();
    const other = await browser.worker.eval(`chrome.windows.create({ tabId: ${idOf.o6}, focused: false }).then((item) => item.id)`);
    await ui.click("[aria-label='Organizar a lista']");
    await ui.press("Todas as janelas", ".menu:popover-open");
    await ui.until(`document.querySelector('#tab-list .group-title[data-window="${other}"]')`, "a outra janela na lista");
    await settle(ui);
    await dragTo(rowOf("o1"), rowOf("o6"), 0.8);
    await until(async () => await strip(other) === "o6 o1", "aba na outra janela");
    await browser.worker.eval(`chrome.tabs.update(${idOf.o2}, { pinned: true }).then(() => true)`);
    await ui.until(`document.querySelector('${rowOf("o2")}').textContent.includes('fixada')`, "fixada na lista");
    await settle(ui);
    await dragTo(rowOf("o2"), rowOf("o1"), 0.8);
    await until(async () => await strip(other) === "o2p o6 o1", "fixada na outra janela");
    await ui.click("[aria-label='Organizar a lista']");
    await ui.press("Esta janela", ".menu:popover-open");
    await reset();
  });

  await test("fora da ordem do navegador, mudar de lugar explica e leva até ela", async () => {
    await section(ui, "all");
    await settle(ui);
    const row = (name) => `#home-list [data-tab="${idOf[name]}"] .row-main`;
    await ui.eval((query) => document.querySelector(query).focus(), row("o1"));
    await ui.key("ArrowDown", { modifiers: 1 });
    await toast(ui, "veja a lista na ordem do navegador");
    equal(await strip(), NAMES.join(" "));
    await ui.press("Dispensar aviso", "#toasts");
    await dragTo(row("o1"), row("o4"), 0.8);
    await toast(ui, "veja a lista na ordem do navegador");
    await ui.press("Ver nessa ordem", "#toasts");
    await ui.until("document.body.dataset.place === 'tabs' && document.querySelector('#tab-list [data-tab]')", "lista Abas");
  });

  await test("nenhum erro ao mudar abas de lugar", () => deepEqual([ui, browser.worker].flatMap((item) => item.errors), []));
}

// ---------- suíte 8: grupos, desfazer, seleção em faixa e fechadas há pouco ----------
async function groups(browser, test) {
  const { ui, NAMES, idOf, nameOf, becomes, reset, rowOf, placeOf, activeId, titleOf } = await sixTabs(browser);

  await test("grupo: nome e cor, recolher como no navegador, salvar, desfazer e fechar", async () => {
    await reset([ESTUDO]);
    const { groupId } = await tabOf(browser, "?o3");
    const group = () => browser.worker.eval(`chrome.tabGroups.get(${groupId})`);
    const act = async (item) => { await settle(ui, "#tab-list"); await ui.click(`${titleOf(groupId)} [aria-haspopup=menu]`); await ui.press(item, ".menu:popover-open"); };
    await act("Nome e cor");
    await clear(ui, ".dialog input[type=text]", "Prova");
    await ui.click(".dialog input[value=green]");
    // Enter na cor também confirma.
    await ui.key("Enter", { text: "\r" });
    await until(async () => { const { title, color } = await group(); return title === "Prova" && color === "green"; }, "nome e cor novos");
    await ui.until(`document.querySelector('${titleOf(groupId)} bdi').textContent === 'Prova' && document.querySelector('${titleOf(groupId)} .dot').dataset.color === 'green'`, "título novo");
    await settle(ui);
    await ui.click(`${titleOf(groupId)} .group-fold`);
    await until(async () => (await group()).collapsed, "recolhido no navegador");
    await ui.until(`!document.querySelector('${rowOf("o3")}') && document.querySelector('${titleOf(groupId)} .group-fold').getAttribute('aria-expanded') === 'false'`, "abas recolhidas");
    // Recolhido no navegador ou aqui, tanto faz: um segue o outro.
    await browser.worker.eval(`chrome.tabGroups.update(${groupId}, { collapsed: false }).then(() => true)`);
    await ui.until(`document.querySelector('${rowOf("o3")}')`, "abas de volta");
    await act("Salvar como sessão");
    await toast(ui, "Sessão salva");
    const saved = await browser.worker.eval("TabHarborSessionsService.list().then(({ sessions }) => sessions.find((item) => item.name === 'Prova'))");
    deepEqual(saved.windows.map((item) => [item.tabs.length, item.groups[0].title, item.tabs.every((tab) => tab.group === 0)]), [[2, "Prova", true]]);
    await act("Fechar 2 abas");
    await until(async () => (await tabsOf(browser, "?o3")).length + (await tabsOf(browser, "?o4")).length === 0, "grupo fechado");
    await ui.press("Desfazer", "#toasts");
    await until(async () => (await tabsOf(browser, "?o3")).length + (await tabsOf(browser, "?o4")).length === 2, "abas de volta");
    for (const name of ["o3", "o4"]) idOf[name] = (await tabOf(browser, `?${name}`)).id;
    await becomes("o1 o2 o3A o4A o5 o6");
    const back = (await tabOf(browser, "?o3")).groupId;
    deepEqual(await browser.worker.eval(`chrome.tabGroups.get(${back}).then(({ title, color }) => [title, color])`), ["Prova", "green"]);
    await ui.until(`document.querySelector('${titleOf(back)}')`, "título de volta");
    await settle(ui, "#tab-list");
    await ui.click(`${titleOf(back)} [aria-haspopup=menu]`);
    await ui.press("Desfazer o grupo", ".menu:popover-open");
    await until(async () => (await tabOf(browser, "?o3")).groupId === -1, "sem grupo");
    await browser.worker.eval("TabHarborSessionsService.list().then(({ sessions }) => Promise.all(sessions.map(({ id }) => TabHarborSessionsService.remove({ id })))).then(() => true)");
  });

  await test("desfazer devolve cada aba ao lugar e ao grupo dela, com ou sem o histórico do navegador", async () => {
    const back = async (expected) => {
      await until(async () => (await Promise.all(NAMES.map((name) => tabsOf(browser, `?${name}`)))).every((found) => found.length === 1), "todas de volta");
      for (const name of NAMES) idOf[name] = (await tabOf(browser, `?${name}`)).id;
      await becomes(expected);
    };
    const closeAndUndo = (names) => browser.worker.eval(`TabHarborTabsService.close({ ids: ${JSON.stringify(names.map((name) => idOf[name]))} }).then(() => TabHarborTabsService.undo()).then(() => true)`);
    await reset([{ names: ["o2", "o3", "o4"], title: "Estudo", color: "purple" }]);
    await closeAndUndo(["o3"]);
    await back("o1 o2A o3A o4A o5 o6");
    await closeAndUndo(["o1", "o3", "o4", "o6"]);
    await back("o1 o2A o3A o4A o5 o6");
    await closeAndUndo(["o2", "o3", "o4", "o5"]);
    await back("o1 o2A o3A o4A o5 o6");
    // Só as 25 últimas têm histórico: as outras são abertas pelo endereço, no mesmo lugar.
    await withStub(browser, "sessions.getRecentlyClosed", "() => Promise.resolve([])", `TabHarborTabsService.close({ ids: [${idOf.o2}, ${idOf.o3}, ${idOf.o4}, ${idOf.o6}] }).then(() => TabHarborTabsService.undo()).then(() => true)`);
    await back("o1 o2A o3A o4A o5 o6");
    const { groupId } = await tabOf(browser, "?o3");
    deepEqual(await browser.worker.eval(`chrome.tabGroups.get(${groupId}).then(({ title, color }) => [title, color])`), ["Estudo", "purple"]);
  });

  await test("Shift seleciona a faixa inteira, encolhe e aumenta, pelo mouse e pelo teclado", async () => {
    await reset();
    const chosen = () => ui.eval("[...document.querySelectorAll('#tab-list .is-selected')].map((row) => Number(row.dataset.tab))").then((ids) => ids.map(nameOf).join(" "));
    const hold = async (selector, modifiers) => {
      const point = await placeOf(selector);
      for (const type of ["mousePressed", "mouseReleased"]) await ui.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1, modifiers });
      await settle(ui, "#tab-list");
    };
    const active = await activeId();
    await select(ui, [idOf.o2]);
    await settle(ui, "#tab-list");
    await hold(rowOf("o5"), 8);
    equal(await chosen(), "o2 o3 o4 o5");
    await hold(rowOf("o3"), 8);
    equal(await chosen(), "o2 o3");
    await hold(`#tab-list [data-tab="${idOf.o4}"] .row-check`, 8);
    equal(await chosen(), "o2 o3 o4");
    await ui.key("Escape");
    await ui.until("!document.querySelector('#tab-list .is-selected')", "seleção limpa");
    await ui.eval((query) => document.querySelector(query).focus(), rowOf("o4"));
    for (const expected of ["o3 o4", "o2 o3 o4"]) { await ui.key("ArrowUp", { modifiers: 8 }); equal(await chosen(), expected); }
    await ui.key("ArrowDown", { modifiers: 8 });
    equal(await chosen(), "o3 o4");
    equal(await activeId(), active, "selecionar abriu uma aba");
    await ui.key("Escape");
    // Quem saiu da tela por um filtro saiu também da faixa: Shift não a traz de volta nem abre o filtro.
    await browser.worker.eval(`Promise.all([${idOf.o2}, ${idOf.o3}].map((id) => chrome.tabs.update(id, { pinned: true }))).then(() => true)`);
    await sleep(400);
    await settle(ui, "#tab-list");
    await select(ui, [idOf.o6, idOf.o2]);
    await ui.click("[data-filter=pinned]");
    await ui.until("document.querySelector('.bar-count')?.textContent === '1 selecionada'", "só a que aparece");
    await settle(ui, "#tab-list");
    await hold(rowOf("o3"), 8);
    equal(await chosen(), "o2 o3");
    equal(await ui.eval(`Boolean(document.querySelector('#tab-list [data-tab="${idOf.o6}"]'))`), false, "o filtro abriu para uma aba que não estava mais marcada");
    await ui.key("Escape");
    await ui.click("[data-filter=all]");
    await browser.worker.eval(`Promise.all([${idOf.o2}, ${idOf.o3}].map((id) => chrome.tabs.update(id, { pinned: false }))).then(() => true)`);
    await settle(ui, "#tab-list");
    // Depois de uma ação em lote, a faixa começa do zero: as já tratadas não voltam.
    await select(ui, [idOf.o2]);
    await settle(ui, "#tab-list");
    await hold(rowOf("o3"), 8);
    await ui.press("Fixar", ".bar");
    await ui.until("!document.querySelector('#tab-list .is-selected')", "seleção usada");
    await settle(ui, "#tab-list");
    await hold(rowOf("o5"), 8);
    equal(await chosen(), "o5");
    await ui.key("Escape");
    // Faixa marcada na busca com um filtro ligado em Abas: o filtro abre, e ela continua marcada.
    await ui.click("[data-filter=pinned]");
    await clear(ui, "#search", "iframe-video");
    const found = (name) => `.main [data-tab="${idOf[name]}"] .row-main`;
    await ui.until(`document.querySelector('.main > [aria-label^="Resultados"] [data-tab="${idOf.o6}"]')`, "resultados");
    for (const name of ["o4", "o6"]) { const point = await placeOf(found(name)); for (const type of ["mousePressed", "mouseReleased"]) await ui.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1, modifiers: 8 }); await settle(ui); }
    await clear(ui, "#search");
    await ui.until("document.querySelector('#tab-list')?.isConnected", "de volta a Abas");
    await settle(ui, "#tab-list");
    ok((await chosen()).includes("o4") && (await chosen()).includes("o6"), await chosen());
    await ui.key("Escape");
    await ui.eval("document.querySelector('.row-main').focus()");
    await ui.key("Escape");
    await ui.until("!document.querySelector('#tab-list .is-selected')", "seleção limpa");
  });

  await test("fechadas há pouco: escolher no menu, achar na busca, e desfazer não repete", async () => {
    await reset();
    await browser.worker.eval(`TabHarborTabsService.close({ ids: [${idOf.o5}, ${idOf.o6}] })`);
    await until(async () => (await tabsOf(browser, "?o6")).length === 0, "abas fechadas");
    await browser.worker.eval("chrome.tabs.create({ url: 'about:blank', active: false }).then((tab) => new Promise((done) => setTimeout(done, 200)).then(() => chrome.tabs.remove(tab.id))).then(() => true)");
    const label = await browser.worker.eval("chrome.sessions.getRecentlyClosed().then((items) => items.length)");
    ok(label >= 2);
    await ui.click("#open-menu");
    await ui.click(".menu:popover-open #recently-closed");
    await ui.until("document.querySelector('.menu:popover-open .menu-heading')?.textContent === 'Fechadas há pouco'", "menu das fechadas");
    // Uma guia vazia fechada não é algo que alguém queira de volta.
    deepEqual(await ui.eval("[...document.querySelectorAll('.menu:popover-open .menu-item > span:not(.icon)')].map((item) => item.textContent).filter((text) => text.includes('about:blank'))"), []);
    await ui.eval("document.querySelectorAll('.menu:popover-open .menu-item')[0].click()");
    await toast(ui, "1 aba reaberta");
    await until(async () => (await tabsOf(browser, "?o5")).length + (await tabsOf(browser, "?o6")).length === 1, "só a escolhida voltou");
    await section(ui, "all");
    await clear(ui, "#search", "iframe-video");
    await ui.until("document.querySelector('[data-row^=fechada-]')", "fechada na busca");
    match(await ui.eval("document.querySelector('[data-row^=fechada-]').closest('.group').getAttribute('aria-label')"), /Fechadas há pouco/);
    await clear(ui, "#search");
    // Uma janela fechada é achada por qualquer aba dela, e a linha diz por qual.
    const lost = await browser.worker.eval(`chrome.windows.create({ url: ${JSON.stringify([blank("fora"), `${SITE}/frente.html`])}, focused: false }).then(({ id }) => id)`);
    await until(async () => (await tabsOf(browser, "/frente.html"))[0]?.title === "Página frente", "janela carregada");
    await sleep(300);
    await browser.worker.eval(`chrome.windows.remove(${lost}).then(() => true)`);
    await clear(ui, "#search", "frente.html");
    await ui.until("document.querySelector('[data-row^=fechada-] .row-sub')?.textContent === 'Dentro: Página frente'", "janela achada pela segunda aba");
    // Se a leitura falha, a busca diz que não procurou ali.
    await ui.eval("{ window.realClosed = chrome.sessions.getRecentlyClosed; chrome.sessions.getRecentlyClosed = () => Promise.reject(new Error('sem histórico')); }");
    try {
      // A tela relê as fechadas quando o navegador avisa que a lista mudou. Uma guia vazia fechada logo depois de criada
      // nem sempre entra na lista (medido: no Edge, e no Chrome em máquina lenta, não entra): uma página carregada entra sempre.
      const trigger = await browser.worker.eval(`chrome.tabs.create({ url: ${JSON.stringify(blank("gatilho"))}, active: false }).then((tab) => tab.id)`);
      await until(async () => (await tabOf(browser, "?gatilho"))?.status === "complete", "página que vai ser fechada");
      await browser.worker.eval(`chrome.tabs.remove(${trigger}).then(() => true)`);
      await ui.until("Boolean(document.querySelector('.main .notice')?.textContent.includes('Não foi possível ler: Fechadas há pouco'))", "aviso na busca");
    } finally { await ui.eval("{ chrome.sessions.getRecentlyClosed = window.realClosed; }"); }
    await clear(ui, "#search");
    // A que já voltou saiu do que o Desfazer guarda.
    await browser.worker.eval("TabHarborTabsService.undo().then(() => true)");
    await until(async () => (await tabsOf(browser, "?o5")).length === 1 && (await tabsOf(browser, "?o6")).length === 1, "uma de cada");
  });
  await test("nenhum erro com os grupos e a seleção", () => deepEqual([ui, browser.worker].flatMap((item) => item.errors), []));
}

// ---------- suítes 9 e 10: espaços de trabalho, em duas metades (spaces e swaps) ----------
// half: a suíte é longa e cada teste monta e desfaz a própria cena; duas metades correm em navegadores separados.
async function spaces(browser, test, half) {
  let turn = 0;
  const { worker } = browser;
  const service = (name, payload = {}) => worker.eval(`TabHarborSpacesService.${name}(${JSON.stringify(payload)})`);
  const stored = () => worker.eval("chrome.storage.local.get('tabHarborSpaces').then((data) => data.tabHarborSpaces?.spaces ?? [])");
  const contentOf = async (id) => { const { window } = (await stored()).find((space) => space.id === id); return write(window.tabs.map((tab) => ({ url: tab.url, group: window.groups[tab.group]?.title }))); };
  // Uma janela em texto: "a1p a2/G a3" são três abas, a primeira fixada e a segunda no grupo G.
  const write = (tabs) => tabs.map(({ url, pinned, group }) => `${url.split("?")[1] || "nova"}${pinned ? "p" : ""}${group ? `/${group}` : ""}`).join(" ");
  const strip = async (windowId) => write(await worker.eval(`Promise.all([chrome.tabs.query({ windowId: ${windowId} }), chrome.tabGroups.query({})]).then(([tabs, groups]) => tabs.map((tab) => ({ url: tab.pendingUrl || tab.url, pinned: tab.pinned, group: groups.find((item) => item.id === tab.groupId)?.title })))`));
  const windowsNow = () => worker.eval("chrome.windows.getAll().then((items) => items.map(({ id, state }) => ({ id, state })))");
  // A janela que perdeu a última aba fecha pouco depois.
  const onlyThree = (label = "") => until(async () => (await windowsNow()).length === 3, `três janelas ${label}`, 3000);
  const homeOf = async (id) => (await service("list")).spaces.find((space) => space.id === id);
  // Todas as abas abertas pelos testes, para provar que nenhuma some nem se repete.
  const everything = async () => (await worker.eval("chrome.tabs.query({}).then((tabs) => tabs.map((tab) => tab.pendingUrl || tab.url))")).map((url) => url.split("?")[1]).filter(Boolean).sort().join(" ");
  const open = async (text) => {
    const items = text.split(" ").map((item) => { const [name, group] = item.split("/"); return { url: blank(name.replace("*", "")), pinned: name.endsWith("*"), group }; });
    const windowId = await worker.eval(`(async (items) => {
      const { id, tabs } = await chrome.windows.create({ url: items.map((item) => item.url), focused: false });
      for (const [at, item] of items.entries()) if (item.pinned) await chrome.tabs.update(tabs[at].id, { pinned: true });
      for (const title of new Set(items.map((item) => item.group).filter(Boolean))) await chrome.tabGroups.update(await chrome.tabs.group({ tabIds: tabs.filter((_, at) => items[at].group === title).map((tab) => tab.id), createProperties: { windowId: id } }), { title, color: "purple" });
      return id;
    })(${JSON.stringify(items)})`);
    await worker.until(`chrome.tabs.query({ windowId: ${windowId} }).then((tabs) => tabs.every((tab) => tab.status === "complete"))`, "abas carregadas");
    return windowId;
  };
  const reset = async () => {
    // O Edge não fecha uma janela que tem aba fixada: a fixada sai antes. Uma janela nova fica no lugar de todas.
    await worker.eval(`(async () => {
      const { id } = await chrome.windows.create({ url: "about:blank" });
      await chrome.tabs.remove((await chrome.tabs.query({ pinned: true })).map((tab) => tab.id));
      for (const item of await chrome.windows.getAll()) if (item.id !== id) await chrome.windows.remove(item.id).catch(() => {});
      return true;
    })()`);
    await until(async () => (await windowsNow()).length === 1, "só a janela nova");
    for (const { id } of await stored()) await service("remove", { id });
  };
  const each = (title, action) => (turn++ % 2 === half ? test(title, async () => { try { await action(); } finally { await reset(); } }) : null);
  // Dois espaços: A na janela, com fixada e grupo, e B guardado em uma janela minimizada.
  async function pair() {
    const windowId = await open("fixa* a1 a2/G a3/G a4");
    const a = (await service("create", { name: "Um", windowId })).id;
    const b = (await service("create", { name: "Dois", windowId })).id;
    await worker.eval(`(async () => {
      const [fresh] = (await chrome.tabs.query({ windowId: ${windowId} })).filter((tab) => !tab.pinned);
      const made = [];
      for (const url of ${JSON.stringify(["b1", "b2", "b3"].map(blank))}) made.push((await chrome.tabs.create({ windowId: ${windowId}, url, active: false })).id);
      await chrome.tabGroups.update(await chrome.tabs.group({ tabIds: made.slice(1), createProperties: { windowId: ${windowId} } }), { title: "H", color: "red" });
      await chrome.tabs.remove(fresh.id);
      return true;
    })()`);
    await worker.until(`chrome.tabs.query({}).then((tabs) => tabs.every((tab) => tab.status === "complete"))`, "abas carregadas");
    equal(await strip(windowId), "fixap b1 b2/H b3/H");
    await service("change", { id: a, windowId });
    equal(await strip(windowId), "fixap a1 a2/G a3/G a4");
    return { windowId, a, b };
  }

  await each("criar um espaço fica com as abas comuns da janela, e o seguinte começa vazio", async () => {
    const windowId = await open("fixa* c1 c2/G");
    const first = await service("create", { name: "  Casa ", windowId });
    equal(first.message, "Espaço “Casa” criado com 2 abas.");
    equal(await contentOf(first.id), "c1 c2/G");
    const second = await service("create", { name: "", windowId });
    match(second.message, /Espaço “Espaço 2” nesta janela. As abas de “Casa” esperam/);
    match(await strip(windowId), /^fixap nova$/);
    const { windowId: parked, parked: waiting } = await homeOf(first.id);
    ok(waiting && parked !== windowId, "a janela do espaço que saiu não está guardada");
    equal((await windowsNow()).find((item) => item.id === parked).state, "minimized");
    equal(await strip(parked), "c1 c2/G");
    const colors = (await stored()).map((space) => space.color);
    ok(colors[0] !== colors[1], "dois espaços com a mesma cor");
  });

  await each("trocar vai e volta com as mesmas abas, grupos e texto digitado, sem recarregar", async () => {
    const { windowId, a, b } = await pair();
    const ids = () => worker.eval("chrome.tabs.query({}).then((tabs) => tabs.map((tab) => tab.id).sort().join())");
    const groups = () => worker.eval("chrome.tabGroups.query({}).then((items) => items.map((item) => [item.title, item.color].join()).sort().join(' '))");
    const [tabsBefore, groupsBefore, allBefore] = [await ids(), await groups(), await everything()];
    const target = (await browser.targets()).find((item) => item.type === "page" && item.url.endsWith("?a1"));
    const page = await browser.attach(target.targetId);
    await page.eval("{ const field = document.createElement('input'); field.id = 'digitado'; field.value = 'meio escrito'; document.body.append(field); }");
    for (let turn = 0; turn < 50; turn += 1) {
      const next = turn % 2 ? a : b;
      const { message } = await service("change", { id: next, windowId });
      match(message, /nesta janela/);
      equal(await strip(windowId), turn % 2 ? "fixap a1 a2/G a3/G a4" : "fixap b1 b2/H b3/H", `troca ${turn + 1}`);
    }
    equal(await ids(), tabsBefore);
    equal(await groups(), groupsBefore);
    equal(await everything(), allBefore);
    await onlyThree();
    equal(await page.eval("document.querySelector('#digitado').value"), "meio escrito");
    // Uma janela guardada nascida de uma das abas derrubava o Chrome e o Edge aqui, ao fechar a segunda.
    await worker.eval(`chrome.tabs.query({ pinned: true }).then((tabs) => chrome.tabs.remove(tabs.map((tab) => tab.id))).then(() => true)`);
    for (const id of [windowId, (await homeOf(b)).windowId]) { await worker.eval(`chrome.windows.remove(${id}).then(() => true)`); await sleep(500); }
    equal((await windowsNow()).length, 1);
    deepEqual([await contentOf(a), await contentOf(b)], ["a1 a2/G a3/G a4", "b1 b2/H b3/H"]);
  });

  await each("trocar volta à aba usada por último em cada espaço", async () => {
    const { windowId, a, b } = await pair();
    const active = () => worker.eval(`chrome.tabs.query({ windowId: ${windowId}, active: true }).then(([tab]) => tab.url.split("?")[1])`);
    await activate(browser, (await tabOf(browser, "?a3")).id);
    await service("change", { id: b, windowId });
    await activate(browser, (await tabOf(browser, "?b2")).id);
    await service("change", { id: a, windowId });
    equal(await active(), "a3");
    await service("change", { id: b, windowId });
    equal(await active(), "b2");
  });

  // Corta a troca em cada conversa com o navegador, uma por vez, até a que não corta nenhuma. Responde o que aconteceu
  // e se o corte chegou a acertar alguma chamada.
  const CALLS = ["tabs.move", "tabs.group", "tabs.update", "tabs.create", "tabs.remove", "tabGroups.move", "tabGroups.update", "windows.create", "windows.update", "storage.session.set", "storage.local.set"];
  const cut = (at, how, action) => worker.eval(`(async () => {
    await TabHarborSpacesService.list();
    const dies = ${how === "morre"};
    // A falha dupla corta também o passo seguinte, que já é o de desfazer.
    const last = ${at} + ${how === "falha dupla" ? 1 : 0};
    let count = 0;
    let dead;
    const death = new Promise((done) => { dead = () => setTimeout(done, 30, "parou"); });
    const restore = ${JSON.stringify(CALLS)}.map((path) => {
      const [area, name] = [path.split(".").slice(0, -1).reduce((from, key) => from[key], chrome), path.split(".").at(-1)];
      const real = area[name];
      area[name] = (...given) => {
        count += 1;
        if (count < ${at} || (count > last && !dies)) return real.apply(area, given);
        if (!dies) return Promise.reject(new Error("cortado"));
        dead();
        return new Promise(() => {});
      };
      return () => { area[name] = real; };
    });
    try { return { outcome: await Promise.race([${action}.then(() => "passou", (error) => error.message), death]), hit: count >= ${at} }; } finally { restore.forEach((undo) => undo()); }
  })()`);
  const source = readFileSync(new URL("../lib/spaces-service.js", import.meta.url), "utf8");
  // O service worker morreu e acordou: o arquivo roda de novo e só conhece o que está gravado.
  const wake = () => worker.eval(`{ ${source} } true`);
  async function cutEverywhere({ how, setup, check, stride = 1 }) {
    let steps = 0;
    for (let at = 1; at < 90; at += stride) {
      const scene = await setup(at);
      const { outcome, hit } = await cut(at, how, `TabHarborSpacesService.change(${JSON.stringify(scene.request)})`);
      if (how === "morre" && outcome === "parou") await wake();
      await service("list");
      await check(scene, outcome, at);
      // O corte caiu em uma gravação de rotina, fora da troca: volta e segue.
      if (outcome === "passou" && hit) { await scene.back(); continue; }
      if (outcome === "passou") return steps;
      steps += 1;
    }
    throw new Error("a troca nunca passou inteira");
  }
  for (const [how, title] of [["falha", "uma falha em qualquer passo da troca devolve tudo ao lugar"], ["morre", "o navegador para a extensão em qualquer passo: ao voltar, tudo está no lugar"], ["falha dupla", "se nem desfazer deu certo, a próxima ação desfaz"]]) {
    await each(title, async () => {
      const { windowId, a, b } = await pair();
      const all = await everything();
      const steps = await cutEverywhere({
        how,
        stride: how === "falha dupla" ? 3 : 1,
        setup: async () => ({ request: { id: b, windowId }, back: () => service("change", { id: a, windowId }) }),
        check: async (_, outcome, at) => {
          const label = `corte ${at} (${outcome})`;
          equal(await everything(), all, label);
          if (outcome === "passou") { equal(await strip(windowId), "fixap b1 b2/H b3/H", label); return; }
          // Depois do último passo a troca já valeu; antes dele, nada mudou.
          const { windowId: here } = await homeOf(a);
          const { windowId: there, parked } = await homeOf(b);
          if (how === "morre" && there === windowId) { equal(await strip(windowId), "fixap b1 b2/H b3/H", label); await service("change", { id: a, windowId }); return; }
          equal(here, windowId, label);
          equal(await strip(windowId), "fixap a1 a2/G a3/G a4", label);
          ok(parked, label);
          equal(await strip(there), "b1 b2/H b3/H", label);
          await onlyThree(label);
        },
      });
      ok(steps >= (how === "falha dupla" ? 4 : 8), `só ${steps} passos cortados`);
    });
  }
  await each("abrir pelos endereços: aproveita a aba solta, conta a interna, e uma falha não deixa sobras", async () => {
    const windowId = await open("d1 d2/G");
    const saved = { id: "guardado", name: "Guardado", color: "red", updatedAt: 1, window: { groups: [{ title: "K", color: "red" }], tabs: [{ url: blank("e1") }, { url: "chrome://settings/" }, { url: blank("d1"), group: 0 }, { url: blank("e2"), group: 0 }] } };
    const put = () => worker.eval(`chrome.storage.local.set({ tabHarborSpaces: { version: 1, spaces: [${JSON.stringify(saved)}] } }).then(() => true)`);
    const steps = await cutEverywhere({
      how: "falha",
      setup: async () => { await put(); return { request: { id: "guardado", windowId }, back: () => { throw new Error("o corte caiu fora da troca"); } }; },
      check: async (_, outcome, at) => {
        if (outcome !== "passou") { equal(await strip(windowId), "d1 d2/G", `corte ${at} (${outcome})`); return; }
        // A página interna, que o navegador não abre por aqui, não some do que está guardado: aparece no texto como "nova".
        await until(async () => (await contentOf("guardado")) === "e1 d1/K e2/K nova", "espaço gravado com a página interna", 5000);
        equal(await strip(windowId), "d2/G e1 d1/K e2/K");
        equal((await service("list", { windowId })).loose, 1);
      },
    });
    ok(steps >= 5, `só ${steps} passos cortados`);
    const again = await service("change", { id: "guardado", windowId });
    match(again.message, /já está nesta janela/);
    equal((await service("include", { windowId })).message, "1 aba incluída no espaço.");
    equal(await contentOf("guardado"), "d2/G e1 d1/K e2/K nova");
    await service("remove", { id: "guardado" });
  });
  await each("ao abrir o navegador, a janela que trouxe só parte do espaço não apaga o resto", async () => {
    const { id } = await service("create", { name: "Metade", windowId: await open("r1") });
    const saved = (await stored()).find((space) => space.id === id);
    saved.window.tabs.push({ url: blank("r2"), title: "" });
    await worker.eval(`Promise.all([chrome.storage.local.set({ tabHarborSpaces: { version: 1, spaces: [${JSON.stringify(saved)}] } }), chrome.storage.session.remove("tabHarborSpacesLive")]).then(() => true)`);
    await wake();
    ok((await homeOf(id)).windowId !== null, "a janela não foi reconhecida");
    await sleep(2300);
    equal(await contentOf(id), "r1 r2");
  });
  await each("espaço novo que não consegue entrar na janela não fica para trás vazio", async () => {
    const windowId = await open("k1");
    await service("create", { name: "Antigo", windowId });
    const { outcome } = await worker.eval(`(async () => { const real = chrome.tabs.create; chrome.tabs.create = () => Promise.reject(new Error("cortado")); try { return { outcome: await TabHarborSpacesService.create({ name: "Novo", windowId: ${windowId} }).then(() => "passou", (error) => error.message) }; } finally { chrome.tabs.create = real; } })()`);
    equal(outcome, "cortado");
    deepEqual((await stored()).map((space) => space.name), ["Antigo"]);
    equal(await strip(windowId), "k1");
  });
  await each("espaço vazio abre uma aba nova, e a janela nunca fecha", async () => {
    const windowId = await open("v1");
    const { id } = await service("create", { name: "Cheio", windowId });
    const empty = await service("create", { name: "Vazio", windowId });
    equal(await strip(windowId), "nova");
    await service("change", { id, windowId });
    equal(await strip(windowId), "v1");
    const { windowId: parked } = await homeOf(empty.id);
    equal(await strip(parked), "nova");
  });

  await each("o espaço acompanha a janela: aba nova entra, fechada sai, fixada sai, e solta continua solta", async () => {
    const windowId = await open("n1 n2 n3");
    const { id } = await service("create", { name: "Vivo", windowId });
    const holds = (expected) => until(async () => (await contentOf(id)) === expected, `espaço com “${expected}”`, 5000).catch(async (error) => { throw new Error(`${error.message}; está com “${await contentOf(id)}”`); });
    await worker.eval(`chrome.tabs.create({ windowId: ${windowId}, url: ${JSON.stringify(blank("n4"))}, active: false }).then(() => true)`);
    await holds("n1 n2 n3 n4");
    await worker.eval(`chrome.tabs.remove(${(await tabOf(browser, "?n2")).id}).then(() => true)`);
    await worker.eval(`chrome.tabs.update(${(await tabOf(browser, "?n1")).id}, { pinned: true }).then(() => true)`);
    await holds("n3 n4");
    await worker.eval(`chrome.tabs.move(${(await tabOf(browser, "?n4")).id}, { index: 1 }).then(() => true)`);
    await worker.eval(`chrome.tabs.update(${(await tabOf(browser, "?n3")).id}, { url: ${JSON.stringify(blank("n5"))} }).then(() => true)`);
    await holds("n4 n5");
    // Vinda de uma janela sem espaço, a aba passa a ser daqui; a que vai embora deixa de ser.
    const other = await open("m1 m2");
    await worker.eval(`chrome.tabs.move(${(await tabOf(browser, "?m1")).id}, { windowId: ${windowId}, index: -1 }).then(() => chrome.tabs.move(${(await tabOf(browser, "?n4")).id}, { windowId: ${other}, index: -1 })).then(() => true)`);
    await holds("n5 m1");
    // Fechar a janela inteira não esvazia o espaço. (O Edge não fecha por aqui uma janela com aba fixada.)
    await worker.eval(`chrome.tabs.remove(${(await tabOf(browser, "?n1")).id}).then(() => true)`);
    await worker.eval(`chrome.windows.remove(${windowId}).then(() => true)`);
    await sleep(2300);
    equal(await contentOf(id), "n5 m1");
    equal((await homeOf(id)).windowId, null);
  });

  await each("abrir em outra janela, ir até ela, excluir e desfazer", async () => {
    const { windowId, a, b } = await pair();
    match((await service("openWindow", { id: b })).message, /na própria janela/);
    const { windowId: other, parked } = await homeOf(b);
    ok(!parked && other !== windowId, "continua guardado");
    match((await service("change", { id: b, windowId })).message, /aberto em outra janela/);
    equal(await strip(windowId), "fixap a1 a2/G a3/G a4");
    await worker.eval(`chrome.windows.remove(${other}).then(() => true)`);
    await until(async () => (await homeOf(b)).windowId === null, "janela esquecida");
    await service("openWindow", { id: b });
    const again = (await homeOf(b)).windowId;
    await worker.until(`chrome.tabs.query({ windowId: ${again} }).then((tabs) => tabs.length === 3)`, "abas de volta");
    equal(await strip(again), "b1 b2/H b3/H");
    const all = await everything();
    const { removed } = await service("remove", { id: a });
    equal(await everything(), all, "excluir mexeu nas abas");
    equal((await stored()).length, 1);
    await service("restore", { removed });
    equal(await contentOf(a), "a1 a2/G a3/G a4");
    deepEqual((await stored()).map((space) => space.id), [a, b]);
    equal((await homeOf(a)).windowId, windowId);
    // Guardado, ao ser excluído a janela dele volta a aparecer.
    const third = await service("create", { name: "Três", windowId });
    const waiting = (await homeOf(a)).windowId;
    await service("remove", { id: a });
    await until(async () => (await windowsNow()).find((item) => item.id === waiting).state === "normal", "janela à vista");
    ok(third.id);
  });

  await each("juntar janelas e fechar repetidas não tocam nas abas guardadas", async () => {
    const { windowId } = await pair();
    const extra = await open("a1 z1");
    const parked = await strip((await service("list")).spaces.find((space) => space.name === "Dois").windowId);
    await worker.eval(`TabHarborTabsService.merge({ windowId: ${windowId} }).then(() => true)`);
    ok(!(await windowsNow()).some((item) => item.id === extra), "a janela comum não foi juntada");
    equal(parked, "b1 b2/H b3/H");
    equal(await strip((await service("list")).spaces.find((space) => space.name === "Dois").windowId), parked);
    await worker.eval(`chrome.tabs.create({ windowId: ${windowId}, url: ${JSON.stringify(blank("b1"))}, active: false }).then(() => true)`);
    await until(async () => (await tabsOf(browser, "?b1")).every((tab) => tab.url) && (await tabsOf(browser, "?b1")).length === 2, "repetida aberta");
    await worker.eval("TabHarborTabsService.closeDuplicates().then(() => true)");
    equal((await tabsOf(browser, "?b1")).length, 2, "fechou uma aba guardada");
  });

  await each("espaço que esta versão não sabe ler continua guardado, e o limite avisa", async () => {
    const future = { id: "futuro", formato: 9 };
    await worker.eval(`chrome.storage.local.set({ tabHarborSpaces: { version: 9, spaces: [${JSON.stringify(future)}] } }).then(() => true)`);
    try {
      const windowId = await open("w1");
      await service("create", { name: "Ao lado", windowId });
      deepEqual((await stored()).at(-1), future);
      equal((await service("list")).unread, 1);
      const many = Array.from({ length: 30 }, (_, index) => ({ id: `s${index}`, name: `S${index}`, color: "red", window: { tabs: [], groups: [] } }));
      await worker.eval(`chrome.storage.local.set({ tabHarborSpaces: { version: 1, spaces: ${JSON.stringify(many)} } }).then(() => true)`);
      match(await worker.eval(`TabHarborSpacesService.create({ windowId: ${windowId} }).then(() => "criou", (error) => error.message)`), /limite é de 30/);
    } finally { await worker.eval("chrome.storage.local.remove('tabHarborSpaces').then(() => true)"); }
  });

  if (half === 0) await test("fechar e abrir o navegador: cada janela volta ao espaço dela, e trocar não duplica nada", async () => {
    const { windowId, a, b } = await pair();
    await worker.eval(`chrome.tabs.create({ windowId: ${windowId}, url: ${JSON.stringify(blank("a5"))}, active: false }).then(() => true)`);
    await until(async () => (await contentOf(a)).endsWith("a5"), "aba nova gravada", 20000);
    const all = await everything();
    const inUse = await worker.eval("chrome.tabs.query({ active: true }).then((tabs) => tabs.map((tab) => (tab.pendingUrl || tab.url).split('?')[1]).filter(Boolean))");
    // Reabrir troca o service worker, e os erros do que rodou até aqui iriam embora sem ninguém olhar.
    deepEqual(worker.errors, [], "erros do service worker antes de reabrir");
    browser.args.push("--restore-last-session");
    await browser.restart();
    const now = (expression) => browser.worker.eval(expression);
    await browser.worker.until(`TabHarborSpacesService.list().then(({ spaces }) => spaces.every((space) => space.windowId !== null))`, "janelas reconhecidas", 20000);
    const { spaces: found } = await now("TabHarborSpacesService.list()");
    const home = (id) => found.find((space) => space.id === id).windowId;
    const line = (id) => now(`chrome.tabs.query({ windowId: ${id} }).then((tabs) => tabs.map((tab) => (tab.pendingUrl || tab.url).split("?")[1]).filter(Boolean).join(" "))`);
    // O navegador devolve as abas aos poucos. Com a máquina muito ocupada, o Chrome e o Edge às vezes não devolvem uma aba
    // de uma janela: isso é deles (ela nem chega a ser recriada). O que se cobra da extensão vale nos dois casos: nenhuma
    // aba estranha na janela do espaço, a página que não voltou segue guardada nele, e trocar não duplica nada.
    // Uma por janela é o que já se viu faltar: mais do que isso é falha. A que faltou sai escrita no resultado, com as
    // que estavam em uso, para quem for investigar (não se confirmou que é sempre a aba em uso).
    const missing = [];
    for (const [id, expected] of [[a, "fixa a1 a2 a3 a4 a5"], [b, "b1 b2 b3"]]) {
      let back;
      await until(async () => (back = await line(home(id))) === expected, `janela com “${expected}”`, 20000).catch(() => {});
      const names = back.split(" ");
      deepEqual(names, expected.split(" ").filter((name) => names.includes(name)), `a janela voltou com “${back}”, que não é parte de “${expected}”`);
      const gone = expected.split(" ").filter((name) => !names.includes(name));
      ok(gone.length <= 1, `não voltaram “${gone.join(" ")}”: mais de uma aba da mesma janela não é o que o navegador faz sozinho`);
      if (gone.length) console.log(`  aviso  ${browser.name}: ao reabrir, o navegador não devolveu “${gone[0]}” (em uso estavam: ${inUse.join(", ")})`);
      missing.push(...gone);
    }
    await sleep(2300);
    const saved = (id) => now(`chrome.storage.local.get("tabHarborSpaces").then(({ tabHarborSpaces }) => tabHarborSpaces.spaces.find((space) => space.id === ${JSON.stringify(id)}).window.tabs.map((tab) => tab.url.split("?")[1]).filter(Boolean).sort().join(" "))`);
    deepEqual([await saved(a), await saved(b)], ["a1 a2 a3 a4 a5", "b1 b2 b3"]);
    await now(`TabHarborSpacesService.change({ id: ${JSON.stringify(b)}, windowId: ${home(a)} })`);
    const urls = async () => (await now("chrome.tabs.query({}).then((tabs) => tabs.map((tab) => tab.pendingUrl || tab.url))")).map((url) => url.split("?")[1]).filter(Boolean).sort().join(" ");
    equal(await urls(), all.split(" ").filter((name) => !missing.includes(name)).join(" "));
    deepEqual([await saved(a), await saved(b)], ["a1 a2 a3 a4 a5", "b1 b2 b3"]);
  });
  await test("nenhum erro nos espaços", () => deepEqual(browser.worker.errors, []));
}

// ---------- suíte 12: a tela dos espaços ----------
async function rooms(browser, test) {
  const { worker } = browser;
  const service = (name, payload = {}) => worker.eval(`TabHarborSpacesService.${name}(${JSON.stringify(payload)})`);
  const player = await browser.open(PLAYER);
  await player.until("document.readyState === 'complete'", "página");
  for (const name of ["r1", "r2"]) await browser.open(blank(name), { background: true });
  const ui = await browser.openExtension("sidepanel.html", { background: true });
  await ui.viewport(440, 640);
  await ready(ui);
  await ui.click("#start");
  // Aberta em uma aba, a tela trocaria de lugar junto com as outras. Fixada, ela fica na janela, como o painel de verdade.
  const windowId = await worker.eval(`chrome.tabs.query({ url: chrome.runtime.getURL("sidepanel.html") }).then(([tab]) => chrome.tabs.update(tab.id, { pinned: true })).then((tab) => tab.windowId)`);
  const names = async () => (await worker.eval(`chrome.tabs.query({ windowId: ${windowId}, pinned: false }).then((tabs) => tabs.map((tab) => tab.pendingUrl || tab.url))`)).map((url) => url.includes("test-page") ? "vídeo" : url.split("?")[1] || "nova").join(" ");
  const rowsOf = (list) => ui.eval((query) => [...document.querySelectorAll(`${query} [data-row^="espaco-"]`)].map((row) => `${row.classList.contains("is-active") ? "*" : ""}${row.querySelector(".row-title").textContent}: ${row.querySelector(".row-sub").textContent}`), list);
  const shows = async (expected, list = "#space-list") => { let now; await until(async () => JSON.stringify(now = await rowsOf(list)) === JSON.stringify(expected), `espaços ${expected}`, 5000).catch(() => deepEqual(now, expected)); };
  const press = async (name, act = "main") => { await settle(ui); await ui.eval((label, which) => { const row = [...document.querySelectorAll("#space-list [data-row]")].find((item) => item.querySelector(".row-title").textContent === label); row.querySelector(which === "main" ? ".row-main" : "[aria-haspopup=menu]").setAttribute("data-press", ""); }, name, act); await ui.click("#space-list [data-press]"); await ui.eval("document.querySelector('[data-press]')?.removeAttribute('data-press')"); };
  const foot = () => ui.eval("(() => { const button = document.querySelector('#open-menu'); return [button.querySelector('.foot-name').textContent, button.children[0].dataset.color ?? '', button.getAttribute('aria-label')]; })()");
  const footIs = async (expected) => { let now; await until(async () => JSON.stringify(now = await foot()) === JSON.stringify(expected), "rodapé", 5000).catch(() => deepEqual(now, expected)); };
  const before = await names();

  await test("sem espaços, a tela explica para que servem; criar o primeiro não tira nenhuma aba", async () => {
    await section(ui, "spaces");
    await ui.until("document.querySelector('#space-list .empty strong')?.textContent === 'Nenhum espaço ainda'", "tela vazia");
    deepEqual(await foot(), ["Menu", "", "Menu"]);
    await clear(ui, "#space-name", "Casa");
    await ui.key("Enter", { text: "\r" });
    await toast(ui, "Espaço “Casa” criado com");
    const count = before.split(" ").length;
    await shows([`*Casa: ${count} abas`]);
    equal(await names(), before);
    equal(await ui.eval("document.querySelector('#space-name').value"), "", "o nome digitado ficou no campo");
    await footIs(["Casa", "blue", "Menu, espaço “Casa”"]);
  });

  await test("criar outro e clicar na linha troca as abas desta janela", async () => {
    await clear(ui, "#space-name", "Trabalho");
    await ui.click("#new-space");
    await toast(ui, "Espaço “Trabalho” nesta janela");
    equal(await names(), "nova");
    await footIs(["Trabalho", "green", "Menu, espaço “Trabalho”"]);
    await worker.eval(`chrome.tabs.create({ windowId: ${windowId}, url: ${JSON.stringify(blank("t1"))}, active: false }).then(() => true)`);
    await shows(["*Trabalho: 2 abas", `Casa: ${before.split(" ").length} abas`]);
    await press("Casa");
    await until(async () => (await names()) === before, "abas de Casa de volta", 5000);
    await shows([`*Casa: ${before.split(" ").length} abas`, "Trabalho: 2 abas"]);
  });

  await test("Tudo e o menu do rodapé levam ao outro espaço, e as abas dele não contam como outra janela", async () => {
    await section(ui, "all");
    await shows(["Trabalho: 2 abas"], "#home-list");
    equal(await ui.eval("Boolean(document.querySelector('[data-row=\"outras-janelas\"]'))"), false);
    await ui.click("#open-menu");
    deepEqual(await ui.eval("[...document.querySelectorAll('.menu:popover-open [role=menuitemradio]')].map((item) => [item.querySelector('span').textContent, item.getAttribute('aria-checked')].join())"), ["Casa,true", "Trabalho,false"]);
    await ui.press("Trabalho", ".menu:popover-open");
    await until(async () => /t1$/.test(await names()), "abas de Trabalho", 5000);
    await shows([`Casa: ${before.split(" ").length} abas`], "#home-list");
  });

  await test("a busca acha o espaço pelo nome e pelas abas de dentro, e Enter troca", async () => {
    await section(ui, "spaces");
    await clear(ui, "#search", "test-page");
    await ui.until("/^Dentro: /.test(document.querySelector('.main [data-row^=\"espaco-\"] .row-sub')?.textContent)", "achado por dentro");
    await clear(ui, "#search", "zzqx");
    await ui.until("document.querySelector('.main .empty')?.textContent.includes('Nenhum espaço corresponde a “zzqx”')", "nada encontrado");
    await clear(ui, "#search", "cas");
    await ui.until("document.querySelectorAll('.main [data-row^=\"espaco-\"]').length === 1", "um espaço");
    await ui.key("Enter");
    await until(async () => (await names()) === before, "Enter trocou", 5000);
    await clear(ui, "#search", "");
  });

  await test("no popup, trocar fecha a tela", async () => {
    await worker.eval(`chrome.windows.update(${windowId}, { focused: true }).then(() => true)`);
    await activate(browser, (await tabOf(browser, "test-page.html")).id);
    const popup = await openPopup(browser, PLAYER);
    await section(popup, "spaces");
    const away = (await service("list")).spaces.find((space) => space.name === "Trabalho");
    await popup.until(`document.querySelector('[data-row="espaco-${away.id}"]')`, "linha");
    await popup.eval((id) => { document.querySelector(`[data-row="espaco-${id}"] .row-main`).click(); }, away.id).catch(() => {});
    await until(async () => !(await browser.targets()).some((item) => item.url.endsWith("/popup.html")), "popup fechado", 5000);
    await until(async () => /t1$/.test(await names()), "abas de Trabalho", 5000);
    await service("change", { id: (await service("list")).spaces.find((space) => space.name === "Casa").id, windowId });
  });

  await test("nome e cor mudam na lista, no rodapé e no título da janela", async () => {
    await section(ui, "spaces");
    await press("Casa");
    await ui.until("document.querySelector('.dialog[open] .swatch')", "nome e cor");
    await clear(ui, ".dialog[open] input[type=text]", "Lar");
    await ui.click(".dialog[open] .swatch[data-color=pink] input");
    await ui.press("Salvar", ".dialog[open]");
    await toast(ui, "atualizado");
    await until(async () => (await foot()).join() === "Lar,pink,Menu, espaço “Lar”", "rodapé");
    await section(ui, "tabs");
    await ui.until("[...document.querySelectorAll('#tab-list .group-title bdi')].some((item) => item.textContent === 'Lar')", "título da janela");
  });

  await test("um espaço aberto em outra janela diz isso e leva até ela", async () => {
    await section(ui, "spaces");
    await press("Trabalho", "menu");
    await ui.press("Abrir em outra janela", ".menu:popover-open");
    await until(async () => (await rowsOf("#space-list")).at(-1) === "Trabalho: 2 abas · em outra janela", "em outra janela", 5000);
    await press("Trabalho", "menu");
    const items = await ui.eval("[...document.querySelectorAll('.menu:popover-open .menu-item > span')].map((item) => item.textContent)");
    deepEqual(items, ["Ir para a janela dele", "Nome e cor", "Excluir espaço"]);
    await ui.key("Escape");
    const mine = await names();
    await press("Trabalho");
    await sleep(500);
    equal(await names(), mine, "ir até a janela mexeu nas abas desta");
  });

  await test("excluir não fecha abas e o Desfazer devolve o espaço", async () => {
    const total = () => worker.eval("chrome.tabs.query({}).then((tabs) => tabs.length)");
    const [held, shown] = [await total(), await rowsOf("#space-list")];
    await press("Trabalho", "menu");
    await ui.press("Excluir espaço", ".menu:popover-open");
    await shows(shown.slice(0, 1));
    equal(await total(), held, "excluir o espaço fechou abas");
    await ui.click(".toast-action");
    await until(async () => (await rowsOf("#space-list")).length === 2, "espaço de volta", 5000);
  });

  await test("as abas de um espaço excluído ficam soltas, e a lista oferece juntá-las ao espaço atual", async () => {
    const { spaces } = await service("list");
    const here = spaces.find((space) => space.windowId === windowId);
    const other = spaces.find((space) => space !== here);
    const count = here.window.tabs.length;
    if (other.windowId) await worker.eval(`chrome.windows.remove(${other.windowId}).then(() => true)`);
    await until(async () => (await service("list")).spaces.find((space) => space.id === other.id).windowId === null, "espaço sem janela");
    await service("remove", { id: here.id });
    await service("change", { id: other.id, windowId });
    const label = `Incluir ${count} abas soltas neste espaço`;
    await ui.until(`document.querySelector('[data-row="incluir-soltas"] .row-title')?.textContent === ${JSON.stringify(label)}`, label);
    await settle(ui);
    await ui.click("[data-row='incluir-soltas'] .row-main");
    await ui.until("!document.querySelector('[data-row=\"incluir-soltas\"]')", "soltas incluídas");
    // Aberto pelos endereços, o espaço não recria a nova guia vazia.
    await shows([`*${other.name}: ${count + other.window.tabs.filter((tab) => tab.url.startsWith("http")).length} abas`]);
  });

  await test("Tudo mostra cinco espaços e leva ao resto; sem ler os espaços, o rodapé e a busca dizem isso", async () => {
    const extra = Array.from({ length: 6 }, (_, index) => ({ id: `mais-${index}`, name: `Mais ${index}`, color: "red", createdAt: 1, window: { groups: [], tabs: [{ url: blank(`mais${index}`), title: "Página" }] } }));
    await service("add", { spaces: extra });
    const total = (await service("list")).spaces.length;
    await section(ui, "all");
    await ui.until(`document.querySelector('#home-list [data-row="todos-espacos"] .row-title')?.textContent === "Ver os ${total} espaços"`, "linha para ver todos");
    equal(await ui.eval("document.querySelectorAll('#home-list [data-row^=\"espaco-\"]').length"), 5);
    await settle(ui);
    await ui.click("#home-list [data-row='todos-espacos'] .row-main");
    await ui.until("document.body.dataset.place === 'spaces'", "lista de espaços");
    await answerWith(ui, "spaces.list", { ok: false, error: "Falha de leitura." });
    try {
      for (const { id } of extra) await service("remove", { id });
      await ui.until("document.querySelector('#space-list .empty')?.textContent.includes('Não foi possível ler os espaços')", "tela de falha");
      await ui.click("#open-menu");
      ok((await ui.text(".menu:popover-open")).includes("Não foi possível ler os espaços"));
      await ui.key("Escape");
      await clear(ui, "#search", "lar");
      ok((await ui.text(".main .empty")).includes("Não foi possível ler os espaços"), "a busca disse que não há");
      await clear(ui, "#search");
      await ui.eval("document.querySelector('#space-list [data-act=retry]').click()");
      equal(await ui.eval("document.querySelector('#space-list [data-act=retry]').getAttribute('aria-busy')"), "true");
      await toast(ui, "Ainda não foi possível");
    } finally { await answerForReal(ui); }
    await ui.eval("document.querySelector('#space-list [data-act=retry]').click()");
    await ui.until("document.querySelector('#space-list [data-row]')", "lista de volta");
  });

  await test("enquanto os espaços não chegam, o menu do rodapé diz que está carregando", async () => {
    const { identifier } = await ui.send("Page.addScriptToEvaluateOnNewDocument", { source: `{ const real = chrome.runtime.sendMessage; chrome.runtime.sendMessage = (message, ...rest) => (message?.type === "spaces.list" ? new Promise((resolve) => setTimeout(resolve, 2500)).then(() => real.call(chrome.runtime, message, ...rest)) : real.call(chrome.runtime, message, ...rest)); }` });
    try {
      await ui.send("Page.reload");
      await ui.until("document.readyState === 'complete' && Boolean(document.querySelector('#open-menu')) && document.body.dataset.ready !== 'true'", "tela à espera dos espaços");
      await ui.click("#open-menu");
      ok((await ui.text(".menu:popover-open")).includes("Carregando espaços"), await ui.text(".menu:popover-open"));
      await ui.key("Escape");
    } finally { await ui.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }); }
    await ready(ui);
  });
  await test("nenhum erro na tela dos espaços", () => deepEqual([ui.errors, worker.errors], [[], []]));
}

// ---------- suíte 11: arquivo de abas e barra de endereço ----------
async function kept(browser, test) {
  const { worker } = browser;
  const archive = (name, payload = {}) => worker.eval(`TabHarborArchiveService.${name}(${JSON.stringify(payload)})`);
  const stored = async () => (await archive("list")).entries.map((entry) => entry.title);
  const isOpen = async (name) => (await tabsOf(browser, `/${name}.html`)).length;
  const make = async (...names) => { for (const name of names) await browser.open(`${SITE}/${name}.html`, { background: true }); };
  const put = (count) => worker.eval(`chrome.storage.local.set({ tabHarborArchive: { version: 1, entries: Array.from({ length: ${count} }, (_, index) => ({ id: "n" + index, url: "https://x.test/" + index, title: "Guardada " + index, at: 1000 + index })) } }).then(() => true)`);
  const front = await browser.open(`${SITE}/frente.html`);
  await make("velha-1", "velha-2", "fixa-velha", "grupo-velha", "nova");
  // O navegador não deixa mudar quando uma aba foi usada: as de nome "velha" passam a dizer nove dias atrás.
  await worker.eval(`(async () => {
    const real = chrome.tabs.query.bind(chrome.tabs);
    const past = Date.now() - 9 * 86400000;
    chrome.tabs.query = async (filter) => (await real(filter)).map((tab) => (/velha/.test(tab.url) ? { ...tab, lastAccessed: past } : tab));
    const find = async (name) => (await real({})).find((tab) => tab.url.includes(name)).id;
    await chrome.tabs.update(await find("fixa-velha"), { pinned: true });
    await chrome.tabs.group({ tabIds: await find("grupo-velha") });
    return true;
  })()`);
  const ui = await panel(browser);
  const rows = () => ui.eval("[...document.querySelectorAll('#archive-list .row-title')].map((item) => item.textContent)");
  const alarm = () => worker.eval("chrome.alarms.get('tab-harbor-archive').then((item) => item?.periodInMinutes ?? null)");
  const go = async (id) => { await section(ui, id); await settle(ui); };

  await test("desligado, o arquivo não agenda nem guarda nada", async () => {
    equal(await alarm(), null);
    deepEqual([await archive("sweep"), await isOpen("velha-1")], [{ count: 0 }, 1]);
    await go("archive");
    match(await ui.text(".setup"), /2 abas já passaram do prazo/);
    equal(await ui.eval("Boolean(document.querySelector('#archive-now'))"), false);
  });

  await test("ligado, guarda só as esquecidas: fixada, em grupo, à vista e recente ficam", async () => {
    await ui.click("#archive-toggle");
    await until(async () => await alarm() === 60, "alarme de hora em hora");
    await ui.click("#archive-now");
    await toast(ui, "2 abas");
    await until(async () => (await rows()).length === 2, "linhas do arquivo");
    deepEqual((await rows()).sort(), ["Página velha-1", "Página velha-2"]);
    deepEqual(await Promise.all(["velha-1", "velha-2", "fixa-velha", "grupo-velha", "nova", "frente"].map(isOpen)), [0, 0, 1, 1, 1, 1]);
    match(await ui.text(".setup"), /Nenhuma aba passou do prazo/);
  });

  await test("a página é gravada antes de a aba fechar; sem gravação, nada fecha", async () => {
    await make("velha-3");
    await worker.eval(`(() => { globalThis.order = []; const real = globalThis.realRemove = chrome.tabs.remove; chrome.tabs.remove = async (id) => { order.push((await chrome.storage.local.get("tabHarborArchive")).tabHarborArchive.entries.length); return real.call(chrome.tabs, id); }; return true; })()`);
    try { await archive("sweep"); } finally { await worker.eval("(() => { chrome.tabs.remove = realRemove; return true; })()"); }
    deepEqual([await worker.eval("order"), await isOpen("velha-3")], [[3], 0]);
    await make("velha-4");
    const failed = await withStub(browser, "storage.local", "{ get: (...given) => real.get(...given), set: async () => { throw new Error('disco cheio'); } }", "TabHarborArchiveService.sweep().then(() => 'guardou', (error) => error.message)");
    deepEqual([failed, await isOpen("velha-4"), (await stored()).length], ["disco cheio", 1, 3]);
    // Gravação que não reclama e também não grava: só a releitura percebe.
    const silent = await withStub(browser, "storage.local", "{ get: (...given) => real.get(...given), set: async () => {} }", "TabHarborArchiveService.sweep().then(({ count }) => count)");
    deepEqual([silent, await isOpen("velha-4"), (await stored()).length], [0, 1, 3]);
    await archive("settle");
  });

  await test("interrompido depois de gravar e antes de fechar, o que ficou aberto sai do arquivo", async () => {
    const { id } = await tabOf(browser, "/velha-4.html");
    await worker.eval(`(async () => {
      const { tabHarborArchive } = await chrome.storage.local.get("tabHarborArchive");
      await chrome.storage.local.set({ tabHarborArchive: { ...tabHarborArchive, entries: [{ id: "meio", url: "${SITE}/velha-4.html", title: "Página velha-4", at: Date.now() }, ...tabHarborArchive.entries] } });
      await chrome.storage.session.set({ tabHarborArchiveLive: { moving: { ${id}: "meio", 987654321: "outra" }, refused: {} } });
      await TabHarborArchiveService.settle();
      return true;
    })()`);
    deepEqual([(await stored()).includes("Página velha-4"), await isOpen("velha-4")], [false, 1]);
    await archive("sweep");
    deepEqual([(await stored()).includes("Página velha-4"), await isOpen("velha-4")], [true, 0]);
  });

  await test("a aba que pede confirmação fica aberta, sai do arquivo e não é incomodada de novo", async () => {
    const page = await browser.open(`${SITE}/presa-velha.html`);
    await page.click("button");
    await activate(browser, (await tabOf(browser, "/frente.html")).id);
    await page.send("Page.enable");
    const sweeping = archive("sweep");
    await until(() => page.send("Page.handleJavaScriptDialog", { accept: false }).then(() => true, () => false), "pedido de confirmação");
    const swept = await sweeping;
    equal(swept.count, 0);
    match(swept.message, /1 ficou como estava/);
    // O pedido trouxe a aba para a frente; de volta ao fundo, ela não conta até ser usada outra vez.
    const away = async () => activate(browser, (await tabOf(browser, "/frente.html")).id);
    await away();
    deepEqual([await isOpen("presa-velha"), (await stored()).includes("Página presa-velha"), (await archive("list")).waiting], [1, false, 0]);
    deepEqual((await archive("sweep")).count, 0);
    // Usada outra vez, volta a contar. Agora a pessoa demora e escolhe sair: a página vai para o arquivo.
    await worker.eval("chrome.storage.session.remove('tabHarborArchiveLive').then(() => true)");
    equal((await archive("sweep")).count, 0);
    equal((await stored()).includes("Página presa-velha"), false);
    await page.send("Page.handleJavaScriptDialog", { accept: true });
    await until(async () => (await stored()).includes("Página presa-velha"), "guardada ao sair");
    equal(await isOpen("presa-velha"), 0);
    equal((await stored()).filter((title) => title === "Página presa-velha").length, 1, "o pedido antigo também respondeu e guardou de novo");
    await archive("remove", { ids: [(await archive("list")).entries.find((entry) => entry.title === "Página presa-velha").id] });
  });

  await test("fechar várias abas com uma que pede confirmação fecha as outras e deixa desfazer", async () => {
    const page = await browser.open(`${SITE}/presa-velha.html?fechar`);
    await page.click("button");
    await page.send("Page.enable");
    await make("solta");
    const ids = [...await tabsOf(browser, "presa-velha.html?fechar"), ...await tabsOf(browser, "/solta.html")].map((tab) => tab.id);
    const closing = worker.eval(`TabHarborTabsService.close({ ids: ${JSON.stringify(ids)} })`);
    await until(() => page.send("Page.handleJavaScriptDialog", { accept: false }).then(() => true, () => false), "pedido de confirmação");
    deepEqual(await closing, { undo: true, message: "1 aba fechada; 1 ficou como estava." });
    deepEqual([await isOpen("solta"), (await tabsOf(browser, "presa-velha.html?fechar")).length], [0, 1]);
    await worker.eval("TabHarborTabsService.undo()");
    equal(await isOpen("solta"), 1);
    const alone = worker.eval(`TabHarborTabsService.close({ ids: [${ids[0]}] }).then(() => "fechou", (error) => error.message)`);
    await until(() => page.send("Page.handleJavaScriptDialog", { accept: false }).then(() => true, () => false), "novo pedido");
    match(await alone, /pediu confirmação/);
    // Quem demora e escolhe sair também pode desfazer, sem levar junto o lote fechado antes.
    await worker.eval(`TabHarborTabsService.close({ ids: [${(await tabOf(browser, "/solta.html")).id}] }).then(() => true)`);
    const last = worker.eval(`TabHarborTabsService.close({ ids: [${ids[0]}] }).then(() => "fechou", (error) => error.message)`);
    match(await last, /pediu confirmação/);
    await page.send("Page.handleJavaScriptDialog", { accept: true });
    const closed = () => worker.eval("chrome.storage.session.get('tabHarborLastClosed').then((data) => (data.tabHarborLastClosed || []).map((tab) => tab.url.split('/').pop()))");
    await until(async () => (await closed()).join() === "presa-velha.html?fechar", "no desfazer");
    await worker.eval("TabHarborTabsService.undo()");
    await until(async () => (await tabsOf(browser, "presa-velha.html?fechar")).length === 1, "de volta");
    await make("solta");
    await worker.eval(`chrome.tabs.remove(${(await tabOf(browser, "presa-velha.html?fechar")).id}).then(() => true)`);
    await activate(browser, (await tabOf(browser, "/frente.html")).id);
  });

  await test("a aba que sai tarde não entra no lote que outro pedido fechou no meio", async () => {
    const page = await browser.open(`${SITE}/presa-velha.html?tarde`);
    await page.click("button");
    await page.send("Page.enable");
    await browser.open(`${SITE}/solta.html?tarde`, { background: true });
    await browser.open(`${SITE}/frente.html?meio`, { background: true });
    const ids = [(await tabOf(browser, "presa-velha.html?tarde")).id, (await tabOf(browser, "solta.html?tarde")).id];
    deepEqual(await worker.eval(`TabHarborTabsService.close({ ids: ${JSON.stringify(ids)} })`), { undo: true, message: "1 aba fechada; 1 ficou como estava." });
    await worker.eval(`TabHarborTabsService.close({ ids: [${(await tabOf(browser, "frente.html?meio")).id}] }).then(() => true)`);
    const closed = () => worker.eval("chrome.storage.session.get('tabHarborLastClosed').then((data) => (data.tabHarborLastClosed || []).map((tab) => tab.url.split('/').pop()))");
    deepEqual(await closed(), ["frente.html?meio"]);
    await page.send("Page.handleJavaScriptDialog", { accept: true });
    await until(async () => (await closed()).includes("presa-velha.html?tarde"), "a que saiu tarde no desfazer");
    deepEqual(await closed(), ["presa-velha.html?tarde"]);
    await worker.eval("TabHarborTabsService.undo()");
    await until(async () => (await tabsOf(browser, "presa-velha.html?tarde")).length === 1, "de volta");
    await worker.eval(`chrome.tabs.remove(${(await tabOf(browser, "presa-velha.html?tarde")).id}).then(() => true)`);
    // Sem outro pedido no meio, a que sai tarde entra na lista do seu próprio pedido.
    const late = await browser.open(`${SITE}/presa-velha.html?junto`);
    await late.click("button");
    await late.send("Page.enable");
    await browser.open(`${SITE}/solta.html?junto`, { background: true });
    const pair = [(await tabOf(browser, "presa-velha.html?junto")).id, (await tabOf(browser, "solta.html?junto")).id];
    deepEqual(await worker.eval(`TabHarborTabsService.close({ ids: ${JSON.stringify(pair)} })`), { undo: true, message: "1 aba fechada; 1 ficou como estava." });
    await late.send("Page.handleJavaScriptDialog", { accept: true });
    await until(async () => (await closed()).length === 2, "as duas no desfazer");
    deepEqual((await closed()).sort(), ["presa-velha.html?junto", "solta.html?junto"]);
    await worker.eval("TabHarborTabsService.undo()");
    await until(async () => (await tabsOf(browser, "?junto")).length === 2, "as duas de volta");
    await worker.eval(`chrome.tabs.remove(${JSON.stringify((await tabsOf(browser, "?junto")).map((tab) => tab.id))}).then(() => true)`);
    await activate(browser, (await tabOf(browser, "/frente.html")).id);
  });

  await test("duas do mesmo grupo reabertas uma a uma voltam para um grupo só", async () => {
    await make("solta-2");
    const groups = () => worker.eval("chrome.tabGroups.query({ title: 'Dupla' }).then((all) => Promise.all(all.map((group) => chrome.tabs.query({ groupId: group.id })))).then((all) => all.map((tabs) => tabs.length))");
    // O navegador ora devolve a aba já no grupo dela, ora solta.
    const loose = "async (id) => { const back = await real.call(chrome.sessions, id); await chrome.tabs.ungroup(back.tab.id); return back; }";
    for (const stub of ["(id) => real.call(chrome.sessions, id)", loose]) {
      const ids = [await tabOf(browser, "/solta.html"), await tabOf(browser, "/solta-2.html")].map((tab) => tab.id);
      await worker.eval(`TabHarborTabsService.group({ ids: ${JSON.stringify(ids)}, title: "Dupla" }).then(() => true)`);
      deepEqual(await groups(), [2]);
      await worker.eval(`TabHarborTabsService.close({ ids: ${JSON.stringify(ids)} }).then(() => true)`);
      for (const name of ["solta.html", "solta-2.html"]) {
        await withStub(browser, "sessions.restore", stub, `chrome.sessions.getRecentlyClosed().then((all) => TabHarborTabsService.restore({ sessionId: all.find((item) => item.tab?.url.endsWith("/${name}")).tab.sessionId })).then(() => true)`);
      }
      await until(async () => (await groups()).join() === "2", "um grupo com as duas");
    }
  });

  await test("a que o navegador recusa fechar, ou a que a pessoa retomou, continua contando para a próxima guarda", async () => {
    await make("recusada-velha");
    const { id } = await tabOf(browser, "/recusada-velha.html");
    const counts = () => archive("list").then(({ waiting }) => waiting);
    const before = await counts();
    equal(await withStub(browser, "tabs.remove", `(tabId) => (tabId === ${id} ? Promise.reject(new Error("recusado")) : real.call(chrome.tabs, tabId))`, "TabHarborArchiveService.sweep().then(({ count }) => count)"), before - 1);
    deepEqual([await isOpen("recusada-velha"), await counts()], [1, 1]);
    // A consulta depois de gravar já a encontra em uso: a pessoa voltou a ela. Só a escolha das esquecidas, que pede
    // windowType, a vê parada. Contar "a primeira consulta" falhava quando a do número no ícone chegava antes.
    equal(await withStub(browser, "tabs.query", `async (filter) => { const tabs = await real(filter); return filter.windowType ? tabs : tabs.map((tab) => (tab.id === ${id} ? { ...tab, active: true } : tab)); }`, "TabHarborArchiveService.sweep().then(({ count }) => count)"), 0);
    deepEqual([await isOpen("recusada-velha"), await counts(), (await stored()).includes("Página recusada-velha")], [1, 1, false]);
    await worker.eval(`chrome.tabs.remove(${id}).then(() => true)`);
  });

  await test("o que esta versão não sabe ler continua guardado, e esvaziar duas vezes não é erro", async () => {
    const saved = (await archive("list")).entries;
    await worker.eval("chrome.storage.local.set({ tabHarborArchive: { version: 9, entries: { formato: 'novo' } } }).then(() => true)");
    await archive("add", { entries: [{ id: "lida", url: "https://x.test/", title: "Lida", at: 5 }] });
    deepEqual(await worker.eval("chrome.storage.local.get('tabHarborArchive').then((data) => data.tabHarborArchive.entries.map((entry) => entry.id || entry.formato))"), ["lida", "novo"]);
    await archive("empty");
    deepEqual((await archive("empty")).removed, []);
    await worker.eval(`chrome.storage.local.set({ tabHarborArchive: { version: 1, entries: ${JSON.stringify(saved)} } }).then(() => true)`);
  });

  await test("clicar reabre e tira do arquivo; abrir em segundo plano não troca de aba", async () => {
    await go("archive");
    await ui.until("document.querySelectorAll('#archive-list [data-row]').length === 4", "quatro guardadas");
    const pressRow = (title, keys) => ui.eval((label) => { const row = [...document.querySelectorAll("#archive-list .row")].find((item) => item.querySelector(".row-title").textContent === label); row.querySelector(".row-main").focus(); }, title).then(() => ui.key(...keys));
    await pressRow("Página velha-1", ["Enter", MOD]);
    await until(() => isOpen("velha-1"), "aba de volta");
    equal((await tabOf(browser, "/velha-1.html")).active, false);
    await until(async () => (await rows()).length === 3, "saiu da lista");
    await settle(ui);
    await pressRow("Página velha-2", ["Enter", { text: "\r" }]);
    await until(async () => (await tabOf(browser, "/velha-2.html"))?.active, "aba reaberta à vista");
    deepEqual((await stored()).sort(), ["Página velha-3", "Página velha-4"]);
  });

  await test("tirar do arquivo e esvaziar têm Desfazer, e a busca acha o que está guardado", async () => {
    await go("archive");
    await ui.eval(() => document.querySelector("#archive-list .row-main").focus());
    await ui.key("Delete");
    await until(async () => (await rows()).length === 1, "uma a menos");
    await ui.click(".toast-action");
    await until(async () => (await rows()).length === 2, "de volta");
    await settle(ui);
    await ui.click("#archive-list .group-title [aria-haspopup=menu]");
    await ui.press("Esvaziar o arquivo", ".menu:popover-open");
    await ui.until("document.querySelector('#archive-list .empty')", "arquivo vazio");
    await ui.click(".toast-action");
    await until(async () => (await rows()).length === 2, "tudo de volta");
    await go("all");
    await clear(ui, "#search", "velha-3");
    await ui.until("document.querySelector('.main [data-row^=\"arquivo-\"] .row-title')?.textContent === 'Página velha-3'", "achado na busca");
    await clear(ui, "#search", "");
  });

  await test("arquivo cheio avisa, não descarta nada e não fecha abas; com uma vaga, entra a mais antiga", async () => {
    await make("cheia-velha", "cheia-2-velha");
    await put(2000);
    await go("archive");
    await ui.until("/2.000 páginas e parou de guardar/.test(document.querySelector('#archive-list .notice')?.textContent)", "aviso de cheio");
    match(await worker.eval("TabHarborArchiveService.sweep().then(() => 'guardou', (error) => error.message)"), /2\.000/);
    deepEqual([(await stored()).length, await isOpen("cheia-velha")], [2000, 1]);
    equal((await rows()).length, 200, "a lista desenhou milhares de linhas");
    await put(1999);
    const { count, message } = await archive("sweep");
    deepEqual([count, (await stored()).length], [1, 2000]);
    match(message, /2 não couberam, porque o arquivo está cheio/);
    await put(0);
  });

  await test("se a escolha não é gravada, a chave volta ao que vale", async () => {
    await go("archive");
    const on = () => ui.eval("document.querySelector('#archive-toggle').checked");
    const before = await on();
    await ui.eval("{ window.realSend = chrome.runtime.sendMessage; chrome.runtime.sendMessage = (message, done) => (message.type === 'settings.update' ? done({ ok: false, error: 'QUOTA_BYTES quota exceeded' }) : window.realSend.call(chrome.runtime, message, done)); }");
    try {
      await ui.click("#archive-toggle");
      await toast(ui, "Não há espaço para gravar");
      equal(await on(), before);
    } finally { await answerForReal(ui); }
    equal((await settingsOf(browser)).archive.enabled, before);
  });
  await test("as configurações mudam o prazo e desligam o arquivo", async () => {
    const options = await browser.openExtension("options.html#arquivo", { background: true });
    await ready(options);
    deepEqual(await options.eval("[...document.querySelectorAll('#archive-days option')].map((item) => item.textContent)"), ["3 dias", "7 dias", "14 dias", "30 dias"]);
    equal(await options.eval("document.querySelector('#archive-days').value"), "7");
    await options.eval(() => { const field = document.querySelector("#archive-days"); field.value = "14"; field.dispatchEvent(new Event("change", { bubbles: true })); });
    await until(async () => (await settingsOf(browser)).archive.days === 14, "prazo salvo");
    await options.click("[data-path='archive.enabled']");
    await until(async () => await alarm() === null, "alarme desligado");
    equal((await settingsOf(browser)).archive.enabled, false);
    await options.close();
  });

  // ---------- barra de endereço ----------
  // O navegador sem janela não digita na barra: os testes chamam as mesmas funções que ela chama.
  const ask = (text) => worker.eval(`(async () => {
    const real = chrome.omnibox.setDefaultSuggestion;
    let top = "", list = null;
    chrome.omnibox.setDefaultSuggestion = (value) => { top = value.description; return real.call(chrome.omnibox, value); };
    try { TabHarborOmnibox.begin(); await suggestFor(${JSON.stringify(text)}, (items) => { list = items; }); } finally { chrome.omnibox.setDefaultSuggestion = real; }
    return { top, list };
  })()`);
  const plain = (text) => text.replace(/<[^>]+>/g, "").replace(/ +/g, " ");
  const enter = (text, disposition = "currentTab") => worker.eval(`runFromAddress(${JSON.stringify(text)}, "${disposition}").then(() => true)`);
  const sign = () => worker.eval("chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => chrome.action.getBadgeText({ tabId: tab.id }))");
  const unsign = () => worker.eval("chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => chrome.action.setBadgeText({ tabId: tab.id, text: '' })).then(() => true)");
  const active = () => worker.eval("chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => tab.url.split('/').pop())");
  const content = async (text, part) => { const { list } = await ask(text); const found = list.find((item) => plain(item.description).startsWith(part)); ok(found, `${part} não está em ${JSON.stringify(list)}`); return found.content; };

  await test("th acha aba, espaço, sessão e arquivo com a mesma palavra, e ações com >", async () => {
    await activate(browser, (await tabOf(browser, "/frente.html")).id);
    const windowId = (await tabOf(browser, "/frente.html")).windowId;
    await worker.eval(`TabHarborSessionsService.save({ name: "Sessão velha", windowId: ${windowId} }).then(() => chrome.storage.local.set({ tabHarborArchive: { version: 1, entries: [{ id: "g1", url: "${SITE}/guardada-velha.html", title: "Página guardada-velha", at: 5 }] } })).then(() => true)`);
    await worker.eval(`chrome.windows.create({ url: "${blank("dentro")}", focused: false }).then(async (made) => { await TabHarborSpacesService.create({ name: "Casa velha", windowId: made.id }); await chrome.windows.update(${windowId}, { focused: true }); return true; })`);
    const { top, list } = await ask("velha");
    match(plain(top), /^Aba Página /);
    deepEqual(["Espaço Casa velha 1 aba", "Sessão Sessão velha", "Arquivo Página guardada-velha 127.0.0.1"].map((start) => list.some((item) => plain(item.description).startsWith(start))), [true, true, true], JSON.stringify(list));
    const actions = await ask("> tema");
    deepEqual([actions.top, ...actions.list.map((item) => item.description)].map(plain), ["Ação Tema claro", "Ação Tema escuro"]);
  });

  await test("Enter no texto digitado vai para a primeira aba, e a nova guia usada para digitar some", async () => {
    await worker.eval("chrome.tabs.create({ url: 'about:blank' }).then(() => true)");
    await until(async () => await active() === "about:blank", "nova guia à vista");
    const blanks = await worker.eval("chrome.tabs.query({ url: 'about:blank' }).then((tabs) => tabs.length)");
    await enter("nova");
    equal(await active(), "nova.html");
    equal(await worker.eval("chrome.tabs.query({ url: 'about:blank' }).then((tabs) => tabs.length)"), blanks - 1);
    await enter("frente");
    deepEqual([await active(), await isOpen("nova")], ["frente.html", 1]);
  });

  await test("escolher uma sugestão abre exatamente ela: arquivo em segundo plano, sessão e ação", async () => {
    await worker.eval("chrome.tabs.create({ url: 'about:blank' }).then(() => true)");
    await until(async () => await active() === "about:blank", "nova guia à vista");
    await enter(await content("velha", "Arquivo "), "newBackgroundTab");
    deepEqual([await isOpen("guardada-velha"), await active(), await stored()], [1, "about:blank", []], "em segundo plano, a guia à vista fica");
    await activate(browser, (await tabOf(browser, "/frente.html")).id);
    const windows = await worker.eval("chrome.windows.getAll().then((all) => all.length)");
    await enter(await content("velha", "Sessão "));
    equal(await worker.eval("chrome.windows.getAll().then((all) => all.length)"), windows + 1);
    await enter("> tema escuro");
    equal((await settingsOf(browser)).general.theme, "dark");
    equal(await sign(), "✓");
  });

  await test("nova guia sozinha na janela: fica ao ir para outra aba, e sai quando o arquivo abre ao lado dela", async () => {
    const main = (await tabOf(browser, "/frente.html")).windowId;
    await worker.eval(`chrome.storage.local.set({ tabHarborArchive: { version: 1, entries: [{ id: "g2", url: "${SITE}/guardada-velha.html", title: "Página guardada-sozinha", at: 6 }] } }).then(() => true)`);
    const lone = await worker.eval("chrome.windows.create({ url: 'about:blank', focused: true }).then(({ id }) => id)");
    try {
      await until(async () => await active() === "about:blank", "nova guia à vista");
      const names = () => worker.eval(`chrome.tabs.query({ windowId: ${lone} }).then((tabs) => tabs.map((tab) => (tab.pendingUrl || tab.url).split("/").pop()), () => [])`);
      // Fechar a última aba fecharia a janela inteira. (Sem janela de verdade, o navegador do teste não troca a que está em foco.)
      await enter("frente");
      await sleep(300);
      deepEqual(await names(), ["about:blank"], "a janela que só tinha a nova guia fechou");
      match(plain((await ask("guardada-sozinha")).top), /^Arquivo Página guardada-sozinha/);
      await enter("guardada-sozinha");
      await until(async () => (await names()).length === 1, "uma aba só na janela");
      deepEqual(await names(), ["guardada-velha.html"]);
    } finally { await worker.eval(`chrome.windows.remove(${lone}).catch(() => {}).then(() => chrome.windows.update(${main}, { focused: true })).then(() => true)`); }
  });

  await test("o que não existe mais ou não é achado avisa no ícone e não faz nada", async () => {
    const count = () => worker.eval("chrome.tabs.query({}).then((tabs) => tabs.length)");
    const before = await count();
    // O sinal fica um tempo no ícone: sem apagar, a segunda conferência leria o da primeira.
    for (const text of ["zzqx", "Página velha #a987654321"]) { await unsign(); await enter(text); equal(await sign(), "!", text); }
    equal(await count(), before);
    match((await ask("zzqx")).top, /Nada encontrado para “zzqx”/);
    const [whole, cut] = [(await ask("zzqx")).top.replace("zzqx", ""), (await ask("z".repeat(150))).top.replace("z".repeat(100), "")];
    equal(cut, whole, "a frase foi cortada junto com o texto procurado");
    // Uma leitura que falhou não vale para a letra seguinte.
    await withStub(browser, "windows.getLastFocused", "() => Promise.reject(new Error('fora do ar'))", "(async () => { TabHarborOmnibox.begin(); await suggestFor('nova', () => {}); })()");
    match(await worker.eval("new Promise((resolve) => { const real = chrome.omnibox.setDefaultSuggestion; chrome.omnibox.setDefaultSuggestion = ({ description }) => { chrome.omnibox.setDefaultSuggestion = real; resolve(description); return Promise.resolve(); }; suggestFor('nova', () => {}); })"), /Página nova/);
    // Aba já aberta vem para a frente mesmo pedida em segundo plano: a troca é a resposta, sem sinal no ícone.
    await unsign();
    await enter("nova", "newBackgroundTab");
    deepEqual([await active(), await sign()], ["nova.html", ""]);
    await activate(browser, (await tabOf(browser, "/frente.html")).id);
    await enter("");
    equal(await count(), before);
  });

  await test("título com sinais de marcação é aceito pela barra", async () => {
    await make("estranha");
    const { top, list } = await ask("estranha");
    match(top, /&#60;b&#62;/);
    ok(Array.isArray(list));
  });

  await test("nenhum erro no arquivo nem na barra de endereço", () => deepEqual([ui.errors, front.errors, worker.errors], [[], [], []]));
}

// ---------- execução ----------
async function suite(name, label, body, { change = (manifest) => manifest, language = "pt_BR", args } = {}) {
  const directory = mkdtempSync(join(os.tmpdir(), "tab-harbor-ext-"));
  const lines = [];
  const started = Date.now();
  const test = async (title, action) => {
    const from = Date.now();
    try { await action(); lines.push({ title, ms: Date.now() - from }); } catch (error) { lines.push({ title, ms: Date.now() - from, error }); }
  };
  let browser;
  try {
    stage(directory, language);
    const path = join(directory, "manifest.json");
    writeFileSync(path, JSON.stringify(change(JSON.parse(readFileSync(path, "utf8")))));
    browser = await Browser.launch(name, directory, args);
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
const SUITES = {
  basic: (name) => suite(name, "instalação comum", basic),
  lean: (name) => suite(name, "sem trabalho à toa", lean),
  order: (name) => suite(name, "ordem das abas", order),
  saved: (name) => suite(name, "sessões e configurações", saved, { args: [`--host-resolver-rules=MAP ${LISTED} 127.0.0.1`] }),
  groups: (name) => suite(name, "grupos e seleção", groups),
  spaces: (name) => suite(name, "espaços, primeira metade (a outra é swaps)", (...given) => spaces(...given, 0)),
  swaps: (name) => suite(name, "espaços, segunda metade (a outra é spaces)", (...given) => spaces(...given, 1)),
  rooms: (name) => suite(name, "tela dos espaços", rooms),
  kept: (name) => suite(name, "arquivo e barra de endereço", kept),
  video: (name) => suite(name, "vídeo com acesso", video, { change: withAccess }),
  live: (name) => suite(name, "ao vivo e vídeo escondido", live, { change: withAccess }),
  english: (name) => suite(name, "em inglês", english, { change: (manifest) => ({ ...withAccess(manifest), omnibox: { keyword: "hb" } }), language: "en" }),
};
// Uma suíte que estivesse só em uma das duas listas deixaria de rodar sem ninguém notar.
const astray = [...new Set([...NAMED, ...Object.keys(SUITES)])].filter((key) => !NAMED.includes(key) || !SUITES[key]);
if (astray.length) throw new Error(`As suítes de NAMED e de SUITES não batem: ${astray.join(", ")}.`);
// As partes mais longas entram primeiro (a ordem é a de CHOSEN), e nunca há mais navegadores abertos do que a
// máquina aguenta: com todos de uma vez, cada um anda mais devagar e o total piora.
const queue = CHOSEN.flatMap((key) => BROWSERS.map((name) => () => SUITES[key](name)));
const runs = [];
const cores = os.availableParallelism();
// O que os outros programas já usam conta: com a máquina ocupada, menos navegadores de cada vez (no Windows a carga é sempre 0).
const lanes = Math.max(2, Math.floor(cores / 2), Math.min(Math.floor(cores * 0.75), Math.floor(cores - os.loadavg()[0])));
await Promise.all(Array.from({ length: lanes }, async () => { while (queue.length) runs.push(await queue.shift()()); }));
server.close();
const failures = runs.reduce((sum, count) => sum + count, 0);
console.log(failures ? `\n${failures} teste(s) falharam` : "\nTudo passou");
process.exitCode = failures ? 1 : 0;
