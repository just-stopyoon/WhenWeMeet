import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

// Compiled into a temp folder by scripts/test.mjs, so find the repo from the cwd.
const repo = realpathSync('.');
const script = join(repo, 'scripts/redact-traces.py');
// The repo is real only if its script is no link and sits right under it.
assert.equal(realpathSync(script), script);
// The script only handles test-artifacts/ and test-results/ beside its own
// scripts/ folder, so each case copies it into a fake repo. A fake repo is a
// hidden folder made only for that case right under the real repo, outside both
// real upload folders, and it is removed even when setting it up fails.
const withRepo = (body: (root: string) => void) => () => {
  const root = mkdtempSync(join(repo, '.redact-traces-'));
  try {
    mkdirSync(join(root, 'scripts'));
    copyFileSync(script, join(root, 'scripts/redact-traces.py'));
    body(root);
  } finally {
    // Undo chmod so the folder can be removed.
    for (const dir of [
      join(root, 'test-results/b'),
      join(root, 'test-artifacts/main/locked'),
    ]) {
      try {
        chmodSync(dir, 0o755);
      } catch {
        // not made by this test
      }
    }
    rmSync(root, { recursive: true, force: true });
  }
};
const scriptIn = (root: string) => join(root, 'scripts/redact-traces.py');
const TOKEN =
  /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g;
const PLACEHOLDER = 'REDACTED_SESSION_TOKEN'.padEnd(72, '_');

const python = (args: string[], cwd: string, input?: string) =>
  spawnSync('python3', ['-I', ...args], { cwd, input, encoding: 'utf8' });

// Entries go in as base64 so binary and text keep their exact bytes.
type Entries = [name: string, data: Buffer][];
const writeZip = (path: string, entries: Entries) => {
  mkdirSync(dirname(path), { recursive: true });
  const result = python(
    [
      '-c',
      'import base64,json,sys,zipfile\n' +
        "with zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED) as z:\n" +
        '  for n, d in json.load(sys.stdin): z.writestr(n, base64.b64decode(d))',
      path,
    ],
    '.',
    JSON.stringify(
      entries.map(([name, data]) => [name, data.toString('base64')]),
    ),
  );
  assert.equal(result.status, 0, result.stderr);
};
const readZip = (path: string): Entries => {
  const result = python(
    [
      '-c',
      'import base64,json,sys,zipfile\n' +
        'z = zipfile.ZipFile(sys.argv[1])\n' +
        'print(json.dumps([[i.filename, base64.b64encode(z.read(i)).decode()] for i in z.infolist()]))',
      path,
    ],
    '.',
  );
  assert.equal(result.status, 0, result.stderr);
  return (JSON.parse(result.stdout) as [string, string][]).map(
    ([name, data]) => [name, Buffer.from(data, 'base64')],
  );
};

const token = () => randomUUID() + randomUUID();
const tokensIn = (entries: Entries) =>
  entries.reduce(
    (n, [, data]) => n + (data.toString('latin1').match(TOKEN)?.length ?? 0),
    0,
  );
const placeholdersIn = (entries: Entries) =>
  entries.reduce(
    (n, [, data]) => n + data.toString('latin1').split(PLACEHOLDER).length - 1,
    0,
  );

