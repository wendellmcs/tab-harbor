// Tab Harbor — driver de teste end-to-end via Chrome DevTools Protocol.
// Uso: node tests/e2e-cdp.mjs [ext-dir] [page-url]
// Sem dependências externas: usa o WebSocket global do Node >= 22.
import http from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = resolve(SCRIPT_DIR, "..");
const EXT_DIR = resolve(process.argv[2] || PROJECT_DIR);
// Página de teste é servida por HTTP local: scripts registrados casam http/https, não file://.
// Portas são escolhidas em tempo de execução: outra ferramenta da máquina pode ocupar as padrões.
let PAGE_PORT = 9232;
let PAGE_URL = process.argv[3] || "";

if (!existsSync(join(EXT_DIR, "manifest.json"))) {
  console.error(`Diretório da extensão inválido (manifest.json ausente): ${EXT_DIR}`);
  process.exit(2);
}

const results = [];
function record(name, pass, detail = "") {
  results.push({ name, pass, detail });
  const mark = pass ? "OK  " : "FALHOU";
  console.log(`${mark} — ${name}${detail ? ` | ${detail}` : ""}`);
}

function getTargets(port) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: "/json/list" }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    }).on("error", reject);
  });
}

function jsonRpc(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 1;
  const pending = new Map();
  const handlers = new Map();
  const opened = new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  ws.onmessage = (event) => {
    const msg = JSON.parse(typeof event.data === "string" ? event.data : event.data.toString());
    if (msg.id != null && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
      else resolve(msg.result);
    } else if (msg.method && handlers.has(msg.method)) {
      handlers.get(msg.method)(msg.params);
    }
  };
  async function send(method, params = {}) {
    await opened;
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }
  function on(method, handler) { handlers.set(method, handler); }
  function close() { try { ws.close(); } catch {} }
  return { send, on, close };
}

function runtimeEval(client, expression, options = {}) {
  return client.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
    timeout: options.timeout ?? 15000,
  }).then((r) => {
    if (r.exceptionDetails) {
      const text = r.exceptionDetails.exception?.description || r.exceptionDetails.text || "erro desconhecido";
      throw new Error(text);
    }
    return r.result?.value;
  });
}

async function evaluateInTab(targetId, expression, options = {}) {
  const targets = await getTargets(PORT);
  const page = targets.find((t) => t.id === targetId);
  if (!page) throw new Error(`alvo ${targetId} não encontrado`);
  const client = jsonRpc(page.webSocketDebuggerUrl);
  try {
    await client.send("Runtime.enable");
    return await runtimeEval(client, expression, options);
  } finally {
    client.close();
  }
}

// Porta do CDP é escolhida em tempo de execução: outra ferramenta da máquina pode ocupar a padrão.
let PORT = 9231;
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";

let chromeProcess = null;
let chromeStderr = "";

function isPortFree(port) {
  return new Promise((resolve) => {
    const probe = http.createServer();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    probe.listen(port, "127.0.0.1");
  });
}

async function pickFreePort(preferred, taken = []) {
  // `taken` evita que a mesma porta seja escolhida duas vezes na mesma execução
  // (as sondas liberam a porta imediatamente, então bind sozinho não resolve).
  for (let port = preferred; port < preferred + 20; port++) {
    if (taken.includes(port)) continue;
    if (await isPortFree(port)) return port;
  }
  throw new Error(`nenhuma porta livre em ${preferred}..${preferred + 19}`);
}

async function killStaleTestChromes() {
  // Encerra apenas o Chrome de execuções anteriores desta suíte (perfil marcado).
  // Nunca mata processos alheios que porventura ocupem a porta — isso seria destrutivo.
  const { execSync } = await import("node:child_process");
  const marker = "tab-harbor-e2e-profile";
  try {
    execSync(
      `powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name='chrome.exe'\\" | Where-Object { $_.CommandLine -like '*${marker}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"`,
      { stdio: "ignore" }
    );
  } catch { /* melhor esforço */ }
  await sleep(500);
}

