// Roda tests/specs.js sob Node com um stub mínimo de DOM — mesma suíte do index.html, sem duplicação.
// Aqui rodam também os testes do projeto (idiomas, textos soltos e lista de bloqueio), que leem arquivos.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { build, download, readHosts } from "../tools/update-filters.mjs";
import { until } from "./support/browser.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const read = (path) => readFileSync(join(here, "..", path), "utf8");
const messagesOf = (language) => JSON.parse(read(`_locales/${language}/messages.json`));
const portuguese = messagesOf("pt_BR");
globalThis.chrome = { i18n: {
  getMessage: (key, values = []) => (portuguese[key]?.message || "").replace(/\$(\d)/g, (_, position) => values[position - 1] ?? ""),
  getUILanguage: () => "pt-BR",
} };
for (const file of ["i18n.js", "url.js", "format.js", "tabs-logic.js", "sessions-logic.js", "spaces-logic.js", "archive-logic.js", "settings.js", "actions.js", "omnibox.js", "live-detect.js", "video-core.js", "dnr-rules.js"]) {
  require(join(here, "..", "lib", file));
}

function makeElement() {
  return {
    className: "",
    textContent: "",
    children: [],
    append(...items) { this.children.push(...items); },
  };
}
const resultsEl = makeElement();
const summaryEl = makeElement();
globalThis.document = {
  querySelector: (selector) => (selector === "#results" ? resultsEl : summaryEl),
  createElement: () => makeElement(),
};

