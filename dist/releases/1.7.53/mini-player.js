import { createLessonPractice } from './lesson-practice-ui.js';
import { createMiniWaveform } from './mini-waveform.js';
import { bindPlaybackSpace, bindLessonShortcuts, volumeStep } from './playback-shortcut.js';

// Both window types control the original deck and share its audio transport.
export function createMiniPlayer({button, template, read, clock, renderWallClock, sampleNativeFade, readWave, seekWave, formatWaveTime, formatWeekField, adjustTrackVolume, finishTrackVolume,
  selectTeacher, selectWarmup, setAttendance, saveWeekRange, practice, onPlaybackSpace, onError}) {
  const owner = button.ownerDocument;
  const host = owner.defaultView;
  const sourceArt = owner.getElementById('record-art');
  const sourceCover = sourceArt.querySelector('.album-cover');
  const api = host.documentPictureInPicture;
  const alwaysOnTop = host === host.top && typeof api?.requestWindow === 'function';
  const openTitle = alwaysOnTop ? '항상 위 미니 플레이어 열기' : '미니 플레이어를 일반 창으로 열기';
  button.hidden = false;
  button.title = openTitle;
  let miniWindow = null, view = null, pending = false, generation = 0;

  function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
  }
  function notify(message) {
    if (!view) { onError(message); return; }
    setText(view.feedback, message);
    view.feedbackUntil = host.performance.now() + 3400;
  }
  function followNativeFade() {
    const panel = view;
    if (!panel || panel.fadeFrame != null || !sampleNativeFade()) return;
    // Safari can suspend the main window's frames while the mini window is visible.
    panel.fadeFrame = miniWindow.requestAnimationFrame(() => {
      panel.fadeFrame = null;
      if (view === panel) followNativeFade();
    });
  }
  function refreshClock() {
    if (!view) return;
    followNativeFade();
    setText(view.time, clock());
    view.waveform.update();
    renderWallClock(view.wallClock);
    const playing = String(owner.getElementById('go-home').hasAttribute('data-playing'));
    if (view.main.dataset.playing !== playing) view.main.dataset.playing = playing;
    if (view.feedback.textContent && host.performance.now() >= view.feedbackUntil) setText(view.feedback, '');
  }
  function syncVolume() {
    if (!view || !liveWindow()) return;
    for (const [source, slider, output] of view.channels) {
      const value = source.value;
      if (slider.value !== value) slider.value = value;
      if (slider.getAttribute('aria-valuetext') !== value + '%') {
        slider.setAttribute('aria-valuetext', value + '%');
        slider.style.setProperty('--position', value + '%');
      }
      setText(output, value + '%');
    }
  }
  function syncSound() {
    if (!view) return;
    const source = owner.getElementById('fade-monitor');
    const value = source.getAttribute('aria-valuenow') || '0';
    if (view.envelope.getAttribute('aria-valuenow') !== value) {
      view.envelope.style.setProperty('--level', Number(value) / 100);
      view.envelope.setAttribute('aria-valuenow', value);
      setText(view.envelopeValue, value + '%');
    }
    const phase = owner.getElementById('fade-status').textContent;
    const text = phase + ' · ' + (source.getAttribute('aria-valuetext') || value + '%');
    if (view.envelope.getAttribute('aria-valuetext') !== text) view.envelope.setAttribute('aria-valuetext', text);
    setText(view.soundContext, '페이드 ' + owner.getElementById('fade-shortcut').textContent + ' · ' + phase);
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
    for (const key of ['bg','surface','text','muted','accent','on-accent','selected']) {
      const value = colors.getPropertyValue('--album-' + key);
      if (value) miniWindow.document.documentElement.style.setProperty('--' + key, value);
      else miniWindow.document.documentElement.style.removeProperty('--' + key);
    }
    view?.waveform?.refreshTheme();
  }
  // Only incoming content moves. The clock, playhead and click targets stay in place.
  function reveal(node, offset = 0) {
    if (view.reduce.matches || !node.animate) return;
    view.reveals.get(node)?.cancel();
    const animation = node.animate([
      {opacity:.45, translate:'0 ' + offset + 'px'},
      {opacity:1, translate:'0 0'}
    ], {duration:200, easing:'cubic-bezier(.22,.72,.24,1)'});
    const effects = view.reveals;
    effects.set(node, animation);
    animation.onfinish = () => {
      if (effects.get(node) === animation) effects.delete(node);
    };
  }
  function stopReveals() {
    for (const effect of view.reveals.values()) effect.cancel();
    view.reveals.clear();
  }
  function syncCover() {
    if (!view || !liveWindow()) return;
    const inserted = sourceArt.hasAttribute('data-disc-inserted');
    view.art.toggleAttribute('data-disc-inserted', inserted);
    const src = sourceCover.getAttribute('src');
    // Keep the already decoded sleeve for the same insertion interval as the main deck.
    if (!src && inserted && sourceArt.style.getPropertyValue('--outgoing-sleeve')) return;
    if (src && view.cover.getAttribute('src') !== src) {
      view.cover.src = src;
      view.cover.hidden = false;
      if (view.lastSelection) reveal(view.cover);
    }
    if (!src && view.cover.hasAttribute('src')) view.cover.removeAttribute('src');
    view.cover.hidden = !src;
  }
  function syncNavigation(state) {
    const doc = view.main.ownerDocument;
    const roster = JSON.stringify(state.teachers.map(t => [t.id,t.name,t.schedule]));
    if (view.roster !== roster) {
      view.roster = roster;
      const choose=doc.createElement('option');
      choose.value=''; choose.textContent='수업 선택'; choose.disabled=true; choose.hidden=true;
      view.context.replaceChildren(choose,...state.teachers.map(teacher => {
        const option = doc.createElement('option');
        option.value = teacher.id;
        option.textContent = teacher.name + ' 수업';
        option.title = teacher.schedule || teacher.name;
        return option;
      }));
    }
    const target = state.teachers.find(t => t.id === state.returnTeacherId);
    view.context.value = state.warmup ? target?.id || '' : state.teacherId;
    view.context.classList.toggle('choose-lesson', state.warmup && !target);
    view.context.disabled = view.warmButton.disabled = view.back.disabled = state.navigationBlocked;
    view.warmButton.setAttribute('aria-pressed', String(state.warmup));
    view.back.hidden = !state.warmup || !target;
    setText(view.back, target ? target.name + ' 수업으로' : '수업 선택');
    setText(view.railHeading, state.warmup ? '재생목록' : '주차별 구간');
    view.playlist.hidden = !state.warmup;
    if (!state.warmup) return;
    const tracks = JSON.stringify(state.warmups.map(t => [t.id,t.title,t.artist]));
    if (view.tracks !== tracks) {
      const focusId = doc.activeElement?.dataset.miniTrack;
      view.tracks = tracks;
      view.playlist.replaceChildren(...state.warmups.map(track => {
        const row = doc.createElement('button');
        row.type = 'button';
        row.dataset.miniTrack = track.id;
        const title = doc.createElement('strong'), artist = doc.createElement('small');
        title.textContent = track.title;
        artist.textContent = track.artist || '';
        row.title = [track.title, track.artist].filter(Boolean).join(' · ');
        const badge=doc.createElement('span');
        badge.className='mini-upcoming'; badge.textContent='다음'; badge.hidden=true;
        row.append(title,artist,badge);
        return row;
      }));
      if (focusId) Array.from(view.playlist.children).find(row => row.dataset.miniTrack === focusId)?.focus({preventScroll:true});
    }
    for (const row of view.playlist.children) {
      row.querySelector('.mini-upcoming').hidden = row.dataset.miniTrack !== state.upcomingWarmupId;
      const selected = row.dataset.miniTrack === state.trackId;
      const changed = row.getAttribute('aria-pressed') !== String(selected);
      row.disabled = state.navigationBlocked;
      row.setAttribute('aria-pressed', String(selected));
      if (changed && selected) {
        const box = view.playlist.getBoundingClientRect(), bounds = row.getBoundingClientRect();
        if (bounds.bottom > box.bottom) view.playlist.scrollTop += bounds.bottom - box.bottom;
        else if (bounds.top < box.top) view.playlist.scrollTop += bounds.top - box.top;
      }
    }
  }
  async function commitCount(field) {
    const id = field.dataset.teacherId;
    if (!id || field.value === field.dataset.saved) return;
    const raw = field.value.trim(), value = raw === '' ? null : Number(raw);
    if (raw && (!/^\d+$/.test(raw) || !Number.isSafeInteger(value))) {
      field.value = field.dataset.saved;
      notify('참석 인원은 0 이상의 정수로 입력해 주세요.');
      return;
    }
    field.value = value === null ? '' : String(value);
    field.dataset.saved = field.value;
    try {
      await setAttendance(id, Number(field.dataset.miniAttendance), value);
    } catch (error) {
      if (view?.main.ownerDocument === field.ownerDocument) {
        sync();
        notify(error.message || '참석 인원을 저장하지 못했어요.');
      } else onError(error.message || '참석 인원을 저장하지 못했어요.');
    }
  }
  function closeWeekEditor(panel, restoreFocus = false) {
    const target = panel.editorTarget;
    if (!target) return;
    const form = panel.editor, trigger = panel.edits[target.index];
    const hadFocus = form.contains(form.ownerDocument.activeElement);
    panel.editorTarget = null;
    form.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.parentElement.querySelector('[data-mini-week]').inert = false;
    if (restoreFocus && hadFocus && !trigger.disabled) trigger.focus({preventScroll:true});
  }
  function syncWeekFields(state) {
    const target = view.editorTarget;
    if (target && (state.warmup || state.teacherId !== target.owner || state.trackId !== target.track ||
        state.selectedWeek !== target.selectedWeek || (!target.saving && (state.navigationBlocked ||
          state.ranges[target.index]?.start !== target.start || state.ranges[target.index]?.end !== target.end)))) {
      closeWeekEditor(view);
    }
    for (const field of view.counts) {
      const i = Number(field.dataset.miniAttendance);
      const changed = field.dataset.teacherId !== state.teacherId || state.warmup;
      if (changed) field.dataset.teacherId = ''; // Disabling a focused input can fire blur synchronously.
      field.disabled = state.navigationBlocked || state.warmup;
      if (!changed && field.ownerDocument.activeElement === field) continue;
      field.dataset.teacherId = state.warmup ? '' : state.teacherId;
      field.dataset.saved = String(state.attendance[i] ?? '');
      field.value = field.dataset.saved;
    }
    for (const edit of view.edits) edit.disabled = state.navigationBlocked || state.warmup || !state.ranges[Number(edit.dataset.miniEditWeek)];
  }
  function sync() {
    if (!view || !liveWindow()) return;
    const state = read();
    const previous = view.lastSelection;
    setText(view.song, state.song);
    setText(view.artist, state.artist || '');
    syncNavigation(state);
    syncWeekFields(state);
    view.practice?.sync();
    setText(view.range, state.range);
    setText(view.state, owner.getElementById('playback-state').textContent);
    setText(view.duration, owner.getElementById('duration').textContent);
    view.main.classList.toggle('warmup', state.warmup);
    const legacyMarker = owner.getElementById('add-stop-marker');
    view.marker.hidden = state.warmup || legacyMarker.hidden || !!legacyMarker.closest('[hidden]');
    view.weeks.hidden = view.lessonActions.hidden = view.cueNote.hidden = state.warmup;
    if (!state.warmup) setText(view.cueNote, owner.getElementById('loop-note').textContent.trim());
    view.previous.hidden = view.next.hidden = view.warmupActions.hidden = view.nextInfo.hidden = !state.warmup;
    if (state.warmup) {
      const next = owner.getElementById('warmup-next-label');
      setText(view.nextInfo, next.previousElementSibling.textContent + ' · ' + next.textContent);
    }
    for (const [source, slider] of view.channels) slider.disabled = state.blocked || source.disabled;
    syncVolume();
    syncSound();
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
    if (previous && (state.trackId !== previous.trackId || state.warmup !== previous.warmup)) {
      reveal(view.trackCopy, 3);
      if (state.warmup !== previous.warmup) reveal(state.warmup ? view.playlist : view.weeks);
    }
    view.lastSelection = {trackId:state.trackId, warmup:state.warmup};
    refreshClock();
  }
  function release(win, detached = false) {
    if (miniWindow !== win) return;
    view?.themeObserver?.disconnect();
    view?.coverObserver?.disconnect();
    view?.soundObserver?.disconnect();
    if (view) {
      view.reduce.removeEventListener('change', view.motionPreferenceChanged);
      stopReveals();
    }
    if (view) for (const field of view.counts) commitCount(field);
    view?.waveform?.dispose();
    if (view && !detached && !win.closed) {
      win.clearInterval(view.timer);
      if (view.fadeFrame != null) win.cancelAnimationFrame(view.fadeFrame);
    }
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
  function bindMiniControls(win, panel) {
    const doc = win.document;
    const el = id => doc.getElementById(id);
    const tools = el('mini-tools'), toolsPanel = el('mini-tools-panel');
    function showTools(open) {
      toolsPanel.hidden = !open;
      tools.setAttribute('aria-expanded', String(open));
      panel.main.classList.toggle('tools-open', open);
    }
    tools.addEventListener('click', () => showTools(toolsPanel.hidden));
    doc.addEventListener('pointerdown', event => {
      if (!toolsPanel.hidden && !tools.contains(event.target) && !toolsPanel.contains(event.target)) showTools(false);
    });
    doc.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || toolsPanel.hidden || event.defaultPrevented) return;
      event.preventDefault();
      showTools(false);
      tools.focus();
    });
    function navigate(action) {
      if (miniWindow !== win || read().navigationBlocked) return;
      Promise.resolve().then(action).catch(error => {
        if (miniWindow === win) notify(error.message || '곡을 열지 못했어요.');
      });
    }
    panel.context.addEventListener('change', () => navigate(() => selectTeacher(panel.context.value)));
    panel.back.addEventListener('click', () => navigate(() => selectTeacher(read().returnTeacherId)));
    panel.warmButton.addEventListener('click', () => {
      if (!read().warmup) navigate(() => selectWarmup(null));
    });
    panel.playlist.addEventListener('click', event => {
      const track = event.target.closest('[data-mini-track]');
      if (track && !track.disabled) navigate(() => selectWarmup(track.dataset.miniTrack));
    });
    el('mini-main-window').addEventListener('click', () => host.focus());
    for (const field of panel.counts) {
      field.addEventListener('focus', () => field.select());
      field.addEventListener('blur', () => commitCount(field));
      field.addEventListener('keydown', event => {
        if (event.isComposing || !['Enter','Escape'].includes(event.key)) return;
        event.preventDefault();
        if (event.key === 'Escape') field.value = field.dataset.saved;
        field.blur();
      });
    }
    const form = panel.editor, start = el('mini-start'), end = el('mini-end'), errorText = el('mini-week-error');
    const submit = form.querySelector('[type=submit]');
    function clearError() {
      errorText.hidden = true;
      errorText.textContent = '';
      start.removeAttribute('aria-invalid');
      end.removeAttribute('aria-invalid');
    }
    for (const edit of panel.edits) {
      edit.addEventListener('click', () => {
        const index = Number(edit.dataset.miniEditWeek);
        const state = read(), range = state.ranges[index];
        if (state.navigationBlocked || state.warmup || !range || panel.editorTarget?.saving) return;
        closeWeekEditor(panel);
        const row = edit.parentElement;
        panel.editorTarget = {owner:state.teacherId, track:state.trackId, index, selectedWeek:state.selectedWeek,
          start:range.start, end:range.end, saving:false};
        start.value = formatWeekField(range.start);
        end.value = range.end == null ? '' : formatWeekField(range.end);
        clearError();
        form.setAttribute('aria-label', (index + 1) + '주차 시간 수정');
        row.append(form);
        edit.setAttribute('aria-expanded', 'true');
        row.querySelector('[data-mini-week]').inert = true;
        start.readOnly = end.readOnly = false;
        submit.removeAttribute('aria-disabled');
        form.hidden = false;
        start.focus({preventScroll:true});
        start.select();
        form.scrollIntoView({block:'nearest'});
      });
    }
    form.addEventListener('input', clearError);
    el('mini-week-cancel').addEventListener('click', () => {
      if (!panel.editorTarget?.saving) closeWeekEditor(panel, true);
    });
    form.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.isComposing && !panel.editorTarget?.saving) {
        event.preventDefault();
        closeWeekEditor(panel, true);
      }
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const target = panel.editorTarget, state = read();
      if (!target || target.saving || state.navigationBlocked || state.warmup ||
          state.teacherId !== target.owner || state.trackId !== target.track || state.selectedWeek !== target.selectedWeek) return;
      target.saving = true;
      start.readOnly = end.readOnly = true;
      submit.setAttribute('aria-disabled','true');
      clearError();
      try {
        await saveWeekRange(target.owner, target.track, target.index, start.value, end.value);
        if (miniWindow === win && panel.editorTarget === target) {
          closeWeekEditor(panel, true);
          notify((target.index + 1) + '주차 시간을 저장했어요.');
        }
      } catch (error) {
        if (miniWindow === win && panel.editorTarget === target) {
          errorText.textContent = error.message || '주차 시간을 저장하지 못했어요.';
          errorText.hidden = false;
          const field = form.elements.namedItem(error.weekField);
          if (field) { field.setAttribute('aria-invalid','true'); field.focus(); field.select(); }
        }
      } finally {
        target.saving = false;
        if (panel.editorTarget === target) {
          start.readOnly = end.readOnly = false;
          submit.removeAttribute('aria-disabled');
        }
        if (miniWindow === win) sync();
      }
    });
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
      [el('mini-marker'), '#add-stop-marker'],
      [el('mini-previous'), '#previous-track'], [el('mini-next'), '#next-track'],
      [el('mini-auto-next'), '#warmup-auto-next'], [el('mini-repeat'), '#loop']
    ]);
    const weeks = [...doc.querySelectorAll('[data-mini-week]')];
    const rates = [...doc.querySelectorAll('[data-mini-rate]')];
    for (const target of weeks) buttons.set(target, '[data-week="'+target.dataset.miniWeek+'"]');
    for (const target of rates) buttons.set(target, '[data-rate="'+target.dataset.miniRate+'"]');

    view = {play,buttons,time:el('mini-time'),context:el('mini-context'),song:el('mini-song'),
      artist:el('mini-artist'),cover:el('mini-cover'),wallClock:el('mini-wall-clock'),
      railHeading:el('mini-rail-heading'),playlist:el('mini-warmup-list'),warmButton:el('mini-warmup'),back:el('mini-return'),
      editor:el('mini-week-editor'),feedback:el('mini-feedback'),
      counts:[...doc.querySelectorAll('[data-mini-attendance]')],edits:[...doc.querySelectorAll('[data-mini-edit-week]')],
      range:el('mini-range'),state:el('mini-state'),weeks:el('mini-weeks'),duration:el('mini-duration'),
      main:doc.querySelector('main'),lessonActions:el('mini-lesson-actions'),warmupActions:el('mini-warmup-actions'),
      marker:el('mini-marker'),previous:el('mini-previous'),next:el('mini-next'),nextInfo:el('mini-next-info'),
      envelope:el('mini-envelope'),envelopeValue:el('mini-envelope-value'),soundContext:el('mini-sound-context'),
      channels:[['volume','mini-volume','mini-volume-label'],['wave-track-volume','mini-track-volume','mini-track-volume-label']]
        .map(([source,slider,output]) => [owner.getElementById(source),el(slider),el(output)]),
      cueNote:el('mini-cue-note'),feedbackUntil:0};
    if (practice) view.practice = createLessonPractice({...practice, onError:notify, host:el('mini-lesson-practice'),
      template:owner.getElementById('lesson-practice-template')});
    view.art = el('mini-art');
    view.trackCopy = view.song.closest('.track-copy');
    view.reveals = new Map();
    view.reduce = win.matchMedia('(prefers-reduced-motion: reduce)');
    view.motionPreferenceChanged = event => { if (event.matches) stopReveals(); };
    view.reduce.addEventListener('change', view.motionPreferenceChanged);
    view.waveform = createMiniWaveform(doc, readWave, seekWave, formatWaveTime);
    const themeObserver = new host.MutationObserver(refreshTheme);
    themeObserver.observe(owner.documentElement, {attributes:true,attributeFilter:['style']});
    view.themeObserver = themeObserver;
    view.coverObserver = new host.MutationObserver(syncCover);
    view.coverObserver.observe(sourceCover, {attributes:true, attributeFilter:['src']});
    view.coverObserver.observe(sourceArt, {attributes:true, attributeFilter:['style','data-disc-inserted']});
    syncCover();
    bindMiniControls(win, view);
    // The opener's animation frames can be suspended while another app is in front.
    view.timer = win.setInterval(refreshClock, 200);
    for (const [target, selector] of buttons) {
      target.addEventListener('click', () => {
        if (miniWindow !== win || target.disabled || target.closest('[hidden]') || read().blocked) return;
        view.feedbackUntil = 0;
        owner.querySelector(selector)?.click();
        if (selector === '#add-stop-marker' && view && owner.getElementById('toast').classList.contains('show')) {
          notify(owner.getElementById('toast').textContent);
        }
      });
    }
    // The floating controls operate the original deck, including its per-track save.
    for (const [source, slider] of view.channels) {
      const perTrack = source.id === 'wave-track-volume';
      // Some WebKit versions reverse Home/End or arrows on an RTL vertical range.
      slider.addEventListener('keydown', event => {
        // Vertical arrows are reserved for the current track, even on the master fader.
        if (volumeStep(event)) {event.preventDefault(); return;}
        if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || slider.disabled) return;
        // WebKit can skip range inputs in its native Tab order. Let Tab leave at either end.
        if (event.key === 'Tab') {
          const sliders = view.channels.map(channel => channel[1]).filter(input => !input.disabled);
          const neighbor = sliders[sliders.indexOf(slider) + (event.shiftKey ? -1 : 1)];
          if (neighbor) {event.preventDefault();neighbor.focus({preventScroll:true});}
          return;
        }
        if (event.shiftKey) return;
        const value = slider.valueAsNumber;
        const values = {Home:0, End:100};
        if (!Object.hasOwn(values, event.key)) return;
        event.preventDefault();
        slider.value = String(Math.min(100, Math.max(0, values[event.key])));
        if (slider.valueAsNumber !== value) for (const type of ['input','change']) slider.dispatchEvent(new win.Event(type,{bubbles:true}));
      });
      let drag = null;
      slider.addEventListener('pointerdown', () => { if (perTrack) drag = {track:read().trackId}; });
      for (const type of ['input','change']) slider.addEventListener(type, () => {
        const state = read();
        if (miniWindow === win && !state.blocked && !source.disabled && (!drag || drag.track === state.trackId)) {
          source.value = slider.value;
          source.dispatchEvent(new host.Event(type, {bubbles:true}));
        }
        syncVolume();
      });
      // Keep the identity through the last change, even on engines that dispatch it after pointerup.
      if (perTrack) {
        for (const event of ['pointerup','pointercancel']) win.addEventListener(event, () => {
          const active = drag;
          win.setTimeout(() => {
            if (drag === active) drag = null;
            if (active && miniWindow === win) source.dispatchEvent(new host.Event('blur'));
          }, 0);
        });
        slider.addEventListener('blur', () => source.dispatchEvent(new host.Event('blur')));
      }
    }
    const fadeSource=owner.getElementById('fade-monitor'),trackLevel=owner.getElementById('wave-track-volume');
    view.soundObserver = new host.MutationObserver(records => {
      if (!view || miniWindow !== win) return;
      if (records.some(record => record.target === fadeSource)) syncSound();
      if (records.some(record => record.target === trackLevel)) syncVolume();
    });
    view.soundObserver.observe(fadeSource, {attributes:true,attributeFilter:['aria-valuenow','aria-valuetext','data-phase']});
    view.soundObserver.observe(trackLevel, {attributes:true,attributeFilter:['aria-valuetext']});
    const editingControls = () => view?.practice?.editorOpen() || view?.editor.contains(doc.activeElement);
    const channelFocused = event => view?.channels.some(([,slider]) => event.target === slider || doc.activeElement === slider);
    win.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.repeat || event.metaKey || event.altKey || event.ctrlKey ||
          event.shiftKey || event.isComposing || miniWindow !== win || editingControls() ||
          event.target?.matches?.('input:not([type=range]),select,textarea,[contenteditable=true]')) return;
      const key = event.key.toLowerCase();
      if (key !== 'm' && key !== 'l') return;
      const state = read();
      if (state.blocked || (state.warmup && key === 'm')) return;
      event.preventDefault();
      if (key === 'm') {
        owner.getElementById('add-stop-marker').click();
        if (owner.getElementById('toast').classList.contains('show')) notify(owner.getElementById('toast').textContent);
      } else owner.getElementById('loop').click();
    });
    bindPlaybackSpace(win, onPlaybackSpace || (() => play.click()), () => miniWindow === win && !editingControls());
    bindLessonShortcuts(win, {
      available: event => miniWindow === win && !doc.activeElement?.matches?.('[data-practice-end]') && !editingControls() && !read().blocked && (event.key === 'Tab' ? !channelFocused(event) : !read().warmup),
      volumeAvailable: () => miniWindow === win && !doc.activeElement?.matches?.('[data-practice-end]') && !editingControls() && !read().blocked,
      volumeTarget: () => read().trackId, finishVolume: finishTrackVolume,
      selectWeek: index => weeks[index]?.click(),
      toggleRate: () => rates.find(target => target.getAttribute('aria-pressed') !== 'true')?.click(),
      adjustVolume: (step,event) => {
        const value = adjustTrackVolume(step,event);
        if (value !== null) {syncVolume(); notify('곡 음량 ' + value + '%');}
      }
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
        ? await api.requestWindow({width:574, height:292})
        : host.open('', '_blank', 'popup=yes,width=574,height=292,resizable=yes');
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