async function launchChrome(extDir, profileDir) {
  const { spawn } = await import("node:child_process");
  await killStaleTestChromes();
  profileDir = profileDir || process.env.E2E_PROFILE || join(os.tmpdir(), "tab-harbor-e2e-profile");
  chromeProcess = spawn(CHROME, [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profileDir}`,
    // Chrome oficial (>=137) ignora --load-extension; o driver tenta Extensions.loadUnpacked via CDP depois.
    // Em Chrome for Testing/Chromium este flag ainda funciona.
    `--load-extension=${extDir}`,
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-sync",
    "--disable-background-networking",
    "--enable-logging=stderr",
    "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  chromeProcess.stderr.on("data", (c) => { chromeStderr += String(c); });
  // Aguarda o endpoint CDP ficar pronto
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    try {
      await getTargets(PORT);
      return;
    } catch { /* ainda subindo */ }
  }
  throw new Error("Chrome não expôs o endpoint CDP na porta " + PORT);
}

function cleanup() {
  if (chromeProcess && !chromeProcess.killed) {
    try { chromeProcess.kill(); } catch {}
  }
}

function killChrome() {
  // Encerra o Chrome atual e aguarda o processo liberar o perfil (necessário antes de editar Preferences)
  return new Promise((resolve) => {
    if (!chromeProcess || chromeProcess.killed) return resolve();
    const proc = chromeProcess;
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    proc.once("exit", finish);
    try { proc.kill(); } catch { finish(); }
    setTimeout(finish, 8000).unref();
  });
}

async function makeHostPermTestExtension(srcDir) {
  // Chrome headless não mostra o prompt de chrome.permissions.request e o estado de
  // extensões vive no Secure Preferences (assinado), então semear preferências não funciona.
  // Para exercitar o caminho COM permissão, o driver gera uma cópia de teste cujo manifest
  // declara host_permissions (concedidas no install de extensão não empacotada) em vez de
  // optional_host_permissions. As verificações "sem permissão" seguem no manifest real.
  const { cp, readFile, writeFile, rm } = await import("node:fs/promises");
  const dest = join(os.tmpdir(), "tab-harbor-e2e-ext-hostperm");
  await rm(dest, { recursive: true, force: true });
  await cp(srcDir, dest, { recursive: true });
  const manifestPath = join(dest, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.host_permissions = ["http://*/*", "https://*/*"];
  delete manifest.optional_host_permissions;
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  return dest;
}

async function serveTestDir(dir) {
  const { readFile } = await import("node:fs/promises");
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".mp4": "video/mp4" };
  const server = http.createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/+/, "");
    try {
      const data = await readFile(join(dir, path));
      res.writeHead(200, { "Content-Type": types[extname(path)] ?? "application/octet-stream" });
      res.end(data);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("não encontrado");
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(PAGE_PORT, "127.0.0.1", resolve);
  });
  return server;
}

function getBrowserWsUrl(port) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: "/json/version" }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        let wsUrl = "";
        try {
          const info = JSON.parse(body);
          if (info && info.Browser && String(info.Browser).toLowerCase().includes("chrome")) wsUrl = info.webSocketDebuggerUrl || "";
          else if (info && info.webSocketDebuggerUrl) wsUrl = info.webSocketDebuggerUrl;
        } catch (e) { return reject(e); }
        if (!wsUrl) return reject(new Error(`porta ${port} não é um endpoint CDP do Chrome`));
        resolve(wsUrl);
      });
    }).on("error", reject);
  });
}

async function isTabHarborWorker(target) {
  // Garante que o service worker pertence à extensão em teste (e não a outro componente).
  if (!target.webSocketDebuggerUrl) return false;
  for (let attempt = 0; attempt < 2; attempt++) {
    const client = jsonRpc(target.webSocketDebuggerUrl);
    try {
      await client.send("Runtime.enable");
      const name = await runtimeEval(client, `fetch(chrome.runtime.getURL("manifest.json")).then((r) => r.json()).then((m) => m.name)`);
      return typeof name === "string" && name.startsWith("Tab Harbor");
    } catch {
      await sleep(400); // worker pode estar acordando
    } finally {
      client.close();
    }
  }
  return false;
}

async function findServiceWorker(extDir, retries = 40) {
  // Descobre alvos pelo websocket do browser: pega o service worker da extensão
  // mesmo quando ele ainda não (ou não mais) aparece no /json/list.
  const browser = jsonRpc(await getBrowserWsUrl(PORT));
  const seen = new Map();
  browser.on("Target.targetCreated", (p) => seen.set(p.targetInfo.targetId, p.targetInfo));
  browser.on("Target.targetInfoChanged", (p) => seen.set(p.targetInfo.targetId, p.targetInfo));
  browser.on("Target.targetDestroyed", (p) => seen.delete(p.targetId));
  await browser.send("Target.setDiscoverTargets", { discover: true });

  let wakeAttempted = false;
  let loadAttempted = false;
  let loadedExtId = null;
  for (let i = 0; i < retries; i++) {
    await sleep(500);
    try {
      const targets = await getTargets(PORT);
      // Só aceita o worker da extensão em teste — componentes do Chrome (ex.: Google
      // Network Speech) também aparecem como chrome-extension:// e não podem ser aceitos.
      // Às vezes o /json/list traz url vazia/opaca; completa com o targetInfo do websocket.
      for (const t of targets) {
        if (t.type !== "service_worker") continue;
        if (!t.url || !t.url.startsWith("chrome-extension://")) {
          const info = seen.get(t.id);
          if (info?.url?.startsWith("chrome-extension://")) t.url = info.url;
        }
        if (!t.url?.startsWith("chrome-extension://")) continue;
        if (loadedExtId && new URL(t.url).host !== loadedExtId) continue;
        if (await isTabHarborWorker(t)) { browser.close(); return t; }
      }
    } catch { /* endpoint ocupado */ }

    // Chrome oficial ignora --load-extension: carrega via CDP assim que possível.
    // Não use outros alvos chrome-extension:// como sinal — eles podem ser componentes.
    if (!loadAttempted && i >= 2) {
      loadAttempted = true;
      try {
        const res = await browser.send("Extensions.loadUnpacked", { path: extDir });
        loadedExtId = res?.id ?? null;
      } catch (e) {
        chromeStderr += `\n[driver] Extensions.loadUnpacked falhou: ${e.message}`;
      }
    }

    // Worker dormente: acorda abrindo uma página da extensão recém-carregada
    if (!wakeAttempted && loadedExtId && i >= 4) {
      wakeAttempted = true;
      try { await openPage(`chrome-extension://${loadedExtId}/options.html`); } catch { /* melhor esforço */ }
    }
  }
  browser.close();
  let targets = [];
  try { targets = await getTargets(PORT); } catch { /* endpoint indisponível */ }
  const tail = chromeStderr.split(/\r?\n/).slice(-25).join("\n");
  throw new Error(
    `service worker da extensão não apareceu no alvo CDP\nalvos=${JSON.stringify(targets.map((t) => ({ type: t.type, url: t.url })))}\ndescobertos=${JSON.stringify([...seen.values()].map((t) => ({ type: t.type, url: t.url })))}\nstderr Chrome (últimas linhas):\n${tail || "(vazio)"}`
  );
}

