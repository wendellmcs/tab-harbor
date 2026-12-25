// Gera as imagens dos READMEs em docs/<idioma>/, com sites fictícios. Uso: node tools/screenshots.mjs [chrome|edge] [pasta]
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Browser, section, serve, silence } from "../tests/support/browser.mjs";
import { stage } from "./package.mjs";

const [name = "chrome", output = join(import.meta.dirname, "..", "docs")] = process.argv.slice(2);
// spaces: os que ficam guardados e, por último, o que está na janela. Cada um traz [site, páginas...].
const SETS = {
  en: {
    spaces: [
      ["Work", "blue", ["work.example", "This week's task board", "September report", "Team calendar"]],
      ["Trip to the coast", "green", ["trains.example", "Timetable: weekend trains"], ["maps.example", "Coast path, day by day"]],
      ["Photography", "orange", ["library.example", "Photography books catalogue", "Study rooms and opening hours", "Renew a loan"], ["recipes.example", "Sourdough bread, step by step", "Vegetable soup for six"], ["news.example", "Rain closes the avenue for two hours"]],
    ],
    lesson: ["classes.example", "Lesson 7: natural light"], group: ["library", "Study"], pinned: "news", repeated: "recipes", sessions: ["Weekly shopping", "Photo research"],
  },
  pt_BR: {
    spaces: [
      ["Trabalho", "blue", ["trabalho.example", "Quadro de tarefas da semana", "Relatório de setembro", "Agenda da equipe"]],
      ["Viagem para o litoral", "green", ["trens.example", "Horários: trens de fim de semana"], ["mapas.example", "Trilha da costa, dia a dia"]],
      ["Fotografia", "orange", ["biblioteca.example", "Catálogo de livros de fotografia", "Horários e salas de estudo", "Renovar empréstimo"], ["receitas.example", "Pão de fermentação natural: passo a passo", "Sopa de legumes para seis pessoas"], ["noticias.example", "Chuva fecha a avenida por duas horas"]],
    ],
    lesson: ["aulas.example", "Aula 7: luz natural"], group: ["biblioteca", "Estudo"], pinned: "noticias", repeated: "receitas", sessions: ["Compras do mês", "Pesquisa de fotografia"],
  },
};
const page = (title, body = `<h1>${title}</h1>`) => Buffer.from(`<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`);
const addressOf = (site, index) => `http://${site}/${site}-${index}.html`;

