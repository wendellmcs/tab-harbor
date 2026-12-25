// Mede o desempenho no Chrome de verdade, com perfil temporário e páginas locais.
// Uso: node tests/bench.mjs           todos os eixos, em tabela
//      node tests/bench.mjs <eixo>    só o número (o último da saída), para comparar versões
// O resultado fica guardado por conteúdo do pacote, dos testes e pela versão do Chrome: o mesmo código não é medido
// duas vezes. --novo mede de novo o que foi pedido.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { packageFiles, stage } from "../tools/package.mjs";
import { Browser, findBrowser, section, serve, silence } from "./support/browser.mjs";

const ROOT = join(import.meta.dirname, "..");
const TABS = 300;
const ELEMENTS = 10000;
const ROUNDS = 3;
const AXES = {
  linhas: "linhas recriadas quando 1 de 300 abas muda",
  atualizar: "ms até a tela mostrar essa mudança",
  abrir: "ms até a lista aparecer, com 300 abas (a mais lenta entre Tudo e Abas)",
  elementos: "elementos que as buscas da extensão recebem por segundo, painel de vídeo aberto",
  script: "ms de script por segundo na página do vídeo",
  regras: "chamadas às regras de bloqueio ao mudar só o tema",
  dominios: "domínios na lista de bloqueio",
  pacote: "KB somados dos arquivos do pacote",
  permissoes: "permissões pedidas na instalação",
  suite: "segundos da suíte completa",
  testes: "testes que passam",
};
const args = process.argv.slice(2);
const fresh = args.includes("--novo");
const [axis, ...rest] = args.filter((item) => item !== "--novo");
if (rest.length) throw new Error(`Um eixo por vez: não entendi ${rest.join(" ")}.`);
if (axis && !Object.hasOwn(AXES, axis)) throw new Error(`Eixo desconhecido: ${axis}. Use ${Object.keys(AXES).join(", ")}.`);

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const round = (value) => Math.round(value * 10) / 10;

