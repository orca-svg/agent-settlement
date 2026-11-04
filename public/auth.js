import { API_BASE } from './api.js';
let instance = null;
let sdk = null;
let options = { dev: false, firebase: null };
let starting;
export function initAuth() {
  return starting ??= (async () => {
    const response = await fetch(`${API_BASE}/api/config`);
    if (!response.ok) throw new Error('로그인 설정을 불러오지 못했어요');
    options = (await response.json()).auth || options;
    if (!options.firebase) return options;
    const [app, auth] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/13.1.0/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js'),
    ]);
    sdk = auth;
    instance = auth.getAuth(app.initializeApp(options.firebase));
    if (options.emulator && ['localhost', '127.0.0.1'].includes(location.hostname)) auth.connectAuthEmulator(instance, `http://${options.emulator}`);
    await instance.authStateReady();
    return options;
  })().catch(error => {
    // A temporary config/CDN failure must not poison every later API request.
    starting = undefined;
    throw error;
  });
}
export const authOptions = () => options;
export const currentUser = () => instance?.currentUser || null;
export async function token() { await initAuth(); return instance?.currentUser?.getIdToken() || null; }
export async function login() {
  await initAuth();
  if (!instance) throw new Error('Google 로그인을 준비 중이에요. 지금은 데모를 이용할 수 있어요');
  return sdk.signInWithPopup(instance, new sdk.GoogleAuthProvider());
}
// 이 탭이 스스로 로그아웃하는 중. 화면은 logout()이 옮기니 세션 변화 처리기(room.js)가 따로 옮기지 않는다
let leaving = false;
export async function logout(to = './') {
  leaving = true;
  try {
    if (instance) await sdk.signOut(instance);
  } catch (error) {
    leaving = false;
    throw error;
  }
  localStorage.removeItem('agent-settlement.uid');
  // 정산당 한 번 올린 타임라인 방문 시각도 이 기기에서 지운다(room.js)
  for (const key of Object.keys(localStorage)) if (key.startsWith('agent-settlement.timeline.')) localStorage.removeItem(key);
  location.href = to;
}
// 서버가 이 기기에 남은 로그인을 거절하면(401: 토큰 폐기, 다른 기기에서 탈퇴, 에뮬레이터를 다시 켬) 로그인을 정리하고
// 내 계정의 로그인으로 간다. 보던 방·초대는 next로 이어 가고, 로그인 버튼 바로 아래에 까닭을 띄운다(ui.js loginNotice)
export function reloginHref({ pathname, search }) {
  const params = new URLSearchParams({ expired: '1' });
  const next = pathname.endsWith('room.html') ? search && `room.html${search}` : new URLSearchParams(search).get('next');
  if (next) params.set('next', next);
  return `account.html?${params}`;
}
let rejected;
export function sessionRejected() {
  // 한 화면이 함께 부른 API가 모두 401이어도 로그아웃은 한 번만 한다
  return rejected ??= logout(reloginHref(location)).catch((error) => {
    rejected = undefined;
    throw error;
  });
}
// 등록한 뒤 로그인이 바뀔 때만 알린다. SDK는 등록하자마자 지금 상태를 한 번 알리는데, 그것은 변화가 아니다
// (로그인 전에 연 방이 next를 들고 로그인하러 가는 이동을 그 알림이 덮어쓰지 않게)
export function onSessionChange(callback) {
  if (!instance) return () => {};
  let uid = instance.currentUser?.uid ?? null;
  return sdk.onAuthStateChanged(instance, (user) => {
    if (leaving || (user?.uid ?? null) === uid) return;
    uid = user?.uid ?? null;
    callback(user);
  });
}
