(function (root) {
  const BLOCK_BASE = 100000;
  const ALLOW_BASE = 1;
  const RESOURCE_TYPES = ["script", "image", "stylesheet", "font", "media", "sub_frame", "xmlhttprequest", "ping", "websocket", "other"];
  const BLOCK_RESOURCE_TYPES = ["main_frame", ...RESOURCE_TYPES];

  function chunks(items, size) {
    const result = [];
    for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
    return result;
  }

  function buildRules({ domains = [], customBlock = [], customAllow = [], pausedSites = [], enabled = true } = {}) {
    if (!enabled) return [];
    const allowDomains = [...new Set(customAllow.map((domain) => root.TabHarborUrl.canonicalHostname(domain)).filter(Boolean))].sort();
    const paused = [...new Set(pausedSites.map((domain) => root.TabHarborUrl.canonicalHostname(domain)).filter(Boolean))].sort();
    const allowSet = new Set(allowDomains);
    const blocked = [...new Set([...domains, ...customBlock].map((domain) => root.TabHarborUrl.canonicalHostname(domain)).filter((domain) => domain && !allowSet.has(domain)))].sort();
    const rules = [];
    let allowId = ALLOW_BASE;
    for (const domain of allowDomains) {
      rules.push({
        id: allowId++,
        priority: 10,
        action: { type: "allow" },
        condition: { requestDomains: [domain], resourceTypes: RESOURCE_TYPES },
      });
    }
    for (const domain of paused) {
      rules.push({
        id: allowId++,
        priority: 20,
        action: { type: "allow" },
        condition: { initiatorDomains: [domain], resourceTypes: RESOURCE_TYPES },
      });
    }
    chunks(blocked, 40).forEach((group, index) => {
      rules.push({
        id: BLOCK_BASE + index,
        priority: 1,
        action: { type: "block" },
        condition: { requestDomains: group, resourceTypes: BLOCK_RESOURCE_TYPES },
      });
    });
    return rules;
  }

  // Assinatura canônica: ordem de chaves e de regras não pode derrubar o fast-path de sync.
  function canonicalJson(value) {
    if (Array.isArray(value)) return value.map(canonicalJson);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalJson(value[key])]));
    }
    return value;
  }
  function rulesSignature(rules) {
    return JSON.stringify(canonicalJson([...rules].sort((first, second) => first.id - second.id)));
  }

  root.TabHarborDnr = { buildRules, rulesSignature, canonicalJson, BLOCK_BASE, ALLOW_BASE, RESOURCE_TYPES, BLOCK_RESOURCE_TYPES };
})(globalThis);
