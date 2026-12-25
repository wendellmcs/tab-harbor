(function (root) {
  // Ações que valem mesmo sem tela aberta: a busca da extensão e a barra de endereço mostram e executam esta lista.
  const { t } = root.TabHarborI18n;
  const { formatDate } = root.TabHarborFormat;
  const { fold } = root.TabHarborTabs;

  const others = ({ tabs, windowId }) => tabs.filter((tab) => tab.windowId === windowId && !tab.active && !tab.pinned);
  // As mesmas que o serviço aceita suspender: sem isso, a ação apareceria só para dizer que não há nada a fazer.
  const awake = (now) => others(now).filter((tab) => !tab.discarded && !tab.audible);
  const audible = ({ tabs }) => tabs.filter((tab) => tab.audible && !tab.mutedInfo?.muted);
  const idsOf = (list) => ({ ids: list.map((tab) => tab.id) });
  const here = ({ windowId }) => ({ windowId });
  const theme = (value) => () => root.TabHarborSettings.updateStorage({ general: { theme: value } });

  // type e payload: o pedido ao serviço de fundo. apply: o que não passa por ele. needs: sem isso, a ação não aparece.
  const ALL = () => [
    { id: "saveWindow", icon: "sessions", label: t("actSaveWindow"), words: t("actSaveWindowWords"), type: "sessions.save", payload: ({ windowId }) => ({ name: t("windowOf", formatDate(Date.now())), windowId }) },
    { id: "saveAll", icon: "window", label: t("actSaveAll"), words: t("actSaveAllWords"), type: "sessions.save", payload: () => ({ name: t("allWindowsOf", formatDate(Date.now())) }) },
    { id: "closeDuplicates", icon: "copy", label: t("cmdCloseDuplicates"), words: t("actDuplicatesWords"), type: "tabs.closeDuplicates", payload: here },
    { id: "undo", icon: "undo", label: t("cmdUndoClose"), words: t("actUndoWords"), type: "tabs.undo", payload: () => ({}) },
    { id: "groupBySite", icon: "group", label: t("cmdGroupBySite"), words: t("actGroupWords"), type: "tabs.groupBySite", payload: here },
    { id: "sortTitle", icon: "sort", label: t("actSortTitle"), words: t("actSortTitleWords"), type: "tabs.sort", payload: ({ windowId }) => ({ windowId, by: "title" }) },
    { id: "sortSite", icon: "globe", label: t("actSortSite"), words: t("actSortSiteWords"), type: "tabs.sort", payload: ({ windowId }) => ({ windowId, by: "site" }) },
    { id: "merge", icon: "window", label: t("actMerge"), words: t("actMergeWords"), type: "tabs.merge", payload: here },
    { id: "suspendOthers", icon: "sleep", label: t("actSuspendOthers"), words: t("actSuspendOthersWords"), needs: awake, type: "tabs.suspend", payload: (now) => idsOf(awake(now)) },
    { id: "closeOthers", icon: "close", label: t("actCloseOthers"), words: t("actCloseOthersWords"), needs: others, type: "tabs.close", payload: (now) => idsOf(others(now)) },
    { id: "muteAll", icon: "mute", label: t("actMuteAll"), words: t("actMuteAllWords"), needs: audible, type: "tabs.mute", payload: (now) => ({ ...idsOf(audible(now)), value: true }) },
    { id: "themeLight", icon: "bolt", label: t("actThemeLight"), words: t("actThemeLightWords"), apply: theme("light") },
    { id: "themeDark", icon: "moon", label: t("actThemeDark"), words: t("actThemeDarkWords"), apply: theme("dark") },
  ];
  // now: { tabs, windowId }, as abas abertas e a janela em uso.
  const available = (now) => ALL().filter(({ needs }) => !needs || needs(now).length > 0);
  function search(actions, query) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    return actions.filter((action) => { const text = fold(`${action.label} ${action.words}`); return words.every((word) => text.includes(word)); });
  }

  root.TabHarborActions = { available, search };
})(globalThis);
