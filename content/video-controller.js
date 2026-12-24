// Controlador de vídeo do Tab Harbor. Roda no mundo isolado da página, de duas formas:
// injetado após um clique/atalho (activeTab) ou registrado nos sites que o usuário autorizou.
(function () {
  if (globalThis.__tabHarborVideo) return;
  const core = globalThis.TabHarborVideo;
  const settingsLib = globalThis.TabHarborSettings;
  const { formatRate } = globalThis.TabHarborFormat;
  const EVENTS = ["loadedmetadata", "play", "ratechange", "durationchange", "emptied"];
  const REAPPLY_MS = 150;
  const MAX_AUTOMATIC_RETRIES = 6;
  const RETRY_WINDOW_MS = 8000;

  // O site é o da página principal: um player embutido segue a preferência de quem o embute.
  const site = (() => {
    const top = window.top === window ? location.origin : location.ancestorOrigins?.[location.ancestorOrigins.length - 1] || location.origin;
    return globalThis.TabHarborUrl.hostOf(top);
  })();

  let settings = settingsLib.getDefaults();
  let choice = null; // velocidade escolhida pelo usuário nesta página
  let released = false; // "voltar ao normal": deixa o player em paz até nova escolha
  let gaveUp = false; // o site insistiu e a reaplicação automática parou
  let retries = [];
  let automaticEpoch = 0; // muda quando as preferências mudam: vídeos deixados em paz voltam a valer
  let observer = null;
  let scanTimer = null;
  let lastInputAt = -Infinity;
  let audioContext = null;
  const records = new WeakMap();
  let observedRoots = new WeakSet();

  const video = () => settings.videoSpeed;
  const automaticRate = () => {
    if (!video().enabled) return null;
    const saved = video().perSite[site];
    if (saved) return saved.enabled ? saved.rate : null;
    return video().persistent ? video().defaultRate : null;
  };
  const desiredRate = () => !video().enabled ? null : choice ?? (released || gaveUp ? null : automaticRate());

  // ---------- aviso sobre o vídeo ----------
  const overlay = { host: null, box: null, timer: null };
  const OVERLAY_CSS = `
    :host { all: initial; position: fixed; z-index: 2147483647; left: 50%; top: 24px; translate: -50% 0; }
    .box { display: flex; align-items: center; gap: 10px; max-width: min(460px, 90vw); padding: 10px 14px; border-radius: 12px;
      background: rgba(12, 18, 16, .94); color: #ecf5f1; font: 600 14px/1.4 system-ui, sans-serif; box-shadow: 0 8px 28px rgba(0, 0, 0, .4); }
    button { flex: none; min-height: 28px; padding: 4px 10px; border: 1px solid #34d399; border-radius: 8px; background: transparent; color: #6ee7b7; font: inherit; font-size: 13px; cursor: pointer; }
    button:hover { background: #34d399; color: #04231a; }
    button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }`;
  function toast(message, actions = [], duration = 1600) {
    if (!video().showOverlay && !actions.length) return;
    if (!overlay.host) {
      overlay.host = document.createElement("tab-harbor-overlay");
      const root = overlay.host.attachShadow({ mode: "open" });
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(OVERLAY_CSS);
      root.adoptedStyleSheets = [sheet];
      overlay.box = document.createElement("div");
      overlay.box.className = "box";
      overlay.box.setAttribute("role", "status");
      root.append(overlay.box);
    }
    const label = document.createElement("span");
    label.textContent = message;
    overlay.box.replaceChildren(label, ...actions.map(({ text, run }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = text;
      button.addEventListener("click", () => { hideToast(); run(); }, { once: true });
      return button;
    }));
    // Em tela cheia só aparece o que está dentro do elemento em tela cheia.
    const parent = document.fullscreenElement && document.fullscreenElement.localName !== "video" ? document.fullscreenElement : document.documentElement;
    if (overlay.host.parentNode !== parent) parent.append(overlay.host);
    clearTimeout(overlay.timer);
    overlay.timer = setTimeout(hideToast, duration);
  }
  function hideToast() {
    clearTimeout(overlay.timer);
    overlay.host?.remove();
  }

  // ---------- registro por vídeo ----------
  // O que se sabe sobre a mídia carregada. Muitos sites trocam a mídia e reaproveitam o mesmo <video>.
  const FRESH = { sample: null, prompted: false, liveApproved: false, chosen: false, yieldedAt: null, readable: null };
  function recordOf(element) {
    let record = records.get(element);
    if (!record) {
      record = { target: null, appliedAt: 0, trailing: null, siteInsisted: 0, loop: { a: null, b: null }, gain: null, gainValue: 1, gainWanted: 1, connecting: null, ...FRESH };
      record.onEvent = (event) => onVideoEvent(element, record, event);
      record.onTime = () => enforceLoop(element, record);
      for (const type of EVENTS) element.addEventListener(type, record.onEvent);
      records.set(element, record);
    }
    return record;
  }
  function analyze(element) {
    const record = recordOf(element);
    const data = core.snapshot(element, record.sample);
    return core.analyze(data, { url: location.href, title: document.title });
  }
  function rememberSample(element) {
    const { duration, currentTime, seekableStart } = core.snapshot(element);
    recordOf(element).sample = { duration, currentTime, seekableStart };
  }
  function write(element, rate) {
    const record = recordOf(element);
    record.appliedAt = performance.now();
    try {
      element.defaultPlaybackRate = rate;
      element.playbackRate = rate;
      record.target = rate;
      return true;
    } catch { letGo(element, record); return false; }
  }
  function letGo(element, record) {
    clearTimeout(record.trailing);
    record.target = null;
    // Sem isto, a próxima mídia que o site carregasse neste elemento ainda abriria na velocidade da extensão.
    element.defaultPlaybackRate = 1;
  }
  // Sem velocidade desejada, os vídeos que a extensão mudou voltam a 1x e ao controle do site.
  function handBack() {
    for (const element of core.collectVideos(document).videos) {
      const record = records.get(element);
      if (record?.target == null) continue;
      write(element, 1);
      letGo(element, record);
    }
  }

  function onVideoEvent(element, record, event) {
    if (event.type === "emptied") { clearLoop(element, record); Object.assign(record, FRESH); scheduleScan(); return; }
    if (event.type !== "ratechange") { rememberSample(element); scheduleScan(); return; }
    if (record.target == null || Math.abs(element.playbackRate - record.target) < 0.01) return;
    if (desiredRate() == null) { letGo(element, record); return; }
    if (!video().fightback) {
      letGo(element, record);
      if (choice != null) choice = element.playbackRate; else record.yieldedAt = automaticEpoch;
      return;
    }
    // Mudança logo após clique/tecla na página: o usuário mexeu no player do próprio site.
    // Para 1x exigimos insistência, porque muitos sites voltam a 1x sozinhos ao dar play.
    if (performance.now() - lastInputAt < 500) {
      record.siteInsisted += 1;
      if (element.playbackRate !== 1 || record.siteInsisted > 1) {
        record.siteInsisted = 0;
        letGo(element, record);
        if (element.playbackRate === 1) { choice = null; released = true; } else choice = element.playbackRate;
        return;
      }
    }
    if (choice == null && !allowAutomaticRetry()) { letGo(element, record); return; }
    const wait = REAPPLY_MS - (performance.now() - record.appliedAt);
    clearTimeout(record.trailing);
    record.trailing = setTimeout(() => {
      if (desiredRate() != null && record.target != null && Math.abs(element.playbackRate - record.target) >= 0.01) write(element, record.target);
    }, Math.max(0, wait));
  }
  function allowAutomaticRetry() {
    const now = Date.now();
    retries = retries.filter((time) => now - time < RETRY_WINDOW_MS);
    retries.push(now);
    if (retries.length < MAX_AUTOMATIC_RETRIES) return true;
    gaveUp = true;
    toast("O site insiste em outra velocidade. A automação foi pausada nesta página.", [], 5000);
    return false;
  }

  // ---------- aplicação ----------
  // announce: a pessoa pediu agora, então o resultado aparece. askHere: a pergunta sobre transmissão sai na página.
  function apply(element, rate, { allowLive = false, announce = false, askHere = false } = {}) {
    const bounded = core.clampRate(rate, video());
    const record = recordOf(element);
    if (!allowLive) {
      const decision = core.decideLiveRate(analyze(element).verdict, bounded, core.livePolicyFor(video(), site), null, !announce && record.prompted);
      if (decision.forceReset) {
        write(element, 1);
        if (announce) toast("Parece transmissão ao vivo: velocidade mantida em 1x.", [], 3000);
        return "reset";
      }
      if (!decision.apply) {
        // A velocidade automática entrou antes de se saber que era ao vivo: volta a 1x até a pessoa responder.
        if (!announce && record.target != null) { write(element, 1); letGo(element, record); }
        if (decision.prompt && askHere) {
          record.prompted = true;
          toast(`Parece transmissão ao vivo. Usar ${formatRate(bounded)}?`, [{ text: "Usar", run: () => setRate(bounded, { allowLive: true }) }], 9000);
        }
        return "prompt";
      }
    }
    if (!write(element, bounded)) return "refused";
    if (announce) toast(`Velocidade ${formatRate(bounded)}`);
    return "applied";
  }
  function enforce() {
    const rate = desiredRate();
    const element = core.dominantVideo();
    if (rate == null || !element) return;
    const record = recordOf(element);
    if (choice == null && record.yieldedAt === automaticEpoch) return;
    // A escolha feita à mão vale para o vídeo em que foi dada, não para o próximo que o site puser no lugar.
    const allowLive = record.liveApproved || record.chosen;
    const settled = record.target === rate && (Math.abs(element.playbackRate - rate) < 0.01 || performance.now() - record.appliedAt < REAPPLY_MS);
    if (settled && (allowLive || !core.isLiveVerdict(analyze(element).verdict))) return;
    apply(element, rate, { allowLive, askHere: window.top === window });
  }
  function scan() {
    scanTimer = null;
    if (desiredRate() == null) { unwatch(); return; }
    const { videos, roots } = core.collectVideos(document);
    videos.forEach(recordOf);
    for (const root of roots) {
      if (!observer || observedRoots.has(root)) continue;
      observedRoots.add(root);
      observer.observe(root, { childList: true, subtree: true });
    }
    enforce();
  }
  function scheduleScan() { scanTimer ??= setTimeout(scan, 120); }
  function watch() {
    if (!observer) {
      observer = new MutationObserver(scheduleScan);
      observer.observe(document, { childList: true, subtree: true });
    }
    scheduleScan();
  }

  function unwatch() {
    observer?.disconnect();
    observer = null;
    observedRoots = new WeakSet();
  }

  // ---------- comandos ----------
  function target() {
    const element = core.dominantVideo();
    if (!element) throw new Error("Nenhum vídeo nesta página.");
    recordOf(element);
    return element;
  }
  function setRate(rate, { allowLive = false, askHere = false } = {}) {
    const element = target();
    const record = recordOf(element);
    // Câmera, chamada e compartilhamento de tela: o navegador ignora a velocidade.
    if (element.srcObject instanceof MediaStream) throw new Error("Este vídeo é uma captura em tempo real: a velocidade não pode mudar.");
    // Enquanto carrega não dá para saber se é ao vivo: aí a escolha ainda pode virar pergunta.
    const { verdict } = analyze(element);
    const outcome = apply(element, rate, { allowLive, askHere, announce: true });
    if (outcome === "refused") throw new Error("Este player não aceita essa velocidade.");
    if (outcome === "applied") { choice = record.target; record.liveApproved ||= allowLive; record.chosen ||= verdict === "not-live"; released = false; gaveUp = false; watch(); }
    if (outcome === "reset") { choice = null; released = true; }
    rememberSample(element);
    return { ...state(), outcome, proposed: core.clampRate(rate, video()) };
  }
  function step(direction, options = {}) {
    const element = target();
    const record = recordOf(element);
    const base = record.target ?? element.playbackRate;
    return setRate(Math.round((base + direction * video().step) * 100) / 100, { ...options, allowLive: record.liveApproved });
  }
  function reset() {
    const element = target();
    write(element, 1);
    letGo(element, recordOf(element));
    choice = null;
    released = true;
    toast("Velocidade normal");
    return { ...state(), outcome: "applied" };
  }
  function togglePlay() {
    const element = target();
    if (element.paused) return element.play().then(state);
    element.pause();
    return state();
  }
  function seek(seconds) {
    const element = target();
    return seekTo(element.currentTime + seconds);
  }
  function seekTo(time) {
    const element = target();
    const end = Number.isFinite(element.duration) ? element.duration : Infinity;
    element.currentTime = Math.min(end, Math.max(0, Number(time) || 0));
    return state();
  }

  function enforceLoop(element, record) {
    const { a, b } = record.loop;
    if (a == null || b == null) return;
    // Quem pula para longe do trecho saiu dele de propósito. Em velocidade alta, o próprio vídeo passa do fim entre dois avisos.
    if (element.currentTime > b + 2 + element.playbackRate) { clearLoop(element, record); return; }
    if (element.currentTime >= b) element.currentTime = a;
  }
  function clearLoop(element, record) {
    record.loop = { a: null, b: null };
    element.removeEventListener("timeupdate", record.onTime);
  }
  function markLoop(point) {
    const element = target();
    const record = recordOf(element);
    if (point === "clear") { clearLoop(element, record); return state(); }
    const next = { ...record.loop, [point]: element.currentTime };
    if (next.a != null && next.b != null) {
      if (next.a > next.b) [next.a, next.b] = [next.b, next.a];
      if (next.b - next.a < 0.3) throw new Error("O trecho é curto demais. Avance o vídeo antes de marcar o fim.");
    }
    record.loop = next;
    element.addEventListener("timeupdate", record.onTime);
    return state();
  }

  // Volume extra passa o áudio pelo Web Audio. Mídia de outra origem sem CORS sairia muda, e isso não
  // tem volta no mesmo elemento. O endereço não basta para saber, porque pode redirecionar; ler um ponto
  // da imagem (ou capturar, quando só há som), sim: o navegador recusa pela mesma regra que emudeceria.
  function readOnce(element) {
    if (!element.videoWidth) { for (const track of element.captureStream().getTracks()) track.stop(); return true; }
    const pencil = new OffscreenCanvas(1, 1).getContext("2d");
    pencil.drawImage(element, 0, 0, 1, 1);
    // Antes do primeiro quadro nada é desenhado, e ler um ponto vazio dá certo até quando o vídeo é de outro site.
    return pencil.getImageData(0, 0, 1, 1).data[3] > 0;
  }
  function isReadable(element, record) {
    if (record.readable == null && element.readyState >= 2) {
      try { if (readOnce(element)) record.readable = true; } catch { record.readable = false; }
    }
    return record.readable;
  }
  function gainBlocker(element, record) {
    if (element.srcObject) return "Este vídeo é uma captura ao vivo.";
    const readable = isReadable(element, record);
    if (record.gain) return readable === false ? "O navegador silenciou este vídeo por causa do volume extra. Recarregue a página para ouvir." : "";
    if (readable) return "";
    if (readable === false) return "O site serve este vídeo de outro endereço, e o navegador não deixa amplificar o som.";
    return "O vídeo ainda não carregou.";
  }
  async function connectGain(element, record) {
    const blocker = gainBlocker(element, record);
    if (blocker) throw new Error(blocker);
    audioContext ??= new AudioContext();
    await Promise.race([audioContext.resume(), new Promise((resolve) => setTimeout(resolve, 400))]);
    if (audioContext.state !== "running") throw new Error("Clique uma vez na página do vídeo e tente de novo.");
    let source;
    try { source = audioContext.createMediaElementSource(element); } catch { throw new Error("O próprio site já controla o áudio deste vídeo."); }
    record.gain = audioContext.createGain();
    source.connect(record.gain).connect(audioContext.destination);
  }
  async function setGain(value) {
    const element = target();
    const record = recordOf(element);
    const gain = Math.min(4, Math.max(1, Number(value) || 1));
    record.gainWanted = gain;
    if (!record.gain) {
      // Volume normal não precisa da ligação de áudio; se houver uma em curso, ela termina lendo este pedido.
      if (gain === 1) return state();
      // Só existe uma ligação de áudio por vídeo: pedidos simultâneos esperam a mesma.
      record.connecting ??= connectGain(element, record).finally(() => { record.connecting = null; });
      await record.connecting;
    }
    // Vale o último pedido, que pode ter chegado enquanto a ligação era feita.
    record.gain.gain.value = record.gainWanted;
    record.gainValue = record.gainWanted;
    return state();
  }
  async function togglePip() {
    const element = target();
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else {
      if (!document.pictureInPictureEnabled || element.disablePictureInPicture) throw new Error("Este site não permite vídeo em janela flutuante.");
      if (element.readyState < 1) throw new Error("O vídeo ainda não carregou.");
      await element.requestPictureInPicture();
    }
    return state();
  }

  function state() {
    const videos = core.getVideos();
    const element = core.dominantVideo(videos);
    if (!element) return { count: 0, site };
    const record = recordOf(element);
    const finite = (value) => (Number.isFinite(value) ? value : null);
    return {
      count: videos.length,
      site,
      playing: !element.paused && !element.ended,
      weight: core.weight(element),
      rate: element.playbackRate,
      currentTime: finite(element.currentTime),
      duration: finite(element.duration),
      live: core.isLiveVerdict(analyze(element).verdict),
      loop: { ...record.loop },
      gain: record.gainValue,
      gainBlocker: gainBlocker(element, record),
      pip: Boolean(document.pictureInPictureElement),
      paused: gaveUp,
    };
  }

  // Os erros do navegador vêm em inglês; os daqui já dizem o que fazer.
  const REASONS = {
    NotAllowedError: "O navegador exige um clique na página antes disso. Clique no vídeo e tente de novo.",
    NotSupportedError: "O navegador não consegue reproduzir este vídeo.",
    InvalidStateError: "O vídeo ainda não está pronto. Espere carregar e tente de novo.",
    AbortError: "A página interrompeu a reprodução. Tente de novo.",
  };
  const explain = (error) => (error.name === "Error" ? error.message : REASONS[error.name] || "O navegador recusou a ação neste vídeo.");

  // Erros viram valor: executeScript não repassa a mensagem de uma exceção assíncrona de forma confiável.
  const commands = { state, setRate, step, reset, togglePlay, seek, seekTo, markLoop, setGain, togglePip };
  async function run(name, args = []) {
    try { return await commands[name](...args); } catch (error) { return { ...state(), error: explain(error) }; }
  }
  globalThis.__tabHarborVideo = { run };

  for (const type of ["pointerup", "keydown"]) {
    window.addEventListener(type, (event) => { if (event.isTrusted) lastInputAt = performance.now(); }, { capture: true, passive: true });
  }
  function applySettings(raw) {
    const previous = automaticRate();
    settings = settingsLib.migrate(raw);
    if (!video().enabled) choice = null;
    if (automaticRate() !== previous) { gaveUp = false; retries = []; automaticEpoch += 1; }
    if (desiredRate() != null) watch(); else { unwatch(); handBack(); }
  }
  globalThis.__tabHarborVideo.ready = chrome.storage.local.get(settingsLib.STORAGE_KEY).then((data) => applySettings(data[settingsLib.STORAGE_KEY]));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[settingsLib.STORAGE_KEY]) applySettings(changes[settingsLib.STORAGE_KEY].newValue);
  });
})();
