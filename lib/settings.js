(function (root) {
  const STORAGE_KEY = "tabHarborSettings";
  const SCHEMA_VERSION = 3;
  const LIVE_POLICIES = ["suggest", "reset", "ignore"];
  const BADGE_MODES = ["duplicates", "total", "none"];
  const ARCHIVE_DAYS = [3, 7, 14, 30];
  const MAX_PRESETS = 8;
  const defaults = {
    schemaVersion: SCHEMA_VERSION,
    general: { badgeMode: "duplicates", theme: "auto", autosave: true, autosaveMinutes: 10 },
    videoSpeed: {
      enabled: true,
      persistent: false,
      defaultRate: 1,
      step: 0.25,
      min: 0.1,
      max: 4,
      presets: [1, 1.25, 1.5, 2, 3],
      showOverlay: true,
      livePolicy: "suggest",
      fightback: true,
      perSite: {},
    },
    // Desligado até a pessoa pedir: guardar fecha abas.
    archive: { enabled: false, days: 7 },
    adblock: {
      enabled: false,
      customBlock: [],
      customAllow: [],
      pausedSites: [],
    },
  };

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function merge(base, override) {
    if (!override || typeof override !== "object" || Array.isArray(override)) return clone(base);
    const result = { ...clone(base) };
    for (const [key, value] of Object.entries(override)) {
      if (value && typeof value === "object" && !Array.isArray(value) && result[key] && typeof result[key] === "object" && !Array.isArray(result[key])) {
        result[key] = merge(result[key], value);
      } else {
        result[key] = value;
      }
    }
    return result;
  }

  function readPath(rootObject, path) {
    return String(path || "").split(".").filter(Boolean).reduce((value, key) => value?.[key], rootObject);
  }
  function removePathEntry(settings, mapPath, entryKey) {
    const clean = clone(settings);
    if (!String(mapPath || "").split(".").filter(Boolean).length || !entryKey) return clean;
    const map = readPath(clean, mapPath);
    if (!map || typeof map !== "object" || Array.isArray(map)) return clean;
    delete map[entryKey];
    return clean;
  }

  // Mantém apenas chaves do schema (mapas livres, como perSite, preservam as entradas).
  function pruneToSchema(base, override) {
    if (!override || typeof override !== "object" || Array.isArray(override)) return clone(base);
    const result = {};
    for (const [key, baseValue] of Object.entries(base)) {
      if (!(key in override)) { result[key] = clone(baseValue); continue; }
      const value = override[key];
      const isObject = baseValue && typeof baseValue === "object" && !Array.isArray(baseValue);
      if (!isObject) { result[key] = value; continue; }
      const isFreeMap = Object.keys(baseValue).length === 0;
      result[key] = isFreeMap
        ? (value && typeof value === "object" && !Array.isArray(value) ? clone(value) : clone(baseValue))
        : pruneToSchema(baseValue, value);
    }
    return result;
  }

  function sanitizeList(value) {
    return [...new Set((Array.isArray(value) ? value : []).map((item) => root.TabHarborUrl.canonicalHostname(item)).filter(Boolean))].sort();
  }

  // Só número, ou texto que contém um, é limitado; o resto (vazio, nulo, verdadeiro ou falso) cai no fallback.
  function clampNumber(value, fallback, min, max) {
    const number = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
    return Math.min(max, Math.max(min, Number.isFinite(number) ? number : fallback));
  }

  function sanitizePresets(value, { min, max }) {
    const rates = (Array.isArray(value) ? value : []).map(Number).filter((rate) => Number.isFinite(rate) && rate >= min && rate <= max);
    const unique = [...new Set(rates)].slice(0, MAX_PRESETS).sort((a, b) => a - b);
    return unique.length ? unique : [clampNumber(1, 1, min, max)];
  }

  // Flags com padrão true são opt-out; com padrão false, opt-in.
  function optOutFlag(value) { return value !== false; }
  function optInFlag(value) { return value === true; }

  function migrate(raw) {
    const input = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const migrated = pruneToSchema(defaults, input);
    migrated.schemaVersion = SCHEMA_VERSION;
    migrated.videoSpeed.min = clampNumber(migrated.videoSpeed.min, 0.1, 0.1, 4);
    migrated.videoSpeed.max = clampNumber(migrated.videoSpeed.max, 4, migrated.videoSpeed.min, 16);
    migrated.videoSpeed.defaultRate = clampNumber(migrated.videoSpeed.defaultRate, 1, migrated.videoSpeed.min, migrated.videoSpeed.max);
    migrated.videoSpeed.step = clampNumber(migrated.videoSpeed.step, 0.25, 0.05, 1);
    migrated.adblock.customBlock = sanitizeList(migrated.adblock.customBlock);
    migrated.adblock.customAllow = sanitizeList(migrated.adblock.customAllow);
    migrated.adblock.pausedSites = sanitizeList(migrated.adblock.pausedSites);
    migrated.general.badgeMode = BADGE_MODES.includes(migrated.general.badgeMode) ? migrated.general.badgeMode : defaults.general.badgeMode;
    migrated.videoSpeed.enabled = optOutFlag(migrated.videoSpeed.enabled);
    migrated.videoSpeed.persistent = optInFlag(migrated.videoSpeed.persistent);
    migrated.videoSpeed.livePolicy = LIVE_POLICIES.includes(migrated.videoSpeed.livePolicy) ? migrated.videoSpeed.livePolicy : "suggest";
    migrated.videoSpeed.showOverlay = optOutFlag(migrated.videoSpeed.showOverlay);
    migrated.videoSpeed.presets = sanitizePresets(migrated.videoSpeed.presets, migrated.videoSpeed);
    migrated.general.theme = ["auto", "light", "dark"].includes(migrated.general.theme) ? migrated.general.theme : defaults.general.theme;
    migrated.general.autosave = optOutFlag(migrated.general.autosave);
    migrated.general.autosaveMinutes = clampNumber(migrated.general.autosaveMinutes, 10, 1, 120);
    migrated.archive.enabled = optInFlag(migrated.archive.enabled);
    migrated.archive.days = ARCHIVE_DAYS.find((days) => days === Number(migrated.archive.days)) || defaults.archive.days;
    migrated.videoSpeed.fightback = optOutFlag(migrated.videoSpeed.fightback);
    migrated.adblock.enabled = optInFlag(migrated.adblock.enabled);
    delete migrated.adblock.listVersion; // da 2.0; a versão da lista agora é a da extensão
    const siteRules = {};
    // A forma canônica tem prioridade; aliases preenchem apenas campos ausentes.
    const entries = Object.entries(migrated.videoSpeed.perSite || {}).sort(([a], [b]) => {
      const aCanonical = a === root.TabHarborUrl.canonicalHostname(a);
      const bCanonical = b === root.TabHarborUrl.canonicalHostname(b);
      return Number(aCanonical) - Number(bCanonical) || a.localeCompare(b);
    });
    for (const [hostname, rule] of entries) {
      const site = root.TabHarborUrl.canonicalHostname(hostname);
      if (!site || !rule || typeof rule !== "object" || Array.isArray(rule)) continue;
      siteRules[site] = { ...siteRules[site], ...rule };
    }
    // Até o schema 2 toda regra ganhava livePolicy "suggest" sozinha, e isso vencia a política global.
    const inheritedSuggest = Number(input.schemaVersion || 0) < 3;
    migrated.videoSpeed.perSite = Object.fromEntries(Object.entries(siteRules).map(([site, rule]) => {
      const clean = {
        rate: clampNumber(rule.rate, migrated.videoSpeed.defaultRate, migrated.videoSpeed.min, migrated.videoSpeed.max),
        enabled: optOutFlag(rule.enabled),
      };
      const explicit = LIVE_POLICIES.includes(rule.livePolicy) && !(inheritedSuggest && rule.livePolicy === "suggest");
      if (explicit) clean.livePolicy = rule.livePolicy;
      return [site, clean];
    }));
    return migrated;
  }

  function getDefaults() { return clone(defaults); }
  function lastError() {
    return globalThis.chrome?.runtime?.lastError;
  }
  function getStorage(storage = chrome.storage.local) {
    return new Promise((resolve, reject) => storage.get({ [STORAGE_KEY]: defaults }, (data) => {
      const error = lastError();
      if (error) reject(new Error(error.message));
      else resolve(migrate(data[STORAGE_KEY]));
    }));
  }

  // Escritas serializadas: cada contexto tem uma única fila para evitar RMW perdido.
  let writeChain = Promise.resolve();
  function enqueueWrite(operation) {
    const next = writeChain.then(operation, operation);
    writeChain = next;
    return next;
  }
  function writeStorage(clean, storage) {
    return new Promise((resolve, reject) => storage.set({ [STORAGE_KEY]: clean }, () => {
      const error = lastError();
      if (error) reject(new Error(error.message));
      else resolve(clean);
    }));
  }
  function sendRemote(type, payload) {
    if (typeof window === "undefined" || !chrome.runtime?.sendMessage) return null;
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type, ...payload }, (response) => {
        const error = lastError();
        if (error) reject(new Error(error.message));
        else if (!response?.ok) reject(root.TabHarborI18n.failure(response, "errSaveSettings"));
        else resolve(response.settings);
      });
    });
  }
  function setStorage(settings, storage = chrome.storage.local) {
    const remote = storage === globalThis.chrome?.storage?.local && sendRemote("settings.replace", { settings: migrate(settings) });
    if (remote) return remote;
    const clean = migrate(settings);
    return enqueueWrite(() => writeStorage(clean, storage));
  }
  function updateStorage(patch, storage = chrome.storage.local) {
    const remote = storage === globalThis.chrome?.storage?.local && sendRemote("settings.update", { patch });
    if (remote) return remote;
    return enqueueWrite(() => getStorage(storage).then((current) => writeStorage(migrate(merge(current, patch)), storage)));
  }
  function removeStorageEntry(mapPath, entryKey, storage = chrome.storage.local) {
    const remote = storage === globalThis.chrome?.storage?.local && sendRemote("settings.remove-entry", { mapPath, entryKey });
    if (remote) return remote;
    return enqueueWrite(() => getStorage(storage).then((current) => writeStorage(migrate(removePathEntry(current, mapPath, entryKey)), storage)));
  }
  function setListEntry(mapPath, entryValue, enabled, storage = chrome.storage.local) {
    const remote = storage === globalThis.chrome?.storage?.local && sendRemote("settings.set-list-entry", { mapPath, entryValue, enabled });
    if (remote) return remote;
    return enqueueWrite(() => getStorage(storage).then((current) => {
      const clean = clone(current);
      const parts = String(mapPath || "").split(".").filter(Boolean);
      const parent = parts.slice(0, -1).reduce((value, key) => value?.[key], clean);
      const key = parts.at(-1);
      const canonical = root.TabHarborUrl.canonicalHostname(entryValue);
      // Responder que salvou sem ter salvado deixaria a pessoa achando que o site está pausado.
      if (!parent || !key || !canonical) throw root.TabHarborI18n.problem("errBadSetting");
      const values = new Set(Array.isArray(parent[key]) ? parent[key] : []);
      if (enabled) values.add(canonical); else values.delete(canonical);
      parent[key] = [...values];
      return writeStorage(migrate(clean), storage);
    }));
  }

  root.TabHarborSettings = { STORAGE_KEY, SCHEMA_VERSION, ARCHIVE_DAYS, getDefaults, migrate, getStorage, setStorage, updateStorage, removeStorageEntry, setListEntry, merge, clampNumber };
})(globalThis);