async function openPage(url) {
  const created = await new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: PORT, path: `/json/new?${encodeURIComponent(url)}`, method: "PUT" }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    });
    req.on("error", reject);
    req.end();
  });
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    try {
      const ready = await evaluateInTab(created.id, "document.readyState");
      if (ready === "complete") return created;
    } catch { /* página ainda navegando */ }
  }
  return created;
}

async function activateTab(tabId) {
  // /json/activate traz a aba para frente (necessário para activeTab/popup)
  await new Promise((resolve) => {
    http.get({ host: "127.0.0.1", port: PORT, path: `/json/activate/${tabId}` }, (res) => {
      res.resume(); res.on("end", resolve);
    }).on("error", resolve);
  });
}

async function findTabIdInWorker(swClient, urlPart) {
  return runtimeEval(swClient, `chrome.tabs.query({}).then((ts) => (ts.find((t) => t.url && t.url.includes(${JSON.stringify(urlPart)})) || {}).id ?? null)`);
}

// Content scripts rodam em mundo isolado: o global exposto por eles não é visível
// em Runtime.evaluate (mundo principal). A leitura correta é via scripting.executeScript.
function evalInPageWorld(swClient, tabId, kind) {
  return runtimeEval(swClient, `chrome.scripting.executeScript({
    target: { tabId: ${tabId} },
    func: (k) => {
      if (k === "state") return globalThis.__tabHarborPersistentVideoSpeed?.state?.() ?? null;
      if (k === "reset") return globalThis.__tabHarborSpeedBridge?.resetRate?.() ?? null;
      return {
        global: Boolean(globalThis.__tabHarborPersistentVideoSpeed),
        urlLib: typeof globalThis.TabHarborUrl,
        liveLib: typeof globalThis.TabHarborLiveDetect
      };
    },
    args: [${JSON.stringify(kind)}]
  }).then((r) => r?.[0]?.result ?? null)`);
}