const jsonl = (...rows: unknown[]) =>
  Buffer.from(rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
const png = Buffer.concat([
  Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
  Buffer.from([0, 255, 1, 254, 34, 92]),
]);
const webp = Buffer.concat([
  Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1'),
  Buffer.from([0, 255, 1, 254]),
]);
const tokenZip = (): Entries => [
  ['1-trace.trace', jsonl({ type: 'log', message: `wwm_session=${token()}` })],
];
// File names left in a folder.
const listing = (dir: string) => readdirSync(dir).sort();
const asRoot = process.getuid?.() === 0;

function fixture(root: string) {
  const [a, b, c] = [token(), token(), token()];
  const withTokens: Entries = [
    [
      '1-trace.trace',
      jsonl(
        {
          type: 'log',
          message: `Set-Cookie: wwm_session=${a}; Path=/; HttpOnly`,
        },
        {
          type: 'before',
          params: { cookies: [{ name: 'wwm_session', value: b }] },
        },
      ),
    ],
    [
      '1-trace.network',
      jsonl({
        type: 'resource-snapshot',
        snapshot: {
          request: {
            headers: [{ name: 'Cookie', value: `wwm_session=${a}` }],
            cookies: [{ name: 'wwm_session', value: a }],
          },
        },
      }),
    ],
    [
      'resources/0123456789abcdef0123456789abcdef01234567.json',
      Buffer.from(JSON.stringify({ session: b })),
    ],
    // Text that only starts like a RIFF image is still text: it gets masked.
    [
      'resources/1111111111111111111111111111111111111111',
      Buffer.from(`RIFF not an image ${c}`),
    ],
    ['resources/fedcba9876543210fedcba9876543210fedcba98.png', png],
    ['resources/2222222222222222222222222222222222222222.webp', webp],
  ];
  const clean: Entries = [
    ['1-trace.trace', jsonl({ type: 'log', message: 'no cookie here' })],
    ['shot.png', png],
  ];
  const paths = {
    root,
    withTokens: join(root, 'test-artifacts/main/test-results/a/trace.zip'),
    clean: join(root, 'test-artifacts/main/test-results/c/trace.zip'),
    broken: join(root, 'test-results/b/trace.zip'),
  };
  writeZip(paths.withTokens, withTokens);
  writeZip(paths.clean, clean);
  mkdirSync(dirname(paths.broken), { recursive: true });
  writeFileSync(
    paths.broken,
    Buffer.from('PK\x03\x04 not a real zip', 'latin1'),
  );
  return {
    ...paths,
    entries: withTokens,
    withTokensBytes: readFileSync(paths.withTokens),
    cleanBytes: readFileSync(paths.clean),
  };
}

const run = (root: string, ...args: string[]) =>
  python([scriptIn(root), ...args], root);
const lines = (out: string) => out.trim().split('\n').filter(Boolean);
const inTemp = (body: (f: ReturnType<typeof fixture>) => void) =>
  withRepo((root) => body(fixture(root)));
// Every path in the real upload folders, to show the cases add nothing there.
const uploadSet = () =>
  ['test-artifacts', 'test-results'].flatMap((name) => {
    try {
      return readdirSync(join(repo, name), { recursive: true })
        .map((path) => join(name, path.toString()))
        .sort();
    } catch {
      return [`${name}: absent`];
    }
  });

void test('가짜 저장소 준비가 중간에 실패해도 지우고 실제 업로드 폴더에는 아무것도 남기지 않는다', () => {
  const before = uploadSet();
  let made = '';
  assert.throws(
    withRepo((root) => {
      made = root;
      // A file where test-results/ should be stops fixture() after it wrote
      // the readable traces.
      writeFileSync(join(root, 'test-results'), 'x');
      fixture(root);
    }),
    { code: 'ENOTDIR' },
  );
  assert.equal(dirname(made), repo);
  assert.match(made, /\/\.redact-traces-[^/]+$/);
  assert.throws(() => readdirSync(made), { code: 'ENOENT' });
  assert.deepEqual(uploadSet(), before);
});

void test(
  'trace.zip의 세션 토큰을 같은 길이 자리표시자로 바꾸고 구조와 이미지 바이트를 지킨다',
  inTemp((f) => {
    const original = f.entries;
    // A file already using the old fixed temp name must stay as it was.
    const decoy = join(dirname(f.withTokens), 'trace.zip.redacting');
    writeFileSync(decoy, 'keep me');
    assert.equal(tokensIn(original), 6);
    assert.equal(run(f.root).status, 0);
    const redacted = readZip(f.withTokens);
    assert.equal(tokensIn(redacted), 0);
    assert.equal(placeholdersIn(redacted), 6);
    assert.deepEqual(
      redacted.map(([name]) => name),
      original.map(([name]) => name),
    );
    redacted.forEach(([name, data], i) =>
      assert.equal(data.length, original[i][1].length, name),
    );
    assert.deepEqual(redacted[4][1], png);
    assert.deepEqual(redacted[5][1], webp);
    for (const [name, data] of redacted.slice(0, 3)) {
      for (const line of data.toString('utf8').split('\n').filter(Boolean)) {
        assert.doesNotThrow(() => JSON.parse(line), name);
      }
    }
    assert.equal(readFileSync(decoy, 'utf8'), 'keep me');
    assert.deepEqual(listing(dirname(f.withTokens)), [
      'trace.zip',
      'trace.zip.redacting',
    ]);
  }),
);

void test(
  '깨진 trace.zip만 지우고 한 줄 남기며 종료 코드는 0이고 토큰 없는 zip은 바이트 그대로다',
  inTemp((f) => {
    const result = run(f.root);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(lines(result.stdout), [
      'redact-traces: removed test-results/b/trace.zip (BadZipFile)',
    ]);
    assert.throws(() => readFileSync(f.broken), { code: 'ENOENT' });
    assert.deepEqual(readFileSync(f.clean), f.cleanBytes);
    assert.equal(tokensIn(readZip(f.withTokens)), 0);
  }),
);

void test(
  '점검 모드는 토큰이 남으면 0이 아니고 가린 뒤에는 0이며 값을 출력하지 않는다',
  inTemp((f) => {
    rmSync(f.broken);
    const before = run(f.root, '--check');
    assert.equal(before.status, 1);
    assert.equal(
      before.stdout.trim(),
      'redact-traces --check: files=2 trace_zips=2 unreadable=0 tokens=6',
    );
    assert.equal(run(f.root).status, 0);
    const after = run(f.root, '--check');
    assert.equal(after.status, 0);
    assert.equal(
      after.stdout.trim(),
      'redact-traces --check: files=2 trace_zips=2 unreadable=0 tokens=0',
    );
  }),
);

void test(
  '점검 모드는 읽지 못한 trace.zip이 있으면 토큰 0이어도 0이 아니다',
  inTemp((f) => {
    assert.equal(run(f.root).status, 0);
    writeFileSync(f.broken, Buffer.from('PK\x03\x04 broken', 'latin1'));
    const mixed = run(f.root, '--check');
    assert.equal(mixed.status, 1);
    assert.equal(
      mixed.stdout.trim(),
      'redact-traces --check: files=3 trace_zips=2 unreadable=1 tokens=0',
    );
    rmSync(join(f.root, 'test-artifacts'), { recursive: true });
    // No readable trace.zip comes first: 2, not 1.
    const alone = run(f.root, '--check');
    assert.equal(alone.status, 2);
    assert.equal(
      alone.stdout.trim(),
      'redact-traces --check: files=1 trace_zips=0 unreadable=1 tokens=0',
    );
  }),
);

void test(
  '점검 모드는 업로드 대상이나 trace.zip이 없으면 2로 끝난다',
  withRepo((root) => {
    assert.equal(run(root, '--check').status, 2);
    mkdirSync(join(root, 'test-artifacts/main/playwright-report'), {
      recursive: true,
    });
    writeFileSync(
      join(root, 'test-artifacts/main/playwright-report/trace.zip'),
      token(),
    );
    writeFileSync(join(root, 'test-artifacts/main/.last-run.json'), token());
    writeFileSync(join(root, 'test-artifacts/main/server.log'), 'ok');
    const result = run(root, '--check');
    assert.equal(result.status, 2);
    assert.equal(
      result.stdout.trim(),
      'redact-traces --check: files=1 trace_zips=0 unreadable=0 tokens=0',
    );
  }),
);

void test(
  '어느 폴더에서 실행해도 저장소 루트의 같은 업로드 대상을 센다',
  inTemp((f) => {
    rmSync(f.broken);
    const report = join(f.root, 'test-artifacts/main/playwright-report');
    mkdirSync(report);
    writeFileSync(join(report, 'data.txt'), token());
    const atRoot = run(f.root, '--check');
    const elsewhere = python(
      [scriptIn(f.root), '--check'],
      // No test-artifacts/ or test-results/ here, unlike test-artifacts/main.
      join(f.root, 'scripts'),
    );
    assert.equal(
      atRoot.stdout.trim(),
      'redact-traces --check: files=2 trace_zips=2 unreadable=0 tokens=6',
    );
    assert.equal(elsewhere.stdout, atRoot.stdout);
    assert.equal(elsewhere.status, atRoot.status);
  }),
);

void test(
  '--check 말고 다른 인자나 일반 파일인 폴더는 아무것도 바꾸지 않고 2로 끝난다',
  inTemp((f) => {
    const elsewhere = join(f.root, 'elsewhere');
    writeZip(join(elsewhere, 'test-results/x/trace.zip'), tokenZip());
    const elsewhereBytes = readFileSync(
      join(elsewhere, 'test-results/x/trace.zip'),
    );
    const bads = [
      [''],
      ['   '],
      ['test-artifacts'],
      ['test-artifacts', 'test-results'],
      [join(f.root, 'test-results')],
      [join(elsewhere, 'test-results')],
      ['--other'],
      ['--check', '--check'],
    ];
    for (const args of bads) {
      for (const mode of [[], ['--check']]) {
        const result = run(f.root, ...mode, ...args);
        assert.equal(result.status, 2, JSON.stringify([...mode, ...args]));
        assert.equal(result.stdout, '');
      }
    }
    assert.deepEqual(readFileSync(f.withTokens), f.withTokensBytes);
    assert.deepEqual(
      readFileSync(join(elsewhere, 'test-results/x/trace.zip')),
      elsewhereBytes,
    );
    // Either folder may be missing (no test-results in CI after test:all).
    rmSync(join(f.root, 'test-results'), { recursive: true });
    assert.equal(run(f.root).status, 0);
    assert.equal(tokensIn(readZip(f.withTokens)), 0);
    // A file where a folder should be is refused.
    writeFileSync(join(f.root, 'test-results'), 'x');
    for (const mode of [[], ['--check']]) {
      assert.equal(run(f.root, ...mode).status, 2);
    }
  }),
);

void test(
  '업로드 대상 안에 링크가 있으면 아무것도 바꾸지 않고 1로 끝나 업로드를 막는다',
  inTemp((f) => {
    const outside = join(f.root, 'outside');
    writeZip(join(outside, 'x/trace.zip'), tokenZip());
    const outsideBytes = readFileSync(join(outside, 'x/trace.zip'));
    symlinkSync(outside, join(f.root, 'test-artifacts/main/linked'));
    const redact = run(f.root);
    assert.equal(redact.status, 1);
    assert.match(redact.stdout, /^redact-traces: upload set unsure \(link: /);
    assert.equal(run(f.root, '--check').status, 1);
    assert.deepEqual(readFileSync(f.withTokens), f.withTokensBytes);
    assert.deepEqual(readFileSync(join(outside, 'x/trace.zip')), outsideBytes);
    assert.ok(readFileSync(f.broken));
  }),
);

void test(
  '숨김 이름과 HTML 보고서 자리의 링크는 업로드되지 않으므로 막지 않는다',
  inTemp((f) => {
    const outside = join(f.root, 'outside');
    writeZip(join(outside, 'x/trace.zip'), tokenZip());
    const outsideBytes = readFileSync(join(outside, 'x/trace.zip'));
    const main = join(f.root, 'test-artifacts/main');
    symlinkSync(outside, join(main, '.cache'));
    symlinkSync(join(outside, 'x/trace.zip'), join(main, '.last-run.json'));
    symlinkSync(outside, join(main, 'playwright-report'));
    assert.equal(run(f.root).status, 0);
    const after = run(f.root, '--check');
    assert.equal(after.status, 0);
    assert.equal(
      after.stdout.trim(),
      'redact-traces --check: files=2 trace_zips=2 unreadable=0 tokens=0',
    );
    assert.deepEqual(readFileSync(join(outside, 'x/trace.zip')), outsideBytes);
  }),
);

void test(
  '두 폴더 중 하나가 링크면 쓰기 전에 2로 끝나고 링크 너머를 지킨다',
  inTemp((f) => {
    const outside = join(f.root, 'outside');
    writeZip(join(outside, 'x/trace.zip'), tokenZip());
    writeFileSync(join(outside, 'trace.zip'), 'PK\x03\x04 broken');
    const before = [
      readFileSync(join(outside, 'x/trace.zip')),
      readFileSync(join(outside, 'trace.zip')),
    ];
    rmSync(join(f.root, 'test-results'), { recursive: true });
    symlinkSync(outside, join(f.root, 'test-results'));
    for (const mode of [[], ['--check']]) {
      const result = run(f.root, ...mode);
      assert.equal(result.status, 2, mode.join(' '));
      assert.equal(result.stdout, '');
    }
    assert.deepEqual(
      [
        readFileSync(join(outside, 'x/trace.zip')),
        readFileSync(join(outside, 'trace.zip')),
      ],
      before,
    );
    assert.deepEqual(listing(outside), ['trace.zip', 'x']);
    assert.deepEqual(readFileSync(f.withTokens), f.withTokensBytes);
  }),
);

void test(
  '읽을 수 없는 폴더가 있으면 아무것도 바꾸지 않고 1로 끝난다',
  { skip: asRoot },
  inTemp((f) => {
    const locked = join(f.root, 'test-artifacts/main/locked');
    mkdirSync(locked);
    chmodSync(locked, 0o000);
    const redact = run(f.root);
    assert.equal(redact.status, 1);
    assert.match(
      redact.stdout,
      /^redact-traces: upload set unsure \(cannot list /,
    );
    assert.equal(run(f.root, '--check').status, 1);
    assert.deepEqual(readFileSync(f.withTokens), f.withTokensBytes);
    assert.ok(readFileSync(f.broken));
  }),
);

void test(
  '가리지 못한 trace를 지우지 못하면 나머지를 처리한 뒤 1로 끝난다',
  { skip: asRoot },
  inTemp((f) => {
    // f.broken sits alone in a read-only folder: cannot write a temp file there
    // nor delete it.
    chmodSync(dirname(f.broken), 0o555);
    const result = run(f.root);
    assert.equal(result.status, 1);
    assert.deepEqual(lines(result.stdout), [
      'redact-traces: could not remove test-results/b/trace.zip (BadZipFile; PermissionError)',
    ]);
    assert.ok(readFileSync(f.broken));
    assert.equal(tokensIn(readZip(f.withTokens)), 0);
    assert.deepEqual(listing(dirname(f.broken)), ['trace.zip']);
  }),
);
