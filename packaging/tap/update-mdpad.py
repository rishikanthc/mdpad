#!/usr/bin/env python3
"""Install in homebrew-tap/.github/scripts with mdpad.rb.in beside it."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import urllib.request

REPO = 'rishikanthc/mdpad'

def release_info(tag=None):
    if tag and not re.fullmatch(r'v\d+\.\d+\.\d+', tag):
        raise ValueError('Expected a stable vMAJOR.MINOR.PATCH tag')
    endpoint = f'repos/{REPO}/releases/' + (f'tags/{tag}' if tag else 'latest')
    return json.loads(subprocess.check_output(['gh', 'api', endpoint], text=True))

def prepare(release, template, digest):
    tag = release['tag_name']
    if release.get('draft') or release.get('prerelease') or not re.fullmatch(r'v\d+\.\d+\.\d+', tag):
        raise ValueError('Only published stable releases can update the formula')
    version = tag[1:]
    filename = f'mdpad-{version}.tar.gz'
    expected = f'https://github.com/{REPO}/releases/download/{tag}/{filename}'
    assets = {a['name']: a['browser_download_url'] for a in release['assets']}
    if assets.get(filename) != expected or assets.get(f'mdpad-{version}.sha256') != expected.removesuffix('.tar.gz') + '.sha256':
        raise ValueError('Missing or unexpected release asset URLs')
    archive_hash = digest(expected)
    if not re.fullmatch(r'[a-f0-9]{64}', archive_hash):
        raise ValueError('Invalid archive checksum')
    formula = template.replace('@URL@', expected).replace('@VERSION@', version).replace('@SHA256@', archive_hash)
    return version, formula

def digest(url):
    sha = hashlib.sha256()
    with urllib.request.urlopen(url, timeout=60) as response:
        while chunk := response.read(1024 * 1024):
            sha.update(chunk)
    checksum_url = url.removesuffix('.tar.gz') + '.sha256'
    with urllib.request.urlopen(checksum_url, timeout=30) as response:
        expected = response.read(1024).decode().strip().split()
    if expected != [sha.hexdigest(), url.rsplit('/', 1)[1]]:
        raise ValueError('Archive does not match the release checksum')
    return sha.hexdigest()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--tag')
    args = parser.parse_args()
    template = Path(__file__).with_name('mdpad.rb.in').read_text()
    version, formula = prepare(release_info(args.tag), template, digest)
    target = Path('Formula/mdpad.rb')
    old = target.read_text() if target.exists() else ''
    previous = re.search(r'^  version "(\d+\.\d+\.\d+)"$', old, re.M)
    if previous and tuple(map(int, previous[1].split('.'))) > tuple(map(int, version.split('.'))):
        raise ValueError('Refusing to downgrade the formula')
    changed = old != formula
    if changed:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(formula)
    if os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
            output.write(f'version={version}\nchanged={str(changed).lower()}\n')
    print(f'mdpad {version}: {"updated" if changed else "already current"}')

if __name__ == '__main__':
    main()
