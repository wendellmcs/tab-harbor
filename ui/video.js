// Seção Vídeo: controla o vídeo principal da aba ativa por meio de content/video-controller.js.
import { button, empty, fail, formatRate, formatTime, h, icon, keyHint, notify, own, problem, spokenKeys, swap, t, toggle } from "./dom.js";

const client = globalThis.TabHarborVideoClient;
const settingsApi = globalThis.TabHarborSettings;
const { hostOf } = globalThis.TabHarborUrl;
const POLL_MS = 500;
const OWN_MS = 800;
const FRAME_MS = 5000;
const KEPT_LIVE = t("liveKeptBySettings");

export function createVideo(ctx) {
  let status = "idle";
  let state = null;
  let frameId = 0;
  let tabId = null;
  let place = ""; // aba e endereço que esta tela mostra
  let generation = 0;
  let visible = false;
  let timer = null;
  let refs = null;
  let livePending = null;
  let allowed = false;
  let drawn = "";
  let framedAt = -Infinity;
  let framed = false; // a miniatura mostra o vídeo desta página
  let moved = false; // a posição mudou por aqui: a miniatura ficou velha mesmo com o vídeo parado
  const body = h("div", { class: "list" });
  const element = h("section", { class: "section", "aria-label": t("video") }, body);

  const site = () => hostOf(ctx.tab?.url);
  const video = () => ctx.settings.videoSpeed;
  const ruleOf = (host) => { const rule = video().perSite[host]; return rule?.enabled ? rule : null; };
  const saved = () => ruleOf(site());
  const here = () => `${ctx.tab?.id} ${ctx.tab?.url}`;

  // ---------- localizar ----------
  async function scan() {
    const mine = ++generation;
    clearTimeout(timer);
    arrive();
    if (!video().enabled) return show("off");
    if (!site()) return show("internal");
    if (status !== "ready" || tabId !== ctx.tab.id) show("loading");
    tabId = ctx.tab.id;
    try {
      const granted = await client.hasSite(site());
      if (mine !== generation) return undefined;
      allowed = granted;
      const found = await client.locate(tabId);
      if (mine !== generation) return undefined;
      frameId = found.frameId;
      accept(found.state);
      show(state.count ? "ready" : "none");
    } catch (error) {
      if (mine === generation) show(client.kindOf(error));
    }
    return undefined;
  }
  function show(next) {
    status = next;
    render();
    schedule();
  }
  function schedule() {
    clearTimeout(timer);
    if (visible && !document.hidden && status === "ready") timer = setTimeout(poll, POLL_MS);
  }
  async function poll() {
    const mine = generation;
    try {
      const next = await client.run(tabId, frameId, "state");
      if (mine !== generation) return;
      if (!next.count) { scan(); return; }
      accept(next);
      paint();
      schedule();
      if (moved || ((state.playing || !framed) && performance.now() - framedAt > FRAME_MS)) picture();
    } catch { if (mine === generation) scan(); }
  }
  // Outra mídia no mesmo endereço, vista pela consulta, por um comando ou ao reabrir a seção: a miniatura era da de antes.
  function accept(next) {
    if (next.duration !== state?.duration) framed = false;
    state = next;
  }
  // Miniatura do vídeo. É só um enfeite útil: sem ela, fica o desenho.
  async function picture() {
    const mine = generation;
    const shown = refs;
    framedAt = performance.now();
    moved = false;
    framed = false;
    const source = await client.run(tabId, frameId, "frame").catch(() => "");
    if (mine !== generation || !shown || shown !== refs || !source) return;
    shown.thumb.replaceChildren(h("img", { src: source, alt: "" }));
    framed = true;
  }
  // Outra aba ou outro endereço: a pergunta e a miniatura eram do vídeo de antes.
  function arrive() {
    if (place === here()) return;
    place = here();
    livePending = null;
    forgetPicture();
  }
  function forgetPicture() {
    framedAt = -Infinity;
    moved = false;
    framed = false;
    refs?.thumb.replaceChildren(icon("video"));
  }

  // ---------- comandos ----------
  async function command(name, ...args) {
    const mine = place;
    try {
      const next = await client.run(tabId, frameId, name, ...args);
      // A pessoa pode ter trocado de aba enquanto o vídeo respondia: a resposta não é desta tela.
      if (mine !== place) return next;
      if (next.error) notify(next.error, { error: true });
      if (next.outcome === "reset") notify(KEPT_LIVE);
      if (next.outcome) livePending = next.outcome === "prompt" ? next.proposed : null;
      accept(next);
      if (name.startsWith("seek")) moved = true;
      paint();
      return next;
    } catch (error) {
      if (mine === place) { fail(error); scan(); }
      return null;
    }
  }
  // Mudar a velocidade em um site lembrado muda também o que fica lembrado. O site é o do momento do clique.
  async function changeRate(name, ...args) {
    const host = site();
    const next = await command(name, ...args);
    if (next?.outcome === "applied" && ruleOf(host)) await remember(host, next.rate).catch(fail);
  }
  // Durante o arraste chegam muitos valores: só o último pendente segue adiante.
  function latest(action) {
    let busy = false;
    let queued = null;
    return async function next(value) {
      if (busy) { queued = { value }; return; }
      busy = true;
      await action(value);
      busy = false;
      if (queued) { const { value: pending } = queued; queued = null; next(pending); }
    };
  }
  function used({ target }, action) {
    target.dataset.usedAt = performance.now();
    action(Number(target.value));
  }
  const applyRate = (rate, allowLive = false) => changeRate("setRate", rate, { allowLive });
  const remember = (host, rate) => settingsApi.updateStorage({ videoSpeed: { perSite: { [host]: { rate, enabled: true } } } });

  // O pedido de permissão precisa sair no próprio clique. A preferência é gravada junto porque o
  // popup pode fechar quando o navegador mostra a pergunta; o service worker termina o trabalho.
  function setRemember(on) {
    const host = site();
    if (!on) { settingsApi.removeStorageEntry("videoSpeed.perSite", host).then(() => notify(t(video().persistent ? "siteUsesDefault" : "siteUsesOwn")), fail); return; }
    // As duas esperas juntas: se a gravação falhar, nada é prometido.
    Promise.all([remember(host, state.rate), client.requestSite(host)]).then(async ([, granted]) => {
      if (host === site()) allowed = granted;
      if (granted) notify(t("willOpenAt", host, formatRate(video().perSite[host]?.rate ?? state.rate)));
      else { await settingsApi.removeStorageEntry("videoSpeed.perSite", host); notify(t("rememberDenied"), { error: true }); }
    }).catch(fail).then(render);
  }
  function allowSite() {
    client.requestSite(site()).then((granted) => { if (granted) scan(); else notify(t("permissionDenied"), { error: true }); }, fail);
  }

  // ---------- tela ----------
  const seek = (seconds) => command("seek", seconds);
  const play = () => command("togglePlay");
  const pip = () => command("togglePip");
  const reset = () => changeRate("reset");
  // Uma tecla só para o trecho: marca o início, depois o fim, depois limpa.
  const nextLoop = () => command("markLoop", state.loop.a == null ? "a" : state.loop.b == null ? "b" : "clear");
  const loopLabel = () => t(state.loop.a == null ? "markStart" : state.loop.b == null ? "markEnd" : "clearLoop");
  const withKey = (keys) => ({ "aria-keyshortcuts": spokenKeys(keys) });

  function ready() {
    const { min, max, step, presets } = video();
    const rateSlider = latest((value) => applyRate(value));
    const seekSlider = latest((value) => command("seekTo", value));
    const gainSlider = latest((value) => command("setGain", value));
    const pipLabel = h("span", {}, t("pip"));
    refs = {
      thumb: h("div", { class: "thumb" }, icon("video")),
      title: h("p", { class: "now" }),
      clock: h("p", { class: "timeline" }),
      remember: toggle(t("rememberSite"), { id: "remember-site", onchange: (event) => setRemember(event.target.checked), hint: video().persistent ? t("rememberAll") : t("rememberHint", site()) }),
      time: h("input", { type: "range", class: "range", min: 0, step: "any", id: "video-time", "aria-label": t("videoPosition"), oninput: (event) => used(event, seekSlider) }),
      mark: h("i", { class: "track-mark", hidden: true }),
      play: button(t("play"), { name: "play", kind: "primary", id: "video-play", onclick: play }),
      rate: h("output", { class: "rate-value", id: "rate-value", "aria-live": "off" }),
      slider: h("input", { type: "range", class: "range", id: "rate-slider", min, max, step: 0.05, "aria-label": t("speed"), oninput: (event) => used(event, rateSlider) }),
      presets: presets.map((rate) => h("button", { type: "button", class: "segment", "data-rate": rate, onclick: () => applyRate(rate) }, formatRate(rate))),
      live: h("div", { class: "notice", role: "status", hidden: true }),
      loopA: button(t("loopStart"), { id: "loop-a", onclick: () => command("markLoop", "a") }),
      loopB: button(t("loopEnd"), { id: "loop-b", onclick: () => command("markLoop", "b") }),
      loopClear: button(t("clearLoop"), { name: "close", iconOnly: true, id: "loop-clear", onclick: () => command("markLoop", "clear") }),
      gain: h("input", { type: "range", class: "range", id: "video-gain", min: 1, max: 4, step: 0.1, "aria-label": t("volumeBoost"), oninput: (event) => used(event, gainSlider) }),
      gainValue: h("output", {}), gainNote: h("small", {}),
      pipLabel,
      pip: h("button", { type: "button", class: "line-button", id: "video-pip", ...withKey("p"), onclick: pip }, icon("pip"), pipLabel, keyHint("p")),
    };
    const entry = saved();
    const persistent = video().persistent;
    forgetPicture();
    // A seta da tecla já diz para que lado o vídeo vai: faz o papel do ícone.
    const jump = (seconds, keys, label) => h("button", { type: "button", class: "btn btn-ghost", title: label, "aria-label": label, ...withKey(keys), onclick: () => seek(seconds) },
      seconds < 0 && keyHint(keys), h("span", {}, t("tenSeconds")), seconds > 0 && keyHint(keys));
    return [h("div", { class: "tool" },
      h("div", { class: "media" }, refs.thumb, h("div", {}, refs.title, refs.clock)),
      h("div", { class: "track" }, refs.time, refs.mark),
      h("div", { class: "transport" }, jump(-10, "arrowleft", t("back10")), refs.play, jump(10, "arrowright", t("forward10"))),
      h("div", { class: "rate" },
        h("h3", {}, t("speed")), h("span", { class: "rate-gap" }),
        button(t("backTo1x"), { name: "undo", iconOnly: true, id: "rate-reset", ...withKey("0"), onclick: reset }), keyHint("0"),
        button(t("decreaseBy", formatRate(step)), { name: "minus", iconOnly: true, id: "rate-down", ...withKey("arrowdown"), onclick: () => changeRate("step", -1) }), keyHint("arrowdown"),
        refs.rate, keyHint("arrowup"),
        button(t("increaseBy", formatRate(step)), { name: "plus", iconOnly: true, id: "rate-up", ...withKey("arrowup"), onclick: () => changeRate("step", 1) })),
      h("div", { class: "segments", role: "group", "aria-label": t("readySpeeds") }, refs.presets),
      refs.slider,
      refs.live,
      entry && !allowed && !persistent && h("div", { class: "notice" }, h("span", {}, t("needsAccess")), button(t("allow"), { name: "check", onclick: allowSite })),
      h("div", { class: "options" },
        refs.remember,
        h("div", { class: "line" }, h("span", { class: "line-label" }, icon("loop"), t("repeatSection")), refs.loopA, refs.loopB, refs.loopClear, keyHint("r")),
        refs.pip,
        h("label", { class: "line" }, h("span", { class: "line-label" }, icon("sound"), t("volumeBoost")), refs.gain, refs.gainValue),
        refs.gainNote))];
  }
  function actions() {
    if (!refs || !state?.count) return [];
    const { step } = video();
    return [
      { label: t(state.playing ? "pause" : "play"), name: state.playing ? "pause" : "play", keys: "enter", run: play },
      { label: t("back10"), name: "back", keys: "arrowleft", run: () => seek(-10) },
      { label: t("forward10"), name: "forward", keys: "arrowright", run: () => seek(10) },
      { separator: true },
      { label: t("increaseBy", formatRate(step)), name: "plus", keys: "arrowup", run: () => changeRate("step", 1) },
      { label: t("decreaseBy", formatRate(step)), name: "minus", keys: "arrowdown", run: () => changeRate("step", -1) },
      { label: t("backTo1x"), name: "undo", keys: "0", run: reset },
      { separator: true },
      { label: loopLabel(), name: "loop", keys: "r", run: nextLoop },
      { label: t(state.pip ? "pipClose" : "pip"), name: "pip", keys: "p", run: pip },
    ];
  }

  function paint() {
    if (!refs || !state?.count) return;
    const finite = state.duration != null;
    refs.title.textContent = ctx.tab.title || site();
    refs.remember.querySelector("input").checked = Boolean(saved());
    // O controle em uso manda: a leitura da página não pode puxar o cursor de volta.
    const set = (input, value) => { if (!input.matches(":active") && !(performance.now() - input.dataset.usedAt < OWN_MS)) input.value = value; };
    refs.time.disabled = !finite;
    refs.time.max = finite ? state.duration : 1;
    set(refs.time, finite ? state.currentTime : 1);
    // Sem duração ainda não quer dizer ao vivo: o vídeo pode estar carregando.
    const total = finite || !state.live ? formatTime(state.duration) : t("liveNow");
    refs.time.setAttribute("aria-valuetext", finite || state.live ? t("timeOf", formatTime(state.currentTime), finite ? total : t("liveStream")) : t("loading"));
    const now = formatTime(state.currentTime);
    refs.clock.textContent = finite || !state.live ? t("timeOf", now, total) : `${now} · ${total}`;
    const label = t(state.playing ? "pause" : "play");
    if (refs.play.lastChild.textContent !== label) { refs.play.replaceChildren(icon(state.playing ? "pause" : "play"), h("span", {}, label)); ctx.primaryChanged(); }
    if (framedAt === -Infinity) picture();
    refs.rate.textContent = formatRate(state.rate);
    set(refs.slider, state.rate);
    refs.slider.setAttribute("aria-valuetext", formatRate(state.rate));
    for (const chip of refs.presets) chip.setAttribute("aria-pressed", String(Math.abs(Number(chip.dataset.rate) - state.rate) < 0.01));
    const { a, b } = state.loop;
    // Marcado, o botão mostra só o tempo, e a linha inteira cabe em uma só. Quem ouve recebe o nome completo.
    const mark = (control, at, text, name) => { control.lastChild.textContent = at == null ? text : formatTime(at); control.setAttribute("aria-label", name); control.title = name; };
    mark(refs.loopA, a, t("loopStart"), a == null ? t("markStart") : t("startAt", formatTime(a)));
    mark(refs.loopB, b, t("loopEnd"), b == null ? t("markEnd") : t("endAt", formatTime(b)));
    refs.loopClear.hidden = a == null && b == null;
    // O trecho aparece na linha do tempo. Com uma ponta só, é um ponto.
    refs.mark.hidden = !finite || refs.loopClear.hidden;
    if (!refs.mark.hidden) {
      const part = (time) => Math.min(1, time / state.duration);
      refs.mark.style.setProperty("--from", part(a ?? b));
      refs.mark.style.setProperty("--to", part(b ?? a));
    }
    refs.gain.disabled = Boolean(state.gainBlocker);
    refs.gainNote.textContent = state.gainBlocker;
    refs.gainNote.hidden = !state.gainBlocker;
    set(refs.gain, state.gain);
    refs.gainValue.textContent = `${Math.round(state.gain * 100)}%`;
    refs.pipLabel.textContent = t(state.pip ? "pipClose" : "pip");
    paintLive();
  }
  function paintLive() {
    const key = livePending ? `ask${livePending}` : state.paused ? "paused" : "";
    if (refs.live.dataset.key === key) return;
    refs.live.dataset.key = key;
    refs.live.hidden = !key;
    if (livePending) {
      const rate = livePending;
      refs.live.replaceChildren(h("span", {}, t("liveWarning")), button(t("useRate", formatRate(rate)), { name: "check", id: "apply-live", onclick: () => applyRate(rate, true) }));
    } else if (state.paused) refs.live.replaceChildren(h("span", {}, t("siteInsistsHere")));
  }

  const VIEWS = {
    idle: () => [],
    loading: () => [empty("video", t("videoSearching"))],
    off: () => [empty("video", t("videoOffTitle"), t("videoOffHint"), button(t("turnOn"), { name: "check", kind: "primary", id: "enable-video", onclick: () => settingsApi.updateStorage({ videoSpeed: { enabled: true } }).catch(fail) }))],
    internal: () => [empty("video", t("videoInternalTitle"), t("videoInternalHint"))],
    none: () => [empty("video", t("videoNoneTitle"), t("videoNoneHint"), button(t("lookAgain"), { name: "search", id: "scan-video", onclick: scan }))],
    blocked: () => [empty("video", t("videoBlockedTitle"), t("videoBlockedHint"), button(t("tryAgain"), { name: "undo", onclick: scan }))],
    failed: () => [empty("video", t("videoFailedTitle"), t("videoFailedHint"), button(t("tryAgain"), { name: "undo", onclick: scan }))],
    denied: () => [empty("video", t("videoDeniedTitle", site()), t("videoDeniedHint"), button(t("allowHere"), { name: "check", kind: "primary", id: "allow-site", onclick: allowSite }))],
    ready,
  };
  function render() {
    // A velocidade gravada muda a cada ajuste: refazer os controles soltaria o cursor no meio do arraste.
    const { min, max, step, presets, persistent } = video();
    const next = JSON.stringify([status, tabId, site(), min, max, step, presets, persistent, Boolean(saved()), allowed]);
    if (next === drawn && (refs || status !== "ready")) { paint(); return; }
    drawn = next;
    refs = null;
    swap(body, VIEWS[status]());
    paint();
    ctx.primaryChanged();
  }

  chrome.permissions.onAdded.addListener(() => { if (visible) scan(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) clearTimeout(timer); else if (visible) schedule(); });
  return {
    element, actions,
    primary: () => (refs && state?.count ? { verb: t(state.playing ? "pause" : "play"), run: play } : null),
    show() { visible = true; scan(); },
    hide() { visible = false; clearTimeout(timer); },
    render: () => { if (status === "off" !== !video().enabled) scan(); else render(); },
    tabChanged: () => { if (visible) scan(); },
    // Usado pela busca: age no vídeo da aba sem abrir a seção.
    async quick(name, ...args) {
      const host = site();
      const { id } = ctx.tab || {};
      const mine = here();
      try {
        if (!video().enabled) throw problem("videoOff");
        if (!host) throw problem("videoInternal");
        const found = await client.locate(id);
        if (!found.state.count) throw problem("videoNone");
        const next = await client.run(id, found.frameId, name, ...args);
        if (next.error) throw own(next.error);
        // A pergunta fica guardada para a seção Vídeo, se a pessoa ainda estiver na mesma aba.
        if (next.outcome && mine === here()) { arrive(); livePending = next.outcome === "prompt" ? next.proposed : null; }
        if (next.outcome === "prompt") throw problem("liveConfirm");
        if (next.outcome === "reset") { notify(KEPT_LIVE); return; }
        if (next.outcome === "applied" && ruleOf(host)) await remember(host, next.rate);
        notify(name === "togglePip" ? t(next.pip ? "pipOpened" : "pipClosed") : t("speedNow", formatRate(next.rate)));
      } catch (error) {
        const reason = { denied: "videoDenied", blocked: "videoBlocked" }[client.kindOf(error)];
        fail(reason ? problem(reason) : error);
      }
    },
  };
}
