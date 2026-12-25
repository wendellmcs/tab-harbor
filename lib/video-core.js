(function (root) {
  // O navegador recusa fora de 0,0625 a 16.
  const MIN_RATE = 0.1;
  const MAX_RATE = 16;
  const LIVE_VERDICTS = ["live", "likely-live"];

  function clampRate(rate, videoSettings) {
    const min = Math.min(MAX_RATE, Math.max(MIN_RATE, Number(videoSettings?.min) || MIN_RATE));
    const max = Math.max(min, Math.min(MAX_RATE, Number(videoSettings?.max) || 4));
    const wanted = rate == null || rate === "" ? NaN : Number(rate);
    return Math.min(max, Math.max(min, Number.isNaN(wanted) ? 1 : wanted));
  }

  function area(video) {
    const rect = video.getBoundingClientRect();
    return rect.width * rect.height;
  }
  // chrome.dom alcança shadow roots fechados; element.shadowRoot, só os abertos.
  // atalho: os fechados só em elementos próprios do site (nome com hífen), como os players usam. limite: um <div>
  // comum com shadow root fechado fica invisível. trocar quando: aparecer um site assim; perguntar por todo elemento pesa.
  function shadowRootOf(element) {
    if (element.shadowRoot) return element.shadowRoot;
    try { return element.localName.includes("-") ? globalThis.chrome?.dom?.openOrClosedShadowRoot(element) || null : null; } catch { return null; }
  }
  // Os vídeos vêm do próprio navegador, que já os mantém em lista. O que custa caro é descobrir componentes com
  // shadow root: para isso é preciso olhar elemento por elemento. Eles ficam guardados aqui, a página só acrescenta
  // os trechos novos, e uma volta completa de vez em quando pega o que se montou sem avisar. Só os componentes do
  // site (nome com hífen) são olhados de novo a cada consulta; um elemento comum que se monta depois espera a volta.
  const FULL_WALK_MS = 2000;
  function createFinder(doc = document, onRoot = () => {}) {
    let roots = new Set();
    let hollow = new Set(); // componentes do site que ainda não têm nada dentro
    let walkedAt = -Infinity;
    function visit(element) {
      const shadow = shadowRootOf(element);
      if (!shadow && element.localName.includes("-")) hollow.add(element);
      if (!shadow || roots.has(shadow)) return;
      hollow.delete(element);
      roots.add(shadow);
      onRoot(shadow);
      explore(shadow);
    }
    function explore(node) {
      for (const element of node.querySelectorAll("*")) visit(element);
    }
    function walk() {
      walkedAt = performance.now();
      roots = new Set();
      hollow = new Set();
      explore(doc);
    }
    // Trechos que a página acrescentou. Um trecho filho direto de outro já foi olhado com ele.
    function added(nodes) {
      const batch = new Set(nodes);
      for (const node of batch) {
        if (!node.isConnected || batch.has(node.parentNode)) continue;
        visit(node);
        explore(node);
      }
    }
    function all() {
      const found = [...doc.getElementsByTagName("video")];
      for (const shadow of roots) if (shadow.host.isConnected) found.push(...shadow.querySelectorAll("video"));
      return found;
    }
    const visible = () => all().filter((video) => area(video) > 0);
    // Para uma consulta: a volta completa sai se a última é antiga, ou se não há nenhum vídeo à vista.
    // Antes dela, os componentes vazios são olhados de novo: montar-se por dentro não avisa ninguém.
    function current(maxAge = FULL_WALK_MS) {
      const age = performance.now() - walkedAt;
      if (age < maxAge) hollow.forEach(visit);
      const found = age < maxAge ? visible() : [];
      if (found.length) return found;
      walk();
      return visible();
    }
    return { walk, added, all, visible, current };
  }

  function getSeekable(video) {
    try {
      if (!video.seekable || !video.seekable.length) return {};
      return { seekableStart: video.seekable.start(0), seekableEnd: video.seekable.end(video.seekable.length - 1) };
    } catch {
      return {};
    }
  }

  // Puro: quem chama guarda o registro "previous" (WeakMap) e decide quando avançá-lo.
  function snapshot(video, previous) {
    return {
      duration: video.duration,
      readyState: video.readyState,
      currentTime: video.currentTime,
      playbackRate: video.playbackRate,
      paused: video.paused,
      muted: video.muted,
      width: video.videoWidth,
      height: video.videoHeight,
      ...getSeekable(video),
      previous,
    };
  }

  // Vídeo tocando com som vence qualquer outro de tamanho comum. Tocando mudo (ou com volume zero) vale 8 vezes o tamanho: ganha de um parado parecido,
  // mas um anúncio pequeno e mudo não ganha do vídeo principal pausado.
  function weight(video) {
    const playing = !video.paused && !video.ended;
    return area(video) * (!playing ? 1 : video.muted || video.volume === 0 ? 8 : 1e6);
  }
  function dominantVideo(videos) {
    return [...videos].sort((a, b) => weight(b) - weight(a))[0] || null;
  }

  function isLiveVerdict(verdict) {
    return LIVE_VERDICTS.includes(verdict);
  }

  function livePolicyFor(videoSettings, hostname) {
    return (hostname && videoSettings?.perSite?.[hostname]?.livePolicy) || videoSettings?.livePolicy || "suggest";
  }

  // Política de transmissão ao vivo: decide o que fazer com uma taxa pedida.
  function decideLiveRate(verdict, rate, policy = "suggest", approvedRate = null, pending = false) {
    if (!isLiveVerdict(verdict) || Number(rate) === 1) return { apply: true, prompt: false, forceReset: false };
    if (approvedRate != null && Math.abs(approvedRate - Number(rate)) < 0.01) return { apply: true, prompt: false, forceReset: false };
    if (policy === "ignore") return { apply: true, prompt: false, forceReset: false };
    if (policy === "reset") return { apply: false, prompt: false, forceReset: true };
    if (pending) return { apply: false, prompt: false, forceReset: false };
    return { apply: false, prompt: true, forceReset: false };
  }

  function analyze(snapshotData, meta = {}) {
    const detector = root.TabHarborLiveDetect;
    return detector ? detector.analyzeVideo(snapshotData, meta) : { verdict: "unknown", confidence: 0, signals: [] };
  }

  root.TabHarborVideo = {
    MIN_RATE,
    MAX_RATE,
    LIVE_VERDICTS,
    clampRate,
    weight,
    FULL_WALK_MS,
    createFinder,
    getSeekable,
    snapshot,
    dominantVideo,
    isLiveVerdict,
    livePolicyFor,
    decideLiveRate,
    analyze,
  };
})(globalThis);