// ---------- navegador ----------
async function measureTabs(browser, site) {
  // A primeira aba continua viva para mudar de título; as outras ficam suspensas e não pesam na máquina.
  const live = await browser.open(`${site}/viva.html`, { background: true });
  await browser.worker.eval(`(async () => {
    for (let start = 1; start < ${TABS}; start += 20) {
      const made = await Promise.all(Array.from({ length: Math.min(20, ${TABS} - start) }, (_, index) => chrome.tabs.create({ url: "${site}/p.html?s=" + ((start + index) % 40) + "&n=" + (start + index), active: false })));
      const now = () => Promise.all(made.map((tab) => chrome.tabs.get(tab.id)));
      const limit = Date.now() + 15000;
      for (let loading; (loading = (await now()).filter((tab) => tab.status === "loading")).length;) {
        if (Date.now() > limit) throw new Error("abas que não carregam: " + loading.map((tab) => tab.pendingUrl || tab.url).join(" "));
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
      await Promise.all(made.map((tab) => chrome.tabs.discard(tab.id)));
    }
    const awake = (await chrome.tabs.query({ url: "${site}/p.html*", discarded: false })).length;
    if (awake) throw new Error(awake + " abas não foram suspensas e pesariam na medida");
  })()`);
  const page = await browser.openExtension("sidepanel.html", { background: true });
  await page.viewport(440, 640);
  await page.until("document.body.dataset.ready === 'true'", "tela pronta");
  await page.eval("localStorage.setItem('tabHarborWelcome', '1')");

  // Tempo de abertura: do início da navegação até a primeira linha existir.
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `
    new MutationObserver((_, observer) => {
      if (!document.querySelector("#home-list [data-tab], #tab-list [data-tab]")) return;
      observer.disconnect();
      globalThis.__firstRow = performance.now();
    }).observe(document, { childList: true, subtree: true });` });
  // O painel reabre na última lista usada: mede as duas que mostram abas.
  const opening = {};
  for (const place of ["all", "tabs"]) {
    await section(page, place);
    opening[place] = [];
    for (let turn = 0; turn < 5; turn += 1) {
      await page.eval("globalThis.__old = true");
      await page.send("Page.reload");
      await page.until("!globalThis.__old && document.body?.dataset.ready === 'true' && globalThis.__firstRow > 0", "recarregar");
      if (await page.eval("document.body.dataset.place") !== place) throw new Error(`o painel não reabriu em ${place}`);
      opening[place].push(await page.eval("globalThis.__firstRow"));
    }
  }

  await page.eval(`(() => {
    const list = document.querySelector("#tab-list");
    globalThis.__rows = 0;
    new MutationObserver((changes) => {
      for (const node of changes.flatMap((change) => [...change.addedNodes])) {
        if (node.nodeType !== 1) continue;
        globalThis.__rows += Number(node.matches("[data-tab]")) + node.querySelectorAll("[data-tab]").length;
      }
      if (globalThis.__want && list.textContent.includes(globalThis.__want)) { globalThis.__shown = performance.now(); globalThis.__want = null; }
    }).observe(list, { childList: true, subtree: true, characterData: true });
    chrome.tabs.onUpdated.addListener((id, change) => { if (change.title?.startsWith("Título novo")) globalThis.__heard = performance.now(); });
  })()`);
  const rows = [];
  const updating = [];
  for (let turn = 0; turn < 7; turn += 1) {
    await sleep(300);
    const title = `Título novo ${turn}`;
    await page.eval((text) => { globalThis.__rows = 0; globalThis.__shown = 0; globalThis.__heard = 0; globalThis.__want = text; }, title);
    await live.eval((text) => { document.title = text; }, title);
    await page.until("globalThis.__shown > 0 && globalThis.__heard > 0", "título novo na lista");
    await sleep(200);
    rows.push(await page.eval("globalThis.__rows"));
    updating.push(await page.eval("globalThis.__shown - globalThis.__heard"));
  }
  if (page.errors.length) throw new Error(page.errors.join("\n"));
  return { linhas: median(rows), atualizar: median(updating), abrir: Math.max(...Object.values(opening).map(median)) };
}

async function measureVideo(browser, site) {
  const page = await browser.open(`${site}/pesada.html`);
  const panel = await browser.openExtension("sidepanel.html", { background: true });
  await panel.viewport(440, 640);
  await panel.until("document.body.dataset.ready === 'true'", "tela pronta");
  await section(panel, "video");
  await panel.until("document.querySelector('#rate-value')", "controles de vídeo", 20000);
  await panel.click("[data-rate='1.5']");
  await page.until("document.querySelector('video').playbackRate === 1.5", "velocidade aplicada");
  await page.send("Performance.enable");
  const cpu = async () => (await page.send("Performance.getMetrics")).metrics.find((item) => item.name === "ScriptDuration").value * 1000;
  // A página muda dez vezes por segundo, como um site com comentários ou anúncios.
  await page.eval("globalThis.__beat = setInterval(() => { const mark = document.createElement('i'); document.body.append(mark); setTimeout(() => mark.remove(), 50); }, 100)");
  const seconds = 5;
  // Primeiro o tempo de script, sem nada nosso por cima; só depois os contadores entram.
  const startCpu = await cpu();
  await sleep(seconds * 1000);
  const script = (await cpu() - startCpu) / seconds;
  // Conta, no mundo isolado da extensão, tudo que sai de uma busca por elementos.
  await browser.worker.eval(`(async () => {
    const [tab] = await chrome.tabs.query({ url: "${site}/pesada.html" });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => {
      globalThis.__walked = 0;
      // Contam as buscas por seletor, id, nome e classe, e cada passo de TreeWalker e NodeIterator: a que devolve um
      // elemento vale 1, a que devolve uma lista vale o tamanho dela, a que não acha nada vale 0.
      // Ficam de fora closest e document.evaluate, que a extensão não usa para percorrer a página.
      const SEARCHES = ["querySelector", "querySelectorAll", "getElementById", "getElementsByTagName", "getElementsByTagNameNS", "getElementsByClassName"];
      for (const type of [Document, Element, ShadowRoot, DocumentFragment]) for (const name of SEARCHES) {
        const original = type.prototype[name];
        if (!Object.hasOwn(type.prototype, name)) continue;
        type.prototype[name] = function (...given) { const found = original.apply(this, given); globalThis.__walked += found instanceof Element ? 1 : found?.length ?? 0; return found; };
      }
      const STEPS = ["nextNode", "previousNode", "firstChild", "lastChild", "nextSibling", "previousSibling", "parentNode"];
      for (const type of [TreeWalker, NodeIterator]) for (const name of STEPS) {
        const step = type.prototype[name];
        if (!step) continue;
        type.prototype[name] = function () { const found = step.call(this); globalThis.__walked += found ? 1 : 0; return found; };
      }
    } });
  })()`);
  const walked = () => browser.worker.eval(`(async () => {
    const [tab] = await chrome.tabs.query({ url: "${site}/pesada.html" });
    return (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => globalThis.__walked }))[0].result;
  })()`);
  const startWalked = await walked();
  await sleep(seconds * 1000);
  const result = { elementos: (await walked() - startWalked) / seconds, script };
  const errors = [...panel.errors, ...page.errors, ...browser.worker.errors];
  if (errors.length) throw new Error(errors.join("\n"));
  await panel.close();
  await page.close();
  return result;
}

