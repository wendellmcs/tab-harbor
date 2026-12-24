(function (root) {
  // Sinais em códigos estáveis (inglês); a exibição em PT fica na camada de UI.
  const DAY_SECONDS = 86400;

  function analyzeVideo(snapshot = {}, meta = {}) {
    const signals = [];
    const duration = Number(snapshot.duration);
    const seekableStart = Number(snapshot.seekableStart);
    const seekableEnd = Number(snapshot.seekableEnd);
    const previous = snapshot.previous;
    const readyState = Number(snapshot.readyState);
    const metadataLoaded = snapshot.readyState == null || !Number.isFinite(readyState) || readyState >= 1;

    // Duração sem fim é a evidência mais forte de transmissão.
    if (duration === Infinity && metadataLoaded) {
      signals.push("endless-duration");
      return { verdict: "live", confidence: 0.98, signals };
    }
    if (Number.isNaN(duration)) {
      signals.push(metadataLoaded ? "duration-unavailable" : "metadata-not-loaded");
      return { verdict: "unknown", confidence: 0.08, signals };
    }
    // 24 horas ou mais (inclusive) já é demais para um VOD comum.
    if (Number.isFinite(duration) && duration >= DAY_SECONDS) {
      signals.push("duration-day-plus");
      return { verdict: "likely-live", confidence: 0.82, signals };
    }
    // Janela seekable deslizando: VOD não desliza, então é evidência física forte.
    if (Number.isFinite(seekableStart) && Number.isFinite(seekableEnd) && seekableEnd > seekableStart) {
      const windowSize = seekableEnd - seekableStart;
      if (previous && Number.isFinite(previous.seekableStart) && seekableStart > previous.seekableStart + 0.5 && windowSize < 120) {
        signals.push("sliding-window");
        return { verdict: "live", confidence: 0.9, signals };
      }
    }
    // Duração finita e estável é VOD — vem antes das heurísticas fracas de janela/texto.
    if (Number.isFinite(duration) && duration > 0 && (!Number.isFinite(seekableEnd) || seekableEnd >= duration - 1)) {
      signals.push("finite-stable-duration");
      return { verdict: "not-live", confidence: 0.8, signals };
    }
    // Borda do vídeo crescendo (transmissão com duração finita que ainda avança).
    if (previous && Number.isFinite(previous.duration) && Number.isFinite(duration) && duration > previous.duration + 1 && Number.isFinite(snapshot.currentTime) && Number.isFinite(previous.currentTime) && snapshot.currentTime >= previous.currentTime) {
      signals.push("growing-edge");
      return { verdict: "likely-live", confidence: 0.75, signals };
    }

    const text = `${meta.url || ""} ${meta.title || ""}`.toLocaleLowerCase();
    // "live" isolado casa com títulos como "Saturday Night Live"; só termos compostos contam.
    const textSuggestsLive = /\b(ao[-\s]?vivo|livestream|live[-\s]?stream)\b/.test(text);
    if (textSuggestsLive) signals.push("page-text-suggests-live");

    // Duração finita normal, sem evidência de janela: VOD (mesmo com texto "live" na página).
    if (Number.isFinite(duration) && duration > 0) {
      signals.push("finite-duration");
      return { verdict: "not-live", confidence: textSuggestsLive ? 0.55 : 0.7, signals };
    }
    // Texto sozinho nunca decide live: fica em unknown com confiança baixa.
    return { verdict: "unknown", confidence: textSuggestsLive ? 0.3 : 0.25, signals };
  }

  root.TabHarborLiveDetect = { analyzeVideo, DAY_SECONDS };
})(globalThis);
