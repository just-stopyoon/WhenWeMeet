#!/usr/bin/env python3
"""Mask session tokens in Playwright trace.zip files before CI uploads them (#44).

  python3 scripts/redact-traces.py <dir>...           redact every trace.zip under the dirs
  python3 scripts/redact-traces.py --check <dir>...   count tokens left in the upload set

A session token is randomUUID()+randomUUID() (lib/account-store.ts). Redact mode
replaces each one with a placeholder of the same length in every non-image entry
and keeps entry names, order and image bytes. A zip without tokens is left as is.
A trace.zip it cannot redact (bad zip, rewrite error, tokens left after
rewriting) is deleted, with one log line; the step still exits 0 so the other
failure files get uploaded. Values are never printed.

Check mode applies the upload rules of .github/workflows/test.yml
(actions/upload-artifact@v4: hidden files and test-artifacts/*/playwright-report/
left out) to paths relative to the current directory. It exits 2 when there are
no files or no trace.zip, 1 when any token is left, else 0.
"""
import os
import re
import sys
import zipfile
from pathlib import Path

UUID = rb'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
TOKEN = re.compile(UUID + UUID)
PLACEHOLDER = b'REDACTED_SESSION_TOKEN'.ljust(72, b'_')
IMAGE_MAGIC = (b'\x89PNG', b'\xff\xd8\xff', b'GIF8', b'RIFF')
NOT_UPLOADED = re.compile(r'^test-artifacts/[^/]+/playwright-report(/|$)')


def is_image(data):
    return data.startswith(IMAGE_MAGIC)


def count_tokens(path):
    with zipfile.ZipFile(path) as zf:
        return sum(len(TOKEN.findall(zf.read(info))) for info in zf.infolist())


def redact(path):
    """Return None when done, else the reason the file must go."""
    with zipfile.ZipFile(path) as zf:
        entries = [(info, zf.read(info)) for info in zf.infolist()]
    if not any(TOKEN.search(data) for _, data in entries):
        return None
    tmp = path.with_name(path.name + '.redacting')
    try:
        with zipfile.ZipFile(tmp, 'w') as out:
            for info, data in entries:
                out.writestr(info, data if is_image(data) else TOKEN.sub(PLACEHOLDER, data))
        if count_tokens(tmp):
            return 'tokens left after rewrite'
        os.replace(tmp, path)
        return None
    finally:
        tmp.unlink(missing_ok=True)


def redact_all(roots):
    for root in roots:
        for path in sorted(Path(root).rglob('trace.zip')) if Path(root).is_dir() else []:
            try:
                reason = redact(path)
            except Exception as error:  # any failure: drop the file rather than upload it
                reason = type(error).__name__
            if reason:
                path.unlink()
                print(f'redact-traces: removed {path} ({reason})')
    return 0


def check(roots):
    files = []
    for root in roots:
        for path in sorted(Path(root).rglob('*')) if Path(root).is_dir() else []:
            hidden = any(p.startswith('.') for p in path.relative_to(root).parts)
            if path.is_file() and not hidden and not NOT_UPLOADED.match(path.as_posix()):
                files.append(path)
    zips = [p for p in files if p.name == 'trace.zip']
    tokens = 0
    for path in files:
        if zipfile.is_zipfile(path):
            tokens += count_tokens(path)
        else:
            tokens += len(TOKEN.findall(path.read_bytes()))
    print(f'redact-traces --check: files={len(files)} trace_zips={len(zips)} tokens={tokens}')
    if not files or not zips:
        return 2
    return 1 if tokens else 0


def main(argv):
    mode = check if argv[:1] == ['--check'] else redact_all
    roots = argv[1:] if mode is check else argv
    if not roots or any(r.startswith('-') for r in roots):
        print('\n'.join(__doc__.splitlines()[2:4]), file=sys.stderr)
        return 2
    return mode(roots)


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
