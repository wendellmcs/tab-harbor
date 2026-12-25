(function (root) {
  // Espaços: conjuntos de abas com nome e cor que se revezam na mesma janela. Aqui ficam as contas, sem o navegador.
  const { sanitizeWindow, newId, text } = root.TabHarborSessions;
  const STORAGE_KEY = "tabHarborSpaces";
  const VERSION = 1;
  const MAX_SPACES = 30;
  const COLORS = ["blue", "green", "orange", "purple", "red", "cyan", "yellow", "pink", "grey"];

  const nothing = () => ({ tabs: [], groups: [] });
  function sanitizeSpace(raw) {
    if (!raw || typeof raw !== "object" || !raw.window || !Array.isArray(raw.window.tabs)) return null;
    // Fixadas não pertencem a espaço nenhum; o resto entra como aba comum.
    const window = sanitizeWindow({ ...raw.window, tabs: raw.window.tabs.map((tab) => ({ ...tab, pinned: false })) }) || nothing();
    const updatedAt = Number(raw.updatedAt);
    return {
      id: text(raw.id, 100) || newId(),
      name: text(raw.name, 120) || root.TabHarborI18n.t("unnamedSpace"),
      color: COLORS.includes(raw.color) ? raw.color : "grey",
      window,
      updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : 0,
    };
  }
  function sanitizeSpaces(raw) {
    const input = Array.isArray(raw) ? raw : [];
    const seen = new Set();
    const spaces = [];
    for (const item of input) {
      const space = sanitizeSpace(item);
      if (!space || seen.has(space.id)) continue;
      seen.add(space.id);
      spaces.push(space);
    }
    return { spaces, ignored: input.length - spaces.length };
  }
  // A primeira cor que ninguém usa; com todas em uso, a menos usada.
  function nextColor(spaces) {
    const uses = (color) => spaces.filter((space) => space.color === color).length;
    return COLORS.reduce((best, color) => (uses(color) < uses(best) ? color : best));
  }

  // Trechos seguidos de abas do mesmo grupo, ou sem grupo, na ordem da janela.
  // Vale para abas abertas (groupId e a lista de grupos do navegador) e para as guardadas (group e a lista delas).
  function runsOf(tabs, groupOf) {
    const runs = [];
    for (const tab of tabs) {
      const group = groupOf(tab);
      const last = runs.at(-1);
      if (last && last.key === (group?.key ?? null)) last.ids.push(tab.id);
      else runs.push({ key: group?.key ?? null, look: group?.look ?? null, ids: [tab.id] });
    }
    return runs;
  }

  // Depois de reabrir o navegador: qual janela tem as abas de qual espaço. Pede pelo menos metade dos endereços
  // guardados e um vencedor só. windows e spaces: [{ id, urls }]. Devolve pares [janela, espaço].
  function matchWindows(windows, spaces) {
    const pairs = [];
    for (const window of windows) {
      const open = new Set(window.urls);
      for (const space of spaces) {
        const saved = new Set(space.urls);
        const common = [...saved].filter((url) => open.has(url)).length;
        if (common && common * 2 >= saved.size) pairs.push({ window: window.id, space: space.id, common });
      }
    }
    pairs.sort((a, b) => b.common - a.common);
    const found = [];
    const free = (pair) => !found.some(([window, space]) => window === pair.window || space === pair.space);
    for (const pair of pairs) {
      // No empate ninguém leva, nem quem viria depois: errar juntaria abas de dois espaços.
      const rival = (other) => other !== pair && other.common >= pair.common && (other.window === pair.window || other.space === pair.space) && free(other);
      if (free(pair) && !pairs.some(rival)) found.push([pair.window, pair.space]);
    }
    return found;
  }

  root.TabHarborSpaces = { STORAGE_KEY, VERSION, MAX_SPACES, COLORS, nothing, sanitizeSpace, sanitizeSpaces, nextColor, runsOf, matchWindows };
})(globalThis);
