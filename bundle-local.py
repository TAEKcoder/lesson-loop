"""Build a private, self-contained player without changing deployable sources."""
from pathlib import Path
import base64
import re
import argparse
import json

root = Path(__file__).parent
parser = argparse.ArgumentParser(description='Build a standalone Lesson Loop player.')
parser.add_argument('--demo', action='store_true', help='Start with the fictional library and omit private media.')
parser.add_argument('--output', type=Path, default=root / 'Lesson Loop.html')
args = parser.parse_args()
source = root / 'next' if (root / 'next/index.html').exists() else root / 'dist'
html = (source / 'index.html').read_text(encoding='utf-8')
# The install manifest belongs to the hosted app. The standalone file embeds its icon below.
html = html.replace('<link rel="manifest" href="../../manifest.webmanifest">\n', '')
css = re.sub(r"@import url\([^)]*\);?", '', (source / 'styles.css').read_text(encoding='utf-8'), count=1)


def inline_module(name):
    """Flatten this app's local declaration modules into one module scope."""
    path = source / name
    if not path.exists():
        return ''
    code = path.read_text(encoding='utf-8')
    code = re.sub(r'^import\b[\s\S]*?;\s*\n', '', code, flags=re.M)
    code = re.sub(r'^export\s+(?=(?:async\s+)?(?:function|class|const|let|var)\b)', '', code, flags=re.M)
    code = re.sub(r'^export default [A-Za-z_$][\w$]*;\s*$', '', code, flags=re.M)
    if re.search(r'^\s*(?:import|export)\s', code, flags=re.M):
        raise ValueError(f'Unhandled module declaration in {path.name}')
    return code


worklet_bootstrap = ''
output_stage = inline_module('output-stage.js')
if output_stage:
    # The worklet remains a distinct module and receives the exact original UTF-8
    # bytes, including its exports and processor registration. Only the window
    # copy's relative URL is replaced; file:// cannot resolve sibling modules.
    encoded_worklet = base64.b64encode((source / 'output-stage.js').read_bytes()).decode('ascii')
    # Chromium's AudioWorklet loader rejects blob:null URLs from a local file.
    worklet_bootstrap = f'const BUNDLED_OUTPUT_WORKLET_URL = "data:text/javascript;base64,{encoded_worklet}";'
    output_stage, count = re.subn(
        r"new URL\(['\"]\./output-stage\.js['\"],\s*import\.meta\.url\)\.href",
        'BUNDLED_OUTPUT_WORKLET_URL', output_stage,
    )
    if count != 1:
        raise ValueError('Expected exactly one output-stage AudioWorklet module URL')

def scoped_module(filename, exports):
    names = ', '.join(exports)
    return f'const {{ {names} }} = (() => {{\n' + inline_module(filename) + f'\nreturn {{ {names} }}; }})();'

# Include the same official, redistributable practice track in the offline edition.
# A relative fetch cannot find the shared Pages asset next to a standalone file.
practice_module = scoped_module('test-track.js', ['loadTestTrack','TEST_TRACK_FILE_NAMES'])
practice_url = "new URL('../../assets/test-track-v1/test-track.mp3', import.meta.url).href"
if practice_module.count(practice_url) != 1:
    raise ValueError('Expected exactly one shared practice track URL')
practice_recording = root / 'dist/assets/test-track-v1/test-track.mp3'
practice_data = base64.b64encode(practice_recording.read_bytes()).decode('ascii')
practice_module = practice_module.replace(practice_url, "'data:audio/mpeg;base64," + practice_data + "'")

