importScripts(
  "lib/i18n.js", "lib/notice.js", "lib/url.js", "lib/format.js", "lib/tabs-logic.js", "lib/settings.js", "lib/dnr-rules.js", "lib/sessions-logic.js", "lib/spaces-logic.js", "lib/archive-logic.js",
  "lib/video-client.js", "lib/spaces-service.js", "lib/tabs-service.js", "lib/sessions-service.js", "lib/archive-service.js", "lib/actions.js", "lib/omnibox.js",
);

const DNR_LIST = "blocklist";
const DNR_RULES = chrome.declarativeNetRequest;
const DNR_MAX_RULES = 5000;
const VIDEO_SCRIPT_ID = "tab-harbor-video";
const AUTOSAVE_ALARM = "tab-harbor-autosave";
const ARCHIVE_ALARM = "tab-harbor-archive";
const ARCHIVE_MINUTES = 60;

// ---------- indicador no ícone ----------
// Cada evento conta só a janela dele. Sem janela, conta todas.
const badge = { generation: 0, last: Promise.resolve(), queued: false, timer: null, heldUntil: 0, all: false, windows: new Set() };
const BADGE_COLORS = [["setBadgeBackgroundColor", "#cf3e17"], ["setBadgeTextColor", "#ffffff"]];
function scheduleBadgeUpdate(windowId) {
  if (typeof windowId === "number") badge.windows.add(windowId); else badge.all = true;
  clearTimeout(badge.timer);
  // Enquanto o sinal de um atalho está no ícone, a contagem espera.
  // Uma contagem por vez: com muitas janelas ela passa do intervalo, e uma interromperia a outra sem fim.
  // A que espera a vez já leva tudo que foi pedido até ela começar: não entra outra atrás dela.
  badge.timer = setTimeout(() => {
    if (badge.queued) return;
    badge.queued = true;
    badge.last = badge.last.then(() => { badge.queued = false; return updateBadge(); });
  }, Math.max(100, badge.heldUntil - Date.now()));
}
async function updateBadge() {
  const { generation } = badge;
  const only = badge.all || !badge.windows.size ? null : new Set(badge.windows);
  badge.all = false;
  badge.windows.clear();
  // Só o sinal de um atalho interrompe a contagem: o que faltou volta para a fila.
  const resume = (left) => (left ? left.forEach(scheduleBadgeUpdate) : scheduleBadgeUpdate());
  // O sinal pode ter chegado enquanto esta esperava a vez.
  if (badge.heldUntil > Date.now()) { resume(only); return; }
  try {
    const { badgeMode: mode } = (await TabHarborSettings.getStorage()).general;
    if (only && mode === "none") return;
    const tabs = only ? (await Promise.all([...only].map((windowId) => chrome.tabs.query({ windowId }).catch(() => [])))).flat() : await chrome.tabs.query({});
    // Sem contagem, limpa todas: cada aba guarda o próprio número, e o antigo voltaria ao trocar para ela.
    for (const tab of tabs.filter((item) => item.active || mode === "none")) {
      // Cada volta espera o navegador; nesse meio-tempo um atalho pode ter posto o sinal dele no ícone.
      if (generation !== badge.generation) { resume(only); return; }
      const siblings = tabs.filter((item) => item.windowId === tab.windowId);
      const duplicates = mode === "duplicates" ? TabHarborTabs.duplicateTabs(siblings).length : 0;
      const count = { duplicates, total: siblings.length }[mode] || 0;
      // A aba pode fechar entre a consulta e a escrita: o erro é esperado e não importa.
      await Promise.allSettled([
        chrome.action.setBadgeText({ tabId: tab.id, text: count ? String(count) : "" }),
        chrome.action.setTitle({ tabId: tab.id, title: duplicates ? TabHarborFormat.plural("badgeDuplicates", duplicates) : "Tab Harbor" }),
      ]);
      only?.delete(tab.windowId);
    }
  } catch (error) {
    console.warn("Tab Harbor: não foi possível atualizar o indicador.", error.message);
  }
}

