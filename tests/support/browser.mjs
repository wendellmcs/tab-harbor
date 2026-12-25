// Sobe Chrome ou Edge isolado (perfil temporário), carrega a extensão via CDP e devolve utilitários.
// Sem dependências: usa o WebSocket global do Node >= 22. Só encerra o processo que ele mesmo abriu.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import { extname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const windowsPaths = (keys, tail) => keys.map((key) => process.env[key] && join(process.env[key], tail));
const CANDIDATES = {
  chrome: {
    darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
    win32: windowsPaths(["ProgramFiles", "ProgramFiles(x86)", "LocalAppData"], "Google/Chrome/Application/chrome.exe"),
    linux: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"],
  },
  edge: {
    darwin: ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"],
    win32: windowsPaths(["ProgramFiles(x86)", "ProgramFiles"], "Microsoft/Edge/Application/msedge.exe"),
    linux: ["/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable"],
  },
};

export function findBrowser(name) {
  const variable = `${name.toUpperCase()}_PATH`;
  const override = process.env[variable];
  if (override && !existsSync(override)) throw new Error(`${variable} aponta para um arquivo que não existe: ${override}`);
  const path = override || (CANDIDATES[name]?.[process.platform] || []).find((item) => item && existsSync(item));
  if (!path) throw new Error(`${name} não encontrado; defina ${variable}.`);
  return path;
}

// Um erro com fatal interrompe a espera: não adianta insistir com um navegador que já saiu.
const fatal = (message) => Object.assign(new Error(message), { fatal: true });
// As máquinas do GitHub são bem mais lentas. A espera acaba assim que a condição vale: a folga só atrasa quem falha.
const CI = /^(1|true)$/i.test(process.env.CI || "");
const PATIENCE = CI ? 30000 : 8000;
// Com a máquina ocupada por outros programas, o que demora é a vez de rodar, e não a extensão: o prazo estica junto,
// até quatro vezes. No Windows a carga medida é sempre 0, e o prazo fica como está.
const slack = () => Math.min(4, Math.max(1, os.loadavg()[0] / os.availableParallelism()));
export async function until(check, message, timeout = PATIENCE, interval = 60) {
  const deadline = Date.now() + timeout * slack();
  let last;
  let seen = false;
  for (;;) {
    // Uma verificação presa também acaba no prazo, sem encobrir o que já se viu. "Não terminou" só vale para a que
    // nunca deu resposta nem erro: a que respondeu undefined (o elemento não existe) ou falhou não é página travada.
    const late = new AbortController();
    const stuck = new Error("a verificação não terminou");
    try {
      last = await Promise.race([check(), sleep(Math.max(1, deadline - Date.now()), null, { signal: late.signal }).then(() => { throw stuck; })]);
      seen = true;
      if (last) return last;
    } catch (error) { if (error.fatal) throw error; if (error !== stuck) seen = true; if (error !== stuck || !seen) last = error.message; } finally { late.abort(); }
    if (Date.now() > deadline) throw new Error(`tempo esgotado: ${message} (último: ${last === undefined ? "sem valor" : JSON.stringify(last)})`);
    await sleep(interval);
  }
}

