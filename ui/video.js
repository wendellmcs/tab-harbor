// Seção Vídeo: controla o vídeo principal da aba ativa por meio de content/video-controller.js.
import { button, empty, fail, formatRate, formatTime, h, icon, notify, swap, toggle } from "./dom.js";

const client = globalThis.TabHarborVideoClient;
const settingsApi = globalThis.TabHarborSettings;
const { hostOf } = globalThis.TabHarborUrl;
const POLL_MS = 500;
const OWN_MS = 800;
const KEPT_LIVE = "Parece uma transmissão ao vivo: velocidade mantida em 1x, como está nas configurações.";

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
  const body = h("div", { class: "list" });
  const element = h("section", { class: "section", "aria-label": "Vídeo" }, body);

  const site = () => hostOf(ctx.tab?.url);
  const video = () => ctx.settings.videoSpeed;
  const ruleOf = (host) => { const rule = video().perSite[host]; return rule?.enabled ? rule : null; };
  const saved = () => ruleOf(site());
  const here = () => `${ctx.tab?.id} ${ctx.tab?.url}`;

  // ---------- localizar ----------
  async function scan() {
    const mine = ++generation;
    clearTimeout(timer);
    if (place !== here()) livePending = null;
    place = here();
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
      ({ frameId, state } = found);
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
      state = next;
      paint();
      schedule();
    } catch { if (mine === generation) scan(); }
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
      state = next;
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
    if (!on) { settingsApi.removeStorageEntry("videoSpeed.perSite", host).then(() => notify(video().persistent ? "Este site passa a usar a velocidade padrão de todos os sites." : "Este site volta a usar a velocidade dele."), fail); return; }
    // As duas esperas juntas: se a gravação falhar, nada é prometido.
    Promise.all([remember(host, state.rate), client.requestSite(host)]).then(async ([, granted]) => {
      if (host === site()) allowed = granted;
      if (granted) notify(`${host} vai abrir em ${formatRate(video().perSite[host]?.rate ?? state.rate)}.`);
      else { await settingsApi.removeStorageEntry("videoSpeed.perSite", host); notify("Sem a permissão, a velocidade não pode ser lembrada.", { error: true }); }
    }).catch(fail).then(render);
  }
  function allowSite() {
    client.requestSite(site()).then((granted) => { if (granted) scan(); else notify("Permissão não concedida.", { error: true }); }, fail);
  }

  // ---------- tela ----------
  function ready() {
    const { min, max, step, presets } = video();
    const rateSlider = latest((value) => applyRate(value));
    const seekSlider = latest((value) => command("seekTo", value));
    const gainSlider = latest((value) => command("setGain", value));
    refs = {
      title: h("p", { class: "now" }),
      remember: toggle("Lembrar neste site", { id: "remember-site", onchange: (event) => setRemember(event.target.checked), hint: video().persistent ? "A velocidade automática já vale para todos os sites." : `${site()} abre sempre nesta velocidade.` }),
      time: h("input", { type: "range", class: "range", min: 0, step: "any", id: "video-time", "aria-label": "Posição do vídeo", oninput: (event) => used(event, seekSlider) }),
      now: h("span", {}), total: h("span", {}),
      play: button("Reproduzir", { name: "play", iconOnly: true, kind: "primary", class: "play", id: "video-play", onclick: () => command("togglePlay") }),
      rate: h("output", { class: "rate-value", id: "rate-value", "aria-live": "off" }),
      slider: h("input", { type: "range", class: "range", id: "rate-slider", min, max, step: 0.05, "aria-label": "Velocidade", oninput: (event) => used(event, rateSlider) }),
      presets: presets.map((rate) => h("button", { type: "button", class: "chip", "data-rate": rate, onclick: () => applyRate(rate) }, formatRate(rate))),
      live: h("div", { class: "notice", role: "status", hidden: true }),
      loopA: button("Marcar início", { id: "loop-a", onclick: () => command("markLoop", "a") }),
      loopB: button("Marcar fim", { id: "loop-b", onclick: () => command("markLoop", "b") }),
      loopClear: button("Limpar trecho", { name: "close", iconOnly: true, id: "loop-clear", onclick: () => command("markLoop", "clear") }),
      gain: h("input", { type: "range", class: "range", id: "video-gain", min: 1, max: 4, step: 0.1, "aria-label": "Volume extra", oninput: (event) => used(event, gainSlider) }),
      gainValue: h("output", {}), gainNote: h("small", {}),
      pip: button("Janela flutuante", { name: "pip", id: "video-pip", onclick: () => command("togglePip") }),
      reset: button("Voltar a 1x", { name: "undo", id: "rate-reset", onclick: () => changeRate("reset") }),
    };
    const entry = saved();
    const persistent = video().persistent;
    return [
      h("div", { class: "card" },
        refs.title,
        h("div", { class: "timeline" }, refs.now, refs.time, refs.total),
        h("div", { class: "transport" },
          button("Voltar 10 segundos", { name: "back", iconOnly: true, onclick: () => command("seek", -10) }),
          refs.play,
          button("Avançar 10 segundos", { name: "forward", iconOnly: true, onclick: () => command("seek", 10) }))),
      h("div", { class: "card" },
        h("div", { class: "rate" },
          button(`Diminuir ${formatRate(step)}`, { name: "minus", iconOnly: true, id: "rate-down", onclick: () => changeRate("step", -1) }),
          refs.rate,
          button(`Aumentar ${formatRate(step)}`, { name: "plus", iconOnly: true, id: "rate-up", onclick: () => changeRate("step", 1) })),
        refs.slider,
        h("div", { class: "chips is-even", role: "group", "aria-label": "Velocidades prontas" }, refs.presets),
        refs.live,
        refs.remember,
        entry && !allowed && !persistent && h("div", { class: "notice" }, h("span", {}, "Falta permitir o acesso a este site para aplicar sozinho."), button("Permitir", { name: "check", onclick: allowSite }))),
      h("div", { class: "card" },
        h("div", { class: "line" }, h("span", { class: "line-label" }, icon("loop"), "Repetir trecho"), refs.loopA, refs.loopB, refs.loopClear),
        h("label", { class: "line" }, h("span", { class: "line-label" }, icon("sound"), "Volume extra"), refs.gain, refs.gainValue),
        refs.gainNote,
        h("div", { class: "actions" }, refs.pip, refs.reset)),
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
    const total = finite || !state.live ? formatTime(state.duration) : "ao vivo";
    refs.time.setAttribute("aria-valuetext", finite || state.live ? `${formatTime(state.currentTime)} de ${finite ? total : "transmissão ao vivo"}` : "Carregando");
    refs.now.textContent = formatTime(state.currentTime);
    refs.total.textContent = total;
    const label = state.playing ? "Pausar" : "Reproduzir";
    if (refs.play.title !== label) { refs.play.title = label; refs.play.setAttribute("aria-label", label); refs.play.replaceChildren(icon(state.playing ? "pause" : "play")); }
    refs.rate.textContent = formatRate(state.rate);
    set(refs.slider, state.rate);
    refs.slider.setAttribute("aria-valuetext", formatRate(state.rate));
    for (const chip of refs.presets) chip.setAttribute("aria-pressed", String(Math.abs(Number(chip.dataset.rate) - state.rate) < 0.01));
    const { a, b } = state.loop;
    refs.loopA.lastChild.textContent = a == null ? "Marcar início" : `Início ${formatTime(a)}`;
    refs.loopB.lastChild.textContent = b == null ? "Marcar fim" : `Fim ${formatTime(b)}`;
    refs.loopClear.hidden = a == null && b == null;
    refs.gain.disabled = Boolean(state.gainBlocker);
    refs.gainNote.textContent = state.gainBlocker;
    refs.gainNote.hidden = !state.gainBlocker;
    set(refs.gain, state.gain);
    refs.gainValue.textContent = `${Math.round(state.gain * 100)}%`;
    refs.pip.lastChild.textContent = state.pip ? "Fechar janela flutuante" : "Janela flutuante";
    paintLive();
  }
  function paintLive() {
    const key = livePending ? `ask${livePending}` : state.paused ? "paused" : "";
    if (refs.live.dataset.key === key) return;
    refs.live.dataset.key = key;
    refs.live.hidden = !key;
    if (livePending) {
      const rate = livePending;
      refs.live.replaceChildren(h("span", {}, "Parece uma transmissão ao vivo: acelerar pode travar a imagem."), button(`Usar ${formatRate(rate)}`, { name: "check", id: "apply-live", onclick: () => applyRate(rate, true) }));
    } else if (state.paused) refs.live.replaceChildren(h("span", {}, "O site insiste em outra velocidade. Escolha uma acima para tentar de novo."));
  }

  const VIEWS = {
    idle: () => [],
    loading: () => [empty("video", "Procurando vídeos…")],
    off: () => [empty("video", "As ferramentas de vídeo estão desligadas", "Ligue para controlar velocidade, trecho e volume.", button("Ligar", { name: "check", kind: "primary", id: "enable-video", onclick: () => settingsApi.updateStorage({ videoSpeed: { enabled: true } }).catch(fail) }))],
    internal: () => [empty("video", "Esta página não aceita extensões", "Abra um site com vídeo para usar os controles.")],
    none: () => [empty("video", "Nenhum vídeo nesta página", "Se ele só aparece depois do play, comece a tocar e procure de novo. Se é um player de outro site dentro desta página, abra o vídeo no site dele.", button("Procurar de novo", { name: "search", id: "scan-video", onclick: scan }))],
    blocked: () => [empty("video", "O navegador não deixa controlar esta página", "Páginas do navegador e a loja de extensões são protegidas.", button("Tentar de novo", { name: "undo", onclick: scan }))],
    failed: () => [empty("video", "A página não respondeu", "Ela pode ainda estar carregando ou ter sido trocada.", button("Tentar de novo", { name: "undo", onclick: scan }))],
    denied: () => [empty("video", `Falta permitir o acesso a ${site()}`, "O painel só enxerga o vídeo dos sites que você autorizar. A permissão vale só para este site.", button("Permitir neste site", { name: "check", kind: "primary", id: "allow-site", onclick: allowSite }))],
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
  }

  chrome.permissions.onAdded.addListener(() => { if (visible) scan(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) clearTimeout(timer); else if (visible) schedule(); });
  return {
    element,
    scan,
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
        if (!video().enabled) throw new Error("As ferramentas de vídeo estão desligadas. Ligue na seção Vídeo.");
        if (!host) throw new Error("Esta página não aceita extensões. Abra um site com vídeo.");
        const found = await client.locate(id);
        if (!found.state.count) throw new Error("Nenhum vídeo nesta página.");
        const next = await client.run(id, found.frameId, name, ...args);
        if (next.error) throw new Error(next.error);
        // A pergunta fica guardada para a seção Vídeo, se a pessoa ainda estiver na mesma aba.
        if (next.outcome && mine === here()) { place = mine; livePending = next.outcome === "prompt" ? next.proposed : null; }
        if (next.outcome === "prompt") throw new Error("Parece uma transmissão ao vivo. Abra a seção Vídeo para confirmar a velocidade.");
        if (next.outcome === "reset") { notify(KEPT_LIVE); return; }
        if (next.outcome === "applied" && ruleOf(host)) await remember(host, next.rate);
        notify({ togglePip: next.pip ? "Janela flutuante aberta." : "Janela flutuante fechada." }[name] || `Velocidade ${formatRate(next.rate)}.`);
      } catch (error) {
        const reasons = { denied: "Abra a seção Vídeo para permitir o acesso a este site.", blocked: "O navegador não deixa controlar esta página." };
        fail(new Error(reasons[client.kindOf(error)] || error.message));
      }
    },
  };
}