// ---------- uma sincronização por sessão do navegador ----------
// O navegador guarda as regras, o script registrado e esta marca enquanto fica aberto. A marca some ao reabrir o
// navegador e ao atualizar a extensão, que é quando vale conferir tudo. Uma falha também a tira, para tentar de novo.
const SYNCED_KEY = "tabHarborSynced";
let syncFailures = 0;
async function forgetIfFailed(success) {
  if (!success) {
    syncFailures += 1;
    await chrome.storage.session.remove(SYNCED_KEY).catch(() => {});
  }
}
async function syncOnce() {
  if ((await chrome.storage.session.get(SYNCED_KEY))[SYNCED_KEY]) return;
  for (const [name, color] of BADGE_COLORS) await chrome.action[name]({ color });
  scheduleBadgeUpdate();
  const before = syncFailures;
  await Promise.all([scheduleDnrSync(), scheduleVideoSync()]);
  // Conta também a falha de outra sincronização, pedida enquanto estas duas corriam.
  if (syncFailures === before) await chrome.storage.session.set({ [SYNCED_KEY]: true });
}

// ---------- bloqueio ----------
// A lista incluída vem pronta no pacote e só é ligada ou desligada. Atualizar a extensão a deixa desligada de novo.
async function switchList(enabled) {
  if ((await DNR_RULES.getEnabledRulesets()).includes(DNR_LIST) === enabled) return;
  await DNR_RULES.updateEnabledRulesets({ [enabled ? "enableRulesetIds" : "disableRulesetIds"]: [DNR_LIST] });
}
async function syncDnrRules() {
  try {
    const [{ adblock }, existing] = await Promise.all([TabHarborSettings.getStorage(), DNR_RULES.getDynamicRules()]);
    const desired = TabHarborDnr.buildRules(adblock);
    if (desired.length > DNR_MAX_RULES) throw new Error(`A lista gerou ${desired.length} regras; o limite configurado é ${DNR_MAX_RULES}.`);
    // As exceções e pausas entram antes da lista e saem depois dela: ligar ou desligar o bloqueio nunca barra, nem por um
    // instante, um site pausado.
    if (!adblock.enabled) await switchList(false);
    if (TabHarborDnr.rulesSignature(existing) !== TabHarborDnr.rulesSignature(desired)) {
      await DNR_RULES.updateDynamicRules({ removeRuleIds: existing.map((rule) => rule.id), addRules: desired });
    }
    if (adblock.enabled) await switchList(true);
    // Um recado de falha antiga não pode aparecer depois que as regras foram aplicadas.
    await TabHarborNotice.drop("block").catch(() => {});
    return true;
  } catch (error) {
    console.warn("Tab Harbor: não foi possível sincronizar o bloqueio.", error.message);
    // A preferência foi gravada, mas as regras não: sem recado, a tela diria que deu certo.
    await TabHarborNotice.leave(TabHarborI18n.t("blockNotApplied"), { error: true, tag: "block" });
    return false;
  }
}

// Syncs serializados: chamadas concorrentes (install + storage) não disputam as regras.
let dnrSync = Promise.resolve();
function scheduleDnrSync() {
  dnrSync = dnrSync.then(syncDnrRules).then(forgetIfFailed);
  return dnrSync;
}

