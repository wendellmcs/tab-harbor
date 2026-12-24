// Script clássico, carregado antes do CSS pintar: evita o clarão do tema errado ao abrir.
globalThis.TabHarborTheme = {
  set(theme) {
    if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
    localStorage.setItem("tabHarborTheme", theme);
  },
};
globalThis.TabHarborTheme.set(localStorage.getItem("tabHarborTheme") || "auto");
