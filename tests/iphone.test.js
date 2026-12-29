// iPhone、iPad 整頁跳到 Google 登入再跳回來（common.js 的 goGoogle、backFromGoogle、signInHelp）：node tests/iphone.test.js
// 這裡只驗得到我們自己的程式；Google 那一頁和真的 iPhone 要另外實測
const assert = require('assert');
const { read, settle, Node, open } = require('./fake-dom.js');

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36';
const CFG = { API_URL: 'https://example.com/exec', GOOGLE_CLIENT_ID: 'cid-1' };
const jwt = (o) => 'x.' + Buffer.from(JSON.stringify(Object.assign({ email: 'a@example.com', aud: 'cid-1', exp: 1e9 + 3600 }, o))).toString('base64url') + '.x'; // fake-dom 的現在＝1e12
const google = () => { const g = { init: [], drawn: 0, prompts: 0 }; g.accounts = { id: { initialize: (c) => g.init.push(c), renderButton: () => { g.drawn++; }, prompt: () => { g.prompts++; }, disableAutoSelect() {} } }; return g; };
const page = (o) => { const p = open(Object.assign({ cfg: CFG, token: null, ua: IPHONE, path: '/order/', google: google() }, o));
  p.doc.head.appendChild = (s) => { s.parent = p.doc.head; setImmediate(() => s.onload && s.onload()); return s; }; return p; };
const draw = (p, opts) => { const box = new Node('div'); p.body.appendChild(box); p.GB.renderSignIn(box, () => { p.signed = true; }, opts); return box; };
const back = (session, answer, o) => page(Object.assign({ session, hash: '#' + new URLSearchParams(answer) }, o));
/** 按登入，回傳帶去 Google 的東西 */
const press = (o) => { const session = {}; const p = page(Object.assign({ session }, o)); draw(p).querySelector('.g-btn').click(); return { p, session, q: new URL(p.went[0]).searchParams, url: p.went[0] }; };

