// 브라우저에 Firebase 로그인이 남아 있는데 서버가 그 토큰을 거절(401)할 때(토큰 폐기, 다른 기기에서 탈퇴, 에뮬레이터 재시작).
// public/auth.js를 가짜 Firebase SDK로 브라우저 없이 돌린다(auth-browser-init.test.mjs와 같은 방식).
// 내 계정·방 화면이 '로그인이 필요해요' 한 줄만 남은 막다른 화면이 되지 않고, 로그인을 정리한 뒤 내 계정의 로그인으로 가서
// 로그인 버튼 바로 아래에 까닭을 띄우는지(ui.js loginNotice) 본다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loginNotice, nextAfterLogin } from '../public/ui.js';

// 이 기기에 남은 로그인 하나(signedIn: false면 로그인 전). 실제 SDK처럼 처리기를 등록하면 곧바로 지금 상태를 한 번 알리고,
// signOut은 처리기에 null을 알린다
function fakeFirebase({ signedIn = true } = {}) {
  const listeners = [];
  const calls = { signOut: 0 };
  const instance = { currentUser: signedIn ? { uid: 'u1', getIdToken: async () => 'stale-id-token' } : null, authStateReady: async () => {} };
  const emit = (user) => listeners.forEach((cb) => cb(user));
  const auth = {
    getAuth: () => instance,
    connectAuthEmulator: () => {},
    onAuthStateChanged: (_, cb) => { listeners.push(cb); queueMicrotask(() => cb(instance.currentUser)); return () => {}; },
    signOut: async () => { calls.signOut++; instance.currentUser = null; emit(null); },
  };
  return { app: { initializeApp: () => ({}) }, auth, instance, calls, emit };
}

// 실제 localStorage처럼 Object.keys()에 저장한 키만 보인다
function fakeStorage(items) {
  const store = { ...items };
  Object.defineProperty(store, 'removeItem', { value: (key) => { delete store[key]; } });
  return store;
}

