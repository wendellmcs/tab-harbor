(function (root) {
  // Fala com content/video-controller.js. Usado pelo popup, pelo painel e pelos atalhos (service worker).
  const FILES = ["lib/i18n.js", "lib/url.js", "lib/format.js", "lib/settings.js", "lib/live-detect.js", "lib/video-core.js", "content/video-controller.js"];

  const { own, problem, isOurs } = root.TabHarborI18n;

  async function callInPage(name, args) {
    const controller = globalThis.__tabHarborVideo;
    if (!controller) return null;
    try {
      await controller.ready;
      return await controller.run(name, args);
    } catch (error) {
      console.warn("Tab Harbor:", error);
      return { count: 0, error: chrome.i18n.getMessage("videoBroken") };
    }
  }

  // Injeta em todos os frames e escolhe o que tem o vídeo principal.
  async function locate(tabId) {
    const target = { tabId, allFrames: true };
    // Sem esperar o carregamento: um anúncio preso carregando não pode segurar o controle do vídeo.
    await chrome.scripting.executeScript({ target, files: FILES, injectImmediately: true });
    const results = (await chrome.scripting.executeScript({ target, func: callInPage, args: ["state", []], injectImmediately: true })).filter((item) => item.result);
    // Nenhum controlador respondeu: a página foi trocada entre os dois passos, o que não é o mesmo que não ter vídeo.
    if (!results.length) throw problem("videoReloaded");
    const [best] = results.filter((item) => item.result.count).sort((a, b) => b.result.weight - a.result.weight);
    if (best) return { frameId: best.frameId, state: best.result };
    const broken = results.find((item) => item.result.error);
    if (broken) throw own(broken.result.error);
    return { frameId: 0, state: { count: 0 } };
  }
  async function run(tabId, frameId, name, ...args) {
    const [outcome] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, func: callInPage, args: [name, args], injectImmediately: true });
    if (!outcome?.result) throw problem("videoReloaded");
    return outcome.result;
  }
  // As recusas do navegador vêm em inglês. denied: falta permissão; blocked: página protegida; failed: falha passageira.
  function kindOf(error) {
    if (isOurs(error)) return "failed";
    if (/must request permission|cannot access contents/i.test(error.message)) return "denied";
    return /cannot be scripted|cannot access a|error page/i.test(error.message) ? "blocked" : "failed";
  }

  // Acesso permanente a um site: precisa ser chamado direto no clique, sem await antes.
  function requestSite(site) {
    const origins = root.TabHarborUrl.originsFor(site);
    return origins.length ? chrome.permissions.request({ origins }) : Promise.resolve(false);
  }
  function hasSite(site) {
    const origins = root.TabHarborUrl.originsFor(site);
    return origins.length ? chrome.permissions.contains({ origins }) : Promise.resolve(false);
  }

  root.TabHarborVideoClient = { FILES, locate, run, kindOf, requestSite, hasSite };
})(globalThis);
