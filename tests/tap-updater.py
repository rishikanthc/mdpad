import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
from io import BytesIO
import hashlib

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('updater', ROOT / 'packaging/tap/update-mdpad.py')
updater = importlib.util.module_from_spec(spec)
spec.loader.exec_module(updater)

class TapUpdater(unittest.TestCase):
    def release(self):
        base = 'https://github.com/rishikanthc/mdpad/releases/download/v1.2.3/mdpad-1.2.3'
        return {'tag_name':'v1.2.3', 'draft':False, 'prerelease':False, 'assets':[
            {'name':'mdpad-1.2.3.tar.gz','browser_download_url':base+'.tar.gz'},
            {'name':'mdpad-1.2.3.sha256','browser_download_url':base+'.sha256'}]}
    def test_formula(self):
        template = (ROOT / 'packaging/mdpad.rb.in').read_text()
        self.assertEqual(template, (ROOT / 'packaging/tap/mdpad.rb.in').read_text())
        version, formula = updater.prepare(self.release(), template, lambda _: 'a' * 64)
        self.assertEqual(version, '1.2.3')
        self.assertIn('sha256 "' + 'a' * 64 + '"', formula)
        self.assertIn('mdpad open', formula)
        self.assertNotIn('@VERSION@', formula)
    def test_rejects_unpublished_or_wrong_assets(self):
        for field in ['draft', 'prerelease']:
            release = self.release(); release[field] = True
            with self.assertRaises(ValueError): updater.prepare(release, '', lambda _: 'a' * 64)
        release = self.release(); release['assets'][0]['browser_download_url'] = 'https://other.example/archive'
        with self.assertRaises(ValueError): updater.prepare(release, '', lambda _: 'a' * 64)
    def test_invalid_tag(self):
        with self.assertRaises(ValueError): updater.release_info('v1.2.3; echo bad')
    def test_download_checksum(self):
        archive = b'example release archive'
        checksum = hashlib.sha256(archive).hexdigest()
        url = self.release()['assets'][0]['browser_download_url']
        for expected, valid in [(checksum, True), ('0' * 64, False)]:
            with patch.object(updater.urllib.request, 'urlopen', side_effect=[
                BytesIO(archive), BytesIO(f'{expected}  mdpad-1.2.3.tar.gz\n'.encode())
            ]):
                if valid:
                    self.assertEqual(updater.digest(url), checksum)
                else:
                    with self.assertRaises(ValueError): updater.digest(url)

if __name__ == '__main__': unittest.main()
