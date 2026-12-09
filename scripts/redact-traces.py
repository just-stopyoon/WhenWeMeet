#!/usr/bin/env python3
"""Mask session tokens in Playwright trace.zip files before CI uploads them (#44).

  python3 scripts/redact-traces.py           redact every trace.zip in the upload set
  python3 scripts/redact-traces.py --check   count tokens left in the upload set

The upload set is fixed: the files under test-artifacts/ and test-results/ at
the repository root (the folder above this script), leaving out what
actions/upload-artifact@v4 in .github/workflows/test.yml leaves out (hidden
names, test-artifacts/*/playwright-report/). Both modes walk exactly this set
and take no other argument. Values are never printed.

Redact mode replaces each token (randomUUID()+randomUUID(), lib/account-store.ts)
with a placeholder of the same length in every non-image entry and keeps entry
names, order and image bytes. A zip without tokens is left as is. A trace.zip
it cannot redact (bad zip, rewrite error, tokens left after rewriting) is
deleted, with one log line, and the run still exits 0: the rest is safe to
upload. It exits 1, so CI uploads nothing, when the set itself is unsure: a
link among the files to upload, an unreadable folder, or a trace.zip it could
not delete.

Check mode exits 2 when there are no files or no readable trace.zip (before
anything else), else 1 when any token is left or a file cannot be read, else 0.

Either folder may be missing (CI has no test-results after test:all). A folder
that is a link or not a folder, or any argument other than --check, exits 2
before anything changes.
"""
import os
import re
import sys
import tempfile
import zipfile
from pathlib import Path

UUID = rb'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
TOKEN = re.compile(UUID + UUID)
PLACEHOLDER = b'REDACTED_SESSION_TOKEN'.ljust(72, b'_')
REPO = Path(__file__).resolve().parent.parent
ARTIFACTS = REPO / 'test-artifacts'
ROOTS = (ARTIFACTS, REPO / 'test-results')


class UnsureSet(Exception):
    """The upload set cannot be known: CI must not upload."""


def is_image(data):
    return (
        data.startswith((b'\x89PNG\r\n\x1a\n', b'\xff\xd8\xff', b'GIF87a', b'GIF89a'))
        or (data[:4] == b'RIFF' and data[8:12] == b'WEBP')
    )


def bad_root(path):
    if path.is_symlink():
        return f'link: {path.name}'
    if path.exists() and not path.is_dir():
        return f'not a folder: {path.name}'
    return None


def upload_set():
    """Files actions/upload-artifact@v4 would take. Links and walk errors raise UnsureSet."""
    files = []
    for base in ROOTS:
        if not base.exists():
            continue

        def fail(error):
            raise UnsureSet(f'cannot list {Path(error.filename).relative_to(REPO)}')

        for folder, dirs, names in os.walk(base, onerror=fail):
            depth = len(Path(folder).relative_to(base).parts)
            # v4 skips hidden names; the workflow skips HTML reports. Only what is
            # left would be uploaded, so only that is checked for links.
            dirs[:] = sorted(
                d for d in dirs
                if not d.startswith('.')
                and not (base == ARTIFACTS and depth == 1 and d == 'playwright-report')
            )
            names = sorted(n for n in names if not n.startswith('.'))
            for name in dirs + names:
                if (Path(folder) / name).is_symlink():
                    raise UnsureSet(f'link: {(Path(folder) / name).relative_to(REPO)}')
            files += [Path(folder) / n for n in names]
    return files


def read_entries(path):
    with zipfile.ZipFile(path) as zf:
        return [(info, zf.read(info)) for info in zf.infolist()]


def redact(path):
    """Return None when done, else the reason the file must go."""
    entries = read_entries(path)
    if not any(TOKEN.search(data) for _, data in entries):
        return None
    # Our own exclusive temp file in the same folder (hidden: never uploaded).
    fd, name = tempfile.mkstemp(prefix='.trace-redact-', suffix='.zip', dir=path.parent)
    tmp = Path(name)
    try:
        with os.fdopen(fd, 'wb') as raw, zipfile.ZipFile(raw, 'w') as out:
            for info, data in entries:
                out.writestr(info, data if is_image(data) else TOKEN.sub(PLACEHOLDER, data))
        if any(TOKEN.search(data) for _, data in read_entries(tmp)):
            return 'tokens left after rewrite'
        os.replace(tmp, path)
        return None
    finally:
        tmp.unlink(missing_ok=True)


def redact_all():
    unsure = 0
    for path in upload_set():
        if path.name != 'trace.zip':
            continue
        try:
            reason = redact(path)
        except Exception as error:  # any failure: drop the file rather than upload it
            reason = type(error).__name__
        if not reason:
            continue
        shown = path.relative_to(REPO)
        try:
            path.unlink()
            print(f'redact-traces: removed {shown} ({reason})')
        except OSError as error:
            unsure += 1
            print(f'redact-traces: could not remove {shown} ({reason}; {type(error).__name__})')
    return 1 if unsure else 0


def check():
    files = upload_set()
    zips = unreadable = tokens = 0
    for path in files:
        try:
            if path.name == 'trace.zip' or zipfile.is_zipfile(path):
                tokens += sum(len(TOKEN.findall(data)) for _, data in read_entries(path))
                zips += path.name == 'trace.zip'
            else:
                tokens += len(TOKEN.findall(path.read_bytes()))
        except Exception:
            unreadable += 1
    print(
        f'redact-traces --check: files={len(files)} trace_zips={zips} '
        f'unreadable={unreadable} tokens={tokens}'
    )
    if not files or not zips:
        return 2
    return 1 if tokens or unreadable else 0


def main(argv):
    if argv not in ([], ['--check']):
        problems = ['takes no folder; it always uses test-artifacts and test-results']
    else:
        problems = [p for p in map(bad_root, ROOTS) if p]
    if problems:
        for problem in problems:
            print(f'redact-traces: {problem}', file=sys.stderr)
        print('\n'.join(__doc__.splitlines()[2:4]), file=sys.stderr)
        return 2
    try:
        return (check if argv else redact_all)()
    except UnsureSet as error:
        print(f'redact-traces: upload set unsure ({error})')
        return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
