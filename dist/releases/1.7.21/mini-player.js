import { createMiniWaveform } from './mini-waveform.js';
import { bindPlaybackSpace, bindLessonShortcuts } from './playback-shortcut.js';

// Both window types control the original deck and share its audio transport.
export function createMiniPlayer({button, template, read, clock, readWave, seekWave, formatWaveTime, adjustVolume, onError}) {
  const owner = button.ownerDocument;
  const host = owner.defaultView;
  const api = host.documentPictureInPicture;
  const alwaysOnTop = host === host.top && typeof api?.requestWindow === 'function';
  const openTitle = alwaysOnTop ? '항상 위 미니 플레이어 열기' : '미니 플레이어를 일반 창으로 열기';
  button.hidden = false;
  button.title = openTitle;
  let miniWindow = null, view = null, pending = false, generation = 0;

  function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
  }
  function refreshClock() {
    if (!view) return;
    setText(view.time, clock());
    view.waveform.update();
    if (!view.cueNote.hidden && host.performance.now() >= view.feedbackUntil) {
      setText(view.cueNote, owner.getElementById('loop-note').textContent.trim());
    }
  }
  function syncVolume() {
    if (!view || !liveWindow()) return;
    const value = owner.getElementById('volume').value;
    if (view.volume.value !== value) view.volume.value = value;
    setText(view.volumeLabel, value + '%');
  }
  // A regular popup can navigate to another page. Relinquish it like a closed window.
  function liveWindow() {
    if (miniWindow) {
      try {
        if (!miniWindow.closed && (!view || miniWindow.document === view.time.ownerDocument)) return miniWindow;
      } catch { /* A cross-origin navigation replaces our document. */ }
      release(miniWindow, true);
    }
    return null;
  }
  function refreshTheme() {
    if (!liveWindow()) return;
    const colors = owner.documentElement.style;
    for (const key of ['bg','surface','text','muted','accent']) {
      const value = colors.getPropertyValue('--album-' + key);
      if (value) miniWindow.document.documentElement.style.setProperty('--' + key, value);
      else miniWindow.document.documentElement.style.removeProperty('--' + key);
    }
    view?.waveform?.refreshTheme();
  }
  function sync() {
    if (!view || !liveWindow()) return;
    const state = read();
    setText(view.song, state.song);
    setText(view.context, state.context);
    setText(view.range, state.range);
    setText(view.state, owner.getElementById('playback-state').textContent);
    setText(view.duration, owner.getElementById('duration').textContent);
    view.main.classList.toggle('warmup', state.warmup);
    view.weeks.hidden = view.lessonActions.hidden = view.cueNote.hidden = state.warmup;
    if (state.warmup) view.feedbackUntil = 0;
    view.previous.hidden = view.next.hidden = view.warmupActions.hidden = view.nextInfo.hidden = !state.warmup;
    if (state.warmup) {
      const next = owner.getElementById('warmup-next-label');
      setText(view.nextInfo, next.previousElementSibling.textContent + ' · ' + next.textContent);
    }
    view.volume.disabled = state.blocked;
    syncVolume();
    for (const [target, selector] of view.buttons) {
      const source = owner.querySelector(selector);
      target.disabled = state.blocked || !source || source.disabled;
      if (!source) continue;
      const pressed = source.getAttribute('aria-pressed');
      if (pressed !== null) target.setAttribute('aria-pressed', pressed);
      target.setAttribute('aria-label', source.getAttribute('aria-label') || source.title || target.textContent.trim());
      target.title = source.title;
      if (target.hasAttribute('data-mini-week')) {
        setText(target.querySelector('small'), source.querySelector('.week-times').textContent);
      }
    }
    const play = owner.getElementById('play');
    setText(view.play.querySelector('span'), play.querySelector('span').textContent);
    view.play.classList.toggle('stops', play.querySelector('use').getAttribute('href') === '#i-stop');
    refreshClock();
  }
  function release(win, detached = false) {
    if (miniWindow !== win) return;
    view?.themeObserver?.disconnect();
    view?.waveform?.dispose();
    if (view && !detached && !win.closed) win.clearInterval(view.timer);
    miniWindow = null;
    view = null;
    button.setAttribute('aria-expanded','false');
    button.title = openTitle;
  }
  function close() {
    generation++;
    const win = liveWindow();
    if (win) {
      release(win);
      win.close();
    }
  }
  function build(win) {
    const doc = win.document;
    doc.documentElement.lang = 'ko';
    doc.title = alwaysOnTop ? 'Lesson Loop · 미니 플레이어' : 'Lesson Loop · 미니 플레이어 (일반 창)';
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
    const buttons = new Map([
      [play, '#play'], [pause, '#pause-playback'], [el('mini-cue-start'), '#seek-start'],
      [el('mini-marker'), '#add-stop-marker'], [el('mini-week-only'), '#loop'],
      [el('mini-previous'), '#previous-track'], [el('mini-next'), '#next-track'],
      [el('mini-auto-next'), '#warmup-auto-next'], [el('mini-repeat'), '#loop']
    ]);
    const weeks = [...doc.querySelectorAll('[data-mini-week]')];
    const rates = [...doc.querySelectorAll('[data-mini-rate]')];
    for (const target of weeks) buttons.set(target, '[data-week="'+target.dataset.miniWeek+'"]');
    for (const target of rates) buttons.set(target, '[data-rate="'+target.dataset.miniRate+'"]');

    view = {play,buttons,time:el('mini-time'),context:el('mini-context'),song:el('mini-song'),
      range:el('mini-range'),state:el('mini-state'),weeks:el('mini-weeks'),duration:el('mini-duration'),
      main:doc.querySelector('main'),lessonActions:el('mini-lesson-actions'),warmupActions:el('mini-warmup-actions'),
      previous:el('mini-previous'),next:el('mini-next'),nextInfo:el('mini-next-info'),
      volume:el('mini-volume'),volumeLabel:el('mini-volume-label'),cueNote:el('mini-cue-note'),feedbackUntil:0};
    view.waveform = createMiniWaveform(doc, readWave, seekWave, formatWaveTime);
    const themeObserver = new host.MutationObserver(refreshTheme);
    themeObserver.observe(owner.documentElement, {attributes:true,attributeFilter:['style']});
    view.themeObserver = themeObserver;
    // The opener's animation frames can be suspended while another app is in front.
    view.timer = win.setInterval(refreshClock, 200);
    for (const [target, selector] of buttons) {
      target.addEventListener('click', () => {
        if (miniWindow !== win || target.disabled || target.closest('[hidden]') || read().blocked) return;
        view.feedbackUntil = 0;
        owner.querySelector(selector)?.click();
        if (selector === '#add-stop-marker' && view && owner.getElementById('toast').classList.contains('show')) {
          setText(view.cueNote, owner.getElementById('toast').textContent);
          view.feedbackUntil = host.performance.now() + 3000;
        }
      });
    }
    // Use the deck's live volume handler while dragging and its save handler on commit.
    const volume = view.volume, deckVolume = owner.getElementById('volume');
    for (const type of ['input', 'change']) {
      volume.addEventListener(type, () => {
        if (miniWindow !== win || read().blocked) return;
        deckVolume.value = volume.value;
        deckVolume.dispatchEvent(new host.Event(type, {bubbles:true}));
      });
    }
    win.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.repeat || event.metaKey || event.altKey || event.ctrlKey ||
          event.shiftKey || event.isComposing || miniWindow !== win) return;
      const key = event.key.toLowerCase();
      if (key !== 'm' && key !== 'l') return;
      const state = read();
      if (state.blocked || (state.warmup && key === 'm')) return;
      event.preventDefault();
      el(key === 'm' ? 'mini-marker' : state.warmup ? 'mini-repeat' : 'mini-week-only').click();
    });
    bindPlaybackSpace(win, () => play.click());
    bindLessonShortcuts(win, {
      available: event => miniWindow === win && !read().blocked && (event.key === 'Tab' || !read().warmup),
      volumeAvailable: () => miniWindow === win && !read().blocked,
      selectWeek: index => weeks[index]?.click(),
      toggleRate: () => rates.find(target => target.getAttribute('aria-pressed') !== 'true')?.click(),
      adjustVolume
    });
    refreshTheme();
    sync();
  }
  button.setAttribute('aria-expanded','false');
  button.addEventListener('click', async () => {
    const existing = liveWindow();
    if (existing) { existing.focus(); return; }
    if (button.hidden || pending) return;
    const request = ++generation;
    pending = true;
    try {
      // Safari needs window.open directly inside the click's user activation.
      const win = alwaysOnTop
        ? await api.requestWindow({width:430, height:375})
        : host.open('', '_blank', 'popup=yes,width=430,height=375,resizable=yes');
      if (!win || win.closed) {
        onError('미니창을 열 수 없어요. 이 사이트의 팝업을 허용한 뒤 다시 눌러 주세요.');
        return;
      }
      if (request !== generation) { win.close(); return; }
      miniWindow = win;
      if (!alwaysOnTop) win.opener = null;
      win.addEventListener('pagehide', () => release(win), {once:true});
      build(win);
      button.setAttribute('aria-expanded','true');
      button.title = '열린 미니 플레이어 보기';
    } catch {
      if (request === generation) {
        close();
        onError(alwaysOnTop ? '미니 플레이어를 열 수 없어요. 플레이어 창에서 다시 눌러 주세요.'
          : '미니창을 열 수 없어요. 이 사이트의 팝업을 허용한 뒤 다시 눌러 주세요.');
      }
    } finally {
      pending = false;
    }
  });
  host.addEventListener('focus', liveWindow);
  host.addEventListener('pagehide', close);
  return {sync, syncVolume, close};
}
