// Keep the live region mounted. Replacing its contents also confirms a repeated selection.
export function createShortcutFeedback(element) {
  let timer;
  function clear() {
    clearTimeout(timer);
    element.replaceChildren();
    delete element.dataset.phase;
  }
  return function show(text, detail = '', pending = false) {
    if (!text) { clear(); return; }
    clearTimeout(timer);
    const row = document.createElement('span');
    row.className = 'shortcut-readout';
    const choice = document.createElement('strong');
    choice.textContent = text;
    const phase = document.createElement('span');
    phase.className = 'shortcut-phase';
    phase.textContent = pending ? '전환 중' : '적용';
    row.append(choice, ' ', phase);
    if (detail) {
      const value = document.createElement('span');
      value.className = 'shortcut-detail';
      value.textContent = detail;
      row.append(' ', value);
    }
    element.dataset.phase = pending ? 'pending' : 'applied';
    element.replaceChildren(row);
    timer = setTimeout(clear, pending ? 8000 : 2400);
  };
}
