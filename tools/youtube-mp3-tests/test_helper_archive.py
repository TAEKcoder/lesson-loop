import importlib.util
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

module = Path(__file__).resolve().parents[1] / 'package_youtube_mp3.py'
spec = importlib.util.spec_from_file_location('package_youtube_mp3', module)
pack = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pack)


class ArchiveTests(unittest.TestCase):
    def test_archive_is_allowlisted_reproducible_and_matches_sources(self):
        with TemporaryDirectory() as tmp:
            checkout = Path(tmp)
            for name in pack.MEMBERS:
                # Simulate Git's optional Windows checkout newline conversion.
                text = (pack.SOURCES / name).read_text(encoding='utf-8')
                (checkout / name).write_bytes(text.replace('\n', '\r\n').encode())
            (checkout / 'private.lessonloop').write_bytes(b'private')
            (checkout / 'unfinished.mp3').write_bytes(b'media')
            self.assertEqual(pack.archive_bytes(checkout), pack.check_archive().read_bytes())
            with ZipFile(BytesIO(pack.archive_bytes(checkout))) as archive:
                self.assertCountEqual(archive.namelist(), pack.MEMBERS)
                self.assertIsNone(archive.testzip())
                mac = archive.getinfo('Start-macOS.command')
                self.assertEqual((mac.external_attr >> 16) & 0o777, 0o755)
                self.assertTrue(archive.read(mac).startswith(b'#!/bin/sh\n'))
                win = archive.read('Start-Windows.cmd')
                self.assertEqual(win.count(b'\r\n'), win.count(b'\n'))
                self.assertIn('helper.py', win.decode('ascii'))
