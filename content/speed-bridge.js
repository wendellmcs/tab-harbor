(function () {
  if (globalThis.__tabHarborSpeedBridge) return;

  const video = globalThis.TabHarborVideo;
  const previousSnapshots = new WeakMap();
  // Taxa fixada explicitamente pelo usuário (popup/sidepanel); a ponte defende contra o site
  // quando o controlador persistente não está injetado (modo persistente desligado).
  const HOLD_EVENTS = ["ratechange", "loadedmetadata", "play", "seeking", "durationchange"];
  const HOLD_THROTTLE_MS = 150;
  const hold = { rate: null, perVideo: new WeakMap(), observer: null };

  function snapshot(element) {
    return video.snapshot(element, previousSnapshots.get(element));
  }

  // A janela de detecção só avança em interações reais (setRate), nunca em leitura de estado.
  function rememberSample(element) {
    const data = snapshot(element);
    previousSnapshots.set(element, { duration: data.duration, currentTime: data.currentTime, seekableStart: data.seekableStart });
  }

  function analyze(element) {
    const data = snapshot(element);
    return { ...data, live: video.analyze(data, { url: location.href, title: document.title }) };
  }

  function state() {
    const videos = video.getVideos();
    const dominant = video.dominantVideo(videos);
    return {
      count: videos.length,
      videos: videos.map((element, index) => ({ index, ...analyze(element) })),
      dominantIndex: dominant ? videos.indexOf(dominant) : -1,
      url: location.href,
      title: document.title,
    };
  }

  function boundedRate(rate, options = {}) {
    const min = Number.isFinite(Number(options.min)) ? Math.max(video.MIN_RATE, Number(options.min)) : video.MIN_RATE;
    const max = Number.isFinite(Number(options.max)) ? Math.min(video.MAX_RATE, Number(options.max)) : video.MAX_RATE;
    return Math.min(max, Math.max(min, Number(rate) || 1));
  }

  function controller() {
    const instance = globalThis.__tabHarborPersistentVideoSpeed;
    if (!instance || typeof instance.overrideRate !== "function") return null;
    try {
      return typeof instance.state !== "function" || instance.state().enabled !== false ? instance : null;
    } catch {
      return null;
    }
  }

  function writeRate(element, bounded) {
    try {
      element.playbackRate = bounded;
      element.defaultPlaybackRate = bounded;
    } catch {
      return false;
    }
    return true;
  }

  function releaseHold(element) {
    const entry = hold.perVideo.get(element);
    if (!entry) return;
    for (const type of HOLD_EVENTS) element.removeEventListener(type, entry.onDrift);
    hold.perVideo.delete(element);
  }

  function stopHold() {
    hold.rate = null;
    hold.observer?.disconnect();
    hold.observer = null;
    for (const element of video.getVideos()) releaseHold(element);
  }

  // Reaplica a taxa quando o site tenta mudá-la. Taxa fixada pelo usuário não desiste:
  // só limita a frequência para não entrar em loop com o player.
  function guardHold(element) {
    const existing = hold.perVideo.get(element);
    if (existing) return;
    const entry = { lastApplyAt: 0, onDrift: null };
    entry.onDrift = () => {
      if (hold.rate == null || !element.isConnected) return;
      if (Math.abs(element.playbackRate - hold.rate) < 0.01) return;
      const now = performance.now();
      if (now - entry.lastApplyAt < HOLD_THROTTLE_MS) return;
      entry.lastApplyAt = now;
      writeRate(element, hold.rate);
    };
    hold.perVideo.set(element, entry);
    for (const type of HOLD_EVENTS) element.addEventListener(type, entry.onDrift);
  }

  // Vídeos criados depois (players que trocam o elemento) herdam a taxa fixada.
  function watchNewVideos() {
    if (hold.observer) return;
    hold.observer = new MutationObserver(() => {
      if (hold.rate == null) return;
      for (const element of video.getVideos()) {
        if (hold.perVideo.has(element)) continue;
        writeRate(element, hold.rate);
        guardHold(element);
      }
    });
    hold.observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function setRate(rate, options = {}) {
    const videos = video.getVideos();
    if (!videos.length) return state();
    const bounded = boundedRate(rate, options);
    const dominant = video.dominantVideo(videos);
    const targets = dominant ? [dominant] : videos;
    const activeController = controller();
    if (activeController) {
      // Controlador presente: ele guarda a escolha (userOverride) e reaplica sozinho.
      stopHold();
      for (const element of targets) activeController.overrideRate(element, bounded);
    } else {
      // Sem controlador: a ponte mesma fixa e defende a taxa até a próxima navegação.
      hold.rate = bounded;
      for (const element of targets) {
        writeRate(element, bounded);
        guardHold(element);
      }
      watchNewVideos();
    }
    for (const element of targets) rememberSample(element);
    return state();
  }

  function resetRate() {
    // "Voltar a 1x" devolve o controle ao site: aplica 1x e solta a defesa.
    const videos = video.getVideos();
    const dominant = video.dominantVideo(videos);
    const targets = dominant ? [dominant] : videos;
    const activeController = controller();
    stopHold();
    for (const element of targets) {
      if (activeController && typeof activeController.releaseRate === "function") activeController.releaseRate(element);
      else writeRate(element, 1);
    }
    for (const element of targets) rememberSample(element);
    return state();
  }

  globalThis.__tabHarborSpeedBridge = { state, setRate, resetRate };
})();
