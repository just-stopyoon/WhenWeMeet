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
  const sandbox: Record<string, unknown> = {
    URL,
    document: { referrer },
    location: { origin: 'https://whenmeet.net' },
    fetch: async () => {
      const reply = replies.shift();
      if (!reply) throw new Error('No fake reply queued.');
      if (reply instanceof Error) throw reply;
      return new Response(
        typeof reply.body === 'string'
          ? reply.body
          : JSON.stringify(reply.body),
        { status: reply.status ?? 200 },
      );
    },
  };
  sandbox.window = sandbox;
  const context = createContext(sandbox);
  runInContext(analyticsScript, context);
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
  const fetch = sandbox.fetch as typeof globalThis.fetch;
  return { replies, calls, events, fetch };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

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
  await settle();
  return view.events();
}

void test('분석 주소·유입·제목을 고정하고 Signals·광고 개인화를 끈다', () => {
  const view = page('https://ref.example/join?join=INVITE9');
  const calls = view.calls();
  assert.equal(calls[0][0], 'js');
  assert.deepEqual(calls.slice(1), [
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
  await settle();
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
      body: JSON.stringify({ type, name: '비밀닉네임', pin: '4826' }),
    });
  }
  await settle();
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
  await settle();
  assert.deepEqual(view.events(), [
    'region_vote_submitted',
    'meeting_location_confirmed',
  ]);
});
