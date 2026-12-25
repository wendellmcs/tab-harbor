(function (root) {
  // Textos da extensão: ficam em _locales/<idioma>/messages.json, e o navegador escolhe o idioma.
  // Um texto que falta aparece como a própria chave: um erro à vista, e não um botão em branco.
  // Vazio só quando a extensão foi recarregada e este script ficou para trás em uma página aberta.
  function t(key, ...values) {
    try { return chrome.i18n.getMessage(key, values.map(String)) || key; } catch { return ""; }
  }

  // Números e datas seguem o navegador (en-GB, pt-PT) só quando ele fala o mesmo idioma dos textos.
  const language = (tag) => tag.split("-")[0];
  function pickLocale() {
    const texts = t("locale");
    const browser = chrome.i18n.getUILanguage();
    return language(browser) === language(texts) ? browser : texts;
  }

  // Erro com texto nosso, que já diz o que fazer. Os do navegador vêm em inglês e passam por explain().
  const NAME = "TabHarborError";
  const own = (message) => Object.assign(new Error(message), { name: NAME });
  const problem = (key, ...values) => own(t(key, ...values));
  const isOurs = (error) => error?.name === NAME;
  // Resposta de falha do service worker: só o texto atravessa a mensagem, com a marca de quem o escreveu.
  function failure(response, fallback) {
    if (!response?.error) return problem(fallback);
    return response.ours ? own(response.error) : new Error(response.error);
  }

  root.TabHarborI18n = { t, locale: pickLocale(), own, problem, isOurs, failure };
})(globalThis);