async function loadAuth(t, page, stored = {}, session = {}) {
  const saved = { location: globalThis.location, localStorage: globalThis.localStorage, fakeFirebase: globalThis.fakeFirebase };
  t.after(() => { for (const [key, value] of Object.entries(saved)) value === undefined ? delete globalThis[key] : (globalThis[key] = value); });
  const firebase = fakeFirebase(session);
  globalThis.fakeFirebase = firebase;
  globalThis.location = { hostname: 'localhost', ...page, href: `http://localhost${page.pathname}${page.search}` };
  globalThis.localStorage = fakeStorage(stored);
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ auth: { dev: false, firebase: { apiKey: 'test' } } }) }));
  const source = (await readFile(new URL('../public/auth.js', import.meta.url), 'utf8'))
    .replace("import { API_BASE } from './api.js';", "const API_BASE = 'http://test.invalid';")
    .replace(/import\('https:\/\/www\.gstatic\.com\/firebasejs\/[^']+\/firebase-(app|auth)\.js'\)/g, 'globalThis.fakeFirebase.$1');
  assert.doesNotMatch(source, /gstatic/);
  // 테스트마다 모듈 상태(로그인·로그아웃 중 여부)를 새로 시작한다
  const auth = await import(`data:text/javascript;base64,${Buffer.from(`${source}\n// ${Math.random()}`).toString('base64')}`);
  await auth.initAuth();
  return { auth, firebase };
}

const ROOM = { pathname: '/agent-settlement/room.html', search: '?room=r-1a2b' };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('reloginHref: 거절당한 화면이 방·초대면 그 주소를, 내 계정이면 받아 둔 next를 들고 내 계정의 로그인으로 간다', async (t) => {
  const { auth } = await loadAuth(t, ROOM);
  const cases = [
    [ROOM, 'account.html?expired=1&next=room.html%3Froom%3Dr-1a2b'],
    [{ pathname: '/room.html', search: '?invite=AbC_-' }, 'account.html?expired=1&next=room.html%3Finvite%3DAbC_-'],
    [{ pathname: '/account.html', search: '?next=room.html%3Froom%3Dr-1' }, 'account.html?expired=1&next=room.html%3Froom%3Dr-1'],
    [{ pathname: '/account.html', search: '' }, 'account.html?expired=1'],
    [{ pathname: '/room.html', search: '' }, 'account.html?expired=1'], // 방 만들기 화면: 돌아갈 방이 없다
  ];
  for (const [page, want] of cases) assert.equal(auth.reloginHref(page), want, `${page.pathname}${page.search}`);
});

test('loginNotice: 로그인 화면으로 돌아온 까닭을 한 줄로 알리고, 주소에서는 그 표시만 뺀다(보던 방 next는 남긴다)', () => {
  assert.deepEqual(loginNotice('?expired=1&next=room.html%3Froom%3Dr-1'), { text: '로그인이 만료돼 로그아웃했어요. 다시 로그인해 주세요.', search: '?next=room.html%3Froom%3Dr-1' });
  assert.deepEqual(loginNotice('?deleted=1'), { text: '계정을 지웠어요. 함께 정산한 금액은 익명 기록으로 남아요.', search: '' });
  assert.deepEqual(loginNotice('?next=room.html%3Froom%3Dr-1'), { text: '', search: '?next=room.html%3Froom%3Dr-1' });
  assert.deepEqual(loginNotice(''), { text: '', search: '' });
});

test('서버가 로그인을 거절하면 이 기기의 로그인을 한 번만 정리하고, 보던 방을 들고 로그인 화면으로 간다', async (t) => {
  const { auth, firebase } = await loadAuth(t, ROOM, { 'agent-settlement.uid': 'u1', 'agent-settlement.timeline.s-1': '3', 'agent-settlement.last-expense.r-1a2b': '{}' });
  // 내 계정은 /api/me와 /api/rooms를 함께 부른다. 둘 다 401이어도 로그아웃은 한 번이다
  await Promise.all([auth.sessionRejected(), auth.sessionRejected()]);
  assert.equal(firebase.calls.signOut, 1);
  assert.equal(auth.currentUser(), null);
  assert.deepEqual(Object.keys(localStorage), ['agent-settlement.last-expense.r-1a2b']); // logout()이 지우는 것만 지운다
  assert.equal(location.href, 'account.html?expired=1&next=room.html%3Froom%3Dr-1a2b');
  // 도착한 로그인 화면은 까닭을 띄우고, 로그인하면 보던 방으로 돌아간다
  const { text, search } = loginNotice(new URL(location.href, 'http://localhost/agent-settlement/').search);
  assert.match(text, /다시 로그인해 주세요/);
  assert.equal(nextAfterLogin(search), 'room.html?room=r-1a2b');
});

test('스스로 로그아웃하는 동안에는 세션 변화 처리기에 알리지 않는다(방 화면이 까닭 없는 내 계정으로 덮어 보내지 않게)', async (t) => {
  const { auth, firebase } = await loadAuth(t, ROOM);
  const seen = [];
  auth.onSessionChange((user) => seen.push(user));
  await settle();
  firebase.emit(null); // 다른 탭에서 로그아웃하면 지금처럼 처리기가 안다
  assert.deepEqual(seen, [null]);
  await auth.sessionRejected();
  assert.deepEqual(seen, [null]);
  assert.equal(location.href, 'account.html?expired=1&next=room.html%3Froom%3Dr-1a2b');
});

test('세션 변화 처리기는 등록할 때의 상태를 변화로 알리지 않는다(로그인 전에 연 방이 next를 든 로그인 이동을 덮어쓰지 않게)', async (t) => {
  // 폐기된 로그인은 SDK가 페이지를 열 때 스스로 지운다. 그러면 room.js는 account.html?next=…로 보내는데,
  // 곧이어 등록한 처리기가 '로그인 전' 상태를 받아 account.html로 다시 보내면 보던 방을 잃는다
  const { auth, firebase } = await loadAuth(t, ROOM, {}, { signedIn: false });
  const seen = [];
  auth.onSessionChange((user) => seen.push(user?.uid ?? null));
  await settle();
  assert.deepEqual(seen, []);
  firebase.emit({ uid: 'u2' }); // 그 뒤 이 탭이나 다른 탭에서 로그인하면 알린다
  assert.deepEqual(seen, ['u2']);
});