// ---------- textos nos dois idiomas ----------
globalThis.projectSpecs = (test, equal, ok) => {
  const scripts = ["background.js", "options.js", ...["lib", "ui", "content"].flatMap((folder) => readdirSync(join(here, "..", folder)).filter((name) => name.endsWith(".js")).map((name) => `${folder}/${name}`))];
  const pages = ["popup.html", "sidepanel.html", "options.html"];
  // Sem comentários e sem os avisos do console, que são para quem desenvolve.
  const log = /console\.\w+\((?:[^()"`]|"[^"]*"|`[^`]*`|\([^()]*\))*\)/g;
  const code = scripts.map((path) => [path, read(path).split("\n").map((line) => line.replace(/(^|\s)\/\/ .*/, "").replace(log, ""))]);
  const all = [...code.map(([, lines]) => lines.join("\n")), ...pages.map(read), read("manifest.json")].join("\n");

  test("lista de bloqueio: o gerador limpa, recusa o que é perigoso, e o pacote leva o que ele fez", () => {
    const text = (...hosts) => ["# CC Attribution 3.0 (http://creativecommons.org/licenses/by/3.0/)", "127.0.0.1  localhost", "::1  localhost", ...hosts.map((host) => `127.0.0.1 ${host} # nota`)].join("\n");
    const refuses = (action) => { try { action(); return ""; } catch (error) { return error.message.split(":")[0]; } };
    equal(readHosts(text("ADS.a.test", "www.b.test")), ["ads.a.test", "www.b.test"], "leitura");
    equal(readHosts(text("a.test b.test").replace("127.0.0.1 a", "0.0.0.0 a")), ["a.test", "b.test"], "outro formato de lista");
    equal(build(["a.test", "ads.a.test", "x.ads.a.test", "ad.doubleclick.net"]).domains.filter((host) => /test|doubleclick/.test(host)), ["a.test", "doubleclick.net"], "um domínio já cobre os de dentro dele");
    equal([refuses(() => readHosts("# outra licença\n127.0.0.1 a.test")), refuses(() => readHosts(text("a..test"))), refuses(() => readHosts(text("semponto"))), refuses(() => build(["gstatic.com"]))], ["Não achei a licença CC BY 3.0 no texto", "Endereços inválidos", "Endereços inválidos", "A lista barra endereços de que muitos sites dependem"], "recusas");
    const rules = JSON.parse(read("rules/blocklist.json"));
    const { count, license } = JSON.parse(read("rules/filters.json"));
    const domains = rules.flatMap((rule) => rule.condition.requestDomains).sort();
    equal([domains.length, license], [count, "CC BY 3.0"], "tamanho anunciado");
    equal(build(domains).rules, rules, "arquivo mexido à mão");
  });
  test("lista de bloqueio: falha ao baixar diz o motivo, também no meio do texto", async () => {
    const said = (get) => download(get).then(() => "baixou", (error) => error.message.replace(/^.*?hosts\.txt: /, ""));
    const broken = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new AggregateError([], ""), { code: "ECONNREFUSED" }) });
    equal(await Promise.all([
      said(async () => { throw broken; }),
      said(async () => ({ ok: true, text: async () => { throw new TypeError("terminated", { cause: new Error("other side closed") }); } })),
      said(async () => ({ ok: false, status: 503 })),
      said(async () => ({ ok: true, text: async () => "texto" })),
    ]), ["ECONNREFUSED", "other side closed", "respondeu 503", "baixou"], "motivos");
  });
  test("todo idioma tem as mesmas mensagens, com os mesmos espaços para valores", () => {
    const shape = (language) => Object.entries(messagesOf(language)).map(([key, { message }]) => `${key} ${[...new Set(message.match(/\$\d/g))].sort().join("")}`);
    equal(shape("en"), shape("pt_BR"), "inglês");
    equal(read("_locales/pt_PT/messages.json"), read("_locales/pt_BR/messages.json"), "cópia para Portugal");
    equal(Object.keys(portuguese).filter((key) => /_one$/.test(key) !== /_other$/.test(key) && !portuguese[key.replace(/_(one|other)$/, (_, form) => (form === "one" ? "_other" : "_one"))]), [], "plural sem par");
    equal(Object.values(messagesOf("en")).map(({ message }) => message).filter((message) => /[à-ú]/i.test(message)), [], "português no inglês");
  });
  test("toda mensagem usada existe, e nenhuma sobra", () => {
    // O primeiro argumento de t(), problem() ou plural(): a chave, ou as chaves de uma escolha (x ? "a" : "b").
    const first = (start) => { let depth = 0; let at = start; while (depth > 0 || !/[,)]/.test(all[at])) { depth += "([{".includes(all[at]) ? 1 : ")]}".includes(all[at]) ? -1 : 0; at += 1; } return all.slice(start, at); };
    const calls = [...all.matchAll(/(?<!\w|(?<!I18n|Format)\.)(?:t|problem|plural)\(/g)].map((call) => first(call.index + call[0].length)).filter((text) => !text.includes("`"));
    const chosen = calls.flatMap((text) => [...text.replace(/[!=]==? "[^"]*"/g, "").matchAll(/["'](\w+)["']/g)].map(([, key]) => key));
    ok(chosen.includes("unmuteNamed"), "chave dentro de uma escolha");
    const used = new Set([...chosen, ...[...all.matchAll(/data-i18n(?:-label|-placeholder)?="(\w+)"|__MSG_(\w+)__/g)].map(([, a, b]) => a || b)]);
    equal([...used].filter((key) => !portuguese[key] && !portuguese[`${key}_one`]), [], "faltam");
    // As chaves guardadas em tabelas têm nome composto ("errQuota"). Uma palavra só, como "open", é também nome de ícone.
    // Comparar com um texto igual à chave (x === "closeTab") não é usar a mensagem.
    const tables = (text) => text.replace(/[!=]==? ?"[^"]*"|\bcase "[^"]*":/g, "");
    const inTable = (key, text = all) => /[A-Z]/.test(key) && tables(text).includes(`"${key}"`);
    equal([inTable("errQuota", 'const WHY = { quota: "errQuota" };'), inTable("closeTab", 'if (action === "closeTab") return; switch (x) { case "closeTab": }'), inTable("open", '["open"]')], [true, false, false], "o que conta como tabela");
    equal([...new Set(Object.keys(portuguese).map((key) => key.replace(/_(one|other)$/, "")))].filter((key) => !used.has(key) && !inTable(key)), [], "sobram");
  });
  test("nenhum texto visível fica solto no código", () => {
    const visible = /(?<![.\w])(?:notify|button|toggle|own|Error)\(\s*["'`][^"'`]*\p{L}|\b(?:label|title|text|placeholder|message|confirm|hint|heading|"aria-label"): ["'`][^"'`$]*\p{L}|[à-ú]/iu;
    // Falhas internas do bloqueio: só chegam ao console.
    const internal = /throw new Error\(`A lista gerou/;
    equal(code.flatMap(([path, lines]) => lines.flatMap((line, index) => (visible.test(line) && !internal.test(line) ? [`${path}:${index + 1}`] : []))), [], "scripts");
    const loose = (html) => [...html.replace(/<!--.*?-->/gs, "").matchAll(/>([^<>]*\p{L}[^<>]*)<|\s(?:placeholder|title|alt|aria-label)="([^"]*\p{L}[^"]*)"/gu)].map(([, text, attribute]) => (text ?? attribute).trim()).filter((text) => text !== "Tab Harbor" && !/^[a-z.]+\.example$/.test(text));
    equal(loose('<p>"Olá", disse</p><b title="Oi">1</b><i alt="">Tab Harbor</i>'), ['"Olá", disse', "Oi"], "texto que começa com aspas");
    equal(pages.flatMap((path) => loose(read(path))), [], "páginas");
  });

  // ---------- a espera dos testes de navegador ----------
  // O prazo esgotado precisa dizer o que a verificação viu por último: foi essa frase que guiou um diagnóstico errado.
  test("espera dos testes: o prazo esgotado diz o que foi visto por último", async () => {
    const never = new Promise(() => {});
    const sequence = (...steps) => { let turn = 0; return () => steps[Math.min(turn++, steps.length - 1)](); };
    const failure = (check) => until(check, "caso", 20, 1).then(() => "passou", (error) => error.message);
    equal(await failure(() => never), 'tempo esgotado: caso (último: "a verificação não terminou")', "nunca respondeu");
    equal(await failure(sequence(() => Promise.resolve(undefined), () => never)), "tempo esgotado: caso (último: sem valor)", "respondeu sem valor e depois travou");
    equal(await failure(sequence(() => Promise.reject(new Error("erro real")), () => never)), 'tempo esgotado: caso (último: "erro real")', "falhou e depois travou");
    equal(await failure(sequence(() => Promise.resolve(false), () => never)), "tempo esgotado: caso (último: false)", "respondeu falso e depois travou");
    equal(await failure(() => Promise.resolve(0)), "tempo esgotado: caso (último: 0)", "sempre zero");
    equal(await until(sequence(() => Promise.resolve(""), () => Promise.resolve("achou")), "caso", 2000, 1), "achou", "devolve o valor quando ele chega");
  });
};

const source = readFileSync(join(here, "specs.js"), "utf8");
new Function(source)();

const deadline = Date.now() + 5000;
(function wait() {
  if (summaryEl.textContent) {
    console.log(summaryEl.textContent);
    for (const item of resultsEl.children) {
      if (item.className === "fail") console.log(item.textContent);
    }
    process.exit(summaryEl.textContent.includes(", 0 falharam") ? 0 : 1);
  }
  if (Date.now() > deadline) {
    console.error("specs.js não concluiu em 5s");
    process.exit(1);
  }
  setTimeout(wait, 20);
})();
