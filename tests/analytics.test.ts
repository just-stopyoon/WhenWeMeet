import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { analyticsEnabled, analyticsScript } from '../lib/analytics';

void test('GA4 태그는 운영 도메인 호스트에서만 켠다', () => {
  const cases: [unknown, boolean][] = [
    ['whenmeet.net', true],
    ['WhenMeet.NET', true],
    ['whenmeet.net:443', true],
    ['whenmeet.net:', false],
    ['www.whenmeet.net', false],
    ['evilwhenmeet.net', false],
    ['whenmeet.net.evil.example', false],
    ['whenmeet.net/path', false],
    [' whenmeet.net', false],
    ['localhost', false],
    ['localhost:4317', false],
    ['127.0.0.1', false],
    ['127.0.0.1:4317', false],
    ['when-we-meet.someone.workers.dev', false],
    ['whenmeet.net.workers.dev', false],
    ['', false],
    [null, false],
    [undefined, false],
    [443, false],
    [['whenmeet.net'], false],
    [{ host: 'whenmeet.net' }, false],
  ];
  for (const [host, expected] of cases) {
    assert.equal(analyticsEnabled(host), expected, JSON.stringify(host));
  }
});

const secrets = ['INVITE9', '비밀닉네임', '4826', '비밀방이름', 'account-77'];

type Reply = { status?: number; body: unknown } | Error;

// Runs the exact served inline script in an isolated global with a fake
// fetch; gtag() only pushes to dataLayer, so dataLayer is what GA would get.
function page(referrer = '') {
  const replies: Reply[] = [];
  // Every body read the analytics makes on a clone, to wait for it exactly.
  const reads: Promise<unknown>[] = [];
  const sandbox: Record<string, unknown> = {
    URL,
    document: { referrer },
    location: {
      origin: 'https://whenmeet.net',
      href: 'https://whenmeet.net/?join=INVITE9',
      pathname: '/',
      search: '?join=INVITE9',
    },
    fetch: async () => {
      const reply = replies.shift();
      if (!reply) throw new Error('No fake reply queued.');
      if (reply instanceof Error) throw reply;
      const response = new Response(
        typeof reply.body === 'string'
          ? reply.body
          : JSON.stringify(reply.body),
        { status: reply.status ?? 200 },
      );
      const clone = response.clone.bind(response);
      response.clone = () => {
        const copy = clone();
        const json = copy.json.bind(copy);
        copy.json = () => {
          const read = json();
          reads.push(read);
          return read;
        };
        return copy;
      };
      return response;
    },
  };
  sandbox.window = sandbox;
  const context = createContext(sandbox);
  const install = () => runInContext(analyticsScript, context);
  install();
  // Waits for every clone read, then lets their handlers (gtag) run.
  const settle = async () => {
    await Promise.allSettled(reads);
    await new Promise((resolve) => setImmediate(resolve));
  };
  // JSON copy: values made inside the vm have that realm's prototypes.
  const calls = (): unknown[][] =>
    JSON.parse(
      JSON.stringify(
        Array.from(sandbox.dataLayer as IArguments[], (entry) =>
          Array.from(entry),
        ),
      ),
    );
  const events = () =>
    calls()
      .filter(([kind]) => kind === 'event')
      .map(([, name]) => name);
  // Reads window.fetch at call time, as the app does, so a reinstall counts.
  const fetch: typeof globalThis.fetch = (...args) =>
    (sandbox.fetch as typeof globalThis.fetch)(...args);
  return { replies, calls, events, fetch, settle, install };
}

const room = (stage = 'region') => ({
  room: {
    id: 'room-1',
    name: '비밀방이름',
    code: 'INVITE9',
    host: 'account-77',
    stage,
  },
});

async function post(type: string, reply: Reply, url = '/api/meeting') {
  const view = page();
  view.replies.push(reply);
  const body = JSON.stringify({
    type,
    name: '비밀닉네임',
    pin: '4826',
    code: 'INVITE9',
    title: '비밀방이름',
  });
  try {
    await view.fetch(url, { method: 'POST', body });
  } catch {
    // Network failures are the app's to handle; only the events matter here.
  }
  await view.settle();
  return view.events();
}

void test('분석 주소·유입·제목을 고정하고 Signals·광고 개인화를 끈다', () => {
  const view = page('https://ref.example/join?join=INVITE9');
  const calls = view.calls();
  // gtag('js', new Date()): a valid time, then compared as a placeholder.
  assert.equal(calls[0].length, 2);
  assert.equal(typeof calls[0][1], 'string');
  assert.ok(!Number.isNaN(Date.parse(calls[0][1] as string)));
  calls[0][1] = '<time>';
  assert.deepEqual(calls, [
    ['js', '<time>'],
    [
      'set',
      {
        page_location: 'https://whenmeet.net/',
        page_referrer: 'https://ref.example/',
        page_title: '언제 만날래',
      },
    ],
    [
      'config',
      'G-R553VVDCZ4',
      { allow_google_signals: false, allow_ad_personalization_signals: false },
    ],
  ]);
  for (const referrer of ['', 'not a url']) {
    const [, set] = page(referrer).calls()[1];
    assert.equal((set as { page_referrer: string }).page_referrer, '');
  }
});

