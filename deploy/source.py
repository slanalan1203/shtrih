#!/usr/bin/env python3
"""Archive the build context using an explicit list. Never transfer local state."""
from pathlib import Path
import sys
import tarfile

root = Path(__file__).resolve().parents[1]
paths = [root / n for n in (
    'package.json', 'package-lock.json', '.npmrc', '.dockerignore', 'Dockerfile', 'tsconfig.json',
    'next.config.mjs', 'postcss.config.mjs', 'prisma.config.ts', 'playwright.config.ts',
    'playwright.ipad.config.ts', 'eslint.config.mjs',
)]
exts = {'.ts', '.tsx', '.css', '.mjs', '.svg', '.toml', '.sql', '.prisma', '.py',
        '.yaml', '.conf', '.sh', '.timer', '.service'}
for name in ['prisma', 'app', 'components', 'scripts', 'lib', 'tests', 'server', 'deploy']:
    for path in (root / name).rglob('*'):
        if path.is_file() and path.suffix in exts and not path.name.startswith('.'):
            paths.append(path)
paths.append(root / 'public' / 'notices.txt')
paths.append(root / 'tests' / 'fixtures' / 'photo.heic')
with tarfile.open(fileobj=sys.stdout.buffer, mode='w|gz', format=tarfile.GNU_FORMAT) as archive:
    for path in sorted(paths):
        assert path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(root)
        assert not any(part.startswith('.') for part in path.relative_to(root).parts[:-1])
        assert b'-----BEGIN ' + b'PRIVATE KEY' not in path.read_bytes()
        archive.add(path, path.relative_to(root).as_posix(), recursive=False)
