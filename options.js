const form = document.querySelector("#settings-form");
const status = document.querySelector("#status");
const schemaLabel = document.querySelector("#schema-label");
const fields = {
  badgeMode: document.querySelector("#badge-mode"),
  videoEnabled: document.querySelector("#video-enabled"),
  persistentVideo: document.querySelector("#persistent-video"),
  livePolicy: document.querySelector("#live-policy"),
  defaultRate: document.querySelector("#default-rate"),
  step: document.querySelector("#step"),
  minRate: document.querySelector("#min-rate"),
  maxRate: document.querySelector("#max-rate"),
  showOverlay: document.querySelector("#show-overlay"),
  rememberPerSite: document.querySelector("#remember-per-site"),
  fightback: document.querySelector("#fightback"),
  adblockEnabled: document.querySelector("#adblock-enabled"),
  customBlock: document.querySelector("#custom-block"),
  customAllow: document.querySelector("#custom-allow"),
  pausedSites: document.querySelector("#paused-sites"),
};
let currentSettings = null;

function showStatus(message, isError = false) { status.textContent = message; status.classList.toggle("error", isError); }
function listFromText(value) { return String(value || "").split(/\r?\n|,/).map((item) => item.trim()).filter(Boolean); }
function textFromList(value) { return (Array.isArray(value) ? value : []).join("\n"); }
function fill(settings) {
  currentSettings = settings;
  schemaLabel.textContent = `Configuração v${settings.schemaVersion}`;
  fields.badgeMode.value = settings.general.badgeMode;
  fields.videoEnabled.checked = settings.videoSpeed.enabled;
  fields.persistentVideo.checked = settings.videoSpeed.persistent;
  fields.livePolicy.value = settings.videoSpeed.livePolicy;
  fields.defaultRate.value = settings.videoSpeed.defaultRate;
  fields.step.value = settings.videoSpeed.step;
  fields.minRate.value = settings.videoSpeed.min;
  fields.maxRate.value = settings.videoSpeed.max;
  fields.showOverlay.checked = settings.videoSpeed.showOverlay;
  fields.rememberPerSite.checked = settings.videoSpeed.rememberPerSite;
  fields.fightback.checked = settings.videoSpeed.fightback;
  fields.adblockEnabled.checked = settings.adblock.enabled;
  fields.customBlock.value = textFromList(settings.adblock.customBlock);
  fields.customAllow.value = textFromList(settings.adblock.customAllow);
  fields.pausedSites.value = textFromList(settings.adblock.pausedSites);
}
function readForm() {
  const base = currentSettings || TabHarborSettings.getDefaults();
  return TabHarborSettings.migrate({
    ...base,
    general: { badgeMode: fields.badgeMode.value },
    videoSpeed: {
      ...base.videoSpeed,
      enabled: fields.videoEnabled.checked,
      persistent: fields.persistentVideo.checked,
      livePolicy: fields.livePolicy.value,
      defaultRate: fields.defaultRate.value,
      step: fields.step.value,
      min: fields.minRate.value,
      max: fields.maxRate.value,
      showOverlay: fields.showOverlay.checked,
      rememberPerSite: fields.rememberPerSite.checked,
      fightback: fields.fightback.checked,
    },
    adblock: {
      ...base.adblock,
      enabled: fields.adblockEnabled.checked,
      customBlock: listFromText(fields.customBlock.value),
      customAllow: listFromText(fields.customAllow.value),
      pausedSites: listFromText(fields.pausedSites.value),
    },
  });
}
async function ensurePersistentPermission(enabled) {
  if (!enabled) return true;
  if (await TabHarborApi.permissionsContains(TabHarborApi.HOST_ORIGINS)) return true;
  return TabHarborApi.permissionsRequest(TabHarborApi.HOST_ORIGINS);
}
function load() { TabHarborSettings.getStorage().then(fill).catch((error) => showStatus(`Não foi possível carregar: ${error.message}`, true)); }
async function handleSubmit(event) {
  event.preventDefault();
  const settings = readForm();
  try {
    const permitted = await ensurePersistentPermission(settings.videoSpeed.persistent);
    if (!permitted) {
      fields.persistentVideo.checked = false;
      throw new Error("O acesso às páginas não foi concedido; o modo persistente permaneceu desligado.");
    }
    const saved = await TabHarborSettings.setStorage(settings);
    fill(saved);
    showStatus("Configurações salvas.");
  } catch (error) {
    showStatus(`Não foi possível salvar: ${error.message}`, true);
  }
}
function handleReset() {
  if (!window.confirm("Restaurar todas as configurações padrão?")) return;
  const settings = TabHarborSettings.getDefaults();
  TabHarborSettings.setStorage(settings).then((saved) => { fill(saved); showStatus("Padrões restaurados."); }).catch((error) => showStatus(`Não foi possível restaurar: ${error.message}`, true));
}
function handleExport() {
  const settings = currentSettings || TabHarborSettings.getDefaults();
  const blob = new Blob([JSON.stringify(settings, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "tab-harbor-settings.json";
  link.click();
  URL.revokeObjectURL(url);
  showStatus("Configurações exportadas.");
}
async function handleImport(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const imported = TabHarborSettings.migrate(JSON.parse(await file.text()));
    const permitted = await ensurePersistentPermission(imported.videoSpeed.persistent);
    if (!permitted) throw new Error("O acesso às páginas não foi concedido; o modo persistente não foi importado.");
    await TabHarborSettings.setStorage(imported);
    fill(imported);
    showStatus("Configurações importadas.");
  } catch (error) {
    showStatus(`Arquivo inválido: ${error.message}`, true);
  } finally {
    event.target.value = "";
  }
}
form.addEventListener("submit", handleSubmit);
document.querySelector("#reset-settings").addEventListener("click", handleReset);
document.querySelector("#export-settings").addEventListener("click", handleExport);
document.querySelector("#import-settings").addEventListener("change", handleImport);
load();
