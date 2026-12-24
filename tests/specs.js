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
    pending.push(Promise.resolve().then(callback).then(() => {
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
    equal(value.videoSpeed.perSite["ok.test"].livePolicy, "suggest", "livePolicy");
  });
  test("mescla colisão canônica de perSite sem apagar campos", () => {
    const value = TabHarborSettings.migrate({ videoSpeed: { perSite: { "WWW.Example.com": { rate: 2 }, "example.com": { enabled: false } } } });
    equal(value.videoSpeed.perSite["example.com"], { rate: 2, enabled: false, livePolicy: "suggest" }, "colisão");
  });
  test("sanitiza sessões e conta registros inválidos", () => {
    const result = TabHarborSessions.sanitizeSessions([
      { id: "ok", name: "Válida", createdAt: 1, tabs: [{ url: "https://example.com" }, { url: "chrome://settings" }] },
      { id: "bad", name: "", tabs: [{ url: "https://example.com" }] },
    ]);
    equal(result.sessions[0].tabs.length, 1, "URL restaurável");
    equal(TabHarborSessions.validUrl("file:///tmp/local.html"), false, "file não restaurável");
    equal(result.ignored, 1, "sessão inválida");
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
  test("formatSignals traduz códigos para PT", () => {
    equal(TabHarborVideo.formatSignals(["sliding-window", "desconhecido"]), "janela seekable deslizando, desconhecido", "sinais");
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

  Promise.all(pending).then(() => {
    summary.textContent = `${passed + failed} testes: ${passed} passaram, ${failed} falharam.`;
  });
})();
