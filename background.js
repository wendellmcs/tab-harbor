importScripts("lib/url.js", "lib/tabs-logic.js", "lib/settings.js", "lib/dnr-rules.js", "lib/api.js");

const updateState = { generation: 0, timer: null };
const DNR_FILTERS_URL = "rules/filters.json";
const DNR_RULES = chrome.declarativeNetRequest;
const DNR_MAX_RULES = 5000;
const PERSISTENT_SCRIPT_ID = "tab-harbor-persistent-video";
const PERSISTENT_SCRIPT = {
  id: PERSISTENT_SCRIPT_ID,
  matches: TabHarborApi.HOST_ORIGINS,
  js: ["lib/url.js", "lib/settings.js", "lib/live-detect.js", "lib/video-core.js", "content/video-speed.js"],
  css: ["content/video-speed.css"],
  allFrames: true,
  persistAcrossSessions: true,
  runAt: "document_idle",
};
let persistentScriptSync = Promise.resolve();

function getDuplicateCount(tabs) {
  return TabHarborTabs.duplicateTabs(tabs).length;
}

function queryTabs() {
  return TabHarborApi.tabsQuery({}).then((tabs) => tabs || []);
}

function scheduleBadgeUpdate() {
  clearTimeout(updateState.timer);
  updateState.timer = setTimeout(updateBadge, 100);
}

async function updateBadge() {
  const generation = ++updateState.generation;
  try {
    const [tabs, settings] = await Promise.all([queryTabs(), TabHarborSettings.getStorage()]);
    if (generation !== updateState.generation) return;
    const countsByWindow = new Map();
    for (const tab of tabs) {
      if (!countsByWindow.has(tab.windowId)) countsByWindow.set(tab.windowId, []);
      countsByWindow.get(tab.windowId).push(tab);
    }
    for (const tab of tabs) chrome.action.setBadgeText({ tabId: tab.id, text: "" });
    for (const tab of tabs) {
      if (!tab.active) continue;
      const count = getDuplicateCount(countsByWindow.get(tab.windowId) || []);
      const showBadge = settings.general.badgeMode !== "none";
      chrome.action.setBadgeText({ tabId: tab.id, text: showBadge && count ? String(count) : "" });
      chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#2563eb" });
      chrome.action.setTitle({ tabId: tab.id, title: showBadge && count ? `Tab Harbor — ${count} abas duplicadas nesta janela` : "Tab Harbor" });
    }
  } catch (error) {
    console.warn("Tab Harbor: não foi possível atualizar o badge.", error.message);
  }
}

async function loadFilters() {
  const response = await fetch(chrome.runtime.getURL(DNR_FILTERS_URL));
  if (!response.ok) throw new Error(`Lista de filtros retornou HTTP ${response.status}`);
  return response.json();
}

function rulesSignature(rules) {
  return TabHarborDnr.rulesSignature(rules);
}

async function syncPersistentVideoScript() {
  if (!chrome.scripting?.getRegisteredContentScripts) return;
  const settings = await TabHarborSettings.getStorage();
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [PERSISTENT_SCRIPT_ID] });
  const requested = settings.videoSpeed.enabled && settings.videoSpeed.persistent;
  const enabled = requested && await TabHarborApi.permissionsContains(TabHarborApi.HOST_ORIGINS);
  if (enabled && !registered.length) {
    await chrome.scripting.registerContentScripts([PERSISTENT_SCRIPT]);
  } else if (!enabled && registered.length) {
    await chrome.scripting.unregisterContentScripts({ ids: [PERSISTENT_SCRIPT_ID] });
  }
}

function schedulePersistentVideoScriptSync() {
  persistentScriptSync = persistentScriptSync
    .catch(() => {})
    .then(() => syncPersistentVideoScript())
    .catch((error) => console.warn("Tab Harbor: não foi possível sincronizar o modo persistente.", error.message));
  return persistentScriptSync;
}

