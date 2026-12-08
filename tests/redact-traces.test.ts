import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';

// Compiled into a temp folder by scripts/test.mjs, so find the script from the cwd.
const script = resolve('scripts/redact-traces.py');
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

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'redact-traces-'));
  const [a, b] = [token(), token()];
  const jsonl = (...rows: unknown[]) =>
    Buffer.from(rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
  const png = Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    Buffer.from([0, 255, 1, 254, 34, 92]),
  ]);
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
    ['resources/fedcba9876543210fedcba9876543210fedcba98.png', png],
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
    cleanBytes: readFileSync(paths.clean),
  };
}

const run = (root: string, ...args: string[]) =>
  python([script, ...args, 'test-artifacts', 'test-results'], root);

void test('trace.zip의 세션 토큰을 같은 길이 자리표시자로 바꾸고 구조와 이미지 바이트를 지킨다', () => {
  const f = fixture();
  try {
    const original = f.entries;
    assert.equal(tokensIn(original), 5);
    assert.equal(run(f.root).status, 0);
    const redacted = readZip(f.withTokens);
    assert.equal(tokensIn(redacted), 0);
    assert.equal(placeholdersIn(redacted), 5);
    assert.deepEqual(
      redacted.map(([name]) => name),
      original.map(([name]) => name),
    );
    redacted.forEach(([name, data], i) =>
      assert.equal(data.length, original[i][1].length, name),
    );
    assert.deepEqual(redacted[3][1], original[3][1]);
    for (const [name, data] of redacted.slice(0, 3)) {
      for (const line of data.toString('utf8').split('\n').filter(Boolean)) {
        assert.doesNotThrow(() => JSON.parse(line), name);
      }
    }
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

void test('깨진 trace.zip만 지우고 한 줄 남기며 종료 코드는 0이고 토큰 없는 zip은 바이트 그대로다', () => {
  const f = fixture();
  try {
    const result = run(f.root);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split('\n'), [
      'redact-traces: removed test-results/b/trace.zip (BadZipFile)',
    ]);
    assert.throws(() => readFileSync(f.broken), { code: 'ENOENT' });
    assert.deepEqual(readFileSync(f.clean), f.cleanBytes);
    assert.equal(tokensIn(readZip(f.withTokens)), 0);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

void test('점검 모드는 토큰이 남으면 0이 아니고 가린 뒤에는 0이며 값을 출력하지 않는다', () => {
  const f = fixture();
  try {
    rmSync(f.broken);
    const before = run(f.root, '--check');
    assert.equal(before.status, 1);
    assert.equal(
      before.stdout.trim(),
      'redact-traces --check: files=2 trace_zips=2 tokens=5',
    );
    assert.equal(run(f.root).status, 0);
    const after = run(f.root, '--check');
    assert.equal(after.status, 0);
    assert.equal(
      after.stdout.trim(),
      'redact-traces --check: files=2 trace_zips=2 tokens=0',
    );
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

void test('점검 모드는 업로드 대상이나 trace.zip이 없으면 2로 끝난다', () => {
  const root = mkdtempSync(join(tmpdir(), 'redact-traces-'));
  try {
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
      'redact-traces --check: files=1 trace_zips=0 tokens=0',
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
