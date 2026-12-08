#!/usr/bin/env python3
"""Mask session tokens in Playwright trace.zip files before CI uploads them (#44).

  python3 scripts/redact-traces.py <dir>...           redact every trace.zip in the upload set
  python3 scripts/redact-traces.py --check <dir>...   count tokens left in the upload set

A session token is randomUUID()+randomUUID() (lib/account-store.ts). Both modes
walk the same upload set: the files under each dir, leaving out what
actions/upload-artifact@v4 in .github/workflows/test.yml leaves out (hidden
files, test-artifacts/*/playwright-report/). Values are never printed.

Redact mode replaces each token with a placeholder of the same length in every
non-image entry and keeps entry names, order and image bytes. A zip without
tokens is left as is. A trace.zip it cannot redact (bad zip, rewrite error,
tokens left after rewriting) is deleted, with one log line, and the run still
exits 0: the rest is safe to upload. It exits 1, so CI uploads nothing, when
the set itself is unsure: a link or an unreadable folder in the dirs, or a
trace.zip it could not delete.

Check mode exits 2 when there are no files or no trace.zip, 1 when any token
is left or a zip cannot be read, else 0.

Each dir must be a real folder. Only test-artifacts and test-results may be
missing (CI has no test-results after test:all); any other bad dir exits 2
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
OPTIONAL_DIRS = {'test-artifacts', 'test-results'}


class UnsureSet(Exception):
    """The upload set cannot be known: CI must not upload."""


def is_image(data):
    return (
        data.startswith((b'\x89PNG\r\n\x1a\n', b'\xff\xd8\xff', b'GIF87a', b'GIF89a'))
        or (data[:4] == b'RIFF' and data[8:12] == b'WEBP')
    )


def bad_root(root):
    if not root.strip():
        return 'empty dir'
    path = Path(root)
    if path.is_symlink():
        return f'link: {root}'
    if path.is_dir():
        return None
    if not path.exists() and path.name in OPTIONAL_DIRS:
        return None
    return f'not a folder: {root}'


def upload_set(roots):
    """Files actions/upload-artifact@v4 would take. Links and walk errors raise UnsureSet."""
    files = []
    for root in roots:
        base = Path(root)
        if not base.exists():
            continue
        report_parent = Path(os.path.abspath(root)).name == 'test-artifacts'

        def fail(error):
            raise UnsureSet(f'cannot list {error.filename}')

        for folder, dirs, names in os.walk(base, onerror=fail):
            rel = Path(folder).relative_to(base)
            for name in dirs + names:
                if (Path(folder) / name).is_symlink():
                    raise UnsureSet(f'link: {Path(folder) / name}')
            # v4 skips hidden files and folders; the workflow skips HTML reports.
            dirs[:] = sorted(
                d for d in dirs
                if not d.startswith('.')
                and not (report_parent and len(rel.parts) == 1 and d == 'playwright-report')
            )
            files += [Path(folder) / n for n in sorted(names) if not n.startswith('.')]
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


def redact_all(roots):
    unsure = 0
    for path in upload_set(roots):
        if path.name != 'trace.zip':
            continue
        try:
            reason = redact(path)
        except Exception as error:  # any failure: drop the file rather than upload it
            reason = type(error).__name__
        if not reason:
            continue
        try:
            path.unlink()
            print(f'redact-traces: removed {path} ({reason})')
        except OSError as error:
            unsure += 1
            print(f'redact-traces: could not remove {path} ({reason}; {type(error).__name__})')
    return 1 if unsure else 0


def check(roots):
    files = upload_set(roots)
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
    mode = check if argv[:1] == ['--check'] else redact_all
    roots = argv[1:] if mode is check else argv
    problems = [p for p in map(bad_root, roots) if p] if roots else ['no dir']
    if problems:
        for problem in problems:
            print(f'redact-traces: {problem}', file=sys.stderr)
        print('\n'.join(__doc__.splitlines()[2:4]), file=sys.stderr)
        return 2
    try:
        return mode(roots)
    except UnsureSet as error:
        print(f'redact-traces: upload set unsure ({error})')
        return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
