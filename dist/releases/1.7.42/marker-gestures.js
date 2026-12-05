// A captured pointer stays with its pin, including when it crosses the seek slider or another marker.
export function bindMarkerGestures(layer, { context, formatTime, edit, move, remove, menu }) {
  let gesture = null, dismissClick = false;
  const pin = event => event.target.closest('[data-stop-marker]');
  function end() {
    const current = gesture;
    gesture = null;
    if (!current) return;
    current.label?.remove();
    current.pin.style.left = current.originalLeft;
    current.pin.classList.remove('is-moving');
    if (current.button.hasPointerCapture(current.pointer)) current.button.releasePointerCapture(current.pointer);
  }
  function preview(event) {
    if (!gesture || event.pointerId !== gesture.pointer) return;
    const dx = event.clientX - gesture.x;
    if (!gesture.label && Math.abs(dx) < 3) return;
    const { start, end: limit, duration } = gesture.target;
    const minMs = Math.ceil((start + .1) * 1000 - 1e-6);
    const maxMs = Math.floor(limit * 1000 + 1e-6);
    if (maxMs < minMs) return;
    const raw = gesture.target.seconds + dx / gesture.width * duration;
    gesture.value = Math.max(minMs, Math.min(maxMs, Math.round(raw * 1000))) / 1000;
    const left = (gesture.value / duration * 100) + '%';
    if (!gesture.label) {
      gesture.label = document.createElement('output');
      gesture.label.className = 'marker-drag-time';
      layer.append(gesture.label);
      gesture.pin.classList.add('is-moving');
    }
    gesture.label.textContent = formatTime(gesture.value);
    gesture.pin.style.left = left;
    gesture.label.style.left = 'clamp(3.3rem,' + left + ',calc(100% - 3.3rem))';
  }
  layer.addEventListener('pointerdown', event => {
    const button = pin(event);
    if (gesture && !gesture.button.isConnected) end();
    if (!button || event.button !== 0 || !event.isPrimary || gesture) return;
    const target = context(button);
    const width = layer.getBoundingClientRect().width;
    if (!target || !width) return;
    dismissClick = false;
    gesture = { button, pin:button.parentElement, target, x:event.clientX, width,
      pointer:event.pointerId, value:target.seconds, originalLeft:button.parentElement.style.left };
    button.setPointerCapture(event.pointerId);
    button.focus({preventScroll:true});
    event.preventDefault();
  });
  layer.addEventListener('pointermove', preview);
  layer.addEventListener('pointerup', event => {
    if (!gesture || event.pointerId !== gesture.pointer) return;
    preview(event);
    const { target, value, label } = gesture;
    const touchTap = !label && event.pointerType === 'touch';
    dismissClick = Boolean(label) || touchTap;
    end();
    if (touchTap) edit(target);
    else if (label && value !== target.seconds) move(target, value);
  });
  for (const type of ['pointercancel','lostpointercapture']) {
    layer.addEventListener(type, event => {
      if (gesture?.pointer === event.pointerId) { dismissClick = true; end(); }
    });
  }
  layer.addEventListener('click', event => {
    const button = pin(event);
    if (!button || (dismissClick && event.detail !== 0)) return;
    const target = context(button);
    if (target) edit(target);
  });
  layer.addEventListener('contextmenu', event => {
    const button = pin(event);
    if (!button) return;
    event.preventDefault();
    dismissClick = true;
    end();
    const target = context(button);
    if (target) menu(target, event.clientX, event.clientY);
  });
  layer.addEventListener('keydown', event => {
    if (event.key === 'Escape' && gesture) {
      event.preventDefault(); dismissClick = true; end(); return;
    }
    const button = pin(event);
    if (!button || !['Delete','Backspace','ContextMenu'].includes(event.key) && !(event.shiftKey && event.key === 'F10')) return;
    event.preventDefault();
    const target = context(button);
    if (!target) return;
    if (event.key === 'Delete' || event.key === 'Backspace') remove(target);
    else menu(target);
  });
}
