(function () {
  const results = document.querySelector("#results");
  const summary = document.querySelector("#summary");
  let passed = 0;
  let failed = 0;
  const pending = [];
  function equal(actual, expected, message = "valor") { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${message}: esperado ${JSON.stringify(expected)}, recebido ${JSON.stringify(actual)}`); }
  function ok(value, message) { if (!value) throw new Error(message); }
  function test(name, callback) {
    const item = document.createElement("li");
    results.append(item);
    // Sem prazo, um teste que nunca termina deixaria a página sem resumo e sem dizer qual foi.
    const late = new Promise((_, reject) => setTimeout(reject, 3000, new Error("não terminou em 3 s")));
    pending.push(Promise.race([Promise.resolve().then(callback), late]).then(() => {
      passed += 1;
      item.className = "ok";
      item.textContent = `OK — ${name}`;
    }, (error) => {
      failed += 1;
      item.className = "fail";
      item.textContent = `FALHOU — ${name}: ${error?.message ?? error}`;
    }));
  }

  // --- URL ---
  test("normaliza UTM e hash", () => equal(TabHarborUrl.normalizeUrl("https://example.com/a?utm_source=x&x=1#parte"), "https://example.com/a?x=1", "URL"));
  test("canoniza hostname", () => equal(TabHarborUrl.canonicalHostname("WWW.Example.com"), "example.com", "hostname"));
  test("rejeita hostname inválido", () => equal(TabHarborUrl.canonicalHostname("chrome://settings"), "", "hostname interno"));
  test("aceita localhost e single-label", () => equal(TabHarborUrl.canonicalHostname("localhost"), "localhost", "localhost"));
  test("canoniza IDN em punycode", () => equal(TabHarborUrl.canonicalHostname("exämple.de"), "xn--exmple-cua.de", "IDN"));
  test("remove ponto final do hostname", () => equal(TabHarborUrl.canonicalHostname("example.com."), "example.com", "trailing dot"));
  test("aceita IP como hostname", () => equal(TabHarborUrl.canonicalHostname("127.0.0.1"), "127.0.0.1", "IP"));
  test("rejeita labels DNS vazios", () => {
    equal(TabHarborUrl.canonicalHostname("..evil.com"), "", "label inicial vazio");
    equal(TabHarborUrl.canonicalHostname("evil..com"), "", "label intermediário vazio");
  });
  test("rejeita userinfo em hostname", () => equal(TabHarborUrl.canonicalHostname("user:pass@evil.com"), "", "userinfo"));
  test("preserva rotas SPA distintas", () => ok(TabHarborUrl.normalizeUrl("https://app.test/#/inbox") !== TabHarborUrl.normalizeUrl("https://app.test/#/sent"), "hash SPA"));

  // --- Abas ---
  test("encontra abas duplicadas", () => equal(TabHarborTabs.duplicateTabs([{ url: "https://a.test/" }, { url: "https://a.test/#x" }, { url: "https://b.test/" }]).length, 1, "duplicatas"));
  test("mantém a aba mais recente nas duplicatas", () => {
    const keep = { id: 1, url: "https://a.test/", lastAccessed: 50 };
    const drop = { id: 2, url: "https://a.test/", lastAccessed: 10 };
    equal([[keep, drop], [drop, keep]].map((tabs) => TabHarborTabs.duplicateTabs(tabs).map((tab) => tab.id)), [[2], [2]], "lastAccessed, em qualquer ordem");
  });
  test("não fecha aba pinned ou ativa", () => {
    const tabs = [
      { id: 1, url: "https://a.test/", pinned: true, lastAccessed: 1 },
      { id: 2, url: "https://a.test/", active: true, lastAccessed: 2 },
      { id: 3, url: "https://a.test/", lastAccessed: 3 },
    ];
    equal(TabHarborTabs.duplicateTabs(tabs).map((tab) => tab.id), [3], "protegidas");
  });
  test("agrupa abas por domínio sem www", () => {
    const groups = TabHarborTabs.groupByDomain([
      { url: "https://www.exemplo.com/a" },
      { url: "https://exemplo.com/b" },
      { url: "chrome://settings" },
    ]);
    equal([...groups.keys()], ["exemplo.com", "Outros"], "grupos");
    equal(groups.get("exemplo.com").length, 2, "grupo domínio");
  });

  // --- Configurações ---
  test("migra e limita configurações", () => { const value = TabHarborSettings.migrate({ videoSpeed: { defaultRate: 99 }, adblock: { customBlock: ["WWW.Example.com", "invalid host"] } }); equal(value.videoSpeed.defaultRate, 4, "limite de taxa"); equal(value.adblock.customBlock, ["example.com"], "lista"); });
  test("migra persistencia e politica live", () => { const value = TabHarborSettings.migrate({ videoSpeed: { persistent: "yes", livePolicy: "invalid" } }); equal(value.videoSpeed.persistent, false, "persistent"); equal(value.videoSpeed.livePolicy, "suggest", "livePolicy"); });
  test("recupera defaults de raw corrompido", () => {
    for (const raw of ["texto", [], null, 42]) {
      const value = TabHarborSettings.migrate(raw);
      equal(value.schemaVersion, TabHarborSettings.SCHEMA_VERSION, "schema");
      equal(value.videoSpeed.defaultRate, 1, "defaultRate");
    }
  });
  test("campo numérico vazio cai no fallback", () => {
    const value = TabHarborSettings.migrate({ videoSpeed: { defaultRate: "", min: "", step: "" } });
    equal(value.videoSpeed.defaultRate, 1, "defaultRate vazio");
    equal(value.videoSpeed.min, 0.1, "min vazio");
    equal(value.videoSpeed.step, 0.25, "step vazio");
  });
  test("min maior que max é normalizado", () => {
    const value = TabHarborSettings.migrate({ videoSpeed: { min: 3, max: 1 } });
    ok(value.videoSpeed.min <= value.videoSpeed.max, "min<=max");
  });
  test("poda chaves fora do schema", () => {
    const value = TabHarborSettings.migrate({ legacy: true, general: { badgeMode: "duplicates", extra: 1 }, videoSpeed: { foo: "bar", defaultRate: 1.5 } });
    ok(!("legacy" in value), "top-level");
    ok(!("extra" in value.general), "general");
    ok(!("foo" in value.videoSpeed), "videoSpeed");
    equal(value.videoSpeed.defaultRate, 1.5, "campo válido preservado");
  });
  test("sanitiza perSite", () => {
    const value = TabHarborSettings.migrate({ videoSpeed: { perSite: { "WWW.Example.com": { rate: 99 }, "bad host": { rate: 2 }, "ok.test": { rate: "x", enabled: false, livePolicy: "nope" } } } });
    equal(Object.keys(value.videoSpeed.perSite), ["example.com", "ok.test"], "chaves");
    equal(value.videoSpeed.perSite["example.com"].rate, 4, "rate limitado");
    equal(value.videoSpeed.perSite["ok.test"].rate, 1, "rate inválido cai no default");
    equal(value.videoSpeed.perSite["ok.test"].enabled, false, "enabled");
    equal(value.videoSpeed.perSite["ok.test"].livePolicy, undefined, "política inválida não vira regra do site");
  });
  test("mescla colisão canônica de perSite sem apagar campos", () => {
    const value = TabHarborSettings.migrate({ videoSpeed: { perSite: { "WWW.Example.com": { rate: 2 }, "example.com": { enabled: false } } } });
    equal(value.videoSpeed.perSite["example.com"], { rate: 2, enabled: false }, "colisão");
  });
  test("serializa escritas de settings (updateStorage)", async () => {
    const data = {};
    const storage = {
      get(defaults, cb) {
        const result = {};
        for (const [key, fallback] of Object.entries(defaults)) result[key] = key in data ? data[key] : fallback;
        setTimeout(() => cb(result), 5);
      },
      set(items, cb) { Object.assign(data, items); setTimeout(cb, 5); },
    };
    await Promise.all([
      TabHarborSettings.updateStorage({ videoSpeed: { defaultRate: 1.5 } }, storage),
      TabHarborSettings.updateStorage({ adblock: { enabled: true } }, storage),
    ]);
    const saved = data[TabHarborSettings.STORAGE_KEY];
    equal(saved.videoSpeed.defaultRate, 1.5, "patch 1 perdido");
    equal(saved.adblock.enabled, true, "patch 2 perdido");
    await TabHarborSettings.setListEntry("adblock.pausedSites", "WWW.Example.com", true, storage);
    equal(data[TabHarborSettings.STORAGE_KEY].adblock.pausedSites, ["example.com"], "lista adicionada");
    await TabHarborSettings.setListEntry("adblock.pausedSites", "example.com", false, storage);
    equal(data[TabHarborSettings.STORAGE_KEY].adblock.pausedSites, [], "lista removida");
    const answers = await Promise.all([["adblock.pausedSites", "a b"], ["", "a.test"]].map(([path, value]) => TabHarborSettings.setListEntry(path, value, true, storage).then(() => "salvou", (error) => (TabHarborI18n.isOurs(error) ? "recusou" : `quebrou: ${error.message}`))));
    equal(answers, ["recusou", "recusou"], "endereço ou lugar inválido não pode dizer que salvou");
    equal(data[TabHarborSettings.STORAGE_KEY].adblock.pausedSites, [], "o que foi recusado não pode ter sido gravado");
  });

  // --- Detecção de live ---
  test("não classifica NaN pré-metadata como live", () => equal(TabHarborLiveDetect.analyzeVideo({ duration: NaN, readyState: 0 }).verdict, "unknown", "live detection"));
  test("classifica duração infinita como live", () => equal(TabHarborLiveDetect.analyzeVideo({ duration: Infinity, readyState: 1 }).verdict, "live", "live detection"));
  test("VOD com buffer curto não vira live", () => equal(TabHarborLiveDetect.analyzeVideo({ duration: 600, readyState: 4, seekableStart: 0, seekableEnd: 10, currentTime: 1 }).verdict, "not-live", "buffer curto"));
  test("título 'live' com duração finita é not-live", () => equal(TabHarborLiveDetect.analyzeVideo({ duration: 120, readyState: 4, seekableStart: 0, seekableEnd: 120 }, { title: "Saturday Night Live — episódio", url: "https://example.com/watch" }).verdict, "not-live", "título enganoso"));
  test("boundary 86400 é likely-live", () => {
    equal(TabHarborLiveDetect.analyzeVideo({ duration: 86400, readyState: 4 }).verdict, "likely-live", "86400");
    equal(TabHarborLiveDetect.analyzeVideo({ duration: 86399, readyState: 4, seekableStart: 0, seekableEnd: 86399 }).verdict, "not-live", "86399");
  });
  test("janela seekable deslizando é live", () => {
    const verdict = TabHarborLiveDetect.analyzeVideo({ duration: 300, readyState: 4, seekableStart: 100, seekableEnd: 150, currentTime: 4, previous: { duration: 300, currentTime: 3, seekableStart: 90 } }).verdict;
    equal(verdict, "live", "janela deslizante");
  });
  test("borda do vídeo crescendo é likely-live", () => {
    const verdict = TabHarborLiveDetect.analyzeVideo({ duration: 100, readyState: 4, seekableStart: 0, seekableEnd: 50, currentTime: 40, previous: { duration: 90, currentTime: 35, seekableStart: 0 } }).verdict;
    equal(verdict, "likely-live", "borda crescendo");
  });
  test("texto fraco sozinho nunca decide live", () => {
    const semDuração = TabHarborLiveDetect.analyzeVideo({ duration: NaN, readyState: 1 }, { title: "ao vivo agora", url: "https://example.com/live" });
    equal(semDuração.verdict, "unknown", "texto sem duração");
    const vod = TabHarborLiveDetect.analyzeVideo({ duration: 60, readyState: 4, seekableStart: 0, seekableEnd: 60 }, { title: "Live stream do sábado" });
    equal(vod.verdict, "not-live", "texto em VOD");
  });

  // --- Política de velocidade (video-core) ---
  test("decideLiveRate respeita política e aprovações", () => {
    equal(TabHarborVideo.decideLiveRate("not-live", 2, "suggest"), { apply: true, prompt: false, forceReset: false }, "not-live");
    equal(TabHarborVideo.decideLiveRate("live", 1, "reset"), { apply: true, prompt: false, forceReset: false }, "1x sempre passa");
    equal(TabHarborVideo.decideLiveRate("live", 2, "ignore"), { apply: true, prompt: false, forceReset: false }, "ignore");
    equal(TabHarborVideo.decideLiveRate("live", 2, "suggest", 2), { apply: true, prompt: false, forceReset: false }, "aprovado");
    equal(TabHarborVideo.decideLiveRate("live", 2, "reset"), { apply: false, prompt: false, forceReset: true }, "reset");
    equal(TabHarborVideo.decideLiveRate("live", 2, "suggest", null, true), { apply: false, prompt: false, forceReset: false }, "prompt pendente");
    equal(TabHarborVideo.decideLiveRate("live", 2, "suggest"), { apply: false, prompt: true, forceReset: false }, "prompt");
  });
  test("clampRate usa limites configurados", () => {
    equal(TabHarborVideo.clampRate(5, { min: 0.5, max: 4 }), 4, "máximo");
    equal(TabHarborVideo.clampRate(0.1, { min: 0.5, max: 4 }), 0.5, "mínimo");
    equal(TabHarborVideo.clampRate("x", { min: 0.5, max: 4 }), 1, "inválido vira 1");
  });
  test("livePolicyFor prefere a política do site", () => {
    equal(TabHarborVideo.livePolicyFor({ livePolicy: "suggest", perSite: { "a.test": { livePolicy: "reset" } } }, "a.test"), "reset", "por site");
    equal(TabHarborVideo.livePolicyFor({ livePolicy: "ignore", perSite: {} }, "a.test"), "ignore", "global");
    equal(TabHarborVideo.livePolicyFor({}, "a.test"), "suggest", "default");
  });

  // --- DNR ---
  test("gera regra de bloqueio", () => { const rules = TabHarborDnr.buildRules({ customBlock: ["ads.example.com"], enabled: true }); equal(rules[rules.length - 1].action.type, "block", "DNR"); });
  test("DNR descarta hosts inválidos sem labels vazios", () => {
    const rules = TabHarborDnr.buildRules({ customBlock: ["..evil.com", "evil..com", "user:pass@attacker.com", "safe.test"], enabled: true });
    equal(rules.flatMap((rule) => rule.condition.requestDomains || []), ["safe.test"], "hosts DNR");
  });
  test("allow customizado vence bloqueio", () => { const rules = TabHarborDnr.buildRules({ customBlock: ["ads.example.com"], customAllow: ["ads.example.com"], enabled: true }); ok(rules.some((rule) => rule.action.type === "allow"), "regra allow ausente"); ok(!rules.some((rule) => rule.action.type === "block"), "regra block indevida"); });
  test("preserva sites pausados no DNR", () => { const rules = TabHarborDnr.buildRules({ customBlock: ["ads.example.com"], pausedSites: ["news.example.com"], enabled: true }); const rule = rules.find((item) => item.condition.initiatorDomains?.includes("news.example.com")); ok(rule && rule.priority > 1, "regra de pausa ausente"); });
  test("desliga todas as regras DNR", () => equal(TabHarborDnr.buildRules({ customBlock: ["ads.example.com"], enabled: false }), [], "DNR desligado"));
  test("IDs e prioridades são determinísticos", () => {
    const rules = TabHarborDnr.buildRules({ customBlock: ["a.test", "b.test"], customAllow: ["c.test"], pausedSites: ["d.test"], enabled: true });
    equal(rules.map((rule) => rule.id), [1, 2, 3, 100000], "ids");
    equal(rules.map((rule) => rule.priority), [5, 1000, 1000, 4], "prioridades");
  });
  test("entre duas regras da pessoa vence a do endereço mais específico, e a pausa vence todas", () => {
    // Como o navegador decide: a maior prioridade entre as regras que casam com o endereço.
    const verdict = (rules, host) => rules.filter(({ condition }) => condition.requestDomains?.some((domain) => host === domain || host.endsWith(`.${domain}`))).sort((a, b) => b.priority - a.priority)[0]?.action.type;
    const part = TabHarborDnr.buildRules({ customBlock: ["jogos.exemplo.com"], customAllow: ["exemplo.com"] });
    equal(["exemplo.com", "x.exemplo.com", "jogos.exemplo.com", "a.jogos.exemplo.com"].map((host) => verdict(part, host)), ["allow", "allow", "block", "block"], "bloquear uma parte do permitido");
    const inside = TabHarborDnr.buildRules({ customBlock: ["exemplo.com"], customAllow: ["jogos.exemplo.com"] });
    equal(["exemplo.com", "jogos.exemplo.com"].map((host) => verdict(inside, host)), ["block", "allow"], "permitir uma parte do bloqueado");
    const long = Array.from({ length: 120 }, () => "a").join(".");
    const paused = TabHarborDnr.buildRules({ customBlock: [long], pausedSites: ["b.test"] });
    const lifted = paused.filter((rule) => rule.action.type !== "block");
    ok(lifted.length > 0 && lifted.every((rule) => rule.priority > paused.at(-1).priority), "endereço de muitas partes");
  });
  test("pausa vale para a página inteira, e a exceção também deixa abrir o site", () => {
    const rules = TabHarborDnr.buildRules({ customBlock: ["a.test"], customAllow: ["bom.a.test"], pausedSites: ["c.test", "d.test"], enabled: true });
    const whole = rules.filter((rule) => rule.action.type === "allowAllRequests");
    equal(whole.map(({ condition }) => condition), [{ requestDomains: ["c.test", "d.test"], resourceTypes: ["main_frame"] }], "quadros de outros sites");
    ok(rules.find((rule) => rule.condition.requestDomains?.includes("bom.a.test")).condition.resourceTypes.includes("main_frame"), "parte permitida de um domínio bloqueado");
  });
  test("divide bloqueio em blocos de 40 domínios", () => {
    const domains = Array.from({ length: 41 }, (_, index) => `d${index}.test`);
    const rules = TabHarborDnr.buildRules({ customBlock: domains, enabled: true });
    equal(rules.length, 2, "blocos");
    equal(rules[0].condition.requestDomains.length, 40, "bloco 1");
    equal(rules[1].condition.requestDomains.length, 1, "bloco 2");
    ok(rules.every((rule) => rule.action.type !== "block" || rule.condition.resourceTypes.includes("main_frame")), "main_frame");
  });
  test("lista incluída: site inteiro só é barrado a pedido de outro site, e abrir um site nunca é barrado", () => {
    const [main, rest, ...more] = TabHarborDnr.buildListRules(["rede.test", "www.jornal.test", "app.medidor.test", "loja.com.br", "ads.jornal.test", "ads.loja.com.br", "escola.edu.br", "m.jornal.test", "web.jornal.test"]);
    equal([main.condition.requestDomains, main.condition.domainType], [["rede.test", "www.jornal.test", "app.medidor.test", "loja.com.br", "escola.edu.br", "m.jornal.test", "web.jornal.test"], "thirdParty"], "endereço principal");
    equal([rest.condition.requestDomains, rest.condition.domainType, more], [["ads.jornal.test", "ads.loja.com.br"], undefined, []], "só anúncio");
    ok([main, rest].every((rule) => rule.action.type === "block" && rule.priority === 1 && !rule.condition.resourceTypes.includes("main_frame")), "abrir um site");
    equal(TabHarborDnr.buildListRules([]), [], "regra vazia é recusada pelo navegador");
  });
  test("cobre tipos de recurso de mídia e websocket", () => {
    for (const type of ["media", "websocket", "font", "stylesheet", "other"]) ok(TabHarborDnr.RESOURCE_TYPES.includes(type), type);
  });
  test("assinatura de regras ignora ordem de chaves", () => {
    const first = [{ id: 2, priority: 1, action: { type: "block" }, condition: { requestDomains: ["a.test"] } }];
    const second = [{ condition: { requestDomains: ["a.test"] }, action: { type: "block" }, priority: 1, id: 2 }];
    equal(TabHarborDnr.rulesSignature(first), TabHarborDnr.rulesSignature(second), "assinatura");
  });

  // --- 2.0: configurações ---
  test("schema 3 descarta o suggest automático e mantém política escolhida", () => {
    const old = { schemaVersion: 2, videoSpeed: { livePolicy: "ignore", rememberPerSite: true, perSite: { "a.test": { rate: 2, enabled: true, livePolicy: "suggest" }, "b.test": { rate: 2, enabled: true, livePolicy: "reset" } } } };
    const value = TabHarborSettings.migrate(old).videoSpeed;
    equal(value.perSite["a.test"], { rate: 2, enabled: true }, "suggest herdado");
    equal(value.perSite["b.test"].livePolicy, "reset", "política explícita");
    equal(TabHarborVideo.livePolicyFor(value, "a.test"), "ignore", "global volta a valer");
    ok(!("rememberPerSite" in value), "opção sem efeito removida");
    const again = TabHarborSettings.migrate({ schemaVersion: 3, videoSpeed: { perSite: { "a.test": { rate: 2, livePolicy: "suggest" } } } });
    equal(again.videoSpeed.perSite["a.test"].livePolicy, "suggest", "suggest explícito no schema 3");
  });
  test("migrar duas vezes dá o mesmo resultado", () => {
    const once = TabHarborSettings.migrate({ general: { theme: "dark", badgeMode: "total" }, videoSpeed: { presets: [2, 1, 2, 99, "x"], perSite: { "a.test": { rate: 3 } } } });
    equal(TabHarborSettings.migrate(once), once, "idempotência");
    equal(once.videoSpeed.presets, [1, 2], "predefinições");
    equal(once.general.theme, "dark", "tema");
    equal(once.general.badgeMode, "total", "indicador");
  });
  test("opções gerais inválidas voltam ao padrão", () => {
    const value = TabHarborSettings.migrate({ general: { theme: "roxo", autosave: "x", autosaveMinutes: 0 }, videoSpeed: { presets: [] } });
    equal([value.general.theme, value.general.autosave, value.general.autosaveMinutes, value.videoSpeed.presets], ["auto", true, 1, [1]], "general");
  });

  // --- 2.0: endereços e busca ---
  test("hostOf só reconhece páginas da web", () => {
    equal(["https://www.A.test/x", "chrome://settings", "file:///x", "lixo"].map(TabHarborUrl.hostOf), ["a.test", "", "", ""], "hostOf");
  });
  test("originsFor cobre só o site", () => {
    equal(TabHarborUrl.originsFor("www.a.test"), ["https://a.test/*", "http://a.test/*", "https://www.a.test/*", "http://www.a.test/*"], "domínio");
    equal(TabHarborUrl.originsFor("127.0.0.1"), ["https://127.0.0.1/*", "http://127.0.0.1/*"], "IP");
    equal(TabHarborUrl.originsFor("localhost"), ["https://localhost/*", "http://localhost/*"], "localhost");
    equal(TabHarborUrl.originsFor("*"), [], "curinga recusado");
    equal(TabHarborUrl.originsFor("chrome://x"), [], "inválido");
  });
  const list = [
    { id: 1, index: 0, title: "Música ao vivo", url: "https://video.test/a", audible: true, lastAccessed: 3, pinned: true },
    { id: 2, index: 1, title: "Relatório 10", url: "https://docs.test/10", lastAccessed: 1 },
    { id: 3, index: 2, title: "Relatório 9", url: "https://docs.test/9", lastAccessed: 9, discarded: true },
    { id: 4, index: 3, title: "Ágata", url: "https://a.test/video.test", lastAccessed: 5 },
  ];
  const ids = (tabs) => tabs.map((tab) => tab.id);
  test("busca ignora acento, exige todas as palavras e exclui com menos", () => {
    equal(ids(TabHarborTabs.searchTabs(list, "musica VIVO")), [1], "acento");
    equal(ids(TabHarborTabs.searchTabs(list, "relatorio -9")), [2], "exclusão");
    equal(ids(TabHarborTabs.searchTabs(list, "site:video.test")), [1], "site");
    equal(ids(TabHarborTabs.searchTabs(list, '"relatorio 9"')), [3], "frase");
    equal(ids(TabHarborTabs.searchTabs(list, "   ")), [1, 2, 3, 4], "vazia");
  });
  test("filtros e ordenação", () => {
    equal(["audible", "pinned", "suspended", "duplicates", "inventado"].map((name) => ids(TabHarborTabs.filterTabs(list, name)).length), [1, 1, 1, 0, 4], "filtros");
    equal(TabHarborTabs.sortedIds(list, "title"), [4, 3, 2], "título com números");
    equal(TabHarborTabs.sortedIds(list, "site"), [4, 2, 3], "site");
    equal(TabHarborTabs.sortedIds(list, "recent"), [3, 4, 2], "recentes");
  });
  // Uma janela em texto: "1p 2 3A 4A 5" são as abas 1 (fixada), 2, 3 e 4 (grupo A) e 5.
  const strip = (text) => text.split(" ").filter(Boolean).map((item, index) => {
    const [, id, pinned, group] = item.match(/^(\d+)(p?)([A-Z]?)$/);
    return { id: Number(id), index, pinned: Boolean(pinned), groupId: group ? group.charCodeAt(0) - 64 : -1 };
  });
  const spell = (tabs, order, moved, groupId) => order.map((id) => {
    const tab = tabs.find((item) => item.id === id);
    const group = moved.includes(id) && !tab.pinned ? groupId : tab.groupId;
    return `${id}${tab.pinned ? "p" : ""}${group >= 0 ? String.fromCharCode(64 + group) : ""}`;
  }).join(" ");
  test("mover abas: grupos nunca se partem e fixadas ficam no começo", () => {
    const tabs = strip("1p 2p 3 4A 5A 6A 7 8B");
    const put = (ids, spot) => { const plan = TabHarborTabs.planMove(tabs, ids, spot); return spell(tabs, plan.order, ids, plan.groupId); };
    equal(put([3], { before: 7, groupId: -1 }), "1p 2p 4A 5A 6A 3 7 8B", "solta depois do grupo");
    equal(put([3], { before: 7, groupId: 1 }), "1p 2p 4A 5A 6A 3A 7 8B", "última do grupo");
    equal(put([7], { before: 4, groupId: 1 }), "1p 2p 3 7A 4A 5A 6A 8B", "primeira do grupo");
    equal(put([7], { before: 5, groupId: -1 }), "1p 2p 3 4A 7A 5A 6A 8B", "no meio, entra no grupo");
    equal(put([3], { before: 8, groupId: 1 }), "1p 2p 4A 5A 6A 7 3 8B", "longe do grupo, fica solta");
    equal(put([7], { before: 1, groupId: -1 }), "1p 2p 7 3 4A 5A 6A 8B", "não passa das fixadas");
    equal(put([1], { before: 5, groupId: 1 }), "2p 1p 3 4A 5A 6A 7 8B", "fixada não sai das fixadas");
    equal(put([1, 7], { before: 3, groupId: -1 }), "2p 1p 7 3 4A 5A 6A 8B", "fixada e solta juntas");
    equal(put([3, 7], { before: null, groupId: -1 }), "1p 2p 4A 5A 6A 8B 3 7", "várias para o fim, na ordem delas");
    equal(put([5], { before: 5, groupId: 1 }), "1p 2p 3 4A 5A 6A 7 8B", "sobre ela mesma, nada muda");
    equal(put([3], { before: 99, groupId: -1 }), "1p 2p 4A 5A 6A 7 8B 3", "a referência fechou: vai para o fim");
  });
  test("mover pelo teclado: um lugar por vez, entrando e saindo dos grupos, e de volta", () => {
    const walk = (text, id, step) => {
      const seen = [text];
      for (let turn = 0; turn < 20; turn += 1) {
        const tabs = strip(seen.at(-1));
        const spot = TabHarborTabs.nextSpot(tabs, [id], id, step);
        if (!spot) return seen;
        const plan = TabHarborTabs.planMove(tabs, [id], spot);
        seen.push(spell(tabs, plan.order, [id], plan.groupId));
      }
      return seen;
    };
    const down = ["1p 2 3A 4A 5", "1p 2A 3A 4A 5", "1p 3A 2A 4A 5", "1p 3A 4A 2A 5", "1p 3A 4A 2 5", "1p 3A 4A 5 2"];
    equal(walk(down[0], 2, 1), down, "descendo");
    equal(walk(down.at(-1), 2, -1), [...down].reverse(), "subindo");
    equal(walk("1p 2p 3", 1, 1), ["1p 2p 3", "2p 1p 3"], "fixadas só trocam entre si");
    equal(walk("1A 2", 1, 1).slice(0, 3), ["1A 2", "1 2", "2 1"], "única do grupo: primeiro sai dele");
    equal(TabHarborTabs.nextSpot(strip("1"), [1], 1, 1), null, "sozinha não anda");
  });

  // --- 2.0: sessões ---
  test("converte sessões da 1.x sem perder páginas", () => {
    const old = [{ id: "s1", name: "Trabalho", createdAt: 5, tabs: [{ url: "https://a.test/", title: "A" }, { url: "chrome://settings", title: "Conf" }] }, { id: "x", tabs: [] }, null];
    const { sessions, ignored } = TabHarborSessions.sanitizeSessions(old);
    equal(ignored, 2, "ignoradas");
    equal(sessions[0], { id: "s1", name: "Trabalho", kind: "manual", createdAt: 5, windows: [{ tabs: [{ url: "https://a.test/", title: "A" }, { url: "chrome://settings", title: "Conf" }], groups: [] }] }, "v2");
    equal([TabHarborSessions.countTabs(sessions[0]), TabHarborSessions.countRestorable(sessions[0])], [2, 1], "contagens");
    equal(TabHarborSessions.sanitizeSessions(sessions).sessions, sessions, "idempotência");
  });
  test("ids repetidos ficam distintos e URLs perigosas não reabrem", () => {
    const { sessions } = TabHarborSessions.sanitizeSessions([{ id: "a", tabs: [{ url: "https://a.test" }] }, { id: "a", tabs: [{ url: "https://b.test" }] }]);
    ok(sessions[0].id !== sessions[1].id, "id");
    const again = () => TabHarborSessions.sanitizeSessions(["x", "x", "x"].map((id) => ({ id, tabs: [{ url: "https://a.test" }] }))).sessions.map((session) => session.id);
    equal([again(), new Set(again()).size], [again(), 3], "o mesmo id a cada leitura");
    equal(["javascript:alert(1)", "file:///x", "data:text/html,x", "https://a.test"].map(TabHarborSessions.validUrl), [false, false, false, true], "esquemas");
  });
  test("captura janelas com ordem, fixação e grupos", () => {
    const { windows, dropped } = TabHarborSessions.captureWindows([
      { windowId: 2, index: 0, url: "https://c.test/", groupId: -1 },
      { windowId: 1, index: 1, url: "https://b.test/", groupId: 7, title: "B" },
      { windowId: 1, index: 0, url: "https://a.test/", pinned: true, groupId: -1, title: "A" },
      { windowId: 3, index: 0, url: "https://segredo.test/", incognito: true, groupId: -1 },
    ], [{ id: 7, title: "Trabalho", color: "blue", collapsed: true }]);
    equal(windows, [
      { tabs: [{ url: "https://a.test/", title: "A", pinned: true }, { url: "https://b.test/", title: "B", group: 0 }], groups: [{ title: "Trabalho", color: "blue", collapsed: true }] },
      { tabs: [{ url: "https://c.test/", title: "" }], groups: [] },
    ], "janelas");
    equal(dropped, 0, "nada de fora: aba anônima não conta");
  });
  test("cópia automática pula repetição e guarda as últimas", () => {
    const make = (index, kind = "auto") => TabHarborSessions.sanitizeSession({ id: `${kind}${index}`, kind, createdAt: index + 1, tabs: [{ url: `https://a.test/${index}` }] });
    let sessions = [make(0, "manual")];
    for (let index = 0; index < 15; index += 1) sessions = TabHarborSessions.addAuto(sessions, make(index));
    equal(sessions.filter((item) => item.kind === "auto").length, TabHarborSessions.MAX_AUTO, "limite");
    equal(sessions.at(-1).id, "manual0", "manual preservada");
    ok(TabHarborSessions.addAuto(sessions, { ...make(14), id: "outra" }) === sessions, "igual não grava");
  });
  test("limite de sessões salvas avisa em vez de apagar", () => {
    const full = Array.from({ length: TabHarborSessions.MAX_MANUAL }, (_, index) => ({ id: String(index), kind: "manual" }));
    let message = "";
    try { TabHarborSessions.addManual(full, {}); } catch (error) { message = error.message; }
    ok(message.includes("Limite"), "recusa");
  });

  // --- 3.0: editar sessões ---
  // "a b/A" são duas abas, a segunda no grupo A; "*" fixa.
  const windowOf = (text) => {
    const names = [...new Set(text.split(" ").filter((item) => item.includes("/")).map((item) => item.split("/")[1]))];
    return { groups: names.map((title) => ({ title, color: "blue" })), tabs: text.split(" ").map((item) => {
      const [url, group] = item.replace("*", "").split("/");
      return { url, title: url, ...(item.includes("*") && { pinned: true }), ...(group && { group: names.indexOf(group) }) };
    }) };
  };
  const textOf = ({ tabs, groups }) => tabs.map((tab) => `${tab.url}${tab.pinned ? "*" : ""}${tab.group === undefined ? "" : `/${groups[tab.group].title}`}`).join(" ");
  const join = (base, extra) => { const { windows, added } = TabHarborSessions.joinWindows(base.map(windowOf), extra.map(windowOf)); return [windows.map(textOf), added]; };
  test("juntar sessões não repete endereço e mantém fixadas e grupos inteiros", () => {
    equal(join(["a b"], ["b c"]), [["a b c"], 1], "repetida fica de fora");
    equal(join(["a"], ["b b"]), [["a b"], 1], "repetida dentro da própria seleção");
    equal(join(["a* b/G c"], ["d* e/G f"]), [["a* d* b/G e/G c f"], 3], "fixada vai para as fixadas e o grupo de mesmo nome segue um só");
    equal(join(["a/G"], ["b/H c/G"]), [["a/G c/G b/H"], 2], "grupo de outro nome entra à parte");
    equal(join(["a"], ["b", "c d"]), [["a b", "c d"], 3], "janela a mais nasce");
    equal(join(["a", "b"], ["c"]), [["a c", "b"], 1], "janela que sobra fica como está");
    equal(join(["a", "b"], ["b"]), [["a", "b"], 0], "já está em outra janela da sessão");
    equal(join(["a"], ["a", "a"]), [["a"], 0], "janela sem novidade não nasce vazia");
    const loose = (...urls) => ({ groups: [{ title: "", color: "blue" }, { title: "", color: "blue" }], tabs: urls.map((url, index) => ({ url, title: url, group: index % 2 })) });
    equal(TabHarborSessions.joinWindows([loose("a", "b")], [loose("c", "d")]).windows[0].tabs.map((tab) => `${tab.url}${tab.group}`), ["a0", "b1", "c2", "d3"], "grupos sem nome não se misturam");
    equal(TabHarborSessions.joinWindows([loose("a", "b")], [{ ...loose("b"), tabs: [{ url: "b", group: 0 }, { url: "e", group: 0 }] }]).windows[0].tabs.map((tab) => `${tab.url}${tab.group}`), ["a0", "b1", "e1"], "o mesmo grupo sem nome continua um só");
    const joined = (base, extra) => { const { windows: [item] } = TabHarborSessions.joinWindows([base], [extra]); return item.tabs.map((tab) => `${tab.url}${tab.group === undefined ? "" : `${item.groups[tab.group].title || "?"}-${item.groups[tab.group].color}`}`); };
    const unnamed = (color, ...urls) => ({ tabs: urls.map((url) => ({ url, group: 0 })), groups: [{ title: "", color }] });
    equal(joined(unnamed("red", "a"), unnamed("blue", "a", "b")), ["a?-red", "b?-blue"], "cor diferente é outro grupo");
    equal(joined({ tabs: [{ url: "a", group: 0 }], groups: [{ title: "Contas", color: "blue" }] }, unnamed("blue", "a", "b")), ["aContas-blue", "b?-blue"], "grupo com nome não recebe as de um sem nome");
    const twice = { tabs: [{ url: "x", group: 0 }, { url: "y", group: 0 }, { url: "x", group: 1 }, { url: "z", group: 1 }], groups: [{ title: "", color: "blue" }, { title: "", color: "blue" }] };
    equal(TabHarborSessions.joinWindows([{ tabs: [{ url: "q" }], groups: [] }], [twice]).windows[0].tabs.map((tab) => `${tab.url}${tab.group ?? ""}`), ["q", "x0", "y0", "z1"], "dois grupos que chegam juntos não se misturam");
    const base = [windowOf("a b/G")];
    TabHarborSessions.joinWindows(base, [windowOf("c/G")]);
    equal(base, [windowOf("a b/G")], "a original não muda");
  });
  test("tirar uma aba da sessão confere o endereço e leva a janela que ficou vazia", () => {
    const out = (list, ...rest) => TabHarborSessions.withoutTab(list.map(windowOf), ...rest)?.map(textOf) ?? null;
    equal(out(["a b/G c"], 0, 1, "b"), ["a c"], "só ela sai");
    equal(out(["a", "b c"], 0, 0, "a"), ["b c"], "janela vazia sai");
    equal(out(["a"], 0, 0, "a"), [], "a última: quem chama recusa");
    equal(out(["a b"], 0, 1, "a"), null, "a lista mudou");
    equal(out(["a b"], 3, 0, "a"), null, "janela que não existe mais");
  });

  // --- 2.0: textos ---
  test("formata tempo, taxa, plural e data relativa", () => {
    const format = TabHarborFormat;
    equal([5, 65, 3725, Infinity, NaN].map(format.formatTime), ["0:05", "1:05", "1:02:05", "--:--", "--:--"], "tempo");
    equal(format.formatRate(1.25), "1,25x", "taxa");
    equal([0, 1, 2].map((count) => format.plural("countTabs", count)), ["0 abas", "1 aba", "2 abas"], "plural");
    const now = Date.UTC(2026, 5, 15, 12);
    equal([now + 5000, now - 5 * 60000, now - 3 * 3600000, now - 86400000].map((time) => format.formatAgo(time, now)), ["agora", "há 5 minutos", "há 3 horas", "ontem"], "relativa");
    ok(/2026/.test(format.formatAgo(now - 30 * 86400000, now)), "absoluta depois de 7 dias");
  });

  // --- 2.0: limites e entradas estranhas ---
  test("data inválida não vira erro na tela", () => {
    equal([TabHarborFormat.formatDate(NaN), TabHarborFormat.formatAgo(undefined), TabHarborFormat.formatAgo(9e15), TabHarborFormat.formatDate(null), TabHarborFormat.formatAgo(null)], Array(5).fill("data desconhecida"), "datas");
  });
  test("ontem é dia do calendário, não 24 horas", () => {
    const now = new Date(2026, 5, 15, 1).getTime();
    equal([new Date(2026, 5, 14, 0, 30), new Date(2026, 5, 13, 23)].map((date) => TabHarborFormat.formatAgo(date.getTime(), now)), ["ontem", "anteontem"], "dias");
  });
  test("www.com é um domínio; www.exemplo.com, não", () => {
    equal(["www.com", "www.exemplo.com"].map(TabHarborUrl.canonicalHostname), ["www.com", "exemplo.com"], "www");
    equal(TabHarborUrl.originsFor("www.com"), ["https://www.com/*", "http://www.com/*"], "origens");
    equal(TabHarborUrl.originsFor(TabHarborUrl.canonicalHostname("www.www.exemplo.com")), ["https://www.www.exemplo.com/*", "http://www.www.exemplo.com/*"], "www repetido pede o próprio endereço");
  });
  test("site: só casa no começo de uma parte do endereço", () => {
    const tabs = [{ id: 1, url: "https://netflix.com/" }, { id: 2, url: "https://www.x.com/" }, { id: 3, url: "https://m.x.com/" }];
    equal(ids(TabHarborTabs.searchTabs(tabs, "site:x.com")), [2, 3], "subdomínio sim, pedaço de nome não");
    equal(ids(TabHarborTabs.searchTabs(tabs, "site:www.x.com")), [2, 3], "www ignorado");
    equal(ids(TabHarborTabs.searchTabs(tabs, "-site:x.com")), [1], "exclusão");
    const more = [{ id: 1, url: "https://x.com.br/" }, { id: 2, url: "https://www.gov.br/" }, { id: 3, url: "https://t.com/" }, { id: 4, url: "https://youtube.com/" }];
    const found = (query) => ids(TabHarborTabs.searchTabs(more, query));
    equal([found("site:x.com"), found("site:t.co"), found("site:.gov.br"), found("site:you"), found("site:x.com.")], [[], [], [2], [4], []], "fim do domínio, ponto sobrando e nome incompleto");
  });
  test("site: com acento acha o endereço como o navegador o guarda", () => {
    const tabs = [{ id: 1, url: "https://www.münchen.de/" }, { id: 2, url: "https://munchen.de/" }];
    equal([ids(TabHarborTabs.searchTabs(tabs, "site:münchen.de")), ids(TabHarborTabs.searchTabs(tabs, "SITE:munchen.de"))], [[1, 2], [1, 2]], "com ou sem acento no que se digita, como no resto da busca");
    equal([ids(TabHarborTabs.searchTabs(tabs, "-site:münchen.de")), ids(TabHarborTabs.searchTabs([{ id: 3, url: "https://exemplo.рф/" }, { id: 4, url: "https://exemplo.com/" }], "site:exemplo.рф"))], [[], [3]], "exclusão, e acento só no fim");
    equal([ids(TabHarborTabs.searchTabs(tabs, "site:münchen")), ids(TabHarborTabs.searchTabs(tabs, "-site:münchen")), ids(TabHarborTabs.searchTabs(tabs, "site:münc"))], [[1, 2], [], [1, 2]], "sem ponto: com acento, o nome inteiro ou um pedaço acha os dois");
    equal(["xn--mnchen-3ya.de", "www.xn--exmple-cua.de", "xn--e1afmkfd.xn--p1ai", "xn--80ak6aa92e.com", "exemplo.com", "xn--.de", "xn--a-.de", "xn--zzzzzzzzzzzzzzzzzzzz.de"].map(TabHarborUrl.unicodeHostname),
      ["münchen.de", "www.exämple.de", "пример.рф", "аррӏе.com", "exemplo.com", "xn--.de", "xn--a-.de", "xn--zzzzzzzzzzzzzzzzzzzz.de"], "endereço com acento, como se lê; o que não se decodifica fica como está");
    equal([ids(TabHarborTabs.searchTabs([{ id: 5, url: "https://xn--e1afmkfd.xn--p1ai/" }, { id: 6, url: "https://primer.com/" }], "site:прим")), ids(TabHarborTabs.searchTabs(tabs, "-site:münc"))], [[5], []], "outro alfabeto, pelo começo");
  });
  test("busca em sessões e espaços: aspas, menos e site: valem também quando o nome casa", () => {
    const items = [{ name: "Meu trabalho novo", tabs: [{ url: "https://a.test/", title: "Folha" }] }, { name: "Trabalho", tabs: [{ url: "https://b.test/", title: "Meu novo dia" }] }];
    const found = (query) => TabHarborTabs.searchInside(items, query, (item) => item.tabs).map(({ item, named }) => `${item.name}${named ? "" : ": dentro"}`);
    equal([found("trabalho -meu"), found('"trabalho novo"'), found("site:b.test"), found("trabalho -site:x.test"), found("-folha"), found("trabalho site:novo"), found("trabalho -site:novo")], [["Trabalho"], ["Meu trabalho novo"], ["Trabalho: dentro"], ["Meu trabalho novo", "Trabalho"], ["Trabalho: dentro"], [], ["Meu trabalho novo", "Trabalho"]], "achados");
    equal([found("-meu"), found("-trabalho"), found("dia -novo"), found('""')], [[], [], [], ["Meu trabalho novo", "Trabalho"]], "palavra excluída no nome, nada dentro e busca vazia");
  });
  test("velocidades prontas: corta na ordem escrita e respeita os limites", () => {
    const presets = (value, extra) => TabHarborSettings.migrate({ videoSpeed: { presets: value, ...extra } }).videoSpeed.presets;
    equal(presets([4, 3, 2, 1.5, 1.25, 1, 0.75, 0.5, 3.5]), [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4], "a nona fica de fora");
    equal(presets([1], { min: 2 }), [2], "o padrão também cabe no limite");
  });
  test("só número ou texto com número vira configuração numérica", () => {
    equal([true, null, [], "2", " "].map((value) => TabHarborSettings.clampNumber(value, 9, 1, 4)), [4, 4, 4, 2, 4], "tipos");
    equal(TabHarborSettings.migrate({ videoSpeed: { min: 2, defaultRate: " " } }).videoSpeed.defaultRate, 2, "o padrão também cabe no limite");
  });
  test("clampRate: ausente é 1x; zero e negativo vão ao mínimo", () => {
    equal([null, "", 0, -3].map((rate) => TabHarborVideo.clampRate(rate, { min: 0.5, max: 4 })), [1, 1, 0.5, 0.5], "taxas");
    equal(TabHarborVideo.clampRate(0.01, {}), 0.1, "mínimo do navegador");
    equal(TabHarborVideo.clampRate(2, { min: 20 }), 16, "máximo do navegador");
  });
  test("anúncio pequeno e mudo não ganha do vídeo principal pausado", () => {
    const fake = (name, width, paused, muted) => ({ name, paused, muted, ended: false, getBoundingClientRect: () => ({ width, height: 100 }) });
    const winner = (...videos) => TabHarborVideo.dominantVideo(videos).name;
    equal(winner(fake("anúncio", 100, false, true), fake("principal", 1000, true, false)), "principal", "mudo pequeno");
    equal(winner(fake("parado", 1000, true, false), fake("mudo", 900, false, true)), "mudo", "mudo de tamanho parecido");
    equal(winner(fake("parado", 1000, true, false), fake("com som", 10, false, false)), "com som", "som vence");
    equal(winner({ ...fake("anúncio", 100, false, false), volume: 0 }, fake("principal", 1000, true, false)), "principal", "volume zero é mudo");
    equal(TabHarborVideo.dominantVideo([]), null, "sem vídeo");
  });
  test("consulta acha o componente que se montou depois da última volta", () => {
    const video = (name) => ({ name, localName: "video", getBoundingClientRect: () => ({ width: 10, height: 10 }) });
    const [preview, main] = [video("prévia"), video("principal")];
    const host = { localName: "late-player", isConnected: true, shadowRoot: null };
    const finder = TabHarborVideo.createFinder({ getElementsByTagName: () => [preview], querySelectorAll: () => [host, preview] });
    equal(finder.current().map((item) => item.name), ["prévia"], "antes");
    host.shadowRoot = { host, querySelectorAll: () => [main] };
    equal(finder.current().map((item) => item.name), ["prévia", "principal"], "depois");
  });
  test("páginas que não cabem na sessão são contadas", () => {
    const { sessions, ignored, dropped } = TabHarborSessions.sanitizeSessions([{ id: "a", tabs: [{ url: "https://a.test/" }, { url: `https://a.test/${"x".repeat(9000)}` }, null] }]);
    equal([sessions.length, ignored, dropped], [1, 0, 2], "contagem");
    const long = `https://a.test/${"x".repeat(8177)} ${"x".repeat(900)}`;
    const captured = TabHarborSessions.captureWindows([{ windowId: 1, index: 0, url: "https://a.test/" }, { windowId: 1, index: 1, url: long }]);
    equal([captured.windows[0].tabs.length, captured.dropped], [1, 1], "endereço longo sai inteiro e é contado ao salvar");
  });
  test("nome cortado não termina com meio emoji", () => {
    const [name, again] = [`${"a".repeat(119)}😀`, `${"a".repeat(119)} b`].map((value) => TabHarborSessions.sanitizeSession({ name: value, tabs: [{ url: "https://a.test/" }] }).name);
    equal([name, again], ["a".repeat(119), "a".repeat(119)], "corte");
  });
  test("data de sessão que não existe vira a data de agora", () => {
    const { createdAt } = TabHarborSessions.sanitizeSession({ createdAt: 9e15, tabs: [{ url: "https://a.test/" }] });
    ok(Math.abs(Date.now() - createdAt) < 5000, "createdAt");
  });

  test("erro nosso guarda o texto ao atravessar a mensagem; o do navegador não vira nosso", () => {
    const { problem, isOurs, failure } = TabHarborI18n;
    const crossed = (error) => failure({ ok: false, error: error.message, ours: isOurs(error) }, "errNoAnswer");
    const [mine, theirs, none] = [crossed(problem("now")), crossed(new Error("No tab with id: 7.")), failure(undefined, "now")];
    equal([mine, theirs, none].map((error) => [error.message, isOurs(error)]), [["agora", true], ["No tab with id: 7.", false], ["agora", true]], "erros");
  });
  test("espaço guardado: só o que presta entra, sem aba fixada e sem id repetido", () => {
    const { sanitizeSpaces, sanitizeSpace } = TabHarborSpaces;
    const { spaces, ignored } = sanitizeSpaces([
      { id: "a", name: " Estudo ", color: "roxo", updatedAt: -1, window: { tabs: [{ url: "https://a.test/", pinned: true }] } },
      { id: "a", name: "Repetido", window: { tabs: [] } }, null, { id: "b", name: "Sem abas" }, { id: "c", name: "Vazio", color: "red", updatedAt: 5, window: { tabs: [] } },
    ]);
    equal(spaces.map(({ id, name, color, updatedAt, window }) => [id, name, color, updatedAt, window.tabs.length]), [["a", "Estudo", "grey", 0, 1], ["c", "Vazio", "red", 5, 0]], "lidos");
    equal(ignored, 3, "ignorados");
    ok(!spaces[0].window.tabs[0].pinned, "a fixada entra como aba comum");
    equal(sanitizeSpaces("nada"), { spaces: [], ignored: 0 }, "o que não é lista");
    ok(sanitizeSpace({ window: { tabs: [] } }).name, "sem nome recebe um");
  });
  test("cor do espaço novo: a primeira livre e, sem livre, a menos usada", () => {
    const { COLORS, nextColor } = TabHarborSpaces;
    equal(nextColor([]), COLORS[0], "nenhum espaço");
    equal(nextColor([{ color: COLORS[0] }, { color: COLORS[2] }]), COLORS[1], "a primeira livre");
    equal(nextColor([...COLORS, ...COLORS.slice(0, 4)].map((color) => ({ color }))), COLORS[4], "a menos usada");
  });
  test("trechos de abas seguem a ordem da janela e separam o grupo interrompido", () => {
    const tabs = [[1, "g"], [2, "g"], [3], [4], [5, "h"], [6, "g"]].map(([id, group]) => ({ id, group }));
    const runs = TabHarborSpaces.runsOf(tabs, ({ group }) => group && { key: group, look: { title: group } });
    equal(runs.map(({ key, ids }) => [key, ids]), [["g", [1, 2]], [null, [3, 4]], ["h", [5]], ["g", [6]]], "trechos");
    equal(runs[1].look, null, "aba solta não tem aparência de grupo");
    equal(TabHarborSpaces.runsOf([], () => null), [], "janela vazia");
  });
  test("janela reaberta volta ao espaço dela; no empate ninguém leva", () => {
    const match = (windows, spaces) => TabHarborSpaces.matchWindows(windows.map((urls, id) => ({ id, urls })), spaces.map((urls, index) => ({ id: "abc"[index], urls })));
    equal(match([["x"], ["p", "q", "r"], ["m", "n"]], [["m", "n", "o"], ["p", "q"]]), [[1, "b"], [2, "a"]], "cada uma com o seu");
    equal(match([["p", "z"]], [["p", "q", "r"]]), [], "menos da metade não basta");
    equal(match([["p", "z"]], [["p", "q"]]), [[0, "a"]], "a metade basta");
    equal(match([["p", "q"], ["p", "q"]], [["p", "q"]]), [], "duas janelas iguais");
    equal(match([["p", "q"]], [["p", "q"], ["p", "q"]]), [], "dois espaços iguais");
    equal(match([["p", "q", "r"], ["p"]], [["p", "q", "r"], ["p"]]), [[0, "a"], [1, "b"]], "o mais parecido escolhe primeiro");
    equal(match([["p", "p", "p"]], [["p", "q", "r"]]), [], "endereço repetido conta uma vez");
    equal(match([["p"]], [[]]), [], "espaço vazio não é de ninguém");
    equal([match([["p", "q", "r", "s"], ["r", "s"]], [["p", "q"], ["r", "s"]]), match([["r", "s"], ["p", "q", "r", "s"]], [["p", "q"], ["r", "s"]])], [[], []], "o empate não depende da ordem das janelas");
    equal(match([["p", "q", "r", "s"], ["p"]], [["p", "q"], ["r", "s"]]), [], "quem tem menos não leva o espaço do empate");
  });
  test("arquivo: só a aba comum, parada há dias, é guardada", () => {
    const now = 100 * TabHarborArchive.DAY_MS;
    const old = { id: 1, windowId: 1, url: "https://a.test/", lastAccessed: now - 7 * TabHarborArchive.DAY_MS, groupId: -1 };
    const pick = (change, options) => TabHarborArchive.forgotten([{ ...old, ...change }], { days: 7, now, ...options }).length;
    equal([pick({}), pick({ lastAccessed: old.lastAccessed + 1 }), pick({ lastAccessed: undefined }), pick({ lastAccessed: 0 })], [1, 0, 0, 0], "prazo");
    equal(["active", "pinned", "audible", "incognito"].map((name) => pick({ [name]: true })), [0, 0, 0, 0], "protegidas");
    equal([pick({ groupId: 4 }), pick({ groupId: 0 }), pick({ url: "chrome://settings/" }), pick({}, { parked: new Set([1]) })], [0, 0, 0, 0], "grupo, interna e espaço guardado");
    equal([pick({}, { refused: { 1: old.lastAccessed } }), pick({}, { refused: { 1: old.lastAccessed - 5 } })], [0, 1], "a que pediu confirmação espera ser usada outra vez");
    equal(TabHarborArchive.forgotten([{ ...old, id: 2, lastAccessed: 9 }, { ...old, lastAccessed: 5 }], { days: 7, now }).map((tab) => tab.id), [1, 2], "a mais antiga primeiro");
  });
  test("arquivo: o que está guardado é limpo e fica do mais novo para o mais velho", () => {
    const { entries, ignored } = TabHarborArchive.sanitizeEntries([{ id: "a", url: "https://a.test/", at: 5 }, { id: "b", url: "https://b.test/", at: 9 }, { id: "a", url: "https://c.test/" }, { url: "chrome://x/" }, null]);
    equal([entries.map((entry) => entry.id), ignored], [["b", "a"], 3], "ordem");
    ok(Math.abs(TabHarborArchive.sanitizeEntry({ url: "https://a.test/", at: 9e15 }).at - Date.now()) < 5000, "data no futuro vira agora");
  });
  test("arquivo nasce desligado e só aceita os prazos da lista", () => {
    const read = (archive) => TabHarborSettings.migrate({ archive }).archive;
    equal([read(undefined), read({ enabled: "sim", days: 1 }), read({ enabled: true, days: "14" })], [{ enabled: false, days: 7 }, { enabled: false, days: 7 }, { enabled: true, days: 14 }], "preferência");
  });
  // --- Barra de endereço ---
  const page = (id, title, url = `https://site.test/${id}`) => ({ id, title, url });
  const inBar = (extra = {}) => ({ tabs: [], actions: [], spaces: [], sessions: [], entries: [], ...extra });
  const named = (found) => found.map(({ mark, title, item }) => `${mark} ${title(item)}`);
  test("barra de endereço: um de cada tipo por vez, até oito", () => {
    const data = inBar({
      tabs: Array.from({ length: 9 }, (_, index) => page(index, `Sopa ${index}`)), entries: [page("g1", "Sopa guardada")],
      spaces: [{ id: "e1", name: "Cozinha", window: { tabs: [page(1, "Sopa de dentro")] } }], sessions: [{ id: "s1", name: "Sopa", windows: [] }],
    });
    equal(named(TabHarborOmnibox.find("sopa", data)), ["a Sopa 0", "e Cozinha", "s Sopa", "g Sopa guardada", "a Sopa 1", "a Sopa 2", "a Sopa 3", "a Sopa 4"], "ordem");
    equal(TabHarborOmnibox.find("", data), [], "sem texto");
  });
  test("barra de endereço: com > só aparecem ações, e a sugestão escolhida volta para o mesmo item", () => {
    const now = { windowId: 1, tabs: [{ ...page(5, "Fechar a conta"), windowId: 1, active: true }] };
    const data = inBar({ tabs: now.tabs, actions: TabHarborActions.available(now), entries: [page("0f8e7d6c-aaaa-4bbb-8ccc-1234567890ab", "Fechar\n a conta")] });
    equal(named(TabHarborOmnibox.find(">fechar", data)), ["x Fechar abas duplicadas"], "só ações; “Fechar as outras abas” não aparece com uma aba só");
    equal(TabHarborOmnibox.find(">fechar tema", data), [], "todas as palavras contam");
    const all = TabHarborOmnibox.find("fechar", data);
    equal(all.length, 3, "achados");
    equal(all.map((choice) => TabHarborOmnibox.pick(TabHarborOmnibox.contentOf(choice), data)?.item === choice.item), [true, true, true], "volta ao mesmo");
    equal([TabHarborOmnibox.pick("algo #a99", data), TabHarborOmnibox.pick("fechar", data)].map(Boolean), [false, false], "marca de quem não existe mais");
  });
  test("barra de endereço: itens de id parecido não se confundem na sugestão escolhida", () => {
    // Importar duas sessões de mesmo id dá à segunda o fim "~2"; id curto vai inteiro, e sinal fora de letra, número e traço também conta.
    const long = "0f8e7d6c-aaaa-4bbb-8ccc-1234567890ab";
    const end = (id) => TabHarborOmnibox.contentOf({ mark: "s", title: () => "", item: { id } }).slice(-7);
    const ids = [long, `${long}~2`, `${long}~3`, long.slice(0, 13), "sopa~2", "sopa2", "sopa 2", "~", end("~"), "çã"];
    const data = inBar({ sessions: ids.map((id, index) => ({ id, name: `Sopa ${index}`, windows: [] })) });
    const marks = data.sessions.map((item) => TabHarborOmnibox.contentOf({ mark: "s", title: (session) => session.name, item }));
    equal(marks.map((text) => data.sessions.indexOf(TabHarborOmnibox.pick(text, data)?.item)), ids.map((_, index) => index), "cada um volta ao seu");
    equal([new Set(marks.map((text) => text.split("#")[1])).size, marks.every((text) => / #s[\w-]{1,15}$/.test(text)), marks[3].endsWith(`#s${ids[3]}`)], [ids.length, true, true], "marcas diferentes, curtas e legíveis");
  });
  test("barra de endereço: título de página não vira marcação", () => {
    const [choice] = TabHarborOmnibox.find("site", inBar({ tabs: [page(1, "site <b>&\"' \u0007\ud800 fim")] }));
    const text = TabHarborOmnibox.describe(choice);
    equal([/<b>|\u0007|\ud800/.test(text), text.includes("&#60;b&#62;&#38;&#34;&#39;"), text.includes("<url>site.test</url>")], [false, true, true], "descrição");
  });
  test("ações: as que dependem de abas só aparecem quando há em que agir", () => {
    const tab = (id, more) => ({ id, windowId: 1, title: "", url: "", ...more });
    const offered = (tabs) => TabHarborActions.available({ tabs, windowId: 1 }).map((action) => action.id).filter((id) => /Others|mute/.test(id));
    equal([offered([tab(1, { active: true }), tab(2, { pinned: true }), tab(3, { windowId: 2 })]), offered([tab(1, { audible: true, mutedInfo: { muted: true } })])], [[], ["closeOthers"]], "disponíveis");
    const asleep = [tab(1, { discarded: true }), tab(2, {}), tab(3, { active: true })];
    equal(TabHarborActions.available({ tabs: asleep, windowId: 1 }).find((action) => action.id === "suspendOthers").payload({ tabs: asleep, windowId: 1 }), { ids: [2] }, "a já suspensa não conta");
    equal(offered(asleep.filter((item) => item.id !== 2)), ["closeOthers"], "todas já suspensas");
    const tabs = [tab(1, { active: true, audible: true }), tab(2, {})];
    const close = TabHarborActions.available({ tabs, windowId: 1 }).find((action) => action.id === "closeOthers");
    equal(close.payload({ tabs, windowId: 1 }), { ids: [2] }, "quem fecha");
  });

  // Só no Node, que lê os arquivos do projeto.
  globalThis.projectSpecs?.(test, equal, ok);

  Promise.all(pending).then(() => {
    summary.textContent = `${passed + failed} testes: ${passed} passaram, ${failed} falharam.`;
  });
})();