async function main() {
  console.log("== Tab Harbor E2E ==");
  console.log(`ext dir: ${EXT_DIR}`);
  process.on("exit", cleanup);
  process.on("SIGINT", () => { cleanup(); process.exit(130); });
  // Portas livres antes de subir qualquer coisa: evita colidir com outros projetos na máquina.
  PORT = await pickFreePort(PORT);
  PAGE_PORT = await pickFreePort(PAGE_PORT, [PORT]);
  if (!PAGE_URL) PAGE_URL = `http://127.0.0.1:${PAGE_PORT}/test-page.html`;
  console.log(`page url: ${PAGE_URL}`);
  console.log(`cdp port: ${PORT} | page port: ${PAGE_PORT}`);
  await serveTestDir(join(EXT_DIR, "tests"));

  // ===== Fase A — manifest real (sem permissão de host) =====
  const { rm } = await import("node:fs/promises");
  const profileA = process.env.E2E_PROFILE || join(os.tmpdir(), "tab-harbor-e2e-profile-a");
  const profileB = join(os.tmpdir(), "tab-harbor-e2e-profile-b");
  await rm(profileA, { recursive: true, force: true });
  await launchChrome(EXT_DIR, profileA);
  let sw = await findServiceWorker(EXT_DIR);
  // Node trata chrome-extension: como esquema não especial: new URL(...).origin
  // devolve a origem opaca "null"; o id da extensão fica em .host.
  const extensionId = new URL(sw.url).host;
  record("service worker carregado", true, `${sw.url}`);

  // 1. Worker sem erros + APIs expostas
  let swClient = jsonRpc(sw.webSocketDebuggerUrl);
  await swClient.send("Runtime.enable");
  const errors = [];
  swClient.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "?"));
  swClient.on("Runtime.consoleAPICalled", (p) => {
    if (p.type === "error") errors.push((p.args || []).map((a) => a.value ?? a.description ?? "").join(" "));
  });

  // O CDP pode acordar o SW ainda em inicialização; espera chrome.* completo antes de checar.
  let apiCheck = null;
  for (let i = 0; i < 20; i++) {
    apiCheck = await runtimeEval(swClient, `({
      tabs: typeof chrome.tabs?.query,
      storage: typeof chrome.storage?.local?.get,
      scripting: typeof chrome.scripting?.executeScript,
      dnr: typeof chrome.declarativeNetRequest?.updateDynamicRules,
      sidePanel: typeof chrome.sidePanel,
      permissions: typeof chrome.permissions?.contains
    })`);
    if (apiCheck && apiCheck.storage === "function") break;
    await sleep(500);
  }
  const apiDiag = apiCheck?.storage === "function" ? JSON.stringify(apiCheck) : await runtimeEval(swClient, `JSON.stringify({ keys: Object.keys(chrome), loc: String(globalThis.location) })`);
  record("APIs chrome expostas no worker", apiCheck && Object.values(apiCheck).every((v) => v === "function" || v === "object"), apiDiag);

  // 2. Configurações padrão no storage (o worker grava os padrões na inicialização)
  let settingsKey = null;
  for (let i = 0; i < 20; i++) {
    settingsKey = await runtimeEval(swClient, `new Promise((resolve) => chrome.storage.local.get(["tabHarborSettings"], (d) => resolve(d.tabHarborSettings)))`);
    if (settingsKey && settingsKey.schemaVersion === 2) break;
    await sleep(400);
  }
  record("storage: tabHarborSettings com schemaVersion 2", Boolean(settingsKey && settingsKey.schemaVersion === 2), JSON.stringify(settingsKey?.schemaVersion));
  record("storage: persistent desligado por padrão", settingsKey?.videoSpeed?.persistent === false);
  record("storage: adblock desligado por padrão", settingsKey?.adblock?.enabled === false);

  // 3. Script persistente NÃO registrado sem permissão (padrão)
  const registeredBefore = await runtimeEval(swClient, `chrome.scripting.getRegisteredContentScripts({ ids: ["tab-harbor-persistent-video"] }).then((r) => r.length)`);
  record("script persistente ausente no padrão", registeredBefore === 0);

  // 4. DNR: com adblock desligado, nenhuma regra dinâmica
  const rulesOff = await runtimeEval(swClient, `chrome.declarativeNetRequest.getDynamicRules().then((r) => r.length)`);
  record("DNR sem regras quando desligado", rulesOff === 0, `regras=${rulesOff}`);

  // 5. Ligar adblock → regras sincronizadas com a seed
  await runtimeEval(swClient, `new Promise((resolve, reject) => chrome.storage.local.get(["tabHarborSettings"], (d) => {
    const s = d.tabHarborSettings; s.adblock.enabled = true;
    chrome.storage.local.set({ tabHarborSettings: s }, () => resolve());
  }))`);
  await sleep(1500);
  const rulesOn = await runtimeEval(swClient, `chrome.declarativeNetRequest.getDynamicRules().then((r) => r.map(({ id, priority, action, condition }) => ({ id, priority, action: action.type, requestDomains: condition.requestDomains?.length ?? 0 })))`);
  record("DNR cria regras ao ligar", Array.isArray(rulesOn) && rulesOn.length > 0, JSON.stringify(rulesOn));
  record("DNR regra block com prioridade 1", (rulesOn || []).some((r) => r.action === "block" && r.priority === 1));

  // 6. customAllow vence bloqueio
  await runtimeEval(swClient, `new Promise((resolve) => chrome.storage.local.get(["tabHarborSettings"], (d) => {
    const s = d.tabHarborSettings;
    s.adblock.customBlock = ["anuncios-teste.example"];
    s.adblock.customAllow = ["anuncios-teste.example"];
    chrome.storage.local.set({ tabHarborSettings: s }, () => resolve());
  }))`);
  await sleep(1500);
  const allowRules = await runtimeEval(swClient, `chrome.declarativeNetRequest.getDynamicRules().then((r) => r.filter((x) => x.condition.requestDomains?.includes("anuncios-teste.example")).map((x) => x.action.type))`);
  record("customAllow gera allow e nenhum block", Array.isArray(allowRules) && allowRules.includes("allow") && !allowRules.includes("block"), JSON.stringify(allowRules));

  // 7. pausedSites gera regra allow por iniciador
  await runtimeEval(swClient, `new Promise((resolve) => chrome.storage.local.get(["tabHarborSettings"], (d) => {
    const s = d.tabHarborSettings;
    s.adblock.pausedSites = ["site-pausado.example"];
    chrome.storage.local.set({ tabHarborSettings: s }, () => resolve());
  }))`);
  await sleep(1500);
  const pausedRule = await runtimeEval(swClient, `chrome.declarativeNetRequest.getDynamicRules().then((r) => { const x = r.find((y) => y.condition.initiatorDomains?.includes("site-pausado.example")); return x ? { priority: x.priority, action: x.action.type } : null; })`);
  record("pausedSites vira allow prioridade 20", Boolean(pausedRule && pausedRule.action === "allow" && pausedRule.priority === 20), JSON.stringify(pausedRule));

  // 8. Desligar adblock remove todas as regras
  await runtimeEval(swClient, `new Promise((resolve) => chrome.storage.local.get(["tabHarborSettings"], (d) => {
    const s = d.tabHarborSettings; s.adblock.enabled = false;
    chrome.storage.local.set({ tabHarborSettings: s }, () => resolve());
  }))`);
  await sleep(1500);
  const rulesAfterOff = await runtimeEval(swClient, `chrome.declarativeNetRequest.getDynamicRules().then((r) => r.length)`);
  record("DNR limpo ao desligar", rulesAfterOff === 0, `regras=${rulesAfterOff}`);

  // 9. Permissão de host ausente por padrão
  const permBefore = await runtimeEval(swClient, `new Promise((resolve) => chrome.permissions.contains({ origins: ["http://*/*", "https://*/*"] }, resolve))`);
  record("host permissions ausentes por padrão", permBefore === false);

  // 10. Modo persistente solicitado SEM permissão → não registra
  await runtimeEval(swClient, `new Promise((resolve) => chrome.storage.local.get(["tabHarborSettings"], (d) => {
    const s = d.tabHarborSettings; s.videoSpeed.persistent = true;
    chrome.storage.local.set({ tabHarborSettings: s }, () => resolve());
  }))`);
  await sleep(1500);
  const registeredNoPerm = await runtimeEval(swClient, `chrome.scripting.getRegisteredContentScripts({ ids: ["tab-harbor-persistent-video"] }).then((r) => r.length)`);
  record("persistente não registra sem permissão", registeredNoPerm === 0);

  // ===== Fase B — cópia de teste com host_permissions concedidas no install =====
  swClient.close();
  await killChrome();
  const extWithPerms = await makeHostPermTestExtension(EXT_DIR);
  await rm(profileB, { recursive: true, force: true });
  await launchChrome(extWithPerms, profileB);
  sw = await findServiceWorker(extWithPerms);
  const extIdB = new URL(sw.url).host;
  record("service worker da cópia com permissão carregado", true, `${sw.url}`);
  swClient = jsonRpc(sw.webSocketDebuggerUrl);
  await swClient.send("Runtime.enable");
  const errorsB = [];
  swClient.on("Runtime.exceptionThrown", (p) => errorsB.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "?"));
  swClient.on("Runtime.consoleAPICalled", (p) => {
    if (p.type === "error") errorsB.push((p.args || []).map((a) => a.value ?? a.description ?? "").join(" "));
  });

  // 11. Permissão de host concedida no install (manifest com host_permissions)
  const granted = await runtimeEval(swClient, `new Promise((resolve) => chrome.permissions.contains({ origins: ["http://*/*", "https://*/*"] }, resolve))`);
  record("permissão de host concedida na cópia de teste", granted === true);

  // 12. Modo persistente com permissão → registra content script
  await runtimeEval(swClient, `new Promise((resolve) => chrome.storage.local.get(["tabHarborSettings"], (d) => {
    const s = d.tabHarborSettings; s.videoSpeed.persistent = true;
    chrome.storage.local.set({ tabHarborSettings: s }, () => resolve());
  }))`);
  await sleep(2000);
  const registeredWithPerm = await runtimeEval(swClient, `chrome.scripting.getRegisteredContentScripts({ ids: ["tab-harbor-persistent-video"] }).then((r) => r)`);
  record("script persistente registrado", Array.isArray(registeredWithPerm) && registeredWithPerm.length === 1, JSON.stringify(registeredWithPerm?.[0]?.matches ?? null));
  record("registro usa allFrames", registeredWithPerm?.[0]?.allFrames === true);

  // 13. Página de teste com vídeos: o content script foi injetado?
  let page;
  if (PAGE_URL) {
    page = await openPage(PAGE_URL);
    await activateTab(page.id);
    await sleep(2500);
    const tabId = await findTabIdInWorker(swClient, "test-page.html");
    const pageInfo = await evalInPageWorld(swClient, tabId, "diag");
    console.log("[diag] mundo isolado da página:", JSON.stringify(pageInfo));
    record("content script persistente injetado na página", pageInfo?.global === true, JSON.stringify(pageInfo));
    const videoCount = await evaluateInTab(page.id, `document.querySelectorAll("video").length`);
    record("página de teste tem vídeos", Number(videoCount) > 0, `vídeos=${videoCount}`);

    // 14. Aplicar defaultRate via storage e ver se o controlador aplica
    await runtimeEval(swClient, `new Promise((resolve) => chrome.storage.local.get(["tabHarborSettings"], (d) => {
      const s = d.tabHarborSettings; s.videoSpeed.defaultRate = 2;
      chrome.storage.local.set({ tabHarborSettings: s }, () => resolve());
    }))`);
    await sleep(2000);
    const videoDiag = await evaluateInTab(page.id, `JSON.stringify([...document.querySelectorAll("video")].map((v, i) => ({ i, id: v.id || null, rate: v.playbackRate, duration: v.duration, ready: v.readyState, err: v.error ? v.error.code : null, w: Math.round(v.getBoundingClientRect().width), h: Math.round(v.getBoundingClientRect().height) })))`);
    console.log("[diag] vídeos após defaultRate=2:", videoDiag);
    const appliedRate = await evaluateInTab(page.id, `(() => { const v = [...document.querySelectorAll("video")].sort((a,b)=>{const ar=a.getBoundingClientRect(),br=b.getBoundingClientRect();return br.width*br.height-ar.width*ar.height;})[0]; return v ? v.playbackRate : null; })()`);
    record("modo persistente aplica defaultRate 2x", appliedRate === 2, `taxa=${appliedRate}`);

    // 15. Atalho de usuário (Alt+Shift+↑) deve aplicar taxa e mostrar o overlay do controlador
    await evaluateInTab(page.id, `document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, shiftKey: true, bubbles: true, cancelable: true }))`);
    await sleep(300);
    const overlayInfo = await evaluateInTab(page.id, `(() => { const el = document.querySelector(".tab-harbor-video-overlay"); return el ? { exists: true, hidden: el.hidden, text: el.textContent } : { exists: false }; })()`);
    record("overlay do controlador aparece no atalho do usuário", overlayInfo?.exists === true && overlayInfo.hidden === false, JSON.stringify(overlayInfo));

    // 16. Fixture hostil: player reescreve a taxa e settings mudam logo após a escolha.
    await evaluateInTab(page.id, "window.tabHarborHostileFixture?.armOneShotRewrite() ");
    await evaluateInTab(page.id, "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, shiftKey: true, bubbles: true, cancelable: true }))");
    await runtimeEval(swClient, `new Promise((resolve) => chrome.storage.local.get(["tabHarborSettings"], (d) => {
      const s = d.tabHarborSettings; s.videoSpeed.defaultRate = 1;
      chrome.storage.local.set({ tabHarborSettings: s }, () => resolve());
    }))`);
    await sleep(900);
    const rateAfterImmediateWrite = await evaluateInTab(page.id, `(() => { const v = [...document.querySelectorAll("video")].sort((a,b)=>{const ar=a.getBoundingClientRect(),br=b.getBoundingClientRect();return br.width*br.height-ar.width*ar.height;})[0]; return v ? v.playbackRate : null; })()`);
    record("player hostil não desfaz escolha após escrita imediata", rateAfterImmediateWrite === 2.5, `taxa=${rateAfterImmediateWrite}`);

    // Troca do elemento: o controlador deve observar o novo vídeo e aplicar o default salvo.
    await runtimeEval(swClient, `new Promise((resolve) => chrome.storage.local.get(["tabHarborSettings"], (d) => {
      const s = d.tabHarborSettings; s.videoSpeed.defaultRate = 2;
      chrome.storage.local.set({ tabHarborSettings: s }, () => resolve());
    }))`);
    await sleep(500);
    await evaluateInTab(page.id, "window.tabHarborHostileFixture?.replaceVideo() ");
    await sleep(1200);
    const rateAfterVideoSwap = await evaluateInTab(page.id, `(() => { const v = [...document.querySelectorAll("video")].sort((a,b)=>{const ar=a.getBoundingClientRect(),br=b.getBoundingClientRect();return br.width*br.height-ar.width*ar.height;})[0]; return v ? v.playbackRate : null; })()`);
    record("novo elemento de vídeo herda escolha persistente", rateAfterVideoSwap === 2.5, `taxa=${rateAfterVideoSwap}`);

    // 17. Desligar persistente → estado desativado
    await runtimeEval(swClient, `new Promise((resolve) => chrome.storage.local.get(["tabHarborSettings"], (d) => {
      const s = d.tabHarborSettings; s.videoSpeed.persistent = false;
      chrome.storage.local.set({ tabHarborSettings: s }, () => resolve());
    }))`);
    await sleep(2000);
    const stateAfterOff = await evalInPageWorld(swClient, tabId, "state");
    record("persistente desligado para estado interno", stateAfterOff?.enabled === false, JSON.stringify(stateAfterOff));
  } else {
    record("página de vídeo (não executado)", false, "PAGE_URL não fornecida");
  }

  // 17. Reinício mantém a extensão e a permissão concedida
  swClient.close();
  await killChrome();
  await launchChrome(extWithPerms, profileB);
  sw = await findServiceWorker(extWithPerms);
  record("reinício mantém a mesma extensão", new URL(sw.url).host === extIdB, extIdB);
  swClient = jsonRpc(sw.webSocketDebuggerUrl);
  await swClient.send("Runtime.enable");
  swClient.on("Runtime.exceptionThrown", (p) => errorsB.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "?"));
  swClient.on("Runtime.consoleAPICalled", (p) => {
    if (p.type === "error") errorsB.push((p.args || []).map((a) => a.value ?? a.description ?? "").join(" "));
  });
  const grantedAfterRestart = await runtimeEval(swClient, `new Promise((resolve) => chrome.permissions.contains({ origins: ["http://*/*", "https://*/*"] }, resolve))`);
  record("permissão de host persiste após reinício", grantedAfterRestart === true);

  // 18. Worker sem exceções em ambas as fases
  record("service worker sem exceções", errors.length === 0 && errorsB.length === 0, [...errors, ...errorsB].slice(0, 3).join(" | "));

  swClient.close();

  const passed = results.filter((r) => r.pass).length;
  const failed = results.length - passed;
  console.log(`\n${results.length} verificações: ${passed} passaram, ${failed} falharam.`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error("E2E abortado:", error.message);
  cleanup();
  process.exit(2);
});