// 登出後不能留下資料（docs/assets/common.js 的 signOut、上一頁）：node tests/logout.test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const read = (f) => fs.readFileSync(path.join(__dirname, '../docs/assets', f), 'utf8');
const CODE = read('common.js');
const jwt = (email, min) => 'x.' + Buffer.from(JSON.stringify({ email, exp: Math.floor(Date.now() / 1000) + min * 60 })).toString('base64url') + '.x';

/** 開一個頁面。session＝這個分頁的儲存空間，同一個分頁的頁面共用 */
function open(session, cfg, google) {
  const on = {};
  class Node { constructor() { this.style = {}; this.kids = []; this.classList = { add() {}, toggle() {} }; } setAttribute() {} appendChild(c) { this.kids.push(c); if (c.onload) setImmediate(c.onload); return c; } append() {} removeChild() {} addEventListener(k, f) { this['on' + k] = f; } prepend() {} querySelector() { return { focus() {} }; } remove() { this.gone = true; } }
  const ss = { getItem: (k) => (k in session ? session[k] : null), setItem: (k, v) => { session[k] = String(v); }, removeItem: (k) => { delete session[k]; } };
  const doc = { documentElement: { style: {} }, head: new Node(), body: new Node(), addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: () => new Node(), createTextNode: () => new Node() };
  const page = { reloads: 0 };
  const win = { Node, google, fetch: (u, o) => (page.fetch || (() => new Promise(() => {})))(o), document: doc, navigator: { userAgent: '' }, sessionStorage: ss, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, URLSearchParams, URL, console, setTimeout, clearTimeout, atob,
    APP_CONFIG: Object.assign({ API_URL: 'https://example.com/exec', GOOGLE_CLIENT_ID: 'x' }, cfg), location: { pathname: '/admin.html', search: '', href: '', reload: () => { page.reloads++; } }, matchMedia: () => ({ matches: false }),
    addEventListener: (k, f) => { (on[k] = on[k] || []).push(f); } };
  win.window = win; win.top = win; win.self = win;
  vm.runInNewContext(CODE, win);
  const fire = (k, e) => (on[k] || []).forEach((f) => f(e || {}));
  return Object.assign(page, { GB: win.GB, on, Node, body: doc.body, leave: () => fire('pagehide'), back: (persisted) => fire('pageshow', { persisted }), hidden: () => doc.documentElement.style.display === 'none', fire });
}
const KEY = 'gb_id_token';

// 1 按登出：登入清掉、畫面蓋住、整頁重來（電話、末五碼只在記憶體，重來就沒了）
{
  const s = { [KEY]: jwt('a@example.com', 60) };
  const p = open(s);
  assert.ok(p.GB.getToken());
  p.GB.signOut();
  assert.ok(!(KEY in s));
  assert.strictEqual(p.reloads, 1);
  assert.ok(p.hidden());
  let stopped = 0;
  p.fire('beforeunload', { stopImmediatePropagation: () => { stopped++; } });
  assert.strictEqual(stopped, 1, '不會被「要離開嗎」擋住');
}

// 2 後台 → 消費者頁 → 登出 → 上一頁
{
  const s = { [KEY]: jwt('a@example.com', 60) };
  const admin = open(s);
  admin.leave();
  open(s).GB.signOut();
  admin.back(true);
  assert.strictEqual(admin.reloads, 1);
  assert.ok(admin.hidden());
}

// 3 登出後換另一個人登入，再按上一頁：也不能看到前一個人的畫面
{
  const s = { [KEY]: jwt('a@example.com', 60) };
  const admin = open(s);
  admin.leave();
  open(s).GB.signOut();
  s[KEY] = jwt('b@example.com', 60);
  admin.back(true);
  assert.strictEqual(admin.reloads, 1);
}

// 4 沒有登出：照常回到剛剛的畫面，不重來
{
  const s = { [KEY]: jwt('a@example.com', 60) };
  const p = open(s);
  p.back(false); // 第一次打開
  p.leave(); p.back(true);
  p.leave(); p.back(true);
  assert.strictEqual(p.reloads, 0);
  assert.ok(!p.hidden());
}

// 5 用電話查的人沒有登入憑證：看完隱私權政策回來還在；別頁登出過就重來
{
  const s = {};
  const p = open(s);
  p.leave(); p.back(true);
  assert.strictEqual(p.reloads, 0);
  p.leave();
  open(s).GB.signOut();
  p.back(true);
  assert.strictEqual(p.reloads, 1);
}

