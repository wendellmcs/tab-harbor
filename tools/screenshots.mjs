// Gera as imagens do README em docs/ com sites fictícios. Uso: node tools/screenshots.mjs [chrome|edge] [pasta]
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Browser, serve, silence } from "../tests/support/browser.mjs";
import { stage } from "./package.mjs";

const [name = "chrome", output = join(import.meta.dirname, "..", "docs")] = process.argv.slice(2);
const SITES = [
  ["biblioteca.example", "Catálogo de cartas náuticas", "Horários e salas de estudo", "Renovar empréstimo"],
  ["receitas.example", "Pão de fermentação natural: passo a passo", "Caldeirada de peixe para seis pessoas"],
  ["trabalho.example", "Quadro de tarefas da semana", "Relatório de setembro — rascunho com título bem comprido para testar o corte do texto", "Agenda da equipe"],
  ["noticias.example", "Maré alta fecha o porto por duas horas"],
];
const page = (title) => Buffer.from(`<!doctype html><meta charset="utf-8"><title>${title}</title><h1>${title}</h1>`);
const memory = Object.fromEntries(SITES.flatMap(([site, ...titles]) => titles.map((title, index) => [`${site}-${index}.html`, page(title)])));
memory["long.wav"] = silence(754, 3000);
memory["aula.html"] = Buffer.from('<!doctype html><meta charset="utf-8"><title>Aula 7: nós de marinheiro</title><video src="long.wav" width="640" height="360" controls></video>');

const server = await serve(join(import.meta.dirname, "..", "tests"), memory);
const directory = stage(mkdtempSync(join(os.tmpdir(), "tab-harbor-shots-")));
const manifest = JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8"));
// Em modo headless ninguém responde ao pedido de permissão; esta cópia já nasce com o acesso que a tela de vídeo usa.
writeFileSync(join(directory, "manifest.json"), JSON.stringify({ ...manifest, host_permissions: manifest.optional_host_permissions, optional_host_permissions: undefined }));
mkdirSync(output, { recursive: true });

const browser = await Browser.launch(name, directory, [`--host-resolver-rules=MAP *.example 127.0.0.1:${server.port}`, "--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable"]);
const shot = async (target, file) => { await sleep(350); await target.screenshot(join(output, `${file}.png`)); };
try {
  for (const [site, ...titles] of SITES) for (const index of titles.keys()) await browser.open(`http://${site}/${site}-${index}.html`, { background: true });
  await browser.open("http://receitas.example/receitas.example-0.html", { background: true });
  const lesson = await browser.open("http://aulas.example/aula.html");
  await lesson.eval("document.querySelector('video').currentTime = 312");
  await browser.worker.eval(`(async () => {
    const tabs = await chrome.tabs.query({});
    await chrome.tabs.remove(tabs.filter((tab) => tab.url === "about:blank").map((tab) => tab.id));
    const find = (part) => tabs.filter((tab) => tab.url.includes(part)).map((tab) => tab.id);
    await chrome.tabs.update(find("trabalho.example-2")[0], { pinned: true });
    const groupId = await chrome.tabs.group({ tabIds: find("biblioteca") });
    await chrome.tabGroups.update(groupId, { title: "Travessia", color: "cyan" });
    for (const name of ["Compras do mês", "Pesquisa da travessia"]) await TabHarborSessionsService.save({ name, windowId: tabs[0].windowId });
    await TabHarborSessionsService.autosave();
    await TabHarborSettings.updateStorage({ videoSpeed: { perSite: { "aulas.example": { rate: 1.5 } } } });
  })()`);

  const popup = await browser.openExtension("popup.html", { background: true });
  await popup.until("document.body.dataset.ready === 'true'", "tela pronta");
  // A aba usada para fotografar não deve aparecer nas imagens.
  await popup.eval(() => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async (filter) => (await query(filter)).filter((tab) => !tab.url.startsWith("chrome-extension:"));
  });
  for (const scheme of ["light", "dark"]) {
    await popup.viewport(440, 600, scheme);
    await browser.worker.eval("chrome.tabs.query({ active: true }).then(([tab]) => chrome.tabs.move(tab.id, { index: -1 })).then(() => true)");
    for (const section of ["sessions", "video", "tabs"]) {
      await popup.click(`[data-section="${section}"]`);
      if (section === "video") await popup.until("document.querySelector('#rate-value')", "vídeo");
      await shot(popup, `${section}-${scheme}`);
    }
  }
  const options = await browser.openExtension("options.html#video", { background: true });
  await options.viewport(1040, 760, "light");
  await options.until("document.body.dataset.ready === 'true'", "configurações");
  await shot(options, "options-light");
  const errors = [...popup.errors, ...options.errors, ...browser.worker.errors];
  if (errors.length) throw new Error(`As telas registraram erros; não use estas imagens:\n${errors.join("\n")}`);
  console.log(`Imagens gravadas em ${output}`);
} finally {
  await browser.close();
  server.close();
  rmSync(directory, { recursive: true, force: true });
}
