// public/room-api.js를 브라우저 없이 확인한다(auth-browser-init.test.mjs와 같은 방식).
// 실시간(onSnapshot) 판단은 Firebase SDK를 부르기 전 갈림길만 본다: 서버가 Firestore가 아니면 한 번만 묻고, 로그인 전이거나 설정을 못 받았으면 다음 구독 때 다시 묻는다(#3).
// api()는 서버가 보낸 로그인을 거절(401)했을 때만 이 기기의 로그인을 정리하러 가는지 본다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

async function loadRoomApi(auth = {}) {
  const source = (await readFile(new URL('../public/room-api.js', import.meta.url), 'utf8'))
    .replace("import { API_BASE } from './api.js';", "const API_BASE = 'http://test.invalid';")
    .replace(/import \{([^}]*)\} from '\.\/auth\.js';/, 'const {$1} = globalThis.roomApiAuth;');
  globalThis.roomApiAuth = { initAuth: async () => ({}), currentUser: () => null, authOptions: () => ({ dev: false }), token: async () => null, sessionRejected: async () => {}, ...auth };
  // 테스트마다 모듈 상태(캐시)를 새로 시작한다
  return import(`data:text/javascript;base64,${Buffer.from(`${source}\n// ${Math.random()}`).toString('base64')}`);
}

const settle = () => new Promise((r) => setTimeout(r, 20));

function mockConfig(t, config) {
  const calls = { config: 0 };
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).endsWith('/api/config')) {
      calls.config++;
      return config(calls.config);
    }
    return { ok: true, json: async () => ({ events: [] }) };
  });
  return calls;
}

test('서버가 Firestore가 아니면 실시간 여부를 한 번만 묻는다', async (t) => {
  const calls = mockConfig(t, () => ({ ok: true, json: async () => ({}) }));
  const { subscribeRoom } = await loadRoomApi();
  for (let i = 0; i < 2; i++) {
    subscribeRoom('r1', () => {})();
    await settle();
  }
  assert.equal(calls.config, 1);
});

test('로그인 전에 연 구독은 폴링으로 가지만, 다음 구독 때 실시간을 다시 확인한다', async (t) => {
  const calls = mockConfig(t, () => ({ ok: true, json: async () => ({ realtime: { firestore: true } }) }));
  const { subscribeRoom } = await loadRoomApi();
  for (let i = 0; i < 2; i++) {
    subscribeRoom('r1', () => {})();
    await settle();
  }
  assert.equal(calls.config, 2);
});

test('설정을 잠깐 못 받아도 다음 구독 때 다시 시도한다', async (t) => {
  const calls = mockConfig(t, (n) => {
    if (n === 1) throw new Error('temporary network failure');
    return { ok: true, json: async () => ({}) };
  });
  const { subscribeRoom } = await loadRoomApi();
  for (let i = 0; i < 2; i++) {
    subscribeRoom('r1', () => {})();
    await settle();
  }
  assert.equal(calls.config, 2);
});

// 방·내 계정이 부르는 API 응답을 status로 흉내 낸다. 서버의 401 문구는 src/app.mjs authenticate()와 같다
function respond(t, status) {
  t.mock.method(globalThis, 'fetch', async () => ({ ok: status < 400, status, json: async () => (status < 400 ? {} : { error: status === 401 ? '로그인이 필요해요' : '서버 오류' }) }));
}

test('보낸 로그인을 서버가 401로 거절하면 이 기기의 로그인을 정리하러 가고, 오류는 그대로 알린다', async (t) => {
  respond(t, 401);
  const sessionRejected = t.mock.fn(async () => {});
  const { api } = await loadRoomApi({ token: async () => 'stale-id-token', sessionRejected });
  await assert.rejects(api('/api/me/deletion'), { status: 401, message: '로그인이 필요해요' });
  assert.equal(sessionRejected.mock.callCount(), 1);
});

test('로그인 없이 받은 401(개발용 시드에서 아직 누구인지 모를 때)은 로그인을 건드리지 않는다', async (t) => {
  respond(t, 401);
  const sessionRejected = t.mock.fn(async () => {});
  const { api } = await loadRoomApi({ token: async () => null, sessionRejected });
  await assert.rejects(api('/api/rooms/r-1'), { status: 401 });
  assert.equal(sessionRejected.mock.callCount(), 0);
});

test('403·429·500 같은 다른 오류에서는 로그아웃하지 않는다', async (t) => {
  for (const status of [403, 429, 500]) {
    respond(t, status);
    const sessionRejected = t.mock.fn(async () => {});
    const { api } = await loadRoomApi({ token: async () => 'id-token', sessionRejected });
    await assert.rejects(api('/api/rooms'), { status });
    assert.equal(sessionRejected.mock.callCount(), 0, String(status));
  }
});
