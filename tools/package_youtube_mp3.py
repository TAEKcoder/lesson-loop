"""Build the small, source-only Lesson Loop helper archive, or verify it in CI."""
import argparse
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_STORED

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / 'tools' / 'youtube-mp3'
ASSET = Path('assets/youtube-mp3-v2/lesson-loop-mp3-helper.zip')
ARCHIVE = ROOT / 'dist' / ASSET
# Never traverse the helper folder: downloaded tools, test music, local configuration
# and user media must never become public when generating a release.
MEMBERS = (
    'README.txt', 'Install-macOS.command', 'Remove-macOS.command', 'macos_autostart.py',
    'Install-Windows.cmd', 'Remove-Windows.cmd', 'install_windows.py',
    'Start-macOS.command', 'Start-Windows.cmd', 'helper.py', 'helper.html', 'helper.css', 'helper.js',
)


def archive_bytes(directory=SOURCES):
    output = BytesIO()
    with ZipFile(output, 'w', compression=ZIP_STORED) as archive:
        for name in MEMBERS:
            src = directory / name
            if src.is_symlink() or not src.is_file():
                raise ValueError(f'Missing or non-regular helper source: {name}')
            data = src.read_text(encoding='utf-8')
            if name.endswith('.cmd'):
                data = data.replace('\n', '\r\n')
                data.encode('ascii')  # Must run regardless of the Windows code page.
            # Fixed timestamps, modes and separators give byte-identical builds on
            # all three operating systems and make the macOS launcher executable.
            info = ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (0o100755 if name.endswith('.command') else 0o100644) << 16
            archive.writestr(info, data.encode('utf-8'))
    return output.getvalue()


def check_archive():
    if ARCHIVE.is_symlink() or not ARCHIVE.is_file() or ARCHIVE.read_bytes() != archive_bytes():
        raise ValueError('Rebuild the helper with python3 tools/package_youtube_mp3.py')
    return ARCHIVE


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='require the checked-in ZIP to match all sources')
    if parser.parse_args().check:
        check_archive()
    else:
        ARCHIVE.parent.mkdir(exist_ok=True, parents=True)
        ARCHIVE.write_bytes(archive_bytes())
    print(ARCHIVE)
