// 每種身分拿到的資料（GB-7），以及預覽用的假後端（mock.js）和真的後端（Code.gs）回傳一樣的欄位（GB-4）：node tests/roles.test.js
// 查的是實際回傳的資料，不是畫面。
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { createEnv } = require('./gas-mock');

const results = [];
async function test(name, fn) {
  try { await fn(); results.push(['✔', name]); } catch (e) { results.push(['✘', name, e]); }
}

// ---------- 真的後端 ----------
const E = createEnv();
const { gas, call, owner } = E;
gas.setup();
E.setSetting('GOOGLE_CLIENT_ID', E.CLIENT_ID);
gas.createDemoData();
call(owner, 'sync');
const SYS = 'sys.admin@gmail.com';
const HELPER = 'helper.one@gmail.com';
E.master.getSheetByName('管理員').appendRow([SYS, '小系', '是', '系統管理者']);
E.master.getSheetByName('管理員').appendRow([HELPER, '小幫', '是', '出貨幫手']);
E.cache.clear();
const F = gas.F;
const rows = () => gas.readOrders_().rows.filter((r) => r[F.orderId]);

// ---------- 預覽用的假後端（在瀏覽器裡跑的 mock.js） ----------
const mem = {};
const store = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
const win = { localStorage: store, sessionStorage: store, location: { search: '', hash: '', href: 'http://127.0.0.1/', pathname: '/' }, navigator: { userAgent: '' }, addEventListener() {}, APP_CONFIG: { API_URL: '' } };
win.window = win;
win.top = win.self = win;
win.document = { addEventListener() {}, querySelector: () => null, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), body: {}, documentElement: { style: {} } };
Object.assign(win, { URLSearchParams, URL, console, setTimeout: (f) => setTimeout(f, 0), clearTimeout, Date, JSON, Math });
vm.createContext(win);
['common.js', 'progress.js', 'mock.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(__dirname, '../docs/assets', f), 'utf8'), win)); // 順序和網頁一樣
const mock = (email, action, payload) => win.MockAPI.handle(Object.assign({ action }, email ? { token: 'mock:' + email } : {}, payload || {}));

const keys = (o) => Object.keys(o || {}).sort();
const keysOf = (list) => Array.from(new Set([].concat(...list.map(keys)))).sort();
// 消費者看得到的一筆訂單：只有自己的訂單內容，姓名、電話遮蔽，不給 Email、批次、序號、內部備註、退款、匯款原文
const CONSUMER = ['amount', 'codItem', 'codeNeed', 'expected', 'formTime', 'haomaiNo', 'hmStore', 'meet', 'msgs', 'name', 'noteCustomer', 'orderId', 'packing', 'payAsk', 'payLast5', 'payStatus', 'payUnits', 'phone', 'phoneBad', 'phoneOk',
  'productName', 'qty', 'ship', 'shipAgain', 'shipNo', 'shipStatus', 'storeBad', 'storeCode', 'storeHint', 'storeLocked', 'storeName', 'together', 'updatedAt', 'variant'].sort();
// 出貨幫手看得到的一包：包貨、貼單要的；不給 Email、完整電話、金額、匯款資料
const HELPER_ITEM = ['also', 'arrive', 'batch', 'cancelled', 'haomaiNo', 'hmStore', 'hold', 'labeled', 'last3', 'name', 'orderId', 'over', 'packed', 'product', 'productName', 'qty', 'refund', 'seq',
  'shipNo', 'shipOn', 'shipStatus', 'storeCode', 'storeName', 'updatedAt', 'variant'].sort();
const fullPhone = /09\d{8}/;

(async () => {
  const me = rows().find((r) => /@/.test(r[F.email]) && /^09\d{8}$/.test(r[F.phone]) && String(r[F.payLast5]).length === 5);
  const email = String(me[F.email]);

  await test('有問題找誰：沒登入只拿得到「聯絡方式」；填信箱就寫寄信、填別的照寫；兩邊的字一樣；沒有「私訊團主」', async () => {
    const say = (c) => { E.setSetting('聯絡方式', c); E.cache.clear(); return gas.askAdmin_(); };
    const web = (c) => { win.localStorage.setItem('gb_contact', c); return win.GB.askAdmin(); };
    const want = { 'help@example.com': '寄信給系統管理者 help@example.com', '信箱：help@example.com（系統管理者）': '寄信給系統管理者 help@example.com', 'Threads @demo_id': '聯絡系統管理者（Threads @demo_id）', '': '聯絡系統管理者' };
    Object.keys(want).forEach((c) => { assert.strictEqual(say(c), want[c]); assert.strictEqual(web(c), want[c]); });
    say('help@example.com');
    const real = JSON.parse(gas.doPost({ postData: { contents: '{"action":"contact"}' } }).getContent());
    assert.deepStrictEqual(real, { ok: true, contact: 'help@example.com' });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(await mock('', 'contact'))), real);
    for (let i = 0; i < 5; i++) gas.doPost({ postData: { contents: '{"action":"lookup","phone":"0900000999","last5":"00000"}' } });
    assert.match(JSON.parse(gas.doPost({ postData: { contents: '{"action":"lookup","phone":"0900000999","last5":"00000"}' } }).getContent()).message, /或寄信給系統管理者 help@example\.com$/);
    ['docs/assets/consumer.js', 'docs/assets/common.js', 'docs/assets/admin.js', 'docs/assets/mock.js', 'apps-script/Code.gs'].forEach((f) => assert.ok(!/私訊(給)?團主/.test(fs.readFileSync(path.join(__dirname, '..', f), 'utf8')), f));
    E.cache.clear();
  });

  await test('消費者（Gmail 登入）：只拿到自己的訂單，欄位只有該給的，姓名電話遮蔽', () => {
    const res = call(email, 'myOrders');
    assert.ok(res.ok, JSON.stringify(res));
    assert.deepStrictEqual(keys(res), ['board', 'email', 'isAdmin', 'ok', 'orders', 'otherPhoneGmail', 'otherPhoneOrders', 'settings']);
    assert.strictEqual(res.isAdmin, false);
    const mine = rows().filter((r) => gas.normEmail_(r[F.email]) === gas.normEmail_(email)).map((r) => r[F.orderId]).sort();
    assert.deepStrictEqual(res.orders.map((o) => o.orderId).sort(), mine, '只有自己的訂單');
    assert.deepStrictEqual(keysOf(res.orders), CONSUMER);
    const s = JSON.stringify(res.orders);
    assert.ok(!fullPhone.test(s), '回傳裡沒有完整手機');
    assert.ok(!s.includes(email), '訂單內容裡沒有 Email');
    assert.ok(res.orders.every((o) => o.name === gas.maskName_(me[F.name]) || o.name.includes('○') || Array.from(o.name).length <= 1), '姓名遮蔽');
    assert.deepStrictEqual(keys(res.settings).filter((k) => /token|secret|key|id$/i.test(k)), [], '設定裡沒有金鑰');
  });

  await test('消費者（電話＋末五碼）：欄位和 Gmail 登入一樣，電話遮蔽', () => {
    const res = call(null, 'lookup', { phone: me[F.phone], last5: String(me[F.payLast5]) });
    assert.ok(res.ok, JSON.stringify(res));
    assert.deepStrictEqual(keys(res), ['board', 'ok', 'orders', 'phone', 'settings']);
    assert.deepStrictEqual(keysOf(res.orders), CONSUMER);
    assert.ok(!fullPhone.test(JSON.stringify(res)), '回傳裡沒有完整手機');
    assert.ok(res.orders.every((o) => gas.normPhone_(rows().find((r) => r[F.orderId] === o.orderId)[F.phone]) === gas.normPhone_(me[F.phone])), '只有這支電話的訂單');
  });

  await test('消費者：手機核對打錯時只說第幾碼不同，不回傳下單時填的號碼', () => {
    const wrong = String(me[F.phone]).slice(0, 9) + (String(me[F.phone]).slice(-1) === '1' ? '2' : '1');
    const res = call(email, 'checkPhone', { orderId: me[F.orderId], phone: wrong });
    if (res.ok === false) return; // 已經鎖住（交給好賣+）就不用核對
    assert.deepStrictEqual(keys(res), ['diff', 'ok', 'same', 'why']);
    assert.ok(!JSON.stringify(res).includes(String(me[F.phone])));
  });

  await test('消費者、出貨幫手：不能用團主的功能', () => {
    [email, HELPER].forEach((who) => ['adminList', 'log', 'previewAs', 'messages', 'backupList', 'editOrder', 'exportHaomai', 'setWish', 'joinOrders', 'setBoard'].forEach((a) => {
      const res = call(who, a, { orderId: me[F.orderId] });
      assert.strictEqual(res.ok, false, who + ' ' + a);
      assert.ok(['FORBIDDEN', 'HELPER'].includes(res.error), who + ' ' + a + ' ' + res.error);
    }));
    assert.strictEqual(call(email, 'shipList').error, 'FORBIDDEN', '消費者不能看出貨清單');
  });

  await test('出貨幫手：只拿到包貨、貼單要的欄位；沒有 Email、完整電話、金額、匯款資料', () => {
    // 先排一批，出貨清單才有東西
    const ok = rows().filter((r) => r[F.product] === 'A' && r[F.shipStatus] === '未匯入' && !String(r[F.batch]) && /^09\d{8}$/.test(r[F.phone]) && String(r[F.name]).trim()).slice(0, 2);
    const t = gas.readOrders_();
    const w = {};
    if (!gas.plans_().A) assert.ok(call(owner, 'setShipPlan', { product: 'A', ship: gas.addDays_(gas.today_(), 10), rest: true }).ok);
    const p = gas.plans_().A;
    ok.forEach((r) => { const i = t.byId[r[F.orderId]]; Object.assign(t.rows[i], { [F.payStatus]: '下單成功', [F.storeCode]: '022130', [F.storeName]: '六張黎店', [F.storeCheck]: '✓人工｜022130｜六張黎店', [F.phoneCheck]: gas.phoneMark_(gas.normPhone_(t.rows[i][F.phone]), '2026-12-20 10:00:00'), [F.shipAsk]: gas.shipMark_(p.ship, p.arrive, '可以', 'x') }); w[i] = 1; });
    gas.writeOrders_(t, w);
    gas.bumpDataVersion_();
    const made = call(owner, 'makeBatch', { product: 'A', orderIds: ok.map((r) => r[F.orderId]) });
    assert.ok(made.ok, JSON.stringify(made));
    const res = call(HELPER, 'shipList');
    assert.ok(res.ok, JSON.stringify(res));
    assert.deepStrictEqual(keys(res), ['batchInfo', 'isAdmin', 'items', 'ok', 'products', 'user']);
    assert.strictEqual(res.isAdmin, false);
    assert.ok(res.items.length >= 1);
    assert.deepStrictEqual(keysOf(res.items), HELPER_ITEM);
    const s = JSON.stringify(res);
    assert.ok(!fullPhone.test(s), '沒有完整手機');
    assert.ok(!rows().some((r) => /@/.test(r[F.email]) && s.includes(String(r[F.email]))), '沒有任何客人的 Email');
    assert.deepStrictEqual(keysOf(res.products), ['code', 'name', 'variants'], '團的資料只有代碼、名稱、款式（沒有表單網址）');
  });

  await test('團主、系統管理者：後台拿到全部欄位（要對帳、出貨），身分分得出來', () => {
    const a = call(owner, 'adminList');
    const b = call(SYS, 'adminList');
    assert.ok(a.ok && b.ok);
    assert.deepStrictEqual(keys(a), keys(b));
    assert.deepStrictEqual(keys(a), ['backup', 'batchInfo', 'board', 'fields', 'gate', 'labels', 'lastSync', 'messages', 'ok', 'payStatus', 'plans', 'products', 'rows', 'settings', 'shipStatus', 'staff', 'user']);
    assert.deepStrictEqual(keysOf(a.staff), ['email', 'name', 'role']);
    assert.strictEqual(a.staff.find((x) => x.email === SYS).role, '系統管理者');
    assert.ok(!JSON.stringify(a.settings).match(/GOOGLE_CLIENT_ID|SECRET|TOKEN/i), '後台設定沒有金鑰');
  });

  // ---------- GB-4：預覽和真的後端一樣 ----------
  await test('預覽：消費者拿到的欄位和真的後端一樣（Gmail 登入、電話查詢）', async () => {
    await mock(null, 'mockReset');
    const res = await mock('admin@demo.tw', 'adminList');
    const fi = (k) => res.fields.indexOf(k);
    const r = res.rows.find((x) => /@/.test(x[fi('email')]) && /^09\d{8}$/.test(String(x[fi('phone')])));
    const g = await mock(r[fi('email')], 'myOrders');
    assert.ok(g.ok, JSON.stringify(g));
    assert.deepStrictEqual(keys(g), ['board', 'email', 'isAdmin', 'ok', 'orders', 'otherPhoneGmail', 'otherPhoneOrders', 'settings']);
    assert.deepStrictEqual(keysOf(g.orders), CONSUMER);
    assert.ok(!fullPhone.test(JSON.stringify(g.orders)), '預覽也不給完整手機');
    const l = await mock(null, 'lookup', { phone: String(r[fi('phone')]), last5: String(r[fi('payLast5')]).split('/')[0] });
    assert.ok(l.ok, JSON.stringify(l));
    assert.deepStrictEqual(keys(l), ['board', 'ok', 'orders', 'phone', 'settings']);
    assert.deepStrictEqual(keysOf(l.orders), CONSUMER);
  });

  await test('預覽：出貨幫手、團主拿到的欄位和真的後端一樣', async () => {
    const h = await mock('helper@demo.tw', 'shipList');
    assert.ok(h.ok, JSON.stringify(h));
    assert.deepStrictEqual(keys(h), ['batchInfo', 'isAdmin', 'items', 'ok', 'products', 'user']);
    assert.deepStrictEqual(keysOf(h.items), HELPER_ITEM);
    assert.ok(!fullPhone.test(JSON.stringify(h)), '預覽的出貨幫手也不給完整手機');
    assert.strictEqual((await mock('helper@demo.tw', 'adminList')).error, 'HELPER');
    const a = await mock('admin@demo.tw', 'adminList');
    const real = call(owner, 'adminList');
    assert.strictEqual(JSON.stringify(a.fields), JSON.stringify(real.fields), '訂單欄位順序一樣');
    assert.deepStrictEqual(keys(a).filter((k) => !keys(real).includes(k)), [], '預覽沒有多給後端沒有的東西');
    assert.deepStrictEqual(keys(real).filter((k) => !keys(a).includes(k)), [], '預覽沒有少給');
  });

  await test('預覽：同一筆訂單的判斷規則和真的後端一樣（能不能分批、匯出、回答取貨時間）', async () => {
    // 同一組假訂單同時放進兩邊，逐筆比「為什麼不能排」「為什麼不能匯出」「消費者看到的取貨時間」
    const T = gas.today_();
    const plan = gas.planDates_(gas.addDays_(T, 5), gas.arriveOf_(gas.addDays_(T, 5)), T);
    const mark = (ans) => gas.shipMark_(plan.ship, plan.arrive, ans, 'x');
    const base = { payStatus: '下單成功', shipStatus: '未匯入', storeCode: '022130', storeName: '六張黎店', storeCheck: '✓人工｜022130｜六張黎店', phone: '0912345678', name: '王測試', noteInternal: '', batch: '', shipAsk: mark('可以') };
    base.phoneCheck = gas.phoneMark_('0912345678', '2026-12-20 10:00:00');
    const cases = [
      {}, { payStatus: '待對帳' }, { payStatus: '已取消' }, { shipStatus: '已匯入好賣+' }, { shipStatus: '缺貨' },
      { storeCode: '' }, { storeCheck: '' }, { phone: '091234567' }, { phoneCheck: '' }, { phoneCheck: gas.phoneMark_('0911111111', '2026-12-20 10:00:00') },
      { name: ' ' }, { noteInternal: '【好賣+退件：門市錯】x' }, { shipAsk: '' }, { shipAsk: mark('不行') }, { shipAsk: mark('') },
      { batch: 'A9' }, { batch: 'A9', shipAsk: mark('不行') }, { batch: 'A9', shipAsk: '' }, { batch: 'A9', shipStatus: '已匯入好賣+', shipAsk: mark('') },
      { deliver: '面交' }, { deliver: '面交', shipStatus: '已出貨' }, { deliver: '面交', storeCode: '', phoneCheck: '', shipAsk: '' }, { deliver: '面交', payStatus: '待對帳' }, { deliver: '面交', payStatus: '已取消' },
    ];
    const mk = (o, i) => { const r = gas.ORDER_FIELDS.map(() => ''); Object.assign(o, { orderId: 'Z-' + i, product: 'A' }); Object.keys(o).forEach((k) => { r[F[k]] = o[k]; }); return r; };
    // 後端：把這一團的寄出日設成 plan
    const P = PropertiesService_set(plan);
    const sm = mockRules();
    cases.forEach((c, i) => {
      const r = mk(Object.assign({}, base, c), i);
      const label = JSON.stringify(c);
      assert.strictEqual(sm.dataProblem(r), gas.dataProblem_(r), '資料檢查 ' + label);
      assert.strictEqual(sm.exportProblem(r), gas.exportProblem_(r), '能不能匯出 ' + label);
      assert.strictEqual(sm.batchProblem(r), gas.batchProblem_(r), '能不能分批 ' + label);
      assert.strictEqual(JSON.stringify(sm.publicShip(r)), JSON.stringify(gas.publicShip_(r)), '消費者看到的取貨時間 ' + label);
      assert.strictEqual(sm.shipHold(r), gas.shipHold_(r), '包裹先放旁邊 ' + label);
    });
    P.restore();
  });

  await test('預覽：電話、門市、姓名遮蔽的規則和真的後端一樣', () => {
    const G = win.GB;
    ['0912345678', '０９１２３４５６７８', '0912-345-678', '912345678', '09123456789', '0212345678', '', '+886912345678', ' 0912 345 678 ', 'abc'].forEach((p) => {
      assert.strictEqual(G.normPhone(p), gas.normPhone_(p), '整理電話 ' + p);
      assert.strictEqual(G.phoneBad(p), gas.phoneBadText_(p), '電話哪裡不對 ' + p);
    });
    [['0912345678', '0912345678｜2026-12-20 10:00:00'], ['0912345678', '0911111111｜2026-12-20'], ['0912345678', ''], ['0912-345-678', '0912345678｜x｜團主']].forEach(([phone, phoneCheck]) => {
      const r = gas.ORDER_FIELDS.map(() => '');
      Object.assign(r, { [F.phone]: phone, [F.phoneCheck]: phoneCheck });
      assert.strictEqual(!!G.phoneOk({ phone, phoneCheck }), gas.phoneOk_(r), '手機核對過了沒 ' + phone + ' ' + phoneCheck);
    });
    [['022130', '六張黎店', '✓人工｜022130｜六張黎店'], ['022130', '六張黎店', '✓｜022130｜六張黎店｜六張黎店｜'], ['022130', '八德新市店', '✓｜022130｜六張黎店'], ['022130', '六張黎店', '✗｜022130｜六張黎店｜樹林'], ['022130', '六張黎店', ''], ['', '', '']].forEach(([storeCode, storeName, storeCheck]) => {
      const r = gas.ORDER_FIELDS.map(() => '');
      Object.assign(r, { [F.storeCode]: storeCode, [F.storeName]: storeName, [F.storeCheck]: storeCheck });
      assert.strictEqual(G.storeCheck({ storeCode, storeName, storeCheck }).state || '', gas.storeCheckOf_(r).state || '', '門市檢查 ' + storeCheck);
    });
    ['王小明', '王', '', 'Amy Lin', '歐陽小明'].forEach((n) => assert.strictEqual(G.maskName(n), gas.maskName_(n), '姓名遮蔽 ' + n));
  });

  results.forEach(([m, n, e]) => console.log(m, n, e ? '\n   ' + (e.message || e) : ''));
  const bad = results.filter((r) => r[0] === '✘').length;
  console.log('\n身分與預覽一致：' + (results.length - bad) + ' / ' + results.length + ' 通過');
  process.exit(bad ? 1 : 0);
})();

