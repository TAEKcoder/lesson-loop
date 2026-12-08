// The transport stays live while its controls travel between the two deck layouts.
const duration = 270;
const easing = 'cubic-bezier(.22,.72,.2,1)';
const groups = [
  { selector: '#record-art' },
  { selector: '.song-heading', align: 0, refresh: true },
  { selector: '.song-actions', align: 1 },
  { selector: '.player-divider', stretch: true },
  { selector: '#active-week-tag', align: 0, refresh: true },
  { selector: '#playback-state', align: 1 },
  { selector: '#waveform-wrap', stretch: true },
  { selector: '.clock-caption-slot' },
  { selector: '.playback-clock', anchor: '#current-time' },
  { selector: '.week-range-tools', refresh: true },
  { selector: '.speed-control', anchor: '.segmented' },
  { selector: '.transport-main', anchor: '#play' },
  { selector: '#pause-playback' },
  { selector: '#open-sound-mixer', align: 1 },
  { selector: '.transport-tools' },
  { selector: '#sound-mixer', align: 1 },
  { selector: '.player-footer', align: 0 },
];

export function createPlayerModeMotion(card) {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const fields = groups.map(group => {
    const node = card.querySelector(group.selector);
    return { ...group, node, anchorNode: group.anchor ? node.querySelector(group.anchor) : node };
  });
  const deck = card.querySelector('#player-deck');
  const main = card.querySelector('.player-main');
  const panels = ['.player-weeksrail', '#warmup-queue-controls', '#empty-upload-panel'].map(selector => card.querySelector(selector));
  const [rail, , empty] = panels;
  const songLabels = card.querySelectorAll('#track-title, #track-artist');
  const songDetails = card.querySelectorAll('#waveform, #week-grid, #range-summary, #warmup-next-label');
  const running = new Set();
  const departures = new Map();

  function clearDeparture(node) {
    if (!departures.has(node)) return;
    node.inert = departures.get(node);
    departures.delete(node);
    node.removeAttribute('data-mode-exit');
    for (const prop of ['x', 'y', 'w', 'h']) node.style.removeProperty('--mode-' + prop);
  }

  function cancel() {
    for (const animation of running) animation.cancel();
    running.clear();
    for (const node of departures.keys()) clearDeparture(node);
    card.removeAttribute('data-mode-moving');
  }

  function animate(node, frames, ms = duration, cleanup) {
    const animation = node.animate(frames, { duration: ms, easing, fill: cleanup ? 'both' : 'none' });
    running.add(animation);
    animation.onfinish = () => {
      if (!running.delete(animation)) return;
      if (cleanup) {
        cleanup();
        animation.cancel();
      }
      if (!running.size) card.removeAttribute('data-mode-moving');
    };
  }

  // Read each layout as a batch, including an interrupted animation's visible positions.
  function capture() {
    const rect = card.getBoundingClientRect();
    const mainRect = main.getBoundingClientRect();
    const panelRects = panels.map(node => node.getBoundingClientRect());
    const deckStyle = getComputedStyle(deck);
    return {
      rect, mainRect, deckRect: deck.getBoundingClientRect(), borderLeft: card.clientLeft, borderTop: card.clientTop,
      deckOpacity: deckStyle.opacity, deckFilter: deckStyle.filter,
      railAtSide: panelRects[0].width > 0 && panelRects[0].right <= mainRect.left + 1,
      fields: fields.map(({ anchorNode }) => anchorNode.getBoundingClientRect()),
      panels: panelRects.map((box, i) => ({ box, opacity: Number(getComputedStyle(panels[i]).opacity) })),
    };
  }

  function moveShared(before, after, trackChange) {
    fields.forEach(({ node, align = .5, stretch, refresh }, index) => {
      const from = before.fields[index], to = after.fields[index];
      if (!from.width || !to.width || !from.height || !to.height) return;
      const x = from.left - to.left + (stretch ? 0 : align * (from.width - to.width));
      const y = from.top - to.top + (from.height - to.height) / 2;
      const scale = stretch ? from.width / to.width : 1;
      const revealGroup = refresh && !trackChange;
      if (Math.abs(x) + Math.abs(y) < .5 && Math.abs(1 - scale) < .001 && !revealGroup) return;
      const start = { transform: `translate(${x}px,${y}px) scaleX(${scale})` };
      const end = { transform: 'none' };
      if (stretch) start.transformOrigin = end.transformOrigin = 'left center';
      if (revealGroup) { start.opacity = .58; end.opacity = 1; }
      animate(node, [start, end]);
    });
  }

  function revealTrack() {
    // Animate only the incoming song. The clock, transport and seek target stay live.
    for (const node of songLabels) {
      animate(node, [{ opacity: .32, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], 240);
    }
    for (const node of songDetails) {
      // The seek target and playback controls keep their positions.
      animate(node, [{ opacity: .42 }, { opacity: 1 }], 240);
    }
  }

  function tucked(node, box, railAtSide) {
    if (node === rail && railAtSide) return `translateX(${-box.width}px)`;
    return node === empty ? 'none' : 'translateY(-12px)';
  }

  function movePanel(node, index, before, after) {
    const from = before.panels[index], to = after.panels[index];
    const visibleBefore = from.box.width > 0, visibleAfter = to.box.width > 0;
    if (visibleAfter) {
      if (visibleBefore && from.opacity === 1) return;
      const pose = visibleBefore
        ? `translate(${from.box.x - to.box.x}px,${from.box.y - to.box.y}px)`
        : tucked(node, to.box, after.railAtSide);
      animate(node, [{ opacity: visibleBefore ? from.opacity : 0, transform: pose },
        { opacity: to.opacity, transform: 'none' }]);
      return;
    }
    if (!visibleBefore) return;

    // Reuse the outgoing panel briefly, outside layout and keyboard navigation.
    const parent = node === empty ? after.rect : node.parentElement === deck ? after.deckRect : after.mainRect;
    const box = from.box;
    departures.set(node, node.inert);
    node.inert = true;
    node.style.setProperty('--mode-x', (box.left - parent.left - (node === empty ? after.borderLeft : 0)) + 'px');
    node.style.setProperty('--mode-y', (box.top - parent.top - (node === empty ? after.borderTop : 0)) + 'px');
    node.style.setProperty('--mode-w', box.width + 'px');
    node.style.setProperty('--mode-h', box.height + 'px');
    node.setAttribute('data-mode-exit', '');
    animate(node, [{ opacity: from.opacity, transform: 'none' },
      { opacity: 0, transform: tucked(node, box, before.railAtSide) }], 200, () => clearDeparture(node));
  }

  function change(render, trackChange = false) {
    if (card.hidden || reduce.matches || !card.animate) {
      cancel();
      return render();
    }
    const before = capture();
    cancel();
    const result = render();
    if (card.hidden) return result;
    const after = capture();
    card.setAttribute('data-mode-moving', '');
    moveShared(before, after, trackChange);
    if (trackChange) revealTrack();
    panels.forEach((node, i) => movePanel(node, i, before, after));
    if (Math.abs(before.rect.height - after.rect.height) > 1) {
      animate(card, [{ height: before.rect.height + 'px' }, { height: after.rect.height + 'px' }]);
    }
    if (before.deckFilter !== after.deckFilter || before.deckOpacity !== after.deckOpacity) {
      animate(deck, [{ opacity: before.deckOpacity, filter: before.deckFilter },
        { opacity: after.deckOpacity, filter: after.deckFilter }], 205);
    }
    if (!running.size) card.removeAttribute('data-mode-moving');
    return result;
  }

  reduce.addEventListener('change', () => { if (reduce.matches) cancel(); });
  return { change, changeTrack: render => change(render, true), cancel };
}