async function shoot(language, { spaces, lesson, group, pinned, repeated, sessions }) {
  const pages = spaces.flatMap(([, , ...sites]) => sites).flatMap(([site, ...titles]) => titles.map((title, index) => [`${site}-${index}.html`, page(title)]));
  const [lessonSite, lessonTitle] = lesson;
  const directory = mkdtempSync(join(os.tmpdir(), "tab-harbor-shots-"));
  let server, browser;
  try {
    server = await serve(join(import.meta.dirname, "..", "tests"), { ...Object.fromEntries(pages), "long.wav": silence(754, 3000), "lesson.html": page(lessonTitle, '<video src="long.wav" width="640" height="360" controls></video>') });
    stage(directory, language);
    const manifest = JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8"));
    // Em modo headless ninguém responde ao pedido de permissão; esta cópia já nasce com o acesso que a tela de vídeo usa.
    writeFileSync(join(directory, "manifest.json"), JSON.stringify({ ...manifest, host_permissions: manifest.optional_host_permissions, optional_host_permissions: undefined }));
    const folder = join(output, language);
    mkdirSync(folder, { recursive: true });
    browser = await Browser.launch(name, directory, [`--host-resolver-rules=MAP *.example 127.0.0.1:${server.port}`, "--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable"]);
    // Sempre a mesma janela: a cada espaço novo, as abas do anterior vão para uma janela minimizada.
    const windowId = await browser.worker.eval("chrome.windows.getLastFocused().then(({ id }) => id)");
    for (const [title, color, ...sites] of spaces) {
      // O primeiro espaço adota as abas já abertas na janela; os outros nascem vazios e recebem as deles.
      const create = `await TabHarborSpacesService.create({ name: ${JSON.stringify(title)}, color: "${color}", windowId });`;
      const adopts = title === spaces[0][0];
      await browser.worker.eval(`(async () => {
        const windowId = ${windowId};
        ${adopts ? "" : create}
        for (const url of ${JSON.stringify(sites.flatMap(([site, ...titles]) => titles.map((_, index) => addressOf(site, index))))}) await chrome.tabs.create({ windowId, url, active: false });
        const isOurs = (tab) => (tab.pendingUrl || tab.url).startsWith("http");
        const tabs = await chrome.tabs.query({ windowId });
        await chrome.tabs.update(tabs.find(isOurs).id, { active: true });
        await chrome.tabs.remove(tabs.filter((tab) => !isOurs(tab)).map((tab) => tab.id));
        ${adopts ? create : ""}
      })()`);
      await sleep(600);
    }
    const [repeatedSite] = spaces.at(-1).slice(2).find(([site]) => site.startsWith(repeated));
    const video = await browser.open(`http://${lessonSite}/lesson.html`);
    await video.eval("document.querySelector('video').currentTime = 312");
    await browser.worker.eval(`(async () => {
      const windowId = ${windowId};
      const [lesson] = await chrome.tabs.query({ url: "http://${lessonSite}/*" });
      await chrome.tabs.move(lesson.id, { windowId, index: -1 });
      await chrome.tabs.update(lesson.id, { active: true });
      await chrome.windows.update(windowId, { focused: true });
      await chrome.tabs.create({ windowId, url: "${addressOf(repeatedSite, 0)}", active: false });
      const tabs = await chrome.tabs.query({ windowId });
      const find = (part) => tabs.filter((tab) => tab.url.includes(part)).map((tab) => tab.id);
      await chrome.tabs.update(find("${pinned}")[0], { pinned: true });
      const groupId = await chrome.tabs.group({ tabIds: find("${group[0]}"), createProperties: { windowId } });
      await chrome.tabGroups.update(groupId, { title: "${group[1]}", color: "cyan" });
      for (const name of ${JSON.stringify(sessions)}) await TabHarborSessionsService.save({ name, windowId });
      await TabHarborSettings.updateStorage({ videoSpeed: { perSite: { "${lessonSite}": { rate: 1.5 } } } });
    })()`);

    // O navegador abre a tela em qualquer janela. Fixada na nossa, ela não entra no espaço.
    const popup = await browser.openExtension("popup.html", { background: true });
    await browser.worker.eval(`chrome.tabs.query({ url: chrome.runtime.getURL("popup.html") }).then(async ([{ id }]) => { await chrome.tabs.move(id, { windowId: ${windowId}, index: 0 }); await chrome.tabs.update(id, { pinned: true }); })`);
    await popup.send("Page.reload");
    await sleep(3000); // o espaço grava a cópia dele um pouco depois da última mudança
    await popup.until("document.body.dataset.ready === 'true'", "tela pronta");
    await popup.eval(() => document.querySelector("#start")?.click());
    // A aba usada para fotografar não deve aparecer nas imagens.
    await popup.eval(() => {
      const query = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = async (filter) => (await query(filter)).filter((tab) => !tab.url.startsWith("chrome-extension:"));
    });
    for (const scheme of ["light", "dark"]) {
      await popup.viewport(440, 600, scheme);
      await browser.worker.eval(`chrome.tabs.query({ active: true, windowId: ${windowId} }).then(([tab]) => chrome.tabs.move(tab.id, { index: -1 })).then(() => true)`);
      for (const place of ["spaces", "video", "all"]) {
        await section(popup, place);
        if (place === "video") await popup.until("document.querySelector('#rate-value')", "vídeo");
        await sleep(400);
        await popup.screenshot(join(folder, `${place}-${scheme}.png`));
      }
    }
    const errors = [...popup.errors, ...browser.worker.errors];
    if (errors.length) throw new Error(`As telas registraram erros; não use estas imagens:\n${errors.join("\n")}`);
    console.log(`Imagens gravadas em ${folder}`);
  } finally {
    await browser?.close();
    server?.close();
    rmSync(directory, { recursive: true, force: true });
  }
}
for (const [language, set] of Object.entries(SETS)) await shoot(language, set);
