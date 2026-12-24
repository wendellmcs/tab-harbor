const status = document.querySelector("#status");
const videoState = document.querySelector("#video-state");
const videoHelp = document.querySelector("#video-help");
const rateValue = document.querySelector("#rate-value");
const liveNotice = document.querySelector("#live-notice");
const liveReason = document.querySelector("#live-reason");
const resetLive = document.querySelector("#reset-live");
const applyLive = document.querySelector("#apply-live");
const adblockToggle = document.querySelector("#adblock-toggle");
const adblockState = document.querySelector("#adblock-state");
const pauseSite = document.querySelector("#pause-site");
const { formatRate } = TabHarborFormat;
let selectedRate = 1;
let settings = TabHarborSettings.getDefaults();
let currentState = null;
let currentTab = null;
let currentHost = "";

function announce(message) { status.textContent = message; }
function hostOf(tab) {
  try {
    return tab?.url ? TabHarborUrl.canonicalHostname(new URL(tab.url).hostname) : "";
  } catch {
    return "";
  }
}
function inject(func, args = []) {
  return TabHarborApi.injectAndRun(["lib/live-detect.js", "lib/video-core.js", "content/speed-bridge.js"], func, args)
    .then((outcome) => { currentTab = outcome.tab; return outcome; });
}
function pageState() { return globalThis.__tabHarborSpeedBridge ? globalThis.__tabHarborSpeedBridge.state() : { count: 0, videos: [], dominantIndex: -1 }; }
function setPageRate(rate, options) { return globalThis.__tabHarborSpeedBridge ? globalThis.__tabHarborSpeedBridge.setRate(rate, options) : { count: 0, videos: [] }; }
function resetPageRate() { return globalThis.__tabHarborSpeedBridge ? globalThis.__tabHarborSpeedBridge.resetRate() : { count: 0, videos: [] }; }
function dominant(state) { return state && state.dominantIndex >= 0 ? state.videos[state.dominantIndex] : null; }
function livePolicyForState() { return TabHarborVideo.livePolicyFor(settings.videoSpeed, currentHost); }
function renderState(state) {
  currentState = state;
  const video = dominant(state);
  videoState.textContent = state?.count ? `${state.count} vídeo${state.count === 1 ? "" : "s"}` : "Nenhum vídeo";
  videoState.classList.toggle("is-on", Boolean(state?.count));
  videoHelp.textContent = state?.count ? `Vídeo dominante: ${video?.live?.verdict || "desconhecido"}.` : "Nenhum vídeo visível encontrado.";
  if (video?.playbackRate) {
    selectedRate = video.playbackRate;
    rateValue.textContent = formatRate(selectedRate);
  }
  const isLive = TabHarborVideo.isLiveVerdict(video?.live?.verdict);
  liveNotice.hidden = !isLive;
  if (isLive) {
    const signals = TabHarborVideo.formatSignals(video.live.signals);
    liveReason.textContent = livePolicyForState() === "reset" ? `${signals}; política mantém 1x.` : signals;
  }
}
function scan() {
  videoState.textContent = "Verificando…";
  inject(pageState)
    .then(({ result }) => renderState(result?.result || { count: 0, videos: [] }))
    .catch((error) => {
      videoState.textContent = "Indisponível";
      videoHelp.textContent = "Esta página não permite injeção.";
      announce(error.message);
    });
}
function clampRate(rate) { return TabHarborVideo.clampRate(rate, settings.videoSpeed); }
function apply(rate = selectedRate, allowLive = false) {
  const video = dominant(currentState);
  const decision = allowLive
    ? { apply: true, prompt: false, forceReset: false }
    : TabHarborVideo.decideLiveRate(video?.live?.verdict, rate, livePolicyForState());
  if (decision.forceReset) {
    rate = 1;
    announce("Transmissão provável: a política deste site mantém a velocidade em 1x.");
  } else if (decision.prompt) {
    liveNotice.hidden = false;
    announce("A página parece ser uma transmissão ao vivo. Escolha voltar a 1x ou aplique mesmo assim.");
    return;
  }
  selectedRate = clampRate(rate);
  rateValue.textContent = formatRate(selectedRate);
  inject(setPageRate, [selectedRate, { min: settings.videoSpeed.min, max: settings.videoSpeed.max }]).then(({ result }) => {
    renderState(result?.result || { count: 0, videos: [] });
    announce(`Velocidade ajustada para ${formatRate(selectedRate)}.`);
  }).catch((error) => announce(error.message));
}
function resetVideo() {
  selectedRate = 1;
  rateValue.textContent = formatRate(1);
  inject(resetPageRate).then(({ result }) => {
    renderState(result?.result || { count: 0, videos: [] });
    announce("Velocidade restaurada para 1x.");
  }).catch((error) => announce(error.message));
}
function syncSettings() {
  return Promise.all([TabHarborSettings.getStorage(), TabHarborApi.activeTab()]).then(([value, tab]) => {
    settings = value;
    currentTab = tab;
    currentHost = hostOf(tab);
    adblockToggle.checked = value.adblock.enabled;
    adblockState.textContent = value.adblock.enabled ? "Ativado" : "Desligado";
    adblockState.classList.toggle("is-on", value.adblock.enabled);
    pauseSite.checked = Boolean(currentHost && value.adblock.pausedSites.includes(currentHost));
  });
}
function updateAdblock(enabled) {
  TabHarborSettings.updateStorage({ adblock: { enabled } }).then(() => {
    adblockToggle.checked = enabled;
    adblockState.textContent = enabled ? "Ativado" : "Desligado";
    adblockState.classList.toggle("is-on", enabled);
    announce(enabled ? "Bloqueio ativado." : "Bloqueio desativado.");
  }).catch((error) => {
    adblockToggle.checked = !enabled;
    announce(error.message);
  });
}
function updatePause(paused) {
  if (!currentHost) return;
  TabHarborSettings.setListEntry("adblock.pausedSites", currentHost, paused).then((saved) => {
    settings = saved;
    pauseSite.checked = settings.adblock.pausedSites.includes(currentHost);
    announce(paused ? "Bloqueio pausado neste site." : "Bloqueio retomado neste site.");
  }).catch((error) => {
    pauseSite.checked = !paused;
    announce(error.message);
  });
}
document.querySelector("#scan-video").addEventListener("click", scan);
document.querySelector("#apply-video").addEventListener("click", () => apply());
resetLive.addEventListener("click", resetVideo);
applyLive.addEventListener("click", () => apply(selectedRate, true));
document.querySelector("#rate-down").addEventListener("click", () => { selectedRate = clampRate(selectedRate - settings.videoSpeed.step); rateValue.textContent = formatRate(selectedRate); });
document.querySelector("#rate-up").addEventListener("click", () => { selectedRate = clampRate(selectedRate + settings.videoSpeed.step); rateValue.textContent = formatRate(selectedRate); });
document.querySelectorAll("[data-rate]").forEach((button) => button.addEventListener("click", () => { selectedRate = Number(button.dataset.rate); rateValue.textContent = formatRate(selectedRate); apply(selectedRate); }));
adblockToggle.addEventListener("change", () => updateAdblock(adblockToggle.checked));
pauseSite.addEventListener("change", () => updatePause(pauseSite.checked));
document.querySelector("#open-options").addEventListener("click", () => chrome.runtime.openOptionsPage());
document.querySelector("#refresh").addEventListener("click", () => {
  syncSettings().then(() => {
    document.querySelector("#page-label").textContent = currentTab?.title || "Ferramentas da aba ativa";
    scan();
  }).catch((error) => announce(error.message));
});
syncSettings().then(() => {
  document.querySelector("#page-label").textContent = currentTab?.title || "Ferramentas da aba ativa";
}).catch((error) => announce(error.message));
