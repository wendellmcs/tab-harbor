(function () {
  const results = document.querySelector("#results");
  const summary = document.querySelector("#summary");
  let passed = 0;
  let failed = 0;
  const pending = [];
  function equal(actual, expected, message) { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${message}: esperado ${JSON.stringify(expected)}, recebido ${JSON.stringify(actual)}`); }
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
      item.textContent = `FALHOU — ${name}: ${error.message}`;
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
    equal(TabHarborTabs.duplicateTabs([keep, drop]).map((tab) => tab.id), [2], "lastAccessed");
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
  test("gera regra de bloqueio", () => { const rules = TabHarborDnr.buildRules({ domains: ["ads.example.com"], enabled: true }); equal(rules[rules.length - 1].action.type, "block", "DNR"); });
  test("DNR descarta hosts inválidos sem labels vazios", () => {
    const rules = TabHarborDnr.buildRules({ domains: ["..evil.com", "evil..com", "user:pass@attacker.com", "safe.test"], enabled: true });
    equal(rules.flatMap((rule) => rule.condition.requestDomains || []), ["safe.test"], "hosts DNR");
  });
  test("allow customizado vence bloqueio", () => { const rules = TabHarborDnr.buildRules({ domains: ["ads.example.com"], customAllow: ["ads.example.com"], enabled: true }); ok(rules.some((rule) => rule.action.type === "allow"), "regra allow ausente"); ok(!rules.some((rule) => rule.action.type === "block"), "regra block indevida"); });
  test("preserva sites pausados no DNR", () => { const rules = TabHarborDnr.buildRules({ domains: ["ads.example.com"], pausedSites: ["news.example.com"], enabled: true }); const rule = rules.find((item) => item.condition.initiatorDomains?.includes("news.example.com")); ok(rule && rule.priority > 1, "regra de pausa ausente"); });
  test("desliga todas as regras DNR", () => equal(TabHarborDnr.buildRules({ domains: ["ads.example.com"], enabled: false }), [], "DNR desligado"));
  test("IDs e prioridades são determinísticos", () => {
    const rules = TabHarborDnr.buildRules({ domains: ["a.test", "b.test"], customAllow: ["c.test"], pausedSites: ["d.test"], enabled: true });
    equal(rules.map((rule) => rule.id), [1, 2, 100000], "ids");
    equal(rules.map((rule) => rule.priority), [10, 20, 1], "prioridades");
  });
  test("divide bloqueio em blocos de 40 domínios", () => {
    const domains = Array.from({ length: 41 }, (_, index) => `d${index}.test`);
    const rules = TabHarborDnr.buildRules({ domains, enabled: true });
    equal(rules.length, 2, "blocos");
    equal(rules[0].condition.requestDomains.length, 40, "bloco 1");
    equal(rules[1].condition.requestDomains.length, 1, "bloco 2");
    ok(rules.every((rule) => rule.action.type !== "block" || rule.condition.resourceTypes.includes("main_frame")), "main_frame");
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

  // --- 2.0: textos ---
  test("formata tempo, taxa, plural e data relativa", () => {
    const format = TabHarborFormat;
    equal([5, 65, 3725, Infinity, NaN].map(format.formatTime), ["0:05", "1:05", "1:02:05", "--:--", "--:--"], "tempo");
    equal(format.formatRate(1.25), "1,25x", "taxa");
    equal([0, 1, 2].map((count) => format.plural(count, "aba", "abas")), ["0 abas", "1 aba", "2 abas"], "plural");
    const now = Date.UTC(2026, 5, 15, 12);
    equal([now + 5000, now - 5 * 60000, now - 3 * 3600000, now - 86400000].map((time) => format.formatAgo(time, now)), ["agora", "há 5 minutos", "há 3 horas", "ontem"], "relativa");
    ok(/2026/.test(format.formatAgo(now - 30 * 86400000, now)), "absoluta depois de 7 dias");
  });

  // --- 2.0: limites e entradas estranhas ---
  test("data inválida não vira erro na tela", () => {
    equal([TabHarborFormat.formatDate(NaN), TabHarborFormat.formatAgo(undefined), TabHarborFormat.formatAgo(9e15)], ["data desconhecida", "data desconhecida", "data desconhecida"], "datas");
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

  Promise.all(pending).then(() => {
    summary.textContent = `${passed + failed} testes: ${passed} passaram, ${failed} falharam.`;
  });
})();
