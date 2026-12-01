import { bindPlaybackSpace, bindLessonShortcuts } from './playback-shortcut.js';

// The floating window controls the original deck. It never owns an audio element or a transport.
export function createMiniPlayer({button, template, read, clock, adjustVolume, onError}) {
  const owner = button.ownerDocument;
  const host = owner.defaultView;
  const api = host.documentPictureInPicture;
  button.hidden = typeof api?.requestWindow !== 'function' || host !== host.top;
  let pip = null, view = null, pending = false, generation = 0;

  function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
  }
  function refreshClock() {
    if (view) setText(view.time, clock());
  }
  function refreshTheme() {
    if (!pip) return;
    const colors = owner.documentElement.style;
    for (const key of ['bg','surface','text','muted','accent']) {
      const value = colors.getPropertyValue('--album-' + key);
      if (value) pip.document.documentElement.style.setProperty('--' + key, value);
      else pip.document.documentElement.style.removeProperty('--' + key);
    }
  }
  function sync() {
    if (!view) return;
    const state = read();
    setText(view.song, state.song);
    setText(view.context, state.context);
    setText(view.range, state.range);
    setText(view.state, owner.getElementById('playback-state').textContent);
    view.weeks.hidden = state.warmup;
    for (const [target, selector] of view.buttons) {
      const source = owner.querySelector(selector);
      target.disabled = state.blocked || !source || source.disabled;
      if (!source) continue;
      const pressed = source.getAttribute('aria-pressed');
      if (pressed !== null) target.setAttribute('aria-pressed', pressed);
      target.setAttribute('aria-label', source.getAttribute('aria-label') || source.title);
      target.title = source.title;
    }
    const play = owner.getElementById('play');
    setText(view.play.querySelector('span'), play.querySelector('span').textContent);
    view.play.classList.toggle('stops', play.querySelector('use').getAttribute('href') === '#i-stop');
    refreshClock();
  }
  function release(win) {
    if (pip !== win) return;
    view?.themeObserver?.disconnect();
    if (view) win.clearInterval(view.timer);
    pip = null;
    view = null;
    button.setAttribute('aria-expanded','false');
    button.title = '항상 위 미니 플레이어 열기';
  }
  function close() {
    generation++;
    if (pip) {
      const win = pip;
      release(win);
      win.close();
    }
  }
  function build(win) {
    const doc = win.document;
    doc.documentElement.lang = 'ko';
    doc.title = 'Lesson Loop · 미니 플레이어';
    const content = doc.importNode(template.content, true);
    // Chromium can skip style/link loading on nodes imported from an inert template.
    // Build a fresh inline stylesheet in the floating document, including for file:// players.
    const templateStyle = content.querySelector('style');
    const style = doc.createElement('style');
    style.textContent = templateStyle.textContent;
    templateStyle.remove();
    doc.head.append(style);
    doc.body.append(content);
    const el = id => doc.getElementById(id);
    const play = el('mini-play'), pause = el('mini-pause');
    const buttons = new Map([[play, '#play'],[pause, '#pause-playback']]);
    const weeks = [...doc.querySelectorAll('[data-mini-week]')];
    const rates = [...doc.querySelectorAll('[data-mini-rate]')];
    for (const target of weeks) buttons.set(target, '[data-week="'+target.dataset.miniWeek+'"]');
    for (const target of rates) buttons.set(target, '[data-rate="'+target.dataset.miniRate+'"]');

    view = {play,buttons,time:el('mini-time'),context:el('mini-context'),song:el('mini-song'),
      range:el('mini-range'),state:el('mini-state'),weeks:el('mini-weeks')};
    const themeObserver = new host.MutationObserver(refreshTheme);
    themeObserver.observe(owner.documentElement, {attributes:true,attributeFilter:['style']});
    view.themeObserver = themeObserver;
    // The opener's animation frames can be suspended while another app is in front.
    view.timer = win.setInterval(refreshClock, 200);
    for (const [target, selector] of buttons) {
      target.addEventListener('click', () => {
        if (!target.disabled && !read().blocked) owner.querySelector(selector)?.click();
      });
    }
    bindPlaybackSpace(win, () => play.click());
    bindLessonShortcuts(win, {
      available: event => !read().blocked && (event.key === 'Tab' || !read().warmup),
      volumeAvailable: () => !read().blocked,
      selectWeek: index => weeks[index]?.click(),
      toggleRate: () => rates.find(target => target.getAttribute('aria-pressed') !== 'true')?.click(),
      adjustVolume
    });
    refreshTheme();
    sync();
  }
  button.setAttribute('aria-expanded','false');
  button.addEventListener('click', async () => {
    if (pip && !pip.closed) { pip.focus(); return; }
    if (button.hidden || pending) return;
    const request = ++generation;
    pending = true;
    try {
      const win = await api.requestWindow({width:350, height:219});
      if (request !== generation) { win.close(); return; }
      pip = win;
      win.addEventListener('pagehide', () => release(win), {once:true});
      build(win);
      button.setAttribute('aria-expanded','true');
      button.title = '열린 미니 플레이어 보기';
    } catch {
      close();
      onError('미니 플레이어를 열 수 없어요. 일반 Chrome 또는 Edge 창에서 다시 눌러 주세요.');
    } finally {
      pending = false;
    }
  });
  host.addEventListener('pagehide', close);
  return {sync, close};
}
