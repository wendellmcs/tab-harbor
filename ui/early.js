// Pede ao navegador o que a primeira tela mostra enquanto os outros arquivos ainda carregam.
// Uma recusa aqui é tratada por quem usa a resposta.
globalThis.TabHarborEarly = {
  window: chrome.windows.getCurrent(),
  active: chrome.tabs.query({ active: true, currentWindow: true }),
  tabs: chrome.tabs.query({ windowType: "normal" }),
  groups: chrome.tabGroups.query({}),
};
for (const answer of Object.values(globalThis.TabHarborEarly)) answer.catch(() => {});