class Connection {
  constructor(url) {
    this.socket = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = [];
    this.opened = new Promise((resolve, reject) => {
      this.socket.onopen = resolve;
      this.socket.onerror = () => reject(new Error("falha no WebSocket do navegador"));
    });
    // Navegador que fechou não responde mais: avisa na hora em vez de esperar o prazo de cada comando.
    this.socket.onclose = () => {
      for (const waiter of this.pending.values()) { clearTimeout(waiter.timer); waiter.reject(fatal(`${waiter.method}: o navegador fechou`)); }
      this.pending.clear();
    };
    this.socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      const waiter = this.pending.get(message.id);
      if (waiter) {
        this.pending.delete(message.id);
        clearTimeout(waiter.timer);
        if (message.error) waiter.reject(new Error(`${waiter.method}: ${message.error.message}`));
        else waiter.resolve(message.result);
      } else if (message.method) for (const listener of this.listeners) listener(message);
    };
  }
  async send(method, params = {}, sessionId, timeout = 20000) {
    await this.opened;
    if (this.socket.readyState !== WebSocket.OPEN) throw fatal(`${method}: o navegador fechou`);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method}: sem resposta em ${timeout} ms`)); }, timeout);
      this.pending.set(id, { resolve, reject, method, timer });
      this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  close() { this.socket.close(); }
}

// Tecla: código numérico e nome físico. Letras e números saem do próprio caractere; "?" é Shift e a tecla da barra.
const KEY_CODES = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Delete: 46, Backspace: 8, Home: 36, End: 35, Tab: 9, " ": 32, "?": 191 };
const KEY_NAMES = { " ": "Space", "?": "Slash" };

export class Page {
  constructor(browser, targetId, sessionId) { Object.assign(this, { browser, targetId, sessionId, errors: [] }); }
  // patience: prazo de cada resposta desta página; sem ele vale o da conexão.
  send(method, params) { return this.browser.connection.send(method, params, this.sessionId, this.patience); }
  // Aceita função (serializada) ou texto; userGesture simula a ativação do usuário.
  async eval(source, ...args) {
    const expression = typeof source === "function" ? `(${source})(...${JSON.stringify(args)})` : source;
    const result = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  until(source, message, timeout) { return until(() => this.eval(source), message, timeout); }
  // Entre medir e clicar a lista pode andar, e o clique cairia em outra linha. A página confere o alvo no
  // instante do toque e segura o gesto inteiro se ele errou; aí é só medir de novo. Só vale o clique que chegou ao alvo.
  async tryClick(selector) {
    const point = await this.eval((query) => {
      const element = document.querySelector(query);
      if (!element) return null;
      // Botão desativado não recebe clique: tentar de novo não muda nada, então o motivo sai já.
      // Só o controle: um link dentro de um grupo desativado continua recebendo clique.
      if (element.closest("button, input, select, textarea, option, optgroup")?.matches(":disabled")) return { disabled: true };
      element.scrollIntoView({ block: "center" });
      const rect = element.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      const hit = document.elementFromPoint(x, y);
      window.e2eGuard?.abort();
      const guard = window.e2eGuard = new AbortController();
      window.e2eClicked = false;
      let missed = false;
      const right = (target) => element.contains(target) || Boolean(document.querySelector(query)?.contains(target));
      for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
        window.addEventListener(type, (event) => {
          // O alvo é conferido em cada passo: quem aperta no lugar certo e solta em outro também errou.
          if (type === "pointerdown") missed = false;
          missed ||= !right(event.target);
          if (missed) { event.preventDefault(); event.stopImmediatePropagation(); }
          if (type === "click") { window.e2eClicked = !missed; guard.abort(); }
        }, { capture: true, signal: guard.signal });
      }
      return { x, y, ok: rect.width > 0 && element.contains(hit), over: hit?.outerHTML?.slice(0, 120) };
    }, selector);
    if (!point) return false;
    if (point.disabled) throw new Error(`${selector} está desativado: o navegador não entrega clique a ele`);
    if (!point.ok) throw new Error(`${selector} não está clicável (coberto por ${point.over})`);
    const mouse = (type) => this.send("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
    await mouse("mouseMoved");
    await mouse("mousePressed");
    await mouse("mouseReleased");
    // O clique pode ter fechado ou trocado a página: sem a marca nela, não há o que repetir.
    // Já a página que continua lá e não responde no prazo é falha, não clique dado por certo. E o navegador que saiu
    // (erro fatal) também: engolir esse erro faria a queda passar por clique dado.
    const read = this.eval("window.e2eClicked").catch((error) => { if (error.fatal || /sem resposta/.test(error.message)) throw error; });
    let clicked = await Promise.race([read, sleep(1000, "tarde")]);
    // Demora não é sucesso: se a página ainda existe, ela só está ocupada e a marca vale quando chegar.
    if (clicked === "tarde") clicked = await this.alive() ? await read : undefined;
    return clicked !== false;
  }
  async alive() {
    const { targetInfos } = await this.browser.connection.send("Target.getTargets");
    return targetInfos.some((target) => target.targetId === this.targetId);
  }
  async click(selector) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await this.until(`Boolean(document.querySelector(${JSON.stringify(selector)}))`, `elemento ${selector}`);
      if (await this.tryClick(selector)) return;
    }
    throw new Error(`${selector} some ou não para no lugar: cinco tentativas e nenhum clique chegou a ele`);
  }
  async key(key, { code = KEY_NAMES[key] ?? (/^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key), modifiers = key === "?" ? 8 : 0, text } = {}) {
    if (!KEY_CODES[key] && !/^[a-z\d]$/i.test(key)) throw new Error(`tecla sem código conhecido: ${key}`);
    const base = { key, code, modifiers, windowsVirtualKeyCode: KEY_CODES[key] || key.toUpperCase().charCodeAt(0) };
    await this.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, text });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  }
  async text(selector) { return this.eval((query) => document.querySelector(query)?.textContent ?? null, selector); }
  // Clica no botão que tem este nome acessível.
  async press(name, scope = "body") {
    await this.until(`Boolean(document.querySelector(${JSON.stringify(scope)}))`, scope);
    const mark = () => until(() => this.eval((label, area) => {
      document.querySelector("[data-e2e]")?.removeAttribute("data-e2e");
      const button = [...document.querySelectorAll(`${area} button`)].find((item) => (item.getAttribute("aria-label") || item.textContent).trim() === label && item.getClientRects().length);
      button?.setAttribute("data-e2e", "");
      return Boolean(button);
    }, name, scope), `botão “${name}”`);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await mark();
      if (await this.tryClick("[data-e2e]")) return;
    }
    throw new Error(`o botão “${name}” some ou não para no lugar: cinco tentativas e nenhum clique chegou a ele`);
  }
  type(text) { return this.send("Input.insertText", { text }); }
  async viewport(width, height, scheme = "dark") {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
    await this.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
  }
  async screenshot(path) {
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    await writeFile(path, Buffer.from(data, "base64"));
  }
  close() { return this.browser.connection.send("Target.closeTarget", { targetId: this.targetId }); }
}

// Abre uma lista (botões do alto) ou uma ferramenta (menu do rodapé) no popup ou no painel.
export async function section(page, id) {
  const place = await page.eval("document.body.dataset.place");
  const isTool = (name) => ["video", "shield"].includes(name);
  if (isTool(id) && place !== id) { await page.click("#open-menu"); await page.click(`.menu:popover-open [data-section="${id}"]`); }
  if (!isTool(id)) {
    if (isTool(place)) await page.click("#back");
    await page.click(`.nav [data-section="${id}"]`);
    await page.until(`document.querySelector('.nav [data-section="${id}"]').hasAttribute("aria-current")`, `lista ${id} marcada`);
  }
  await page.until(`document.body.dataset.place === "${id}"`, `seção ${id}`);
}

export class Browser {
  static async launch(name, extensionDir, args = []) {
    const browser = new Browser();
    Object.assign(browser, { name, extensionDir, args, profile: await mkdtemp(join(os.tmpdir(), `tab-harbor-${name}-`)) });
    try { await browser.start(); } catch (error) { await browser.close(); throw error; }
    return browser;
  }
  async start() {
    this.stderr = "";
    this.process = spawn(findBrowser(this.name), [
      "--remote-debugging-port=0", `--user-data-dir=${this.profile}`, "--headless=new", "--enable-unsafe-extension-debugging",
      "--no-first-run", "--no-default-browser-check", "--disable-sync", "--disable-background-networking", "--disable-component-update",
      "--autoplay-policy=no-user-gesture-required", "--mute-audio", "--use-mock-keychain", "--window-size=1200,900", "--screen-info={1600x1200}",
      ...(CI ? ["--no-sandbox"] : []), ...this.args, "about:blank",
    ], { stdio: ["ignore", "ignore", "pipe"] });
    let failure = null;
    this.exited = new Promise((resolve) => {
      this.process.once("exit", resolve);
      // Programa que nem chegou a abrir avisa por aqui, e não por "exit".
      this.process.once("error", (error) => { failure = error.message; resolve(); });
    });
    this.process.stderr.on("data", (chunk) => { this.stderr = (this.stderr + chunk).slice(-4000); });
    const [port, path] = await until(async () => {
      if (failure || this.process.exitCode !== null || this.process.signalCode !== null) throw fatal(`${this.name} saiu antes de abrir: ${failure || this.stderr || `código ${this.process.exitCode}`}`);
      const lines = (await readFile(join(this.profile, "DevToolsActivePort"), "utf8")).trim().split(/\r?\n/);
      return lines.length === 2 && lines;
    }, `${this.name} não abriu a porta de depuração`, 30000, 100);
    this.connection = new Connection(`ws://127.0.0.1:${port}${path}`);
    this.pages = new Map();
    this.connection.listeners.push(({ method, params, sessionId }) => {
      const page = this.pages.get(sessionId);
      if (!page) return;
      if (method === "Runtime.exceptionThrown") page.errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
      if (method === "Runtime.consoleAPICalled" && params.type === "error") page.errors.push(params.args.map((arg) => arg.value ?? arg.description ?? "").join(" "));
    });
    this.extensionId = (await this.connection.send("Extensions.loadUnpacked", { path: this.extensionDir })).id;
    this.worker = await this.attachWorker();
  }
  async targets() { return (await this.connection.send("Target.getTargets", { filter: [{}] })).targetInfos; }
  async attach(targetId) {
    const { sessionId } = await this.connection.send("Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(this, targetId, sessionId);
    this.pages.set(sessionId, page);
    await page.send("Runtime.enable");
    return page;
  }
  async attachWorker() {
    const target = await until(async () => (await this.targets()).find((item) => item.type === "service_worker" && item.url.includes(this.extensionId)), "service worker da extensão");
    const worker = await this.attach(target.targetId);
    await worker.until("Boolean(chrome.storage?.local && chrome.tabs)", "APIs no service worker");
    return worker;
  }
  async open(url, { background = false, newWindow = false } = {}) {
    const { targetId } = await this.connection.send("Target.createTarget", { url, background, newWindow });
    const page = await this.attach(targetId);
    await page.send("Page.enable");
    // Sem isto uma aba em segundo plano congela transições e atrasa temporizadores.
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.until("document.readyState === 'complete' && location.href !== 'about:blank'", `abrir ${url}`, 15000);
    return page;
  }
  openExtension(path, options) { return this.open(`chrome-extension://${this.extensionId}/${path}`, options); }
  async restart() {
    await this.stop();
    await rm(join(this.profile, "DevToolsActivePort"), { force: true });
    await this.start();
  }
  async stop() {
    // Guarda o processo: depois de um restart(), this.process já é outro.
    const { process: child, exited, connection } = this;
    if (!child) return;
    const running = () => child.pid !== undefined && child.exitCode === null && child.signalCode === null;
    try { if (!connection) throw new Error("sem conexão"); await connection.send("Browser.close", {}, undefined, 3000); } catch { if (running()) child.kill(); }
    connection?.close();
    const late = new AbortController();
    await Promise.race([exited, sleep(5000, null, { signal: late.signal }).then(() => { if (running()) child.kill("SIGKILL"); }, () => {})]);
    late.abort();
    // Processos auxiliares do navegador herdam o stderr e segurariam a saída do Node.
    child.stderr.destroy();
    child.unref();
  }
  async close() {
    await this.stop();
    await rm(this.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}

// Som mudo com a duração pedida, para testar posição e repetição de trecho.
export function silence(seconds, rate = 8000) {
  const size = seconds * rate;
  const header = Buffer.alloc(44);
  header.write("RIFF"); header.writeUInt32LE(36 + size, 4); header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate, 28); header.writeUInt16LE(1, 32); header.writeUInt16LE(8, 34);
  header.write("data", 36); header.writeUInt32LE(size, 40);
  return Buffer.concat([header, Buffer.alloc(size, 128)]);
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".wav": "audio/wav", ".webm": "video/webm", ".svg": "image/svg+xml" };
// Serve a pasta e, por cima, arquivos em memória. Aceita Range, que o navegador exige para saltar na mídia.
export async function serve(dir, memory = {}) {
  const server = http.createServer(async (request, response) => {
    let path;
    let redirect;
    try {
      const url = new URL(request.url, "http://localhost");
      path = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      // redirect?to=<endereço>: para testar mídia que começa em um site e termina em outro.
      if (path === "redirect") redirect = new URL(url.searchParams.get("to")).href;
    } catch { path = ".."; }
    if (path.includes("..")) { response.writeHead(400).end(); return; }
    if (redirect) { response.writeHead(302, { Location: redirect }).end(); return; }
    try {
      const found = Object.hasOwn(memory, path) ? memory[path] : await readFile(join(dir, path));
      const data = Buffer.isBuffer(found) ? found : Buffer.from(found);
      const headers = { "Content-Type": TYPES[extname(path)] ?? "application/octet-stream", "Accept-Ranges": "bytes" };
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || "");
      if (!range) { response.writeHead(200, headers).end(data); return; }
      const start = Number(range[1]);
      const end = Math.min(range[2] ? Number(range[2]) : Infinity, data.length - 1);
      if (start > end) { response.writeHead(416, { "Content-Range": `bytes */${data.length}` }).end(); return; }
      response.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${data.length}` }).end(data.subarray(start, end + 1));
    } catch { response.writeHead(404).end("não encontrado"); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } };
}
