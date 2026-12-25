(function (root) {
  const BLOCK_BASE = 100000;
  const ALLOW_BASE = 1;
  const RESOURCE_TYPES = ["script", "image", "stylesheet", "font", "media", "sub_frame", "xmlhttprequest", "ping", "websocket", "other"];
  const BLOCK_RESOURCE_TYPES = ["main_frame", ...RESOURCE_TYPES];
  const PAUSE_PRIORITY = 1000; // acima de qualquer endereço: o mais longo tem 127 partes
  // Entre duas regras da pessoa vence a do endereço com mais partes: dá para bloquear jogos.exemplo.com com exemplo.com
  // permitido, e o contrário. A lista incluída fica com 1, abaixo de todas.
  const partsOf = (domain) => domain.split(".").length;
  const blockPriority = (domain) => 2 * partsOf(domain);
  const allowPriority = (domain) => 2 * partsOf(domain) + 1;

  function chunks(items, size) {
    const result = [];
    for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
    return result;
  }

  function buildRules({ customBlock = [], customAllow = [], pausedSites = [], enabled = true } = {}) {
    if (!enabled) return [];
    const allowDomains = [...new Set(customAllow.map((domain) => root.TabHarborUrl.canonicalHostname(domain)).filter(Boolean))].sort();
    const paused = [...new Set(pausedSites.map((domain) => root.TabHarborUrl.canonicalHostname(domain)).filter(Boolean))].sort();
    const allowSet = new Set(allowDomains);
    const blocked = [...new Set(customBlock.map((domain) => root.TabHarborUrl.canonicalHostname(domain)).filter((domain) => domain && !allowSet.has(domain)))].sort();
    const rules = [];
    let allowId = ALLOW_BASE;
    for (const domain of allowDomains) {
      rules.push({
        id: allowId++,
        priority: allowPriority(domain),
        action: { type: "allow" },
        // Vale também para abrir: o permitido pode ser parte de um domínio que a pessoa bloqueou inteiro.
        condition: { requestDomains: [domain], resourceTypes: BLOCK_RESOURCE_TYPES },
      });
    }
    for (const domain of paused) {
      rules.push({
        id: allowId++,
        priority: PAUSE_PRIORITY,
        action: { type: "allow" },
        condition: { initiatorDomains: [domain], resourceTypes: RESOURCE_TYPES },
      });
    }
    // A regra acima vale na hora, mas só para o que o próprio site pede. Esta vale para a página inteira, com os quadros
    // de outros sites dentro dela, a partir da próxima abertura.
    if (paused.length) {
      rules.push({
        id: allowId++,
        priority: PAUSE_PRIORITY,
        action: { type: "allowAllRequests" },
        condition: { requestDomains: paused, resourceTypes: ["main_frame"] },
      });
    }
    // Cada regra leva até 40 endereços da mesma prioridade.
    [...Map.groupBy(blocked, blockPriority)].flatMap(([priority, domains]) => chunks(domains, 40).map((group) => [priority, group])).forEach(([priority, group], index) => {
      rules.push({
        id: BLOCK_BASE + index,
        priority,
        action: { type: "block" },
        condition: { requestDomains: group, resourceTypes: BLOCK_RESOURCE_TYPES },
      });
    });
    return rules;
  }

  // Lista incluída: vai pronta no pacote e nunca impede abrir um site, só o que as páginas chamam.
  // Um site da lista continua funcionando quando visitado: o endereço principal dele só é barrado a pedido de outro site.
  // Endereços só de anúncio, como ads.exemplo.com, são barrados sempre.
  const MAIN = /^(www|web|m|mobile|app|dashboard|account|login|my)\.|^[^.]+\.[^.]+$|^[^.]+\.(com|co|net|org|gov|gob|gub|gouv|go|edu|ac|mil|ne|or|info)\.[a-z]{2}$/;
  function buildListRules(domains) {
    const main = domains.filter((domain) => MAIN.test(domain));
    const rest = domains.filter((domain) => !MAIN.test(domain));
    return [[main, { domainType: "thirdParty" }], [rest, {}]].map(([requestDomains, more], index) => ({
      id: index + 1, priority: 1, action: { type: "block" }, condition: { requestDomains, resourceTypes: RESOURCE_TYPES, ...more },
    })).filter((rule) => rule.condition.requestDomains.length);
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

  root.TabHarborDnr = { buildRules, buildListRules, rulesSignature, canonicalJson, BLOCK_BASE, ALLOW_BASE, RESOURCE_TYPES, BLOCK_RESOURCE_TYPES };
})(globalThis);