async function measureRules(browser) {
  return browser.worker.eval(`(async () => {
    const pause = (time) => new Promise((resolve) => setTimeout(resolve, time));
    await pause(500);
    let calls = 0;
    const api = chrome.declarativeNetRequest;
    for (const name of ["getDynamicRules", "updateDynamicRules", "getEnabledRulesets", "updateEnabledRulesets"]) {
      const original = api[name].bind(api);
      api[name] = (...given) => { calls += 1; return original(...given); };
    }
    await TabHarborSettings.updateStorage({ general: { theme: "dark" } });
    await pause(800);
    return calls;
  })()`);
}

async function measureBrowser() {
  const memory = {
    "viva.html": Buffer.from('<!doctype html><meta charset="utf-8"><title>Página viva</title>'),
    "p.html": Buffer.from('<!doctype html><meta charset="utf-8"><title>Página</title><script>document.title = "Página " + new URLSearchParams(location.search).get("n")</script>'),
    "long.wav": silence(600, 3000),
    "pesada.html": Buffer.from(`<!doctype html><meta charset="utf-8"><title>Pesada</title><video src="long.wav" width="640" height="360" controls></video>${"<div><p>texto</p></div>".repeat(ELEMENTS / 2)}`),
  };
  const server = await serve(import.meta.dirname, memory);
  const directory = stage(mkdtempSync(join(os.tmpdir(), "tab-harbor-bench-")), "pt_BR");
  // Em modo headless ninguém responde ao pedido de permissão; esta cópia já nasce com o acesso.
  const manifest = JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8"));
  writeFileSync(join(directory, "manifest.json"), JSON.stringify({ ...manifest, host_permissions: manifest.optional_host_permissions, optional_host_permissions: undefined }));
  const site = `http://127.0.0.1:${server.port}`;
  const rounds = [];
  try {
    for (let turn = 0; turn < ROUNDS; turn += 1) {
      const browser = await Browser.launch("chrome", directory);
      try {
        const regras = await measureRules(browser);
        const video = await measureVideo(browser, site);
        rounds.push({ regras, ...video, ...await measureTabs(browser, site) });
      } finally { await browser.close(); }
    }
  } finally {
    server.close();
    rmSync(directory, { recursive: true, force: true });
  }
  return Object.fromEntries(Object.keys(rounds[0]).map((name) => [name, round(median(rounds.map((item) => item[name])))]));
}

