"""Build the two Foundry release assets without changing the working tree's manifest."""
import argparse
import json
import re
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
REPOSITORY = 'bingyuanshangdexianmiao/Error-log'


def package(out, tag=None, repository=REPOSITORY):
    source = ROOT / 'module.json'
    manifest = json.loads(source.read_bytes())
    version = manifest['version']
    if not re.fullmatch(r'(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}', version):
        raise ValueError('Expected stable version MAJOR.MINOR.PATCH')
    expected_tag = f'v{version}'
    if tag is not None and tag != expected_tag:
        raise ValueError(f'{tag!r} does not match manifest version: expected {expected_tag}')
    base = f'https://github.com/{repository}'
    for field, expected in {
        'id': 'Error-log', 'url': base,
        'manifest': f'{base}/releases/latest/download/module.json',
        'download': f'{base}/releases/download/{expected_tag}/Error-log.zip',
    }.items():
        if manifest.get(field) != expected:
            raise ValueError(f'module.json: expected {field} = {expected!r}')

    files = {'module.json': source}
    for folder in ('scripts', 'styles', 'templates'):
        for path in sorted((ROOT / folder).rglob('*')):
            if path.is_symlink():
                raise ValueError(f'Unexpected symlink: {path}')
            if path.is_file():
                files[path.relative_to(ROOT).as_posix()] = path
    required = {'scripts/main.js', 'styles/style.css', 'templates/log-viewer.html'}
    for field in ('esmodules', 'scripts', 'styles'):
        required.update(manifest.get(field, []))
    missing = required.difference(files)
    if missing:
        raise ValueError(f'Missing runtime files: {sorted(missing)}')

    out = out.resolve()
    if out == ROOT or any(out.is_relative_to(ROOT / d) for d in ('scripts', 'styles', 'templates')):
        raise ValueError('Use a separate output directory')
    out.mkdir(parents=True, exist_ok=True)
    archive = out / 'Error-log.zip'
    with ZipFile(archive, 'w', compression=ZIP_DEFLATED) as z:
        for name, path in files.items():
            z.write(path, name)
    asset = out / 'module.json'
    asset.write_bytes(source.read_bytes())
    with ZipFile(archive) as z:
        if z.testzip() or z.namelist() != list(files) or z.read('module.json') != asset.read_bytes():
            raise ValueError('Release ZIP failed content/manifest verification')
    print(f'Verified {expected_tag}: {archive} ({len(files)} files), {asset}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--tag', help='Must match v<module.json version>')
    parser.add_argument('--repository', default=REPOSITORY, help='owner/repository used in release URLs')
    parser.add_argument('--out', type=Path, required=True, help='Dedicated output directory')
    args = parser.parse_args()
    package(args.out, args.tag, args.repository)
