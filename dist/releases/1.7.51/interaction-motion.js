// Visual effects follow native dialog and player state; no action waits on an animation.
const ease = 'cubic-bezier(.22,.68,.2,1)';
const panelEffects = new WeakMap();
const weekEffects = new WeakMap();

function motionEnabled(element) {
  return typeof element.animate === 'function' &&
    !element.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function reveal(element, effects) {
  if (!element || !motionEnabled(element)) return;
  effects.get(element)?.cancel();
  const effect = element.animate([
    { opacity: .46, translate: '0 3px' }, { opacity: 1, translate: '0 0' },
  ], { duration: 170, easing: ease });
  effects.set(element, effect);
}

export function revealWeekSelection(grid) {
  const selected = grid.querySelector('[data-week][aria-pressed="true"]');
  if (!selected || !motionEnabled(selected)) return;
  reveal(selected.querySelector('.week-times'), weekEffects);
  reveal(grid.closest('#player-card')?.querySelector('#range-summary'), weekEffects);
}

export function changeDialogPanel(dialog, render) {
  if (!dialog.open || !motionEnabled(dialog)) return render();
  const fromHeight = dialog.getBoundingClientRect().height;
  panelEffects.get(dialog)?.cancel();
  const result = render();
  if (!dialog.open) return result;
  const toHeight = dialog.getBoundingClientRect().height;
  if (Math.abs(toHeight - fromHeight) > 1) {
    panelEffects.set(dialog, dialog.animate(
      [{ height: fromHeight + 'px' }, { height: toHeight + 'px' }],
      { duration: 175, easing: ease },
    ));
  }
  reveal(dialog.querySelector('[role="tabpanel"]:not([hidden]), #modal-body'), panelEffects);
  return result;
}

export function bindInteractionMotion(doc) {
  const dialogs = Array.from(doc.querySelectorAll('dialog'));
  const reduce = doc.defaultView.matchMedia('(prefers-reduced-motion: reduce)');
  let entering, leaving;
  const rested = { opacity: 1, translate: '0 0', scale: '1' };
  const tucked = { opacity: 0, translate: '0 7px', scale: '.986' };
  function currentPose(dialog) {
    const style = doc.defaultView.getComputedStyle(dialog);
    return { opacity: style.opacity, translate: style.translate, scale: style.scale };
  }
  function clearEntry() {
    entering?.effect.cancel();
    entering = null;
  }
  function clearExit() {
    if (!leaving) return;
    const { dialog, effect, wasInert } = leaving;
    leaving = null;
    effect.cancel();
    dialog.removeAttribute('data-dialog-exit');
    dialog.inert = wasInert;
    doc.body.style.removeProperty('--dialog-exit-opacity');
  }

  // The native dialog owns focus, modality, and app cleanup. Its outgoing surface
  // is inert; a quick reopen reverses the visible pose without delaying the action.
  const observer = new MutationObserver(changes => {
    const opened = changes.findLast(change => change.oldValue === null && change.target.open)?.target;
    if (opened) {
      const from = leaving?.dialog === opened ? currentPose(opened) : tucked;
      clearExit();
      clearEntry();
      if (motionEnabled(opened)) {
        const effect = opened.animate([from, rested], { duration: 180, easing: ease });
        entering = { dialog: opened, effect };
        effect.onfinish = () => { if (entering?.effect === effect) entering = null; };
      }
      // Some browsers run native focus before delivering a rapid reopen's toggle event.
      if (opened.matches(':modal') && !opened.contains(doc.activeElement)) {
        const focus = opened.querySelector('[autofocus]') || opened.querySelector('button:enabled, input:enabled, select:enabled');
        focus?.focus({ preventScroll: true });
      }
      return;
    }
    const closed = changes.findLast(change => change.oldValue !== null)?.target;
    if (!closed || dialogs.some(dialog => dialog.open) || !motionEnabled(closed)) return;
    clearExit();
    closed.dataset.dialogExit = '';
    const from = entering?.dialog === closed ? currentPose(closed) : rested;
    clearEntry();
    const wasInert = closed.inert;
    closed.inert = true;
    doc.body.style.setProperty('--dialog-exit-opacity', from.opacity);
    const effect = closed.animate([from, tucked], { duration: 135, easing: 'ease-in', fill: 'both' });
    leaving = { dialog: closed, effect, wasInert };
    effect.onfinish = () => { if (leaving?.effect === effect) clearExit(); };
  });
  for (const dialog of dialogs) {
    observer.observe(dialog, { attributes: true, attributeOldValue: true, attributeFilter: ['open'] });
    dialog.addEventListener('beforetoggle', event => {
      if (event.newState === 'open' && leaving?.dialog === dialog) dialog.inert = leaving.wasInert;
    });
  }
  reduce.addEventListener('change', event => {
    if (!event.matches) return;
    clearEntry();
    clearExit();
    for (const element of doc.querySelectorAll('dialog, [role="tabpanel"], #modal-body, .week-times, #range-summary')) {
      panelEffects.get(element)?.cancel();
      weekEffects.get(element)?.cancel();
    }
  });
}