// ---------- vídeo automático nos sites autorizados ----------
async function wantedVideoMatches() {
  const { videoSpeed } = await TabHarborSettings.getStorage();
  if (!videoSpeed.enabled) return [];
  if (videoSpeed.persistent && await chrome.permissions.contains({ origins: TabHarborUrl.ALL_SITES })) return TabHarborUrl.ALL_SITES;
  const sites = Object.keys(videoSpeed.perSite).filter((site) => videoSpeed.perSite[site].enabled);
  const granted = await Promise.all(sites.map((site) => TabHarborVideoClient.hasSite(site)));
  return sites.filter((_, index) => granted[index]).flatMap(TabHarborUrl.originsFor).sort();
}
async function syncVideoScript() {
  const matches = await wantedVideoMatches();
  const [current] = await chrome.scripting.getRegisteredContentScripts({ ids: [VIDEO_SCRIPT_ID] });
  const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  if (current && same(current.matches, matches) && same(current.js, TabHarborVideoClient.FILES)) return;
  if (current) await chrome.scripting.unregisterContentScripts({ ids: [VIDEO_SCRIPT_ID] });
  if (!matches.length) return;
  await chrome.scripting.registerContentScripts([{
    id: VIDEO_SCRIPT_ID, matches, js: TabHarborVideoClient.FILES, allFrames: true, matchOriginAsFallback: true, persistAcrossSessions: true, runAt: "document_idle",
  }]);
  // O registro só vale para páginas novas; as já abertas recebem agora. O controlador ignora injeção repetida.
  const open = await chrome.tabs.query({ url: matches, discarded: false });
  await Promise.allSettled(open.map((tab) => chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: TabHarborVideoClient.FILES })));
}
let videoSync = Promise.resolve();
function scheduleVideoSync() {
  videoSync = videoSync.then(syncVideoScript).then(() => true, (error) => { console.warn("Tab Harbor: não foi possível sincronizar o vídeo automático.", error.message); return false; }).then(forgetIfFailed);
  return videoSync;
}

// ---------- cópia automática das sessões ----------
async function syncAutosave() {
  const { general } = await TabHarborSettings.getStorage();
  const alarm = await chrome.alarms.get(AUTOSAVE_ALARM);
  if (!general.autosave) { if (alarm) await chrome.alarms.clear(AUTOSAVE_ALARM); return; }
  if (alarm?.periodInMinutes !== general.autosaveMinutes) await chrome.alarms.create(AUTOSAVE_ALARM, { periodInMinutes: general.autosaveMinutes });
}
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === AUTOSAVE_ALARM) TabHarborSessionsService.autosave().catch((error) => console.warn("Tab Harbor: a cópia automática falhou.", error.message));
});

// ---------- arquivo de abas sem uso ----------
// A primeira guarda vem uma hora depois de ligar: dá tempo de mudar de ideia.
async function syncArchive() {
  const { archive } = await TabHarborSettings.getStorage();
  const alarm = await chrome.alarms.get(ARCHIVE_ALARM);
  if (!archive.enabled) { if (alarm) await chrome.alarms.clear(ARCHIVE_ALARM); return; }
  if (!alarm) await chrome.alarms.create(ARCHIVE_ALARM, { periodInMinutes: ARCHIVE_MINUTES });
}
function keepArchive() {
  syncArchive().catch((error) => console.warn("Tab Harbor: não foi possível agendar o arquivo de abas.", error.message));
}
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ARCHIVE_ALARM) TabHarborArchiveService.sweep().catch((error) => console.warn("Tab Harbor: as abas sem uso não foram guardadas.", error.message));
});