// ---------- arquivos e suíte ----------
function measureFiles() {
  const manifest = JSON.parse(readFileSync(join(ROOT, "manifest.json"), "utf8"));
  const domains = new Set();
  // Aceita a lista simples ({ domains }) e o conjunto fixo de regras do navegador.
  for (const file of readdirSync(join(ROOT, "rules")).filter((item) => item.endsWith(".json"))) {
    const data = JSON.parse(readFileSync(join(ROOT, "rules", file), "utf8"));
    const found = Array.isArray(data) ? data.filter((rule) => rule.action.type === "block").flatMap((rule) => rule.condition.requestDomains || []) : data.domains || [];
    found.forEach((domain) => domains.add(domain));
  }
  const bytes = packageFiles().reduce((sum, file) => sum + readFileSync(join(ROOT, file)).length, 0);
  return { dominios: domains.size, pacote: round(bytes / 1024), permissoes: manifest.permissions.length + (manifest.host_permissions || []).length };
}
function measureSuite() {
  const start = performance.now();
  const files = ["tests/specs-node.mjs", "tests/e2e-cdp.mjs"];
  const runs = files.map((file) => spawnSync(process.execPath, [file], { cwd: ROOT, encoding: "utf8", timeout: 15 * 60000, maxBuffer: 64 * 1024 * 1024 }));
  const seconds = (performance.now() - start) / 1000;
  const failed = runs.findIndex((run) => run.status !== 0);
  if (failed >= 0) throw new Error(`A suíte falhou em ${files[failed]}:\n${[runs[failed].error?.message, `${runs[failed].stdout}\n${runs[failed].stderr}`.slice(-3000)].filter(Boolean).join("\n")}`);
  const counts = runs.map((run) => [...run.stdout.matchAll(/(\d+)(?: passaram|\/\d+ em )/g)].map(([, count]) => Number(count)));
  if (counts.some((found) => !found.length)) throw new Error("Não achei quantos testes passaram: o texto do resumo mudou?");
  const passed = counts.flat().reduce((sum, count) => sum + count, 0);
  return { suite: round(seconds), testes: passed };
}

// ---------- resultado guardado ----------
const digest = createHash("sha256");
const testFiles = readdirSync(join(ROOT, "tests"), { recursive: true }).filter((file) => /\.(mjs|js|html)$/.test(file)).sort();
for (const file of [...packageFiles(), ...testFiles.map((item) => join("tests", item)), join("tools", "package.mjs")]) digest.update(file).update(readFileSync(join(ROOT, file)));
// Sem Chrome ainda dá para medir os arquivos; os eixos do navegador dizem que ele falta quando forem pedidos.
let chrome = "sem navegador";
try { chrome = statSync(findBrowser("chrome")).mtimeMs; } catch { /* medido só o que não precisa dele */ }
digest.update(`${process.version} ${chrome}`);
const store = join(os.tmpdir(), `tab-harbor-bench-${digest.digest("hex").slice(0, 16)}.json`);
// Sem arquivo, ou com um cortado no meio da gravação, é só medir de novo.
let saved = {};
try { saved = JSON.parse(readFileSync(store, "utf8")); } catch { /* nada guardado */ }
const SOURCES = [
  [["dominios", "pacote", "permissoes"], measureFiles],
  [["linhas", "atualizar", "abrir", "elementos", "script", "regras"], measureBrowser],
  [["suite", "testes"], measureSuite],
];
for (const [names, measure] of SOURCES) {
  if (names.some((name) => axis ? name === axis : true) && (fresh || names.some((name) => saved[name] === undefined))) {
    Object.assign(saved, await measure());
    writeFileSync(`${store}.novo`, JSON.stringify(saved));
    renameSync(`${store}.novo`, store);
  }
}
if (axis) console.log(saved[axis]);
else for (const [name, label] of Object.entries(AXES)) console.log(`${String(saved[name]).padStart(9)}  ${name.padEnd(11)} ${label}`);
