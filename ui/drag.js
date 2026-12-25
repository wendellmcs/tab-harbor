// Arrastar uma linha com o mouse ou a caneta. No toque, o gesto continua sendo rolar a lista.
import { h } from "./dom.js";

const EDGE = 40; // perto da borda, a lista rola sozinha
const STEP = 12;

// begin decide se dá para arrastar; over recebe a altura do ponteiro e devolve onde pôr a linha de destino
// ({ y, inside }) ou null; drop conclui. Escape, perder a janela ou cancelar o gesto não mudam nada.
// slop é quanto o ponteiro anda antes de virar arraste. end roda sempre que um arraste aceito por begin termina.
export function drag(event, { list, slop, begin, over, drop, end }) {
  const { pointerId, clientX, clientY } = event;
  const gesture = new AbortController();
  const mark = h("i", { class: "drop-line" });
  let y = clientY;
  let active = false;
  let timer = null;

  const on = (type, listener) => window.addEventListener(type, listener, { capture: true, signal: gesture.signal });
  // Soltar depois de arrastar ainda gera um clique, que abriria a aba.
  function swallowClick() {
    const armed = new AbortController();
    const until = (type, listener) => window.addEventListener(type, listener, { capture: true, signal: armed.signal });
    const mine = (up) => { if (up.pointerId === pointerId) setTimeout(() => armed.abort()); };
    let loose = false;
    // Clique sem ponteiro (detail 0) veio do teclado, e o de outro ponteiro é de outro gesto: nenhum dos dois é o que sobra deste.
    until("click", (click) => {
      if (!click.detail || (click.pointerId >= 0 && click.pointerId !== pointerId)) return;
      click.preventDefault();
      click.stopImmediatePropagation();
      armed.abort();
    });
    until("pointerup", mine);
    until("pointercancel", mine);
    // Perdida a janela, o botão pode ter sido solto fora dela sem aviso: o próximo aperto já é outro clique.
    // Com Escape o botão continua apertado, e outro ponteiro não desfaz a espera.
    until("blur", (blur) => { if (blur.target === window) loose = true; });
    until("pointerdown", (down) => { if (loose || down.pointerId === pointerId) armed.abort(); });
  }
  function aim() {
    const target = over(y);
    mark.hidden = !target;
    if (!target) return;
    mark.style.top = `${target.y - list.getBoundingClientRect().top + list.scrollTop}px`;
    mark.classList.toggle("is-inside", target.inside);
  }
  function scroll() {
    const { top, bottom } = list.getBoundingClientRect();
    const step = y < top + EDGE ? -STEP : y > bottom - EDGE ? STEP : 0;
    list.scrollTop += step;
  }
  function finish(accepted) {
    gesture.abort();
    if (!active) return;
    clearInterval(timer);
    mark.remove();
    document.body.classList.remove("is-dragging");
    try { if (accepted) drop(); } finally { end(); }
  }
  on("pointermove", (move) => {
    if (move.pointerId !== pointerId) return;
    y = move.clientY;
    if (!active) {
      if (Math.hypot(move.clientX - clientX, y - clientY) < slop) return;
      swallowClick();
      if (!begin()) { gesture.abort(); return; }
      active = true;
      document.body.classList.add("is-dragging");
      list.append(mark);
      timer = setInterval(scroll, 16);
    }
    aim();
  });
  on("pointerup", (up) => { if (up.pointerId === pointerId) finish(true); });
  on("pointercancel", (cancel) => { if (cancel.pointerId === pointerId) finish(false); });
  // Rolou, sozinha ou pela roda do mouse: embaixo do ponteiro agora há outra linha.
  on("scroll", () => { if (active) aim(); });
  on("blur", (blur) => { if (blur.target === window) finish(false); });
  on("keydown", (key) => {
    if (!active || key.key !== "Escape") return;
    key.preventDefault();
    key.stopImmediatePropagation();
    finish(false);
  });
}
