// Preenche os textos do HTML. Script clássico, logo depois do conteúdo: roda antes da primeira pintura.
{
  const { t } = globalThis.TabHarborI18n;
  document.documentElement.lang = t("locale");
  // O texto entra antes dos filhos: um rótulo pode ter a explicação dele dentro.
  for (const element of document.querySelectorAll("[data-i18n]")) element.prepend(t(element.dataset.i18n));
  for (const element of document.querySelectorAll("[data-i18n-label]")) element.setAttribute("aria-label", t(element.dataset.i18nLabel));
  for (const element of document.querySelectorAll("[data-i18n-placeholder]")) element.placeholder = t(element.dataset.i18nPlaceholder);
}