// 5b 在這一頁按登入的（不是帶著登入打開的）：別頁登出後，記憶體裡也不能還留著登入
{
  const s = {};
  const admin = open(s, { API_URL: '' });
  admin.GB.ss.set(KEY, 'mock:a@example.com');
  assert.ok(admin.GB.getToken());
  admin.leave();
  delete s[KEY]; // 別頁登出；就算那一頁是舊版、沒有記下登出時間，也要擋得住
  assert.strictEqual(admin.GB.getToken(), null);
  admin.back(true);
  assert.strictEqual(admin.reloads, 1);
}

// 5c 有的手機瀏覽器回到舊畫面時沒有標示 persisted，一樣要擋
{
  const s = { [KEY]: jwt('a@example.com', 60) };
  const admin = open(s);
  admin.back(false);
  assert.strictEqual(admin.reloads, 0, '第一次打開不重來');
  admin.leave();
  open(s).GB.signOut();
  admin.back(false);
  assert.strictEqual(admin.reloads, 1);
}

// 5d 儲存空間被封鎖：照舊存在記憶體，這一頁還是能用
{
  const p = open(null, { API_URL: '' });
  p.GB.ss.set(KEY, 'mock:a@example.com');
  assert.ok(p.GB.getToken());
  p.GB.ss.del(KEY);
  assert.strictEqual(p.GB.getToken(), null);
}

// 6 離開的時候登入過期了：重來
{
  const s = { [KEY]: jwt('a@example.com', 60) };
  const p = open(s);
  s[KEY] = jwt('a@example.com', 0);
  p.leave(); p.back(true);
  assert.strictEqual(p.reloads, 1);
}

// 7 登出後的登入頁：Google 不會自動把人登入回去；沒登出過的照舊自動登入
const gis = async (s) => {
  const got = { off: 0 };
  const p = open(s, {}, { accounts: { id: { initialize: (o) => { got.auto = o.auto_select; }, disableAutoSelect: () => { got.off++; }, renderButton() {}, prompt() {} } } });
  p.GB.renderSignIn(new p.Node(), () => {});
  await new Promise((r) => setTimeout(r, 20));
  return got;
};

// 8 試用版：平常自動用示範帳號登入，按過登出就停在登入頁
{
  const cfg = { API_URL: '', DEMO_USERS: { admin: 'demo@example.com' } };
  const s = {};
  const p = open(s, cfg);
  assert.ok(p.GB.getToken());
  p.GB.signOut();
  assert.strictEqual(open(s, cfg).GB.getToken(), null);
}

// 9 三個頁面的登出都走 GB.signOut（它會整頁重來），不自己換畫面
for (const [f, n] of [['consumer.js', 2], ['admin.js', 2], ['ship.js', 2]]) {
  const src = read(f);
  assert.strictEqual(src.split('GB.signOut()').length - 1, n, f);
  assert.ok(!/signOut\(\);\s*showSignIn/.test(src), f);
}

(async () => {
  // 10 還在儲存就按登出：先問。選「等一下」不登出；選「還是要登出」才登出；存完了、或只是在拿資料就不問
  {
    const s = { [KEY]: jwt('a@example.com', 60) };
    const p = open(s);
    const tick = () => new Promise((r) => setTimeout(r, 5));
    const answer = async (i) => { const bg = p.body.kids[p.body.kids.length - 1]; bg.kids[0].kids[1].kids[i].onclick(); await tick(); };
    let done;
    p.fetch = () => new Promise((r) => { done = () => r({ ok: true, json: async () => ({ ok: true }) }); });
    const saved = p.GB.api('exportHaomai', {});
    p.GB.signOut();
    assert.strictEqual(p.body.kids.length, 1, '有問');
    await answer(0);
    assert.strictEqual(p.reloads, 0);
    assert.ok(p.GB.getToken(), '等一下：還是登入的');
    p.GB.signOut();
    await answer(1);
    assert.strictEqual(p.reloads, 1);
    assert.strictEqual(p.GB.getToken(), null);
    done();
    await saved;
    s[KEY] = jwt('a@example.com', 60);
    p.fetch = async () => { throw new Error('x'); };
    await assert.rejects(p.GB.api('ask', {})); // 失敗也算結束
    p.fetch = null;
    p.GB.api('adminList');
    p.GB.signOut();
    assert.strictEqual(p.reloads, 2);
    assert.strictEqual(p.body.kids.length, 2, '沒有再問');
  }
  assert.deepStrictEqual(await gis({}), { off: 0, auto: true });
  const s = { [KEY]: jwt('a@example.com', 60) };
  open(s).GB.signOut();
  assert.deepStrictEqual(await gis(s), { off: 1, auto: false });
  console.log('logout.test.js 全部通過');
})();