// ---------- mensagens das telas ----------
const SETTINGS_API = {
  update: ({ patch }) => TabHarborSettings.updateStorage(patch),
  replace: ({ settings }) => TabHarborSettings.setStorage(settings),
  "remove-entry": ({ mapPath, entryKey }) => {
    if (mapPath !== "videoSpeed.perSite") throw TabHarborI18n.problem("errBadSetting");
    return TabHarborSettings.removeStorageEntry(mapPath, entryKey);
  },
  "set-list-entry": ({ mapPath, entryValue, enabled }) => {
    if (mapPath !== "adblock.pausedSites") throw TabHarborI18n.problem("errBadSetting");
    return TabHarborSettings.setListEntry(mapPath, entryValue, enabled);
  },
};
const APIS = { tabs: TabHarborTabsService, sessions: TabHarborSessionsService, spaces: TabHarborSpacesService, archive: TabHarborArchiveService };
async function handleMessage(message) {
  const [area, name] = message.type.split(".");
  if (area === "settings" && Object.hasOwn(SETTINGS_API, name)) return { settings: await SETTINGS_API[name](message) };
  if (Object.hasOwn(APIS, area) && Object.hasOwn(APIS[area], name)) {
    const result = await APIS[area][name](message.payload || {});
    // O popup fecha quando a aba da frente muda, e o que ficou de fora passaria sem ninguém ler. Quem lê apaga o recado.
    if (result?.partial) await TabHarborNotice.leave(result.message);
    return { result };
  }
  throw TabHarborI18n.problem("errUnknown");
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  // Só o texto atravessa a mensagem: ours diz à tela se ele é nosso ou do navegador.
  const refuse = (error) => respond({ ok: false, error: error.message, ours: TabHarborI18n.isOurs(error) });
  // Só páginas da própria extensão mandam ordens; scripts de página não.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(""))) {
    refuse(TabHarborI18n.problem("errOrigin"));
    return;
  }
  if (typeof message?.type !== "string") {
    refuse(TabHarborI18n.problem("errUnknown"));
    return;
  }
  handleMessage(message).then((data) => respond({ ok: true, ...data }), refuse);
  return true;
});

// ---------- atalhos de teclado ----------
const VIDEO_COMMANDS = { "video-faster": ["step", 1, { askHere: true }], "video-slower": ["step", -1, { askHere: true }], "video-reset": ["reset"], "video-pip": ["togglePip"], "video-back": ["seek", -10], "video-forward": ["seek", 10] };
async function handleCommand(command, tab) {
  if (Object.hasOwn(VIDEO_COMMANDS, command)) {
    if (!(await TabHarborSettings.getStorage()).videoSpeed.enabled) throw TabHarborI18n.problem("videoOff");
    const { frameId, state } = await TabHarborVideoClient.locate(tab.id);
    if (!state.count) throw TabHarborI18n.problem("videoNone");
    const { error } = await TabHarborVideoClient.run(tab.id, frameId, ...VIDEO_COMMANDS[command]);
    if (error) throw TabHarborI18n.own(error);
  } else if (command === "save-session") {
    await TabHarborSessionsService.save({ name: TabHarborI18n.t("windowOf", TabHarborFormat.formatDate(Date.now())), windowId: tab.windowId });
    await flash("✓");
  } else if (command === "close-duplicates") await TabHarborTabsService.closeDuplicates({ windowId: tab.windowId });
  else if (command === "undo-close") await TabHarborTabsService.undo();
  else if (command === "group-by-site") await TabHarborTabsService.groupBySite({ windowId: tab.windowId });
}
// O ícone só tem lugar para um "!": o motivo aparece na próxima vez que a extensão for aberta.
async function signalFailure(error) {
  await TabHarborNotice.leave(error.message, { error: true, ours: TabHarborI18n.isOurs(error) });
  await flash("!");
}
// Sem tela aberta, o ícone é o único lugar para confirmar um atalho. Falhar aqui não desfaz a ação.
async function flash(text) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab) return;
    badge.heldUntil = Date.now() + 1500;
    badge.generation += 1; // descarta a contagem que já estava em curso
    scheduleBadgeUpdate();
    await chrome.action.setBadgeText({ tabId: tab.id, text });
  } catch (error) { console.warn("Tab Harbor: não foi possível sinalizar no ícone.", error.message); }
}
chrome.commands.onCommand.addListener((command, tab) => {
  handleCommand(command, tab).catch((error) => { console.warn(`Tab Harbor: atalho ${command}: ${error.message}`); return signalFailure(error); });
});

