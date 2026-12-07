"""Installer regression tests isolated from the account's login items and real helper."""
import importlib.util
from pathlib import Path
import plistlib
import tempfile
import unittest
from unittest import mock

module = Path(__file__).resolve().parents[1] / 'youtube-mp3/macos_autostart.py'
spec = importlib.util.spec_from_file_location('mac_autostart', module)
mac = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mac)


class MacInstall(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.home = Path(temporary.name)
        self.service = self.home / 'Application Support/MP3 도우미/service'
        self.agent = self.home / 'LaunchAgents' / (mac.LABEL + '.plist')
        self.patch('SERVICE', self.service)
        self.patch('MARK', self.service / '.lesson-loop-owner')
        self.patch('AGENT', self.agent)

    def patch(self, attr, value):
        patch = mock.patch.object(mac, attr, value)
        self.addCleanup(patch.stop)
        return patch.start()

    def test_install_reinstall_and_remove(self):
        # Emulate only the system operations. Real resource files and the launch plist use temporary paths.
        active = False
        actions = []
        def launch(args, check):
            nonlocal active
            actions.append(args[1])
            if args[1] == 'bootstrap':
                active = True
            if args[1] == 'bootout':
                active = False
        self.patch('registered_job', lambda: 321 if active else None)
        self.patch('listening', lambda: active)
        self.patch('ready', lambda: active)
        self.patch('prepare_tools', lambda: None)
        with mock.patch.object(mac.subprocess, 'run', launch):
            mac.install()
            mac.install()
            self.assertEqual(actions, ['enable', 'bootstrap'])
            data = plistlib.loads(self.agent.read_bytes())
            self.assertTrue(data['RunAtLoad'])
            self.assertEqual(data['ProgramArguments'][-1], str(self.service / 'helper.py'))
            self.assertEqual((self.service / 'helper.py').read_bytes(), (mac.HERE / 'helper.py').read_bytes())
            (self.service / 'keep.txt').write_text('user file')
            mac.remove()
        self.assertFalse(self.agent.exists())
        self.assertEqual(actions[-1], 'bootout')
        self.assertEqual((self.service / 'keep.txt').read_text(), 'user file')

    def test_unknown_directory_and_listener_are_preserved(self):
        self.service.mkdir(parents=True)
        (self.service / 'keep').touch()
        with self.assertRaises(ValueError):
            mac.remove()
        (self.service / 'keep').unlink()
        self.service.rmdir()
        self.patch('registered_job', lambda: None)
        self.patch('listening', lambda: True)
        self.patch('ready', lambda: False)
        with self.assertRaisesRegex(ValueError, '47831'):
            mac.install()
        self.assertFalse(self.agent.exists())

    def test_unrelated_login_item_is_preserved(self):
        self.agent.parent.mkdir()
        self.agent.write_bytes(plistlib.dumps({'Label': mac.LABEL, 'ProgramArguments': ['/other']}))
        with self.assertRaises(ValueError):
            mac.remove()
        self.assertTrue(self.agent.exists())
