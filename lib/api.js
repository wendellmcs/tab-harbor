(function (root) {
  const HOST_ORIGINS = ["http://*/*", "https://*/*"];

  function fromCallback(setup) {
    return new Promise((resolve, reject) => {
      setup((result) => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve(result);
      });
    });
  }

  let storageQueue = Promise.resolve();
  function queueStorage(operation) {
    storageQueue = storageQueue.then(operation, operation);
    return storageQueue;
  }

  function storageGet(defaults, storage = chrome.storage.local) {
    return fromCallback((done) => storage.get(defaults, done));
  }
  function storageSet(items, storage = chrome.storage.local) {
    return fromCallback((done) => storage.set(items, done));
  }

  function tabsQuery(queryInfo = {}) {
    return fromCallback((done) => chrome.tabs.query(queryInfo, done));
  }
  function tabsUpdate(tabId, updateInfo) {
    return fromCallback((done) => chrome.tabs.update(tabId, updateInfo, done));
  }
  function tabsRemove(tabIds) {
    return fromCallback((done) => chrome.tabs.remove(tabIds, done));
  }
  function windowsCreate(createData) {
    return fromCallback((done) => chrome.windows.create(createData, done));
  }
  function activeTab(queryInfo = { active: true, currentWindow: true }) {
    return tabsQuery(queryInfo).then((tabs) => (tabs && tabs[0]) || null);
  }
  function executeScript(injection) {
    return fromCallback((done) => chrome.scripting.executeScript(injection, done));
  }
  // Injeta arquivos e roda a função em todos os frames; devolve o frame com vídeos (count > 0).
  async function injectAndRun(files, func, args = [], options = {}) {
    const tab = options.tab || await activeTab(options.query);
    if (!tab || typeof tab.id !== "number") throw new Error("Não foi possível identificar a aba ativa.");
    const target = { tabId: tab.id, allFrames: true };
    if (files && files.length) await executeScript({ target, files });
    const results = await executeScript({ target, func, args });
    return { tab, result: results.find((item) => item?.result?.count > 0) || results[0], results };
  }

  function permissionsContains(origins = HOST_ORIGINS) {
    return fromCallback((done) => {
      if (!chrome.permissions?.contains) { done(false); return; }
      chrome.permissions.contains({ origins }, done);
    }).then(Boolean);
  }
  function permissionsRequest(origins = HOST_ORIGINS) {
    return fromCallback((done) => {
      if (!chrome.permissions?.request) { done(false); return; }
      chrome.permissions.request({ origins }, done);
    }).then(Boolean);
  }

  root.TabHarborApi = {
    HOST_ORIGINS,
    fromCallback,
    queueStorage,
    storageGet,
    storageSet,
    tabsQuery,
    tabsUpdate,
    tabsRemove,
    windowsCreate,
    activeTab,
    executeScript,
    injectAndRun,
    permissionsContains,
    permissionsRequest,
  };
})(globalThis);