void test('성공한 모임 요청마다 정해진 이벤트를 보낸다', async () => {
  const expected: [string, string, string[]][] = [
    ['create', 'region', ['meeting_created']],
    ['join', 'region', ['meeting_joined']],
    ['schedule', 'region', ['availability_submitted']],
    ['date', 'region', ['meeting_date_confirmed']],
    ['vote', 'region', ['region_vote_submitted']],
    ['vote', 'final', ['region_vote_submitted', 'meeting_location_confirmed']],
    ['random', 'final', ['meeting_location_confirmed']],
    ['random', 'tie', []],
    ['addLink', 'final', ['place_link_added']],
    ['login', 'region', []],
    ['leave', 'final', []],
  ];
  for (const [type, stage, events] of expected) {
    assert.deepEqual(
      await post(type, { body: room(stage) }),
      events,
      `${type} ${stage}`,
    );
  }
});

void test('실패·error·room 없음·다른 요청은 이벤트를 보내지 않는다', async () => {
  const silent: [string, Reply, string?][] = [
    ['status 500', { status: 500, body: room('final') }],
    ['status 409', { status: 409, body: room() }],
    ['error', { body: { ...room(), error: '이미 마감됐어요.' } }],
    ['no room', { body: { ok: true } }],
    ['null room', { body: { room: null } }],
    ['not json', { body: '<html>' }],
    ['network', new Error('offline')],
    ['other origin', { body: room() }, 'https://evil.example/api/meeting'],
    ['other path', { body: room() }, '/api/meeting/x'],
  ];
  for (const [label, reply, url] of silent) {
    assert.deepEqual(await post('create', reply, url), [], label);
  }
  const view = page();
  view.replies.push({ body: room() }, { body: room() });
  await view.fetch('/api/meeting');
  await view.fetch('/api/meeting', { method: 'GET' });
  await view.settle();
  assert.deepEqual(view.events(), []);
});

void test('분석에는 이벤트 이름 말고 요청·응답 값을 보내지 않는다', async () => {
  const view = page('https://ref.example/?join=INVITE9&name=비밀닉네임');
  for (const type of [
    'create',
    'join',
    'schedule',
    'date',
    'vote',
    'random',
    'addLink',
  ]) {
    view.replies.push({ body: room('final') });
    await view.fetch('/api/meeting', {
      method: 'post',
      body: JSON.stringify({
        type,
        name: '비밀닉네임',
        pin: '4826',
        code: 'INVITE9',
        title: '비밀방이름',
      }),
    });
  }
  await view.settle();
  // All seven event names; the final vote sends two.
  assert.equal(view.events().length, 8);
  assert.equal(new Set(view.events()).size, 7);
  const sent = JSON.stringify(view.calls());
  for (const secret of secrets) assert.ok(!sent.includes(secret), secret);
  for (const [kind, ...rest] of view.calls()) {
    if (kind === 'event') assert.equal(rest.length, 1);
  }
});

void test('앱은 분석 뒤에도 응답 본문을 그대로 읽고 오류도 그대로 받는다', async () => {
  const view = page();
  view.replies.push({ body: room('final') }, new Error('offline'));
  const response = await view.fetch('/api/meeting', {
    method: 'POST',
    body: JSON.stringify({ type: 'vote' }),
  });
  assert.equal(response.bodyUsed, false);
  assert.deepEqual(await response.json(), room('final'));
  await assert.rejects(
    view.fetch('/api/meeting', {
      method: 'POST',
      body: JSON.stringify({ type: 'vote' }),
    }),
    /offline/,
  );
  await view.settle();
  assert.deepEqual(view.events(), [
    'region_vote_submitted',
    'meeting_location_confirmed',
  ]);
});

void test('깨진 요청·이상한 응답에도 분석은 조용하고 앱은 본문을 읽는다', async () => {
  const requests: [string, unknown][] = [
    ['bad json', '{bad'],
    ['bytes', new Uint8Array([123, 125])],
    ['object', { type: 'create' }],
  ];
  for (const [label, body] of requests) {
    const view = page();
    view.replies.push({ body: room() });
    const response = await view.fetch('/api/meeting', {
      method: 'POST',
      body: body as BodyInit,
    });
    assert.deepEqual(await response.json(), room(), label);
    await view.settle();
    assert.deepEqual(view.events(), [], label);
  }
  for (const text of ['null', '123', '<html>']) {
    const view = page();
    view.replies.push({ body: text });
    const response = await view.fetch('/api/meeting', {
      method: 'POST',
      body: JSON.stringify({ type: 'create' }),
    });
    await view.settle();
    assert.equal(response.bodyUsed, false, text);
    assert.equal(await response.text(), text);
    assert.deepEqual(view.events(), [], text);
  }
});

void test('스크립트가 두 번 실행돼도 이벤트는 한 번만 보낸다', async () => {
  const view = page();
  view.install();
  view.replies.push({ body: room() });
  await view.fetch('/api/meeting', {
    method: 'POST',
    body: JSON.stringify({ type: 'create' }),
  });
  await view.settle();
  assert.deepEqual(view.events(), ['meeting_created']);
});
