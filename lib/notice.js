(function (root) {
  // Recado que ninguém estava olhando: um atalho que falhou, ou um aviso que chegou quando o popup já tinha fechado.
  // A próxima tela aberta o mostra uma vez. Some sozinho em pouco tempo, para não falar de algo já esquecido.
  const KEY = "tabHarborNotice";
  const FRESH_MS = 120000;
  const { session } = chrome.storage;

  // Um de cada vez, entre todas as telas: duas abertas juntas não mostram o mesmo recado, nem uma apaga o que acabou de chegar.
  const alone = (operation) => navigator.locks.request(KEY, operation);
  // Com assunto, só sai o recado daquele assunto: o bloqueio que voltou a funcionar tira o aviso da falha dele, e mais nenhum.
  // Com texto, só sai o recado que diz aquilo: a tela que já mostrou o aviso dela não apaga uma falha que ninguém leu.
  const drop = (tag, text) => alone(async () => {
    const kept = (await session.get(KEY))[KEY];
    if ((!tag || kept?.tag === tag) && (text === undefined || kept?.text === text)) await session.remove(KEY);
  });
  const fresh = (notice) => Boolean(notice) && Date.now() - notice.at < FRESH_MS;
  const lost = (reason) => console.warn("Tab Harbor: o recado se perdeu.", reason?.message);
  // Guardar o recado nunca pode derrubar a ação de que ele fala.
  // ours: o texto é da extensão, já no idioma da pessoa; false é texto do navegador, que a tela explica antes de mostrar.
  // tag: o assunto de uma falha que nenhuma tela tem como saber; a tela que estiver aberta mostra na hora (watch).
  const leave = (text, { error = false, ours = true, tag = "" } = {}) => alone(async () => {
    // Uma vaga só: a falha que ninguém viu ainda não dá lugar a um aviso comum.
    const kept = (await session.get(KEY))[KEY];
    if (kept?.error && !error && fresh(kept)) return;
    await session.set({ [KEY]: { text, error, ours, tag, at: Date.now() } });
  }).catch(lost);
  // tagged: só o recado com assunto; o que estiver guardado sem assunto fica onde está.
  const take = ({ tagged = false } = {}) => alone(async () => {
    const notice = (await session.get(KEY))[KEY];
    if (!notice || (tagged && !notice.tag)) return null;
    await session.remove(KEY);
    return fresh(notice) ? notice : null;
  });
  // Os recados sem assunto esperam a próxima abertura: quem os deixou sabe que a tela aberta já mostrou o aviso dela.
  // Tela escondida (aba em segundo plano) não pega o recado: ele fica para a que a pessoa está vendo, ou para quando esta voltar.
  const watch = (show) => {
    const look = () => { if (document.visibilityState === "visible") take({ tagged: true }).then((notice) => notice && show(notice)).catch(lost); };
    session.onChanged.addListener((changes) => { if (changes[KEY]?.newValue) look(); });
    document.addEventListener("visibilitychange", look);
  };
  root.TabHarborNotice = { leave, take, drop, watch };
})(globalThis);