modules = [
    worklet_bootstrap,
    inline_module('audio-source.js'),
    output_stage,
    inline_module('native-output.js'),
    scoped_module('stop-reverb.js', ['createStopReverb','STOP_TOTAL_SECONDS','STOP_DRY_SECONDS']),
    inline_module('audio-engine.js'),
    inline_module('storage.js'),
    scoped_module('playback-shortcut.js', ['bindPlaybackSpace','bindLessonShortcuts','volumeStep']),
    scoped_module('waveform-bars.js', ['createWaveformSampler','paintWaveformBar']),
    scoped_module('mini-waveform.js', ['createMiniWaveform']),
    scoped_module('mini-player.js', ['createMiniPlayer']),
    scoped_module('week-attendance.js', ['renderWeekGrid']),
    scoped_module('sidebar-layout.js', ['bindSidebarLayout']),
    scoped_module('desktop-tools.js', ['bindDesktopTools']),
    scoped_module('guided-tour.js', ['startGuidedTour']),
    scoped_module('boop-sample.js', ['createBoopBuffer','BOOP_DURATION_SECONDS']),
    practice_module,
    scoped_module('aux-standby.js', ['createAuxStandby','AUX_INTERVAL_MS']),
    scoped_module('view-motion.js', ['createViewMotion']),
    scoped_module('interaction-motion.js', ['bindInteractionMotion','revealWeekSelection','changeDialogPanel']),
    scoped_module('player-mode-motion.js', ['createPlayerModeMotion']),
    scoped_module('shortcut-feedback.js', ['createShortcutFeedback']),
    scoped_module('fade-monitor.js', ['createFadeMonitor']),
    scoped_module('music-output-meter.js', ['musicOutputSection','monitorMusicOutput','monitorAuxOutput']),
    scoped_module('wave-trim.js', ['createWaveTrim']),
    scoped_module('week-markers.js', ['getWeekStopMarkers','selectWeekStopMarker','removeWeekStopMarker','moveWeekStopMarker','reconcileWeekMarkers','validWeekMarkers']),
    scoped_module('marker-gestures.js', ['bindMarkerGestures']),
    scoped_module('manual-cover.js', ['fetchManualCover','validManualCover','manualCoverBlob']),
    scoped_module('cover-link-editor.js', ['createCoverLinkEditor']),
    inline_module('library-model.js'),
    scoped_module('class-schedule.js', ['groupClassesByDay','schedulePickerValues']),
    scoped_module('track-identity.js', ['readTrackIdentity','readAlbumArt','trackFileTitle','coverFileIdentity','artworkIdentity','matchedFilenameTags']),
    scoped_module('online-cover.js', ['findOnlineCover','readCachedOnlineCover','getCoverCredit']),
    scoped_module('art-palette.js', ['applyAlbumPalette','resetAlbumPalette']),
    scoped_module('album-cover-display.js', ['createAlbumCoverDisplay']),
    scoped_module('image-ocr.js', ['recognizeLessonImages']),
    scoped_module('youtube-import.js', ['createYouTubeImport']),
    scoped_module('material-import-store.js', ['commitMaterialImport']),
    scoped_module('material-import-dialog.js', ['openMaterialImport','readManualWeeks','enableWeekTimeShortcuts','formatWeekField','parseWeekTime']),
    scoped_module('lesson-practice-ui.js', ['createLessonPractice']),
    scoped_module('class-home.js', ['createClassHome']),
    scoped_module('class-management.js', ['openClassManager']),
    scoped_module('playback-plan.js', ['effectivePlaybackRange','effectiveLessonStop','effectiveLessonPracticeRange','fitsPracticeEnd','usablePracticeCuts','nextWarmup','rangesBeyondDuration']),
    'const { analyzeSilence } = (() => {\n' + inline_module('silence-analysis.js') + '\nreturn { analyzeSilence }; })();',
    'const { WarmupQueue } = (() => {\n' + inline_module('warmup-controller.js') + '\nreturn { WarmupQueue }; })();',
]
app = inline_module('app.js')
restore_seed = '''else {
      const bundled=JSON.parse(document.getElementById('bundled-backup').textContent);
      library=bundled.library;
      const entries=bundled.audio.map(item=>{const raw=atob(item.data.split(',')[1]);return {id:item.id,blob:new Blob([Uint8Array.from(raw,ch=>ch.charCodeAt(0))],{type:item.type||'audio/mpeg'})};});
      await restoreLibrary(library,entries);
    }'''
if app.count('else await saveLibrary(library);') != 1:
    raise ValueError('Expected exactly one initial library save for bundled audio restoration')
modules.append(app if args.demo else app.replace('else await saveLibrary(library);', restore_seed, 1))
script = '\n'.join(modules).replace('</script', '<\\/script')
backup_markup = ''
if not args.demo:
    backup = (root / '11월-수업-음원포함.lessonloop').read_text(encoding='utf-8')
    backup_markup = '<script type="application/json" id="bundled-backup">' + backup.replace('</', '<\\/') + '</script>'
ocr_dir = root / 'dist/assets/ocr-v1'
ocr_files = ('worker.min.js','tesseract-core-lstm.wasm.js','kor.traineddata.gz','eng.traineddata.gz')
ocr_pack = {name:base64.b64encode((ocr_dir / name).read_bytes()).decode('ascii') for name in ocr_files}
for name in ('LICENSE.txt','worker.min.js.LICENSE.txt','SOURCES.txt'):
    ocr_pack[name] = (ocr_dir / name).read_text(encoding='utf-8')
ocr_markup = '<script type="application/json" id="lesson-ocr-assets">' + json.dumps(ocr_pack).replace('</', '<\\/') + '</script>'
for stylesheet in ('material-import.css', 'player-theme.css', 'wave-trim.css', 'class-home.css', 'fade-monitor.css', 'player-mode-motion.css', 'view-motion.css', 'interaction-motion.css', 'brand-playback.css', 'sidebar-layout.css', 'compact-player.css', 'guided-tour.css', 'vertical-mixer.css', 'desktop-layout.css', 'desktop-weeks.css', 'desktop-tools.css', 'playback-controls.css'):
    html = html.replace(f'<link rel="stylesheet" href="{stylesheet}">', '<style>' + (source / stylesheet).read_text(encoding='utf-8') + '</style>')
icon = base64.b64encode((source / 'icon.svg').read_bytes()).decode('ascii')
html, asset_count = re.subn(
    r'<link rel="icon" href="icon\.svg" type="image/svg\+xml"><link rel="stylesheet" href="styles\.css">',
    lambda _: '<link rel="icon" href="data:image/svg+xml;base64,' + icon + '"><style>' + css + '</style>',
    html,
)
if asset_count != 1:
    raise ValueError('Expected exactly one local icon and stylesheet pair')
html, script_count = re.subn(
    r'<script type="module" src="app\.js(?:\?[^\"]*)?"></script>',
    lambda _: backup_markup + ocr_markup + '<script type="module">' + script + '</script>',
    html,
)
if script_count != 1:
    raise ValueError('Expected exactly one app module entry point')
html = re.sub(r'<script[^>]+src=[\"\'](?:\./|/)?release-manager\.js[^>]*></script>', '', html)
html = html.replace('</body>', '<script>const b=document.getElementById("apply-update");if(b)b.onclick=()=>{document.getElementById("update-status").textContent="로컬 파일은 새 파일을 열어 업데이트하세요.";};</script></body>')
output = args.output
# Write UTF-8 with LF line endings on every OS.
output.write_bytes(html.encode('utf-8'))
print(f'{output} ({output.stat().st_size:,} bytes)')