(async () => {
  // 1 iPhone：整頁跳過去，不載入跳出視窗的程式；三個頁面都回到同一個網址
  for (const path of ['/order/', '/order/index.html', '/order/admin.html', '/order/ship.html']) {
    const { p, q, url } = press({ path });
    await settle();
    assert.ok(url.startsWith('https://accounts.google.com/o/oauth2/v2/auth?'), url);
    assert.strictEqual(q.get('redirect_uri'), 'https://x.test/order/', path);
    assert.strictEqual(q.get('response_type'), 'id_token');
    assert.strictEqual(q.get('client_id'), 'cid-1');
    assert.strictEqual(q.get('prompt'), 'select_account', '登出後不會又自動登入回去');
    assert.ok(/^[0-9a-f]{32}$/.test(q.get('state')) && /^[0-9a-f]{32}$/.test(q.get('nonce')) && q.get('state') !== q.get('nonce'));
    assert.strictEqual(p.win.google.drawn, 0);
  }
  assert.notStrictEqual(press().q.get('state'), press().q.get('state'));

  // 2 哪些裝置用整頁的：iPhone、新的 iPad（說自己是 Mac，但有觸控）；電腦的 Mac、安卓照舊
  for (const [ua, touch, full] of [[IPHONE, 5, true], [MAC, 5, true], [MAC, 0, false], [ANDROID, 5, false], ['', 0, false]]) {
    const p = page({ ua, touch });
    const box = draw(p);
    await settle();
    assert.strictEqual(!!box.querySelector('.g-btn'), full, ua);
    assert.strictEqual(p.win.google.drawn, full ? 0 : 1, ua);
    assert.strictEqual(p.win.google.prompts, full ? 0 : 1, ua);
  }

  // 3 登入成功回來：記住登入、網址上的憑證清掉、檢查碼用掉、不轉走
  {
    const { session, q } = press({ search: '?openExternalBrowser=1' });
    const t = jwt({ nonce: q.get('nonce') });
    const p = back(session, { state: q.get('state'), id_token: t });
    assert.strictEqual(p.GB.getToken(), t);
    assert.strictEqual(p.url, '/order/?openExternalBrowser=1');
    assert.ok(!('gb_go' in session));
    assert.ok(!p.GB.leaving);
    assert.strictEqual(p.GB.signInNote(), '');
    // 同一個網址再開一次（重播）：檢查碼已經用掉，不能再登入
    delete session.gb_id_token;
    const again = back(session, { state: q.get('state'), id_token: t });
    assert.strictEqual(again.GB.getToken(), null);
    assert.ok(!/id_token/.test(again.url));
  }

  // 4 從後台、幫手頁按的：登入後轉回原本那一頁，連看到哪一批都留著；消費者頁不會先畫出來
  for (const [path, search] of [['/order/admin.html', ''], ['/order/ship.html', '?b=D3&t=pack']]) {
    const { session, q } = press({ path, search });
    const p = back(session, { state: q.get('state'), id_token: jwt({ nonce: q.get('nonce') }) });
    assert.deepStrictEqual(p.went, ['https://x.test' + path + search]);
    assert.deepStrictEqual(p.urls, ['/order/'], '轉走之前先把網址上的憑證清掉');
    assert.ok(p.GB.leaving);
    assert.ok(session.gb_id_token);
  }
  assert.ok(/if \(GB\.leaving \|\|/.test(read('assets/consumer.js')));

  // 5 別人給的連結（檢查碼不對、沒有按過）：不能登入成別人，也不能把已經登入的人換掉
  {
    const { session, q } = press();
    const evil = jwt({ email: 'evil@example.com', nonce: 'n' });
    assert.strictEqual(back(session, { state: 'zzz', id_token: evil }).GB.getToken(), null);
    assert.strictEqual(back({}, { state: q.get('state'), id_token: evil }).GB.getToken(), null);
    const mine = jwt({});
    const p = back({ gb_id_token: mine }, { state: 'zzz', id_token: evil });
    assert.strictEqual(p.GB.getToken(), mine);
    assert.deepStrictEqual(p.went, []);
  }
  // 5a 只有檢查碼不對，其他都對：也不收
  {
    const { session, q } = press();
    const p = back(session, { state: 'zzz', id_token: jwt({ nonce: q.get('nonce') }) });
    assert.strictEqual(p.GB.getToken(), null);
    assert.strictEqual(p.urls[0], '/order/', '不收的也要先把網址上的憑證清掉');
  }
  // 5b 檢查碼對，但憑證不是這一次的、不是給我們網站的、壞掉的：不收
  for (const make of [() => jwt({ nonce: 'other' }), (n) => jwt({ nonce: n, aud: 'other-site' }), () => 'abc', () => '']) {
    const { session, q } = press();
    const p = back(session, { state: q.get('state'), id_token: make(q.get('nonce')) });
    assert.strictEqual(p.GB.getToken(), null);
    assert.strictEqual(p.GB.signInNote(), '登入沒有完成，請再按一次');
    assert.strictEqual(p.GB.signInNote(), '', '只說一次');
  }

  // 6 在 Google 按取消、手機時間不對：說清楚，後台的也會帶回後台說
  {
    const { session, q } = press();
    assert.strictEqual(back(session, { state: q.get('state'), error: 'access_denied' }).GB.signInNote(), '還沒有登入，請再按一次');
    const a = press({ path: '/order/admin.html' });
    const p = back(a.session, { state: a.q.get('state'), error: 'access_denied' });
    assert.deepStrictEqual(p.went, ['https://x.test/order/admin.html']);
    assert.strictEqual(page({ session: a.session, path: '/order/admin.html' }).GB.signInNote(), '還沒有登入，請再按一次');
    const b = press();
    assert.ok(/日期和時間/.test(back(b.session, { state: b.q.get('state'), id_token: jwt({ nonce: b.q.get('nonce'), exp: 1e9 - 10 }) }).GB.signInNote()));
  }

  // 7 網址 # 後面是別的東西：不理它
  for (const hash of ['', '#top', '#id_token=abc', '#state=1']) { const p = page({ hash }); assert.strictEqual(p.url, undefined, hash); assert.strictEqual(p.GB.signInNote(), ''); }

  // 8 儲存空間被封鎖：不會壞，會請他再按一次
  { const p = page({ session: null, hash: '#state=1&id_token=abc' }); assert.ok(p.GB.signInNote()); }

  // 9 「登入不了」：iPhone 給跳出視窗的，其他給整頁的；打開才載入，跳出視窗的不會自動登入
  {
    const p = page(); const el = p.GB.signInHelp(() => {}, {}); p.body.appendChild(el);
    await settle(); assert.strictEqual(p.win.google.drawn, 0);
    el.open = true; el.on.toggle[0](); await settle();
    assert.strictEqual(p.win.google.drawn, 1); assert.strictEqual(p.win.google.prompts, 0); assert.strictEqual(p.win.google.init[0].auto_select, false);
    const a = page({ ua: ANDROID }); const e2 = a.GB.signInHelp(() => {}, {}); a.body.appendChild(e2);
    e2.open = true; e2.on.toggle[0](); e2.on.toggle[0]();
    assert.strictEqual(e2.querySelectorAll('.g-btn').length, 1);
    e2.querySelector('.g-btn').click(); assert.ok(a.went[0].includes('/o/oauth2/v2/auth?'));
  }

  // 10 iPhone 登入過期時還有打到一半的內容：整頁跳走會不見，所以先用跳出視窗的，整頁的收在下面並說清楚
  {
    const p = page(); p.GB.page.unsaved = () => '打到一半的內容會不見。';
    const box = draw(p); await settle();
    assert.ok(!box.querySelector('.g-btn')); assert.strictEqual(p.win.google.drawn, 1);
    const el = p.GB.signInHelp(() => {}, {}); el.open = true; el.on.toggle[0]();
    assert.ok(el.textContent.includes('按下去，打到一半的內容會不見。'));
    assert.ok(el.querySelector('.g-btn'));
  }

  // 10b 打到一半的都記得住（消費者頁）：照樣用整頁的，不用提醒。還在儲存：先用跳出視窗的，並說清楚
  {
    const p = page(); p.GB.page.unsaved = () => '打到一半的內容會不見。'; p.GB.page.safe = () => true;
    assert.ok(draw(p).querySelector('.g-btn'));
    const w = page({ token: jwt({}) }); w.win.fetch = () => new Promise(() => {});
    w.GB.api('setStore', {}); await settle(); assert.ok(w.GB.saving());
    assert.ok(!draw(w).querySelector('.g-btn'));
    assert.ok(w.GB.signInHelp(() => {}, {}).textContent.includes('剛剛按的可能沒有存到'));
  }

  // 10c 跳走前記下位置、沒存到的提醒；回來各拿一次
  {
    const session = {}; const p = page({ session, path: '/order/admin.html' });
    p.GB.page.keep = () => ({ view: 'batch' }); p.GB.page.lost = () => '5 包沒有存到';
    draw(p).querySelector('.g-btn').click();
    const b = page({ session, path: '/order/admin.html' });
    assert.strictEqual(b.GB.kept().view, 'batch'); assert.strictEqual(b.GB.kept().view, undefined);
    assert.strictEqual(b.GB.lostBefore(), '5 包沒有存到'); assert.strictEqual(b.GB.lostBefore(), '');
    ['admin.js', 'ship.js'].forEach((f) => { const s = read('assets/' + f); assert.ok(s.includes('let lost = GB.lostBefore()') && s.includes('GB.page.lost = () => lost'), f); });
  }

  // 10d 沒登入就按上一頁，畫面原封不動回來：記下來的那份丟掉，不會之後又叫回舊草稿
  {
    const session = {}; const p = page({ session }); p.GB.page.keep = () => ({ msgs: [['A1', '舊的']] });
    draw(p).querySelector('.g-btn').click(); assert.ok(session.gb_keep_consumer);
    p.win_('pagehide'); p.win_('pageshow', { persisted: true });
    assert.ok(!('gb_keep_consumer' in session)); assert.strictEqual(p.reloads, 0);
  }

  // 10e 正要轉回後台時，剛好有新版本：不能重新整理，不然會停在消費者頁
  {
    const { session, q } = press({ path: '/order/admin.html' });
    const p = back(session, { state: q.get('state'), id_token: jwt({ nonce: q.get('nonce') }) }, { live: () => '<script src="assets/common.js?v=new9"></script>' });
    await p.show(); assert.ok(p.GB.leaving); assert.strictEqual(p.reloads, 0);
  }

  // 11 三個頁面都有接上「登入不了」和沒成功的原因
  ['consumer.js', 'admin.js', 'ship.js'].forEach((f) => { const s = read('assets/' + f); assert.ok(s.includes('GB.signInHelp('), f); assert.ok(s.includes('GB.signInNote()'), f); });
  console.log('iphone.test.js 全部通過');
})().catch((e) => { console.error(e); process.exit(1); });
