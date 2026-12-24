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
  function collectVideos(node, found = [], roots = []) {
    for (const element of node.querySelectorAll("*")) {
      if (element.localName === "video") found.push(element);
      const shadow = shadowRootOf(element);
      if (shadow) { roots.push(shadow); collectVideos(shadow, found, roots); }
    }
    return { videos: found, roots };
  }
  function getVideos(doc = document) {
    return collectVideos(doc).videos.filter((video) => area(video) > 0);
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
  function dominantVideo(videos = getVideos()) {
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
    collectVideos,
    getVideos,
    getSeekable,
    snapshot,
    dominantVideo,
    isLiveVerdict,
    livePolicyFor,
    decideLiveRate,
    analyze,
  };
})(globalThis);