// ---------- barra de endereço ----------
const { omnibox } = chrome;
omnibox.onInputStarted.addListener(TabHarborOmnibox.begin);
omnibox.onInputCancelled.addListener(TabHarborOmnibox.rest);
function suggestFor(text, suggest) {
  return TabHarborOmnibox.change(text, suggest).catch((error) => { console.warn("Tab Harbor: a busca na barra de endereço falhou.", error.message); suggest([]); });
}
async function runFromAddress(text, disposition) {
  try {
    if (await TabHarborOmnibox.enter(text, disposition, (type, payload) => handleMessage({ type, payload }))) await flash("✓");
  } catch (error) { console.warn(`Tab Harbor: barra de endereço: ${error.message}`); await signalFailure(error); }
}
omnibox.onInputChanged.addListener(suggestFor);
omnibox.onInputEntered.addListener(runFromAddress);
TabHarborOmnibox.rest();

// ---------- ciclo de vida ----------
function keepAutosave() {
  syncAutosave().catch((error) => console.warn("Tab Harbor: não foi possível agendar a cópia automática.", error.message));
}
// Cada parte das preferências e o que ela refaz.
const SUBJECTS = [
  [({ general }) => general.badgeMode, () => scheduleBadgeUpdate()],
  [({ adblock: { enabled, customBlock, customAllow, pausedSites } }) => [enabled, customBlock, customAllow, pausedSites], scheduleDnrSync],
  [({ videoSpeed: { enabled, persistent, perSite } }) => [enabled, persistent, Object.keys(perSite).filter((site) => perSite[site].enabled).sort()], scheduleVideoSync],
  [({ general }) => [general.autosave, general.autosaveMinutes], keepAutosave],
  [({ archive }) => archive.enabled, keepArchive],
];
chrome.runtime.onInstalled.addListener(() => {
  // A 1.x registrava o script de vídeo com outro nome.
  chrome.scripting.unregisterContentScripts({ ids: ["tab-harbor-persistent-video"] }).catch(() => {});
  TabHarborSessionsService.list().catch((error) => console.warn("Tab Harbor: migração das sessões falhou.", error.message));
});
// Vazio de propósito: ter o ouvinte faz o navegador acordar este arquivo ao abrir, e o fim dele roda.
chrome.runtime.onStartup.addListener(() => {});
chrome.permissions.onAdded.addListener(scheduleVideoSync);
chrome.permissions.onRemoved.addListener(scheduleVideoSync);
chrome.storage.onChanged.addListener((changes, area) => {
  const change = area === "local" && changes[TabHarborSettings.STORAGE_KEY];
  if (!change) return;
  const [before, after] = [change.oldValue, change.newValue].map(TabHarborSettings.migrate);
  for (const [read, sync] of SUBJECTS) if (JSON.stringify(read(before)) !== JSON.stringify(read(after))) sync();
});
const { onCreated, onActivated, onRemoved, onMoved, onAttached, onDetached, onUpdated } = chrome.tabs;
onCreated.addListener((tab) => scheduleBadgeUpdate(tab.windowId));
onActivated.addListener(({ windowId }) => scheduleBadgeUpdate(windowId));
onRemoved.addListener((_, { windowId, isWindowClosing }) => { if (!isWindowClosing) scheduleBadgeUpdate(windowId); });
onMoved.addListener((_, { windowId }) => scheduleBadgeUpdate(windowId));
onAttached.addListener((_, { newWindowId }) => scheduleBadgeUpdate(newWindowId));
onDetached.addListener((_, { oldWindowId }) => scheduleBadgeUpdate(oldWindowId));
onUpdated.addListener((_, change, tab) => { if (change.url || change.status === "complete") scheduleBadgeUpdate(tab.windowId); });
keepAutosave();
keepArchive();
// Se este arquivo parou no meio de uma guarda, o que continuou aberto sai do arquivo agora.
TabHarborArchiveService.settle().catch((error) => console.warn("Tab Harbor: a guarda interrompida não foi conferida.", error.message));
syncOnce().catch((error) => console.warn("Tab Harbor: não foi possível sincronizar.", error.message));
