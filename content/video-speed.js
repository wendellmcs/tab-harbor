(function () {
  if (globalThis.__tabHarborPersistentVideoSpeed) return;

  const videoCore = globalThis.TabHarborVideo;
  const settingsLib = globalThis.TabHarborSettings;

  const state = {
    settings: null,
    videos: new WeakMap(),
    observer: null,
    timer: null,
    overlay: null,
    overlayTimer: null,
    fightbackDisabled: false,
    fightbackAttempts: [],
    keyListenerAttached: false,
    lastAppliedAt: new WeakMap(),
    pendingLivePrompt: new WeakSet(),
    approvedLiveRates: new WeakMap(),
  };

  function hostname() {
    try { return TabHarborUrl.canonicalHostname(location.hostname); } catch { return ""; }
  }
  function clampRate(rate) {
    return videoCore.clampRate(rate, state.settings?.videoSpeed);
  }
  function getVideos() {
    return videoCore.getVideos();
  }
  function snapshot(video) {
    const old = state.videos.get(video)?.snapshot;
    const previous = old && {
      duration: old.duration,
      currentTime: old.currentTime,
      seekableStart: old.seekableStart,
    };
    return videoCore.snapshot(video, previous);
  }
  function dominantVideo() {
    return videoCore.dominantVideo(getVideos());
  }
  function liveInfo(video) {
    return videoCore.analyze(snapshot(video), { url: location.href, title: document.title });
  }
  function currentPolicy() {
    return videoCore.livePolicyFor(state.settings?.videoSpeed, hostname());
  }
  function showOverlay(message, actions = [], variant = "info") {
    if (!state.settings?.videoSpeed?.showOverlay || window.top !== window) return;
    if (!state.overlay) {
      state.overlay = document.createElement("aside");
      state.overlay.className = "tab-harbor-video-overlay";
      state.overlay.setAttribute("role", "status");
      state.overlay.setAttribute("aria-live", "polite");
      document.documentElement.append(state.overlay);
    }
    state.overlay.classList.toggle("is-warn", variant === "warn");
    state.overlay.replaceChildren();
    const text = document.createElement("span");
    text.textContent = message;
    state.overlay.append(text);
    for (const action of actions) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = action.label;
      button.addEventListener("click", action.onClick, { once: true });
      state.overlay.append(button);
    }
    state.overlay.hidden = false;
    clearTimeout(state.overlayTimer);
    state.overlayTimer = setTimeout(() => { if (state.overlay) state.overlay.hidden = true; }, 9000);
  }
  function hideOverlay() {
    clearTimeout(state.overlayTimer);
    if (state.overlay) state.overlay.hidden = true;
  }
  function rememberSnapshot(video) {
    const record = state.videos.get(video) || {};
    record.snapshot = snapshot(video);
    state.videos.set(video, record);
  }
  function applyRate(video, rate, source = "automatic") {
    if (!video || !video.isConnected) return;
    const bounded = clampRate(rate);
    const record = state.videos.get(video) || {};
    record.targetRate = bounded;
    state.videos.set(video, record);
    state.lastAppliedAt.set(video, performance.now());
    try {
      video.playbackRate = bounded;
      video.defaultPlaybackRate = bounded;
    } catch { return; }
    if (source !== "fightback") rememberSnapshot(video);
    state.pendingLivePrompt.delete(video);
    if (source === "user") showOverlay(`Velocidade ajustada para ${bounded}x.`);
  }
  function allowLiveRate(video, rate) {
    const bounded = clampRate(rate);
    // Prompt só existe no frame principal; em subframe "suggest" vira "ignore" para não travar a taxa.
    const policy = currentPolicy() === "suggest" && window.top !== window ? "ignore" : currentPolicy();
    const decision = videoCore.decideLiveRate(
      liveInfo(video).verdict,
      bounded,
      policy,
      state.approvedLiveRates.get(video),
      state.pendingLivePrompt.has(video),
    );
    if (decision.apply) return true;
    if (decision.forceReset) {
      applyRate(video, 1, "live-reset");
      showOverlay("Transmissão provável: velocidade mantida em 1x.", [], "warn");
      return false;
    }
    if (decision.prompt) {
      state.pendingLivePrompt.add(video);
      showOverlay("Transmissão provável: escolha se deseja alterar a velocidade.", [
        { label: "Voltar a 1x", onClick: () => applyRate(video, 1, "user") },
        {
          label: "Aplicar mesmo assim",
          onClick: () => {
            const record = state.videos.get(video) || {};
            record.targetRate = bounded;
            record.userOverride = bounded;
            record.released = false;
            state.videos.set(video, record);
            state.approvedLiveRates.set(video, bounded);
            applyRate(video, bounded, "user");
          },
        },
      ], "warn");
    }
    return false;
  }
  function recordFightbackAttempt() {
    const now = Date.now();
    state.fightbackAttempts = state.fightbackAttempts.filter((time) => now - time < 8000);
    state.fightbackAttempts.push(now);
    if (state.fightbackAttempts.length >= 6) {
      state.fightbackDisabled = true;
      showOverlay("O site está forçando outra velocidade; a reaplicação foi pausada.", [], "warn");
    }
  }
  function fightback(video) {
    if (!state.settings?.videoSpeed?.fightback) return;
    const record = state.videos.get(video);
    if (!record?.targetRate || !video.isConnected) return;
    if (Math.abs(video.playbackRate - record.targetRate) < 0.01) return;
    if (performance.now() - (state.lastAppliedAt.get(video) || 0) < 250) return;
    // Taxa fixada pelo usuário vence sempre: sem gate de live e sem breaker.
    const pinned = record.userOverride != null;
    if (pinned) { applyRate(video, record.targetRate, "fightback"); return; }
    if (state.fightbackDisabled) return;
    // Só conta tentativa quando a reaplicação realmente sai (prompt/reset não conta).
    if (!allowLiveRate(video, record.targetRate)) return;
    recordFightbackAttempt();
    if (!state.fightbackDisabled) applyRate(video, record.targetRate, "fightback");
  }
  function attach(video) {
    if (state.videos.has(video)) return;
    const record = { targetRate: null, snapshot: null, userOverride: null, released: false, onEvent: null };
    record.onEvent = () => {
      rememberSnapshot(video);
      if (state.settings?.videoSpeed?.persistent) scheduleApply();
      else fightback(video);
    };
    state.videos.set(video, record);
    for (const type of ["loadedmetadata", "durationchange", "play", "seeking", "ratechange"]) video.addEventListener(type, record.onEvent);
  }
  function scheduleApply() {
    clearTimeout(state.timer);
    state.timer = setTimeout(applyToDominant, 120);
  }
  function applyToDominant() {
    if (!state.settings?.videoSpeed?.enabled || !state.settings?.videoSpeed?.persistent) return;
    const video = dominantVideo();
    if (!video) return;
    attach(video);
    const videoSettings = state.settings.videoSpeed;
    const saved = hostname() && videoSettings.perSite?.[hostname()];
    const record = state.videos.get(video);
    // "Voltar a 1x" entrega este vídeo ao player: não reaplique o default até uma nova
    // escolha explícita do usuário ou uma nova navegação.
    if (record.released) return;
    // Override explícito do usuário (popup/sidepanel/teclado) vence defaultRate/perSite e não
    // passa pelo gate de live de novo — a escolha já foi feita na UI.
    if (record.userOverride != null) {
      record.targetRate = clampRate(record.userOverride);
      applyRate(video, record.targetRate);
      return;
    }
    const target = clampRate(saved?.enabled === false ? 1 : saved?.rate ?? videoSettings.defaultRate);
    record.targetRate = target;
    if (allowLiveRate(video, target)) applyRate(video, target);
  }
  // Chamado pela ponte (popup/sidepanel): escolha do usuário, respeitada pelo controlador.
  function overrideRate(video, rate) {
    if (!video) return;
    const bounded = clampRate(rate);
    const record = state.videos.get(video) || {};
    record.targetRate = bounded;
    record.userOverride = bounded;
    record.released = false;
    state.videos.set(video, record);
    state.approvedLiveRates.set(video, bounded);
    applyRate(video, bounded, "automatic");
  }
  // "Voltar a 1x" (ponte): aplica 1x e devolve o controle ao site — o controlador para de
  // gerenciar este vídeo até a próxima escolha explícita do usuário.
  function releaseRate(video) {
    if (!video) return;
    const record = state.videos.get(video) || {};
    state.videos.set(video, record);
    applyRate(video, 1, "user");
    record.targetRate = null;
    record.userOverride = null;
    record.released = true;
  }
  function scanVideos() {
    for (const video of document.querySelectorAll("video")) attach(video);
    scheduleApply();
  }
  // Atalhos no frame principal, sempre com Alt+Shift: ↑/↓ ajustam, 0 restaura 1x, "o" mostra/esconde o overlay.
  function onKeydown(event) {
    if (window.top !== window || event.defaultPrevented || event.ctrlKey || event.metaKey || !event.altKey || !event.shiftKey) return;
    const video = dominantVideo();
    if (!video) return;
    const record = state.videos.get(video) || { targetRate: null };
    const step = Number(state.settings?.videoSpeed?.step) || 0.25;
    let target = record.targetRate || video.playbackRate || 1;
    if (event.key === "ArrowUp") target += step;
    else if (event.key === "ArrowDown") target -= step;
    else if (event.key === "0") target = 1;
    else if (event.key.toLowerCase() === "o") {
      event.preventDefault();
      if (state.overlay) state.overlay.hidden = !state.overlay.hidden;
      return;
    }
    else return;
    event.preventDefault();
    const bounded = clampRate(target);
    if (!allowLiveRate(video, bounded)) return;
    record.targetRate = bounded;
    record.userOverride = bounded;
    record.released = false;
    state.videos.set(video, record);
    applyRate(video, bounded, "user");
  }
  function stop() {
    clearTimeout(state.timer);
    hideOverlay();
    state.observer?.disconnect();
    state.observer = null;
    if (state.keyListenerAttached) {
      document.removeEventListener("keydown", onKeydown, true);
      state.keyListenerAttached = false;
    }
    for (const video of document.querySelectorAll("video")) {
      const record = state.videos.get(video);
      if (!record) continue;
      for (const type of ["loadedmetadata", "durationchange", "play", "seeking", "ratechange"]) video.removeEventListener(type, record.onEvent);
      state.videos.delete(video);
    }
  }
  function start() {
    if (state.observer) return;
    state.fightbackDisabled = false;
    state.fightbackAttempts = [];
    scanVideos();
    state.observer = new MutationObserver(scanVideos);
    state.observer.observe(document.documentElement, { childList: true, subtree: true });
    if (!state.keyListenerAttached) {
      document.addEventListener("keydown", onKeydown, true);
      state.keyListenerAttached = true;
    }
  }
  function applySettings(settings) {
    const previous = state.settings;
    state.settings = settings;
    if (previous) {
      const before = previous.videoSpeed || {};
      const after = settings?.videoSpeed || {};
      const liveChanged = before.livePolicy !== after.livePolicy || before.min !== after.min || before.max !== after.max;
      if (liveChanged) {
        // Só mudança de política/limites limpa aprovações e o breaker de fightback.
        state.pendingLivePrompt = new WeakSet();
        state.approvedLiveRates = new WeakMap();
        state.fightbackDisabled = false;
        state.fightbackAttempts = [];
      }
      // userOverride é a escolha explícita do usuário na página: sobrevive a qualquer escrita
      // de settings (inclusive o save por-site logo após aplicar). Só stop() a limpa.
    }
    if (settings?.videoSpeed?.enabled && settings.videoSpeed.persistent) {
      // Já rodando: reaplica com as configurações novas (start() é no-op com observer ativo).
      if (state.observer) scheduleApply();
      else start();
    } else {
      stop();
    }
  }

  globalThis.__tabHarborPersistentVideoSpeed = {
    state: () => ({ enabled: Boolean(state.observer) }),
    overrideRate,
    releaseRate,
  };
  chrome.storage.local.get({ [settingsLib.STORAGE_KEY]: null }, (data) => {
    if (chrome.runtime.lastError || !data[settingsLib.STORAGE_KEY]) return;
    applySettings(settingsLib.migrate(data[settingsLib.STORAGE_KEY]));
  });
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes[settingsLib.STORAGE_KEY]?.newValue) applySettings(settingsLib.migrate(changes[settingsLib.STORAGE_KEY].newValue));
  });
})();