// ---------- 規則比對用的小工具 ----------
/** 後端：暫時把 A 團的寄出日設成 plan（測完還原） */
function PropertiesService_set(plan) {
  const before = gas.plans_();
  const res = call(owner, 'setShipPlan', { product: 'A', ship: plan.ship, arrive: plan.arrive, rest: true });
  assert.ok(res.ok, JSON.stringify(res));
  return { restore: () => { if (before.A) call(owner, 'setShipPlan', { product: 'A', ship: before.A.ship, arrive: before.A.arrive, rest: true }); else call(owner, 'setShipPlan', { product: 'A', clear: true }); } };
}
/** 預覽：拿出 mock.js 裡同名的規則（用同一份 plans） */
function mockRules() {
  const src = fs.readFileSync(path.join(__dirname, '../docs/assets/mock.js'), 'utf8');
  // 把 IIFE 裡的規則函式露出來：在結尾加一行把它們掛到 window
  const open = src.replace("window.MockAPI = { handle, KEY };", "window.MockAPI = { handle, KEY }; window.__rules = { dataProblem, exportProblem, batchProblem, publicShip, shipHold, F };");
  const w2 = Object.assign({}, win);
  w2.window = w2;
  vm.createContext(w2);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../docs/assets/common.js'), 'utf8'), w2);
  vm.runInContext(open, w2);
  const R = w2.__rules;
  assert.strictEqual(JSON.stringify(Object.keys(R.F)), JSON.stringify(Object.keys(F)), '兩邊的訂單欄位一樣');
  const db = { plans: gas.plans_() };
  return {
    dataProblem: (r) => R.dataProblem(r),
    exportProblem: (r) => R.exportProblem(r),
    batchProblem: (r) => R.batchProblem(r, db, null),
    publicShip: (r) => R.publicShip(r, db),
    shipHold: (r) => R.shipHold(r),
  };
}
