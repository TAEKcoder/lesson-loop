// Use the actual controls as landmarks without activating them or changing the current class.
let closeActiveTour;

function rendered(element) {
  if (!element?.getClientRects().length || element.closest('[hidden],[inert]')) return false;
  return getComputedStyle(element).visibility === 'visible' &&
    element.offsetWidth > 1 && element.offsetHeight > 1;
}

function visibleBox(element, dialog) {
  const bounds = dialog.getBoundingClientRect();
  let { left, top, right, bottom } = element.getBoundingClientRect();
  left = Math.max(left, bounds.left);
  top = Math.max(top, bounds.top);
  right = Math.min(right, bounds.right);
  bottom = Math.min(bottom, bounds.bottom);
  for (let ancestor = element.parentElement; ancestor && ancestor !== document.body; ancestor = ancestor.parentElement) {
    const style = getComputedStyle(ancestor);
    const rect = ancestor.getBoundingClientRect();
    if (style.overflowX !== 'visible') {
      left = Math.max(left, rect.left);
      right = Math.min(right, rect.right);
    }
    if (style.overflowY !== 'visible') {
      top = Math.max(top, rect.top);
      bottom = Math.min(bottom, rect.bottom);
    }
  }
  const heading = document.querySelector('.compact-session .sidebar-heading');
  if (heading && !heading.closest('.sidebar').contains(element)) {
    top = Math.max(top, heading.getBoundingClientRect().bottom);
  }
  return { left:left - bounds.left, right:right - bounds.left, top:top - bounds.top, bottom:bottom - bounds.top };
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function placeTourCard(card, box, width, height) {
  const pad = 8, gap = 14, w = card.offsetWidth, h = card.offsetHeight;
  const midX = (box.left + box.right - w) / 2, midY = (box.top + box.bottom - h) / 2;
  const candidates = [[midX, box.bottom + gap], [midX, box.top - h - gap],
    [box.right + gap, midY], [box.left - w - gap, midY]];
  let best, smallest = Infinity;
  for (const [x, y] of candidates) {
    const left = clamp(x, pad, width - w - pad), top = clamp(y, pad, height - h - pad);
    const overlap = Math.max(0, Math.min(left + w, box.right + gap) - Math.max(left, box.left - gap)) *
      Math.max(0, Math.min(top + h, box.bottom + gap) - Math.max(top, box.top - gap));
    if (overlap < smallest) { best = [left, top]; smallest = overlap; }
    if (!overlap) break;
  }
  card.style.left = best[0] + 'px';
  card.style.top = best[1] + 'px';
  return best[0] < box.right && best[0] + w > box.left &&
    best[1] < box.bottom && best[1] + h > box.top;
}

export function startGuidedTour({ steps, trigger, onReference }) {
  closeActiveTour?.();
  const available = () => steps.filter(step => rendered(step.target()));
  if (!available().length) { onReference?.(); return () => {}; }

  const dialog = document.createElement('dialog');
  dialog.id = 'guided-tour';
  dialog.setAttribute('aria-label', '화면 사용 가이드');
  dialog.innerHTML = `<div class="guided-tour-highlight" aria-hidden="true"></div>
    <section class="guided-tour-card">
      <header><span>사용 가이드</span><button type="button" data-tour-action="close" aria-label="가이드 닫기">×</button></header>
      <div aria-live="polite" aria-atomic="true"><span class="guided-tour-progress"></span>
        <h2></h2><p></p></div>
      <footer><button type="button" data-tour-action="reference">전체 사용법</button>
        <button type="button" data-tour-action="previous">이전</button>
        <button type="button" data-tour-action="next" autofocus>다음</button></footer>
    </section>`;
  const card = dialog.querySelector('.guided-tour-card');
  const highlight = dialog.querySelector('.guided-tour-highlight');
  const progress = card.querySelector('.guided-tour-progress');
  const title = card.querySelector('h2'), text = card.querySelector('p');
  const previous = card.querySelector('[data-tour-action="previous"]');
  const next = card.querySelector('[data-tour-action="next"]');
  card.querySelector('[data-tour-action="reference"]').hidden = !onReference;

  const scrollPositions = new Map();
  const controller = new AbortController();
  const { signal } = controller;
  let step, target, frame = 0, disposed = false, revealOnResize = false;
  const observer = new ResizeObserver(queueResize);

  function rememberScroll(element) {
    for (let node = element.parentElement; node; node = node.parentElement) {
      if (!scrollPositions.has(node) && (node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth)) {
        scrollPositions.set(node, [node.scrollLeft, node.scrollTop]);
      }
    }
  }

  function layout(reveal = false) {
    if (disposed) return;
    const items = available();
    if (!items.length) { close(); return; }
    if (!items.includes(step)) {
      const nextAvailable = items.find(item => steps.indexOf(item) > steps.indexOf(step));
      show(nextAvailable || items.at(-1));
      return;
    }
    const element = step.target();
    if (target !== element) {
      if (target) observer.unobserve(target);
      target = element;
      observer.observe(element);
      reveal = true;
    }
    const index = items.indexOf(step), total = items.length;
    const counter = `${index + 1} / ${total}`;
    if (progress.textContent !== counter) progress.textContent = counter;
    previous.disabled = index === 0;
    next.textContent = index === total - 1 ? '마치기' : '다음';
    const w = dialog.clientWidth, h = dialog.clientHeight;
    let box = visibleBox(element, dialog);
    const rect = element.getBoundingClientRect();
    if (reveal && (box.bottom - box.top < Math.min(rect.height, h) - 1 ||
        box.right - box.left < Math.min(rect.width, w) - 1)) {
      rememberScroll(element);
      element.scrollIntoView({ block:'center', inline:'nearest', behavior:'instant' });
      box = visibleBox(element, dialog);
    }
    const left = clamp(box.left - 4, 0, w), top = clamp(box.top - 4, 0, h);
    const right = clamp(box.right + 4, left, w), bottom = clamp(box.bottom + 4, top, h);
    highlight.style.left = left + 'px';
    highlight.style.top = top + 'px';
    highlight.style.width = (right - left) + 'px';
    highlight.style.height = (bottom - top) + 'px';
    const covered = placeTourCard(card, { left, top, right, bottom }, w, h);
    if (reveal && covered && !element.closest('.compact-session .sidebar-heading')) {
      // In a short window, leave the top edge available for the instruction card.
      rememberScroll(element);
      element.scrollIntoView({ block:'end', inline:'nearest', behavior:'instant' });
      layout(false);
    }
  }

  function queueLayout() {
    if (frame || disposed) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const reveal = revealOnResize;
      revealOnResize = false;
      layout(reveal);
    });
  }

  function queueResize() {
    revealOnResize = true;
    queueLayout();
  }

  function show(item) {
    if (!item) { close(); return; }
    step = item;
    title.textContent = item.title;
    text.textContent = item.text;
    layout(true);
    if (previous.disabled && document.activeElement === previous) next.focus({ preventScroll:true });
  }

  function navigate(direction) {
    const items = available(), index = items.indexOf(step);
    if (!items.length || (direction > 0 && index === items.length - 1)) { close(); return; }
    show(items[clamp(index + direction, 0, items.length - 1)]);
  }

  function close() {
    if (disposed) return;
    disposed = true;
    controller.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
    dialog.close();
    dialog.remove();
    closeActiveTour = null;
    for (const [node, [left, top]] of scrollPositions) {
      if (node.isConnected) node.scrollTo({ left, top, behavior:'instant' });
    }
    const focusTarget = rendered(trigger) ? trigger : document.getElementById('toggle-sidebar');
    focusTarget?.focus({ preventScroll:true });
  }

  dialog.addEventListener('click', event => {
    const action = event.target.closest('[data-tour-action]')?.dataset.tourAction;
    if (action === 'next') navigate(1);
    if (action === 'previous') navigate(-1);
    if (action === 'close') close();
    if (action === 'reference') { close(); onReference?.(); }
  });
  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      if (!event.repeat) navigate(event.key === 'ArrowRight' ? 1 : -1);
    } else if (event.key === 'Tab') {
      const buttons = [...card.querySelectorAll('button:not(:disabled):not([hidden])')];
      const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
      if (document.activeElement === edge) {
        event.preventDefault();
        (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
      }
    }
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('close', close);
  window.addEventListener('resize', queueResize, { signal });
  window.addEventListener('scroll', queueLayout, { capture:true, passive:true, signal });
  window.visualViewport?.addEventListener('resize', queueResize, { signal });
  observer.observe(card);
  document.body.append(dialog);
  closeActiveTour = close;
  dialog.showModal();
  show(available()[0]);
  return close;
}