async function syncDnrRules() {
  if (!DNR_RULES) return;
  try {
    const [settings, filters, existing] = await Promise.all([
      TabHarborSettings.getStorage(),
      loadFilters(),
      DNR_RULES.getDynamicRules(),
    ]);
    const desired = TabHarborDnr.buildRules({
      domains: filters.domains,
      customBlock: settings.adblock.customBlock,
      customAllow: settings.adblock.customAllow,
      pausedSites: settings.adblock.pausedSites,
      enabled: settings.adblock.enabled,
    });
    if (desired.length > DNR_MAX_RULES) throw new Error(`A lista gerou ${desired.length} regras; o limite configurado é ${DNR_MAX_RULES}.`);
    if (rulesSignature(existing) === rulesSignature(desired)) {
      if (settings.adblock.listVersion !== filters.version) await TabHarborSettings.updateStorage({ adblock: { listVersion: filters.version } });
      return;
    }
    await DNR_RULES.updateDynamicRules({
      removeRuleIds: existing.map((rule) => rule.id),
      addRules: desired,
    });
    if (settings.adblock.listVersion !== filters.version) {
      await TabHarborSettings.updateStorage({ adblock: { listVersion: filters.version } });
    }
  } catch (error) {
    console.warn("Tab Harbor: não foi possível sincronizar o bloqueio.", error.message);
  }
}

// Syncs serializados: chamadas concorrentes (install + storage) não disputam as regras.
let dnrSync = Promise.resolve();
function scheduleDnrSync() {
  dnrSync = dnrSync
    .catch(() => {})
    .then(() => syncDnrRules())
    .catch((error) => console.warn("Tab Harbor: não foi possível sincronizar o bloqueio.", error.message));
  return dnrSync;
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message?.type?.startsWith("settings.")) return;
  // Só páginas da própria extensão podem solicitar mutações; content scripts não.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(""))) {
    respond({ ok: false, error: "Origem não autorizada." });
    return;
  }
  let operation;
  if (message.type === "settings.update") operation = () => TabHarborSettings.updateStorage(message.patch);
  else if (message.type === "settings.replace") operation = () => TabHarborSettings.setStorage(message.settings);
  else if (message.type === "settings.remove-entry" && message.mapPath === "videoSpeed.perSite") {
    operation = () => TabHarborSettings.removeStorageEntry(message.mapPath, message.entryKey);
  } else if (message.type === "settings.set-list-entry" && message.mapPath === "adblock.pausedSites") {
    operation = () => TabHarborSettings.setListEntry(message.mapPath, message.entryValue, message.enabled);
  } else {
    respond({ ok: false, error: "Operação de configuração inválida." });
    return;
  }
  operation().then((settings) => respond({ ok: true, settings }), (error) => respond({ ok: false, error: error.message }));
  return true;
});
chrome.permissions.onAdded.addListener(schedulePersistentVideoScriptSync);
chrome.permissions.onRemoved.addListener(schedulePersistentVideoScriptSync);

chrome.runtime.onInstalled.addListener(() => { scheduleBadgeUpdate(); scheduleDnrSync(); schedulePersistentVideoScriptSync(); });
chrome.runtime.onStartup.addListener(() => { scheduleBadgeUpdate(); scheduleDnrSync(); schedulePersistentVideoScriptSync(); });
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes[TabHarborSettings.STORAGE_KEY]) {
    scheduleDnrSync();
    schedulePersistentVideoScriptSync();
    scheduleBadgeUpdate();
  }
});
chrome.tabs.onCreated.addListener(scheduleBadgeUpdate);
chrome.tabs.onActivated.addListener(scheduleBadgeUpdate);
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url || changeInfo.status === "complete" || changeInfo.title) scheduleBadgeUpdate();
});
chrome.tabs.onRemoved.addListener(scheduleBadgeUpdate);
chrome.tabs.onMoved.addListener(scheduleBadgeUpdate);
chrome.tabs.onAttached.addListener(scheduleBadgeUpdate);
chrome.tabs.onDetached.addListener(scheduleBadgeUpdate);
scheduleBadgeUpdate();
scheduleDnrSync();
schedulePersistentVideoScriptSync();
