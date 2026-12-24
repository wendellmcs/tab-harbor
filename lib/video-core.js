(function (root) {
  const MIN_RATE = 0.05;
  const MAX_RATE = 16;
  const LIVE_VERDICTS = ["live", "likely-live"];
  const SIGNAL_LABELS_PT = {
    "endless-duration": "duração sem fim",
    "duration-unavailable": "duração indisponível",
    "metadata-not-loaded": "metadados do vídeo ainda não carregados",
    "duration-day-plus": "duração de 24 horas ou mais",
    "sliding-window": "janela seekable deslizando",
    "finite-stable-duration": "duração finita e estável",
    "growing-edge": "borda do vídeo crescendo",
    "page-text-suggests-live": "texto da página sugere transmissão",
    "finite-duration": "duração finita",
  };
  function formatSignals(signals = []) {
    return signals.map((signal) => SIGNAL_LABELS_PT[signal] || signal).join(", ");
  }

  function clampRate(rate, videoSettings = {}) {
    const min = Number(videoSettings.min) || 0.1;
    const max = Number(videoSettings.max) || 4;
    return Math.min(MAX_RATE, max, Math.max(MIN_RATE, min, Number(rate) || 1));
  }

  function getVideos(doc = document) {
    return [...doc.querySelectorAll("video")].filter((video) => {
      const rect = video.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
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

  function dominantVideo(videos = getVideos()) {
    return [...videos].sort((first, second) => {
      const a = first.getBoundingClientRect();
      const b = second.getBoundingClientRect();
      return b.width * b.height - a.width * a.height;
    })[0] || null;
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
    SIGNAL_LABELS_PT,
    formatSignals,
    clampRate,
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
