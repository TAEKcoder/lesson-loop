// The destination is immediately interactive. The departing surface gets a brief,
// inert visual exit without changing its place in the keyboard or accessibility tree.
export function createViewMotion(home, player, onExit) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let visible = home.hidden ? player : home;
  let arriving = null;
  let leaving = null;

  function finishExit(exit) {
    if (leaving !== exit) return;
    leaving = null;
    exit.animation.cancel();
    exit.node.removeAttribute('data-view-exit');
    for (const name of ['left', 'top', 'width', 'height']) exit.node.style.removeProperty('--view-' + name);
    if (exit.node !== visible) onExit?.(exit.node);
  }

  function cancel() {
    arriving?.cancel();
    arriving = null;
    if (leaving) finishExit(leaving);
  }

  function show(homeOpen) {
    const next = homeOpen ? home : player;
    if (next === visible) return;
    const previous = visible;
    const animate = !reduced.matches && !document.hidden && typeof next.animate === 'function';
    const moveFocus = next === player && previous.contains(document.activeElement) &&
      document.activeElement.matches(':focus-visible');
    const from = animate && previous.getBoundingClientRect();
    const fromOpacity = animate && getComputedStyle(previous).opacity;
    // A rapid reversal starts at the last visible frame of the earlier exit.
    const returning = animate && leaving?.node === next;
    const resumeRect = returning && next.getBoundingClientRect();
    const resumeOpacity = returning && getComputedStyle(next).opacity;

    visible = next;
    cancel();
    previous.inert = true;
    previous.hidden = true;
    next.hidden = false;
    next.inert = false;

    // A long schedule can leave the viewport halfway down the new deck. Keep
    // ordinary navigation in place, but bring an offscreen destination header into view.
    const top = next.getBoundingClientRect().top;
    if (top < -8 || top > window.innerHeight - 40) {
      next.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
    }
    if (moveFocus) {
      player.tabIndex = -1;
      player.focus({ preventScroll: true });
    }
    if (!animate || !from.width || !from.height) {
      onExit?.(previous);
      return;
    }

    // Lock the old layout in place while the new surface alone sizes the page.
    for (const name of ['left', 'top', 'width', 'height']) previous.style.setProperty('--view-' + name, from[name] + 'px');
    previous.setAttribute('data-view-exit', '');
    const direction = homeOpen ? -1 : 1;
    const departure = previous.animate([
      { opacity: fromOpacity, transform: 'none' },
      { opacity: 0, transform: 'translateY(' + (-8 * direction) + 'px)' },
    ], { duration: 145, easing: 'ease-in', fill: 'both' });
    const exit = leaving = { node: previous, animation: departure };
    departure.onfinish = () => finishExit(exit);

    const to = next.getBoundingClientRect();
    const x = returning ? resumeRect.left - to.left : 0;
    const y = returning ? resumeRect.top - to.top : direction * 13;
    const arrival = arriving = next.animate([
      { opacity: returning ? resumeOpacity : 0, transform: 'translate(' + x + 'px,' + y + 'px)' },
      { opacity: 1, transform: 'none' },
    ], { duration: 260, easing: 'cubic-bezier(.24,.7,.23,1)' });
    arrival.onfinish = () => { if (arriving === arrival) arriving = null; };
  }

  reduced.addEventListener('change', () => { if (reduced.matches) cancel(); });
  return { show, cancel };
}
