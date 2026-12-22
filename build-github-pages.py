"""Package release assets for a GitHub Pages project path, without private media."""
from pathlib import Path
import json
import hashlib
import re
import shutil

from tools.package_youtube_mp3 import ASSET as helper_asset, check_archive

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / 'dist'
OUTPUT = ROOT / '_site'
VERSION = re.compile(r'^[a-zA-Z0-9._-]+$')


def write_utf8(path, text):
    """Write UTF-8 with LF line endings on every OS, so a Windows build matches CI."""
    path.write_bytes(text.encode('utf-8'))


manifest = json.loads((SOURCE / 'release.json').read_text(encoding='utf-8'))
version = manifest['version']
if not VERSION.fullmatch(version) or version in {'.', '..'}:
    raise ValueError('Invalid release version')
if not (SOURCE / 'releases' / version / 'index.html').is_file():
    raise ValueError('The announced release is missing')

# This folder is generated only by this script and excluded from source control.
if OUTPUT.is_symlink():
    raise ValueError('The output folder must not be a symlink')
if OUTPUT.exists():
    if not (OUTPUT / '.lesson-loop-build').is_file():
        raise ValueError('Refusing to replace an unrecognized output folder')
    shutil.rmtree(OUTPUT)
OUTPUT.mkdir()
write_utf8(OUTPUT / '.lesson-loop-build', 'Generated GitHub Pages assets\n')
(OUTPUT / '.nojekyll').touch()

for release in sorted((SOURCE / 'releases').iterdir()):
    if not release.is_dir() or not VERSION.fullmatch(release.name):
        raise ValueError('Unexpected release entry')
    for source in release.rglob('*'):
        if source.is_symlink():
            raise ValueError('Symlinks are not deployable assets')
        if not source.is_file():
            continue
        if source.suffix.lower() not in {'.html', '.js', '.css', '.svg', '.json'}:
            raise ValueError(f'Unexpected deployable asset: {source.name}')
        relative = source.relative_to(SOURCE)
        target = OUTPUT / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        content = source.read_text(encoding='utf-8')
        if source.name == 'index.html':
            content = content.replace('src="/release-manager.js"', 'src="../../release-manager.js"')
        if source.name == 'storage.js':
            original = "const DB_NAME = 'classroom-player-v1';"
            if content.count(original) != 1:
                raise ValueError('Unexpected storage module; review the Pages namespace')
            content = content.replace(original, "const DB_NAME = 'classroom-player-v1:' + new URL('../../', import.meta.url).pathname;")
        write_utf8(target, content)

# OCR assets are shared by releases and loaded only when a screenshot is selected.
ocr_files = ('worker.min.js', 'tesseract-core-lstm.wasm.js', 'kor.traineddata.gz', 'eng.traineddata.gz',
             'LICENSE.txt', 'worker.min.js.LICENSE.txt', 'SOURCES.txt')
for name in ocr_files:
    asset = Path('assets/ocr-v1') / name
    src = SOURCE / asset
    if src.is_symlink() or not src.is_file():
        raise ValueError(f'Missing or invalid OCR asset: {name}')
    (OUTPUT / asset).parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, OUTPUT / asset)

# The test track is shared by releases and downloaded only when a teacher adds it.
for name in ('test-track.mp3', 'SOURCES.txt'):
    asset = Path('assets/test-track-v1') / name
    src = SOURCE / asset
    if src.is_symlink() or not src.is_file():
        raise ValueError(f'Missing or invalid test track asset: {name}')
    (OUTPUT / asset).parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, OUTPUT / asset)

# Older player versions link to the original manual-launch download.
previous_helper = Path('assets/youtube-mp3-v1/lesson-loop-mp3-helper.zip')
previous_zip = SOURCE / previous_helper
if previous_zip.is_symlink() or hashlib.sha256(previous_zip.read_bytes()).hexdigest() != '4aac25e929f3c2bd0ab51668877881b7ee2f5c0577cf687f9873f8cb9fd6e6c4':
    raise ValueError('The original MP3 helper archive changed')
(OUTPUT / previous_helper).parent.mkdir(parents=True, exist_ok=True)
shutil.copy2(previous_zip, OUTPUT / previous_helper)

# Publish only the verified source-only desktop helper, outside immutable player releases.
(OUTPUT / helper_asset).parent.mkdir(parents=True, exist_ok=True)
shutil.copy2(check_archive(), OUTPUT / helper_asset)

shutil.copy2(SOURCE / 'update-announcement.js', OUTPUT / 'update-announcement.js')
announcement_revision = hashlib.sha256((OUTPUT / 'update-announcement.js').read_bytes()).hexdigest()[:12]
manager = (ROOT / 'github-pages' / 'release-manager.js').read_text(encoding='utf-8')
if manager.count("update-announcement.js?v=dev'") != 1:
    raise ValueError('The release manager must name the announcement module once')
write_utf8(OUTPUT / 'release-manager.js', manager.replace("update-announcement.js?v=dev'", f"update-announcement.js?v={announcement_revision}'"))
# Earlier published versions check this file when their download dialog opens.
shutil.copy2(SOURCE / 'mp3-service.json', OUTPUT / 'mp3-service.json')
shutil.copy2(SOURCE / 'update.html', OUTPUT / 'update.html')
shutil.copy2(SOURCE / 'icon.svg', OUTPUT / 'icon.svg')
shutil.copy2(SOURCE / 'manifest.webmanifest', OUTPUT / 'manifest.webmanifest')
icon_dir = Path('assets/app-icon')
(OUTPUT / icon_dir).mkdir(parents=True, exist_ok=True)
for name in ('icon-192.png', 'icon-512.png', 'icon-maskable-512.png'):
    shutil.copy2(SOURCE / icon_dir / name, OUTPUT / icon_dir / name)
manifest['url'] = f'releases/{version}/index.html'
write_utf8(OUTPUT / 'release.json', json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')

# Refresh the launcher script on changes even when the player release number stays the same.
launcher_revision = hashlib.sha256((OUTPUT / 'release-manager.js').read_bytes()).hexdigest()[:12]
write_utf8(OUTPUT / 'index.html', f'''<!doctype html>
<html lang="ko" data-release="bootstrap" data-initial-release="{version}">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#151b17"><link rel="icon" href="./icon.svg">
<link rel="manifest" href="./manifest.webmanifest">
<title>Lesson Loop · 수업용 음악 플레이어</title>
<style>body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#151b17;color:#edf5e8;font:17px system-ui;line-height:1.7}}main{{max-width:520px;padding:30px}}button{{font:inherit;padding:12px 20px;background:#cbef9d;color:#172810;border:0;border-radius:7px;cursor:pointer}}a{{color:#cbef9d}}</style>
<main><h1>Lesson Loop</h1><p id="update-status" role="status">플레이어를 준비하고 있습니다.</p><p id="update-summary"></p><button id="apply-update" type="button">플레이어 열기</button><noscript><p>플레이어를 사용하려면 JavaScript를 켜 주세요.</p></noscript></main>
<script type="module" src="./release-manager.js?v={launcher_revision}"></script></html>''')
print(f'GitHub Pages release {version} packaged in {OUTPUT}')
