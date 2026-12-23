# Classroom player release rules

- New work belongs in `next/`, then a new immutable `dist/releases/<version>/` directory. Keep older published release directories intact.
- The GitHub Pages project homepage opens the latest published release on each visit. On an open player or update page, discovery only announces updates. Apply a new version there only after the user clicks Update and persist their explicit selection. The local player retains its manual update behavior.
- Keep the legacy root player stable apart from the manual update entry point. Do not reload or navigate the user's active class tab while they are teaching.
- The user has requested silent testing during class. Keep their player at volume 0, and route signal tests exclusively to a virtual audio sink. Do not restore audible volume without their instruction.
- Use an isolated preview origin for update-button and layout QA, so tests cannot alter the active class's selected release or stored library.
- Original user music stays in IndexedDB or local backup files. Never include it in published assets. QA fixtures and pages must be outside the deployable `dist/` before packaging.
- Every playback fix must cover real source timing, not only playhead UI and mocks. Preserve native 0.8x pitch and the requested rate across decoder resets.

- Layout preference: preserve the original outer teacher-sidebar and main-content layout. Place the main window’s week cards directly below the album and song details, above the playback clock and waveform. Place lesson and warmup playback modes between the main transport buttons and Pause, including in resized app windows.
- Loudness correction is opt-in and defaults to 0 dB. Do not equate a UI100% value with another app's internal output gain, and do not raise the user's current volume automatically.

- Fade visuals represent the transport envelope and follow the audio context clock. Keep them display-only; do not add fake audio signal levels or alter the audio path for animation. Keep a separate visible mute indication.

- Desktop Safari uses native HTMLAudio output and native volume fades. Reuse its authorized media element across PCM decoder resets; keep Web Audio and optional gain out of that compatibility path.
- Use changeRate() for running playback, preserving the paused source position and canceling pending resume on stop/source change. Disable source-dependent controls until preparePosition() has completed.
- Native output signal QA must enforce irreversible mute on test elements; captureStream may feed only a virtual stream recorder, never a physical output. Never unmute the active Safari classroom for testing.

- Warmup auto-next uses sequential fades and one prepared successor, never overlapping native Safari elements. Manual stop, source selection, restore, or edits must cancel pending automatic play. Invalidate prepared audio on source replacement/removal/restore.
- Trimming is non-destructive absolute source time; never rewrite original audio or shift week timestamps. Automatic silence detection only suggests a draft, and Save applies it. Keep single-track repeat separate from auto-next/list repeat.

- Stop markers are retired (STOP_MARKERS=false): no marker controls, M shortcut or marker stops; saved marker values stay untouched. "여러 주차 재생" plays one continuous span of weeks chosen on the week cards and returns to the span's first week.
- Week times are edited in place: clicking a card's start or end time (or its pencil) opens two cells over the card's own times, like the attendance count. Enter or leaving both cells saves, Escape cancels; the cells use 16px on touch screens so phones do not zoom.
- Link MP3 downloads are hidden (LINK_DOWNLOAD=false) because converter sites can carry malware: no empty-player, playlist or settings entry. Keep the module and its tests; flip the flag only when asked.
- The shared release manager shows the what-is-new dialog when an outdated player opens, and checks again (at most every 5 minutes) when a button outside `#player-card` is pressed, so a tab left open also learns of a release. Never show it while `#player-card.is-playing`, over another dialog, or from the player's own controls. It only invites the click: never pin, navigate or call the transport hook from it. “나중에” keeps that release quiet for 12 hours in the tab, and initial focus stays on the dialog so Space cannot press Update.
- Every new `dist/release.json` carries `highlights`: up to four `{scene,title,text}` entries in plain Korean. `scene` names a short illustration in `dist/update-announcement.js`; add one there for a new kind of feature. If any entry lacks a known scene, the dialog shows words only. Each picture plays once, and reduced-motion shows its final state.
- While a newer release is available, the shared module fills the sidebar Update button and adds a matching `#update-pill` beside “수업 메뉴” while the class menu is folded (`.sidebar-navigation[inert]`), where the sidebar button is hidden. Both call the same click-only applyUpdate. Their attention animation repeats every 4 s, stops while `#player-card.is-playing`, and is off under reduced motion.
