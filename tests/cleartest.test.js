// 清除測試團、產品代碼規則：node tests/cleartest.test.js
// 能兩邊跑的，在真的後端（Code.gs）和預覽用的假後端（mock.js）各跑一次。資料都是假的。
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { createEnv } = require('./gas-mock');

const RealDate = Date;
let shift = 0;
class FakeDate extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + shift); }
  static now() { return RealDate.now() + shift; }
  static [Symbol.hasInstance](x) { return Object.prototype.toString.call(x) === '[object Date]'; }
}
global.Date = FakeDate;
const HOUR = 3600 * 1000;
const later = (ms) => { shift += ms; };

const results = [];
async function test(name, fn) {
  try { await fn(); results.push(['✔', name]); } catch (e) { results.push(['✘', name, e]); }
}
const SYS = 'sys.admin@gmail.com';
const HELPER = 'helper.one@gmail.com';
const JPG = 'data:image/jpeg;base64,/9j/' + 'A'.repeat(400);
const HEAD = ['時間戳記', '電子郵件地址', '姓名', '電話', '款式（單選）', '數量', '社群帳號', '備註'];
const NAME = '【測試】小魚燈籠吊飾';

/** 兩個真的團（A 匯款 20 筆、F 取貨付款 3 筆）＋要測的團，已做好第一份每日備份 */
function world(tests) {
  const E = createEnv();
  const { gas, call, owner } = E;
  gas.setup();
  E.setSetting('GOOGLE_CLIENT_ID', E.CLIENT_ID);
  const src = E.master.getSheetByName('產品來源');
  src.data = src.data.slice(0, 1); // 只留標題，自己加要用的團
  const F = gas.F;
  const W = {
    E, gas, call, owner, F, n: 0,
    sheet: (n) => E.files[E.props.get('SS_ID')].getSheetByName(n),
    rows: () => gas.readOrders_().rows.filter((r) => r[F.orderId]),
    ids: (p) => W.rows().filter((r) => r[F.product] === p).map((r) => r[F.orderId]),
    get: (id) => W.rows().find((r) => r[F.orderId] === id),
    api: (a, p, who) => { E.cache.clear(); return call(who || SYS, a, p || {}); },
    ok: (a, p, who) => { const r = W.api(a, p, who); assert.ok(r.ok, a + ' ' + JSON.stringify(r).slice(0, 300)); return r; },
    add: (code, name, count, more) => {
      const file = E.env.SpreadsheetApp.create('表單 ' + code);
      const rows = [HEAD];
      for (let i = 0; i < count; i++) { const k = ++W.n; rows.push([new Date(Date.now() - HOUR + i * 1000), 'buyer' + k + '@gmail.com', '測試' + k, "'09000" + String(k).padStart(5, '0'), '藍色 $450', '1', 'demo_' + k, '']); }
      file.getSheets()[0].getRange(1, 1, rows.length, HEAD.length).setValues(rows);
      const s = W.sheet('產品來源');
      const cols = s.getDataRange().getValues()[0];
      const v = Object.assign({ 產品代碼: code, 產品名稱: name, 回應試算表ID或網址: file.getId(), 啟用: '是', 匯款加減: '+5', 收款方式: '取貨付款',
        '欄:時間': '時間戳記', '欄:Email': '電子郵件地址', '欄:姓名': '姓名', '欄:電話': '電話', '欄:款式': '款式', '欄:數量': '數量', '欄:總金額': '款式', '欄:社群帳號': '社群帳號', '欄:消費者備註': '備註' }, more);
      s.appendRow(cols.map((c) => (v[c] === undefined ? '' : v[c])));
      return file;
    },
    line: (code) => W.sheet('產品來源').data.findIndex((r) => r && r[0] === code),
    set: (code, head, v) => { const s = W.sheet('產品來源'); s.getRange(W.line(code) + 1, s.getDataRange().getValues()[0].indexOf(head) + 1).setValue(v); },
    off: (code) => W.set(code, '啟用', '否'),
    groups: () => W.ok('testGroups').groups,
    group: (code) => W.groups().find((g) => g.code === code),
    clear: (code, who, count) => W.api('clearTest', { code, count: count === undefined ? W.ids(code).length : count }, who),
    day: () => { later(24 * HOUR); gas.autoBackup(); },
    alert: () => W.ok('adminList').backup.alert,
    mails: () => E.mails.filter((m) => /資料少了/.test(m.subject)).length,
    del: (id) => { const s = W.sheet('訂單'); const i = s.data.findIndex((r) => r[0] === id); assert.ok(i > 0, id); s.data.splice(i, 1); },
    /** 以前匯入過、代碼是 TEST 的單（現在的程式不會再產生） */
    orphan: (from, code) => { const s = W.sheet('訂單'); s.data.forEach((r) => { if (r[F.product] === from) { r[F.product] = code; r[F.orderId] = code + String(r[F.orderId]).slice(from.length); } }); W.sheet('產品來源').data.splice(W.line(from), 1); gas.bumpDataVersion_(); W.day(); W.ok('backupAck'); E.mails.length = 0; },
  };
  const admins = E.master.getSheetByName('管理員');
  admins.appendRow([SYS, '小系', '是', '系統管理者']);
  admins.appendRow([HELPER, '小幫', '是', '出貨幫手']);
  W.add('A', '刺青吊飾', 20);
  W.add('F', '小魚燈籠吊飾', 3);
  Object.keys(tests || { T: 3 }).forEach((c) => W.add(c, NAME, (tests || { T: 3 })[c]));
  W.ok('sync');
  gas.installAutoBackup();
  later(HOUR);
  return W;
}
/** T 團走到最後一步：寄出日、批次、留言、圖片都有 */
function busy(W) {
  const { F, gas } = W;
  const t = gas.readOrders_();
  const w = {};
  const ship = gas.addDays_(gas.today_(), 5);
  W.ok('setShipPlan', { product: 'T', ship });
  const plan = W.ok('adminList').plans.T;
  t.rows.forEach((r, i) => {
    if (r[F.product] !== 'T') return;
    Object.assign(r, { [F.storeCode]: '022130', [F.storeName]: '六張黎店', [F.storeCheck]: '✓人工｜022130｜六張黎店', [F.phoneCheck]: gas.phoneMark_(gas.normPhone_(r[F.phone]), 'x'), [F.shipAsk]: gas.shipMark_(plan.ship, plan.arrive, '可以', 'x'), [F.version]: r[F.version] + 1 });
    w[i] = 1;
  });
  gas.writeOrders_(t, w);
  gas.bumpDataVersion_();
  assert.strictEqual(W.ok('makeBatch', { product: 'T', orderIds: ['T-0001', 'T-0002'] }).batch, 'T1');
  W.ok('exportHaomai', { orderIds: ['T-0001', 'T-0002'] });
  const buyer = W.get('T-0001')[F.email];
  W.ok('ask', { orderId: 'T-0001', text: '測試留言', image: JPG }, buyer);
  W.ok('reply', { orderId: 'T-0001', text: '收到', status: '處理完' });
  W.ok('ask', { orderId: 'A-0001', text: '真的留言', image: JPG }, W.get('A-0001')[F.email]);
  later(HOUR);
  return buyer;
}

// ---------- 預覽用的假後端 ----------
const mem = {};
const store = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
const win = { localStorage: store, sessionStorage: store, location: { search: '', hash: '', href: 'http://127.0.0.1/', pathname: '/' }, navigator: { userAgent: '' }, addEventListener() {}, APP_CONFIG: { API_URL: '' } };
win.window = win; win.top = win.self = win;
win.document = { addEventListener() {}, querySelector: () => null, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), body: {}, documentElement: { style: {} } };
Object.assign(win, { URLSearchParams, URL, console, setTimeout: (f) => setTimeout(f, 0), clearTimeout, Date, JSON, Math });
vm.createContext(win);
['common', 'mock'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(__dirname, '../docs/assets/' + f + '.js'), 'utf8'), win));
const mock = async (who, action, p) => JSON.parse(JSON.stringify(await win.MockAPI.handle(Object.assign({ action }, who ? { token: 'mock:' + who } : {}, p || {}))));

(async () => {
  // ---------- 清得掉 ----------
  await test('整團清掉：訂單、留言、圖片、寄出日、批次、產品來源都不見；別團一格都沒動；修改紀錄有一筆', () => {
    const W = world();
    const { F } = W;
    const buyer = busy(W);
    assert.ok(W.ok('shipList', {}, HELPER).items.length === 2);
    W.off('T');
    const real = () => JSON.stringify([W.rows().filter((r) => r[F.product] !== 'T'), W.sheet('產品來源').data.filter((r) => r[0] !== 'T'), W.sheet('訂單問題').data.filter((r) => r[1] !== 'T-0001')]);
    const before = real();
    const g = W.group('T');
    assert.deepStrictEqual([g.name, g.n, g.first, g.last, g.msgs, g.hm, g.source, g.why], [NAME, 3, 'T-0001', 'T-0003', 3, 2, 1, '']);
    const bd = { on: true, stage: 'make', eta: null, note: '', paid: false, at: '' }; // 各團進度：改名成測試團之前寫過的也要清
    W.E.props.set('BOARD', JSON.stringify({ A: bd, T: bd }));
    const r = W.clear('T');
    assert.ok(r.ok, JSON.stringify(r));
    assert.deepStrictEqual([r.count, r.msgs, r.lost], [3, 3, false]);
    assert.deepStrictEqual(Object.keys(W.ok('adminList').board), ['A']);
    assert.strictEqual(real(), before, '真的團、真的留言不能動到');
    assert.deepStrictEqual(W.ids('T'), []);
    assert.strictEqual(W.line('T'), -1);
    const a = W.ok('adminList');
    assert.ok(!('T' in a.plans) && !('T1' in a.batchInfo) && !a.products.some((p) => p.code === 'T') && !a.messages.some((m) => m.id === 'T-0001') && !a.lastSync.report.some((x) => x.product === 'T'));
    assert.strictEqual(a.messages.filter((m) => m.id === 'A-0001').length, 1);
    const img = W.E.files[W.E.props.get('IMG_SS_ID')].getSheetByName('圖片');
    assert.deepStrictEqual(img.getDataRange().getValues().slice(1).map((x) => x[1]), ['A-0001']);
    assert.deepStrictEqual([W.ok('shipList', {}, HELPER).items.length, W.ok('shipList', {}, HELPER).products.some((p) => p.code === 'T')], [0, false]);
    assert.strictEqual(W.ok('myOrders', {}, buyer).orders.length, 0, '客人查不到');
    const log = W.ok('log', { kind: 'manual' }).entries.filter((e) => e[2] === '清除測試團');
    assert.strictEqual(log.length, 1);
    assert.deepStrictEqual([log[0][1], log[0][5], log[0][6], log[0][8]], [SYS, 'T ' + NAME, '3 筆訂單、3 則留言、1 張圖片', '系統管理者']);
    assert.match(log[0][7], /先備份了一份/);
    assert.ok(W.ok('backupList').slots.some((x) => x.kind === '清除測試團前'));
    assert.deepStrictEqual(W.groups(), []);
    assert.ok(W.ok('sync').report.every((x) => x.ok && x.verified && !x.added));
  });

  await test('代碼 TEST 留下來、「產品來源」已經沒有的舊訂單：看得到、可以取消、可以清掉', () => {
    const W = world({ T: 2 });
    W.orphan('T', 'TEST');
    assert.deepStrictEqual(W.ids('TEST'), ['TEST-0001', 'TEST-0002']);
    assert.ok(W.ok('adminList').rows.some((r) => r[0] === 'TEST-0001'));
    const u = W.ok('update', { changes: [{ orderId: 'TEST-0001', version: W.get('TEST-0001')[W.F.version], fields: { payStatus: '已取消' } }] });
    assert.ok(u.results[0].ok, JSON.stringify(u));
    assert.strictEqual(W.group('TEST').why, '');
    assert.strictEqual(W.clear('TEST').count, 2);
    W.day();
    assert.deepStrictEqual([W.ids('TEST').length, W.alert(), W.mails()], [0, null, 0]);
  });

  await test('只剩「產品來源」那一列、沒有訂單的測試團：也清得掉', () => {
    const W = world({ T: 0 });
    W.off('T');
    assert.deepStrictEqual([W.group('T').n, W.group('T').why], [0, '']);
    assert.ok(W.clear('T').ok);
    assert.strictEqual(W.line('T'), -1);
  });

  // ---------- 真的團刪不掉 ----------
  await test('真的團刪不掉：就算停用、不在「產品來源」、代碼叫 TEST，都不會列出來也刪不掉', () => {
    const W = world();
    W.off('A');
    W.orphan('F', 'TEST'); // 真的團只是代碼像測試
    assert.deepStrictEqual(W.groups().map((g) => g.code), ['T']);
    ['A', 'TEST', 'Z', '', '__proto__'].forEach((c) => assert.strictEqual(W.clear(c).error, 'NOT_FOUND', c));
    assert.deepStrictEqual([W.ids('A').length, W.ids('TEST').length], [20, 3]);
  });
  await test('同一個代碼裡混到真的訂單，或「產品來源」已經改成真的團名：整團不能清', () => {
    const W = world();
    W.off('T');
    W.set('T', '產品名稱', '水滴燈塔勳章');
    assert.match(W.group('T').why, /現在是「水滴燈塔勳章」/);
    assert.strictEqual(W.clear('T').error, 'STATE');
    W.set('T', '產品名稱', NAME);
    const s = W.sheet('訂單');
    s.data.find((r) => r[0] === 'T-0002')[W.F.productName] = '水滴燈塔勳章';
    assert.match(W.group('T').why, /1 筆的產品名稱開頭不是/);
    assert.strictEqual(W.clear('T', SYS, 2).error, 'STATE');
    assert.strictEqual(W.clear('T', SYS, 3).error, 'STATE');
    assert.strictEqual(W.ids('T').length, 3);
  });
  await test('名稱只是中間有「測試」、或沒有【】的，不算測試團', () => {
    const W = world({});
    W.add('X', '測試團', 1); W.add('Y', '小魚【測試】', 1);
    W.ok('sync');
    W.off('X'); W.off('Y');
    assert.deepStrictEqual(W.groups(), []);
    assert.strictEqual(W.clear('X').error, 'NOT_FOUND');
  });
  await test('啟用中刪不掉；「啟用」空白也算啟用', () => {
    const W = world();
    assert.match(W.group('T').why, /還在啟用中/);
    assert.match(W.clear('T').message, /「啟用」改成「否」/);
    W.set('T', '啟用', '');
    assert.strictEqual(W.clear('T').error, 'STATE');
    assert.strictEqual(W.ids('T').length, 3);
  });

  // ---------- 誰能用 ----------
  await test('團主、幫手、客人、沒登入、停用的系統管理者：都看不到清單也刪不掉', () => {
    const W = world();
    W.off('T');
    W.sheet('管理員').appendRow(['old.sys@gmail.com', '', '否', '系統管理者']);
    W.sheet('管理員').appendRow(['old.sys@gmail.com', '', '是', '團主']); // 以前是系統管理者，現在是團主
    [[W.owner, 'FORBIDDEN'], ['old.sys@gmail.com', 'FORBIDDEN'], [HELPER, 'FORBIDDEN'], ['nobody@gmail.com', 'FORBIDDEN'], ['', 'AUTH']].forEach(([who, code]) => {
      W.E.cache.clear();
      assert.strictEqual(W.call(who, 'testGroups').error, code, who);
      assert.strictEqual(W.call(who, 'clearTest', { code: 'T', count: 3 }).error, code, who);
    });
    assert.strictEqual(W.ids('T').length, 3);
  });

  // ---------- 按兩次、同時有人在改、備份失敗 ----------
  await test('連按兩次：第二次只說已經清掉，不會多刪、不會多記一筆', () => {
    const W = world();
    W.off('T');
    assert.ok(W.clear('T', SYS, 3).ok);
    const n = W.rows().length;
    const again = W.clear('T', SYS, 3);
    assert.deepStrictEqual([again.error, /已經清掉/.test(again.message), W.rows().length], ['NOT_FOUND', true, n]);
    assert.strictEqual(W.ok('log', { kind: 'manual' }).entries.filter((e) => e[2] === '清除測試團').length, 1);
  });
  await test('筆數和畫面上不一樣、備份時被改成啟用、備份時多了一筆：都不刪', () => {
    const W = world();
    W.off('T');
    assert.match(W.clear('T', SYS, 2).message, /筆數變了，現在是 3 筆/);
    [undefined, '3', null].forEach((count) => assert.strictEqual(W.api('clearTest', { code: 'T', count }).error, 'STATE'));
    const create = W.E.env.SpreadsheetApp.create;
    W.E.env.SpreadsheetApp.create = (n) => { if (/備份/.test(n)) W.set('T', '啟用', '是'); return create(n); };
    assert.match(W.clear('T').message, /還在啟用中/);
    W.off('T');
    assert.strictEqual(W.ids('T').length, 3);
    W.E.env.SpreadsheetApp.create = (n) => { if (/備份/.test(n)) { const s = W.sheet('訂單'); const r = s.data.find((x) => x[0] === 'T-0003').slice(); r[0] = 'T-9001'; s.appendRow(r.map((v) => (typeof v === 'string' ? "'" + v : v))); } return create(n); };
    assert.match(W.clear('T').message, /筆數變了，現在是 4 筆/);
    W.E.env.SpreadsheetApp.create = create;
    assert.strictEqual(W.ids('T').length, 4);
  });
  await test('備份沒成功：什麼都不刪；正在備份時請他等', () => {
    const W = world();
    busy(W);
    W.off('T');
    const create = W.E.env.SpreadsheetApp.create;
    const snap = () => JSON.stringify(['訂單', '訂單問題', '產品來源', '修改紀錄'].map((n) => W.sheet(n).data));
    const before = snap();
    W.E.env.SpreadsheetApp.create = () => { throw new Error('空間滿了'); };
    const r = W.clear('T');
    W.E.env.SpreadsheetApp.create = create;
    assert.deepStrictEqual([r.error, /什麼都沒有刪/.test(r.message)], ['BACKUP', true]);
    assert.strictEqual(snap(), before);
    W.E.props.set('BK_BUSY', String(Date.now()));
    assert.strictEqual(W.clear('T').error, 'BUSY');
    W.E.props.delete('BK_BUSY');
    assert.strictEqual(snap(), before);
    assert.ok(W.clear('T').ok, '好了就能清');
  });
  await test('更新訂單讀表單讀到一半，測試團被停用又清掉：不會又匯進來', () => {
    const W = world();
    const open = W.E.env.SpreadsheetApp.openById;
    const tId = W.sheet('產品來源').data[W.line('T')][2];
    let done = false;
    W.E.env.SpreadsheetApp.openById = (id) => {
      if (id === tId && !done) { done = true; const f = open(id); W.off('T'); assert.ok(W.clear('T').ok); return f; }
      return open(id);
    };
    const rep = W.ok('sync').report;
    W.E.env.SpreadsheetApp.openById = open;
    assert.ok(done);
    assert.deepStrictEqual([W.ids('T').length, rep.map((r) => r.product).join()], [0, 'A,F']);
  });
  await test('刪到一半斷掉：訂單還在，再按一次就清乾淨', () => {
    const W = world();
    busy(W);
    W.off('T');
    const s = W.sheet('訂單');
    const del = s.deleteRows;
    s.deleteRows = () => { throw new Error('逾時'); };
    assert.strictEqual(W.clear('T').error, 'SERVER');
    s.deleteRows = del;
    assert.strictEqual(W.ids('T').length, 3);
    assert.strictEqual(W.group('T').why, '');
    assert.ok(W.clear('T').ok);
    assert.strictEqual(W.ids('T').length, 0);
    W.day();
    assert.deepStrictEqual([W.alert(), W.mails()], [null, 0]);
  });

  // ---------- 備份 ----------
  await test('清除的那幾秒剛好有人在試算表排序：停下來，真的單一筆都沒少；再按一次就清乾淨', () => {
    for (const name of ['訂單', '訂單問題']) {
      const W = world();
      busy(W);
      W.off('T');
      const real = () => JSON.stringify([W.rows().filter((r) => r[W.F.product] !== 'T').map((r) => r[0]).sort(), W.sheet('訂單問題').data.filter((r) => r[1] === 'A-0001').length]);
      const before = real();
      const sh = W.sheet(name);
      const old = sh.getLastColumn;
      let hits = 0;
      sh.getLastColumn = function () { // 清除開始後第一次問欄數，就是刪之前的最後核對：這時已經記下要刪第幾列了
        if (W.E.props.get('TEST_CLEARED')) { sh.getLastColumn = old; hits++; sh.data.push(...sh.data.splice(1).reverse()); }
        return old.call(sh);
      };
      const r = W.clear('T');
      assert.deepStrictEqual([r.error, /有人正在動試算表/.test(r.message)], ['STATE', true], name + JSON.stringify(r));
      assert.strictEqual(hits, 1);
      assert.strictEqual(real(), before, name);
      W.ok('clearTest', { code: 'T', count: W.ids('T').length });
      assert.strictEqual(real(), before, name);
      assert.deepStrictEqual([W.ids('T').length, W.group('T'), W.sheet('訂單問題').data.filter((x) => x[1] === 'T-0001').length], [0, undefined, 0]);
    }
  });
  await test('刪列真的生效以後，才換快取版本、才放開鎖：別人不會拿到舊的列號', () => {
    const W = world();
    busy(W);
    W.off('T');
    const steps = [];
    ['訂單', '訂單問題'].forEach((n) => { const s = W.sheet(n); const del = s.deleteRows; s.deleteRows = function (...a) { steps.push('刪' + n); return del.apply(s, a); }; });
    const app = W.E.env.SpreadsheetApp;
    const flush = app.flush;
    app.flush = () => { steps.push('flush'); if (flush) flush(); };
    const set = W.E.props.set;
    W.E.props.set = function (k, v) { if (/^(MSG|DATA)_VERSION$/.test(k)) steps.push(k); return set.call(this, k, v); };
    W.ok('clearTest', { code: 'T', count: 3 });
    const from = (x) => steps.slice(steps.lastIndexOf(x));
    assert.deepStrictEqual(from('刪訂單問題').slice(0, 3), ['刪訂單問題', 'flush', 'MSG_VERSION']);
    assert.deepStrictEqual(from('刪訂單').slice(0, 3), ['刪訂單', 'flush', 'DATA_VERSION']);
  });

  await test('清掉之後連續三天備份：不亮紅、不寄信，每週報告說一切正常；和每一份舊備份比都說沒有少', () => {
    const W = world();
    busy(W);
    W.day(); // 測試單、留言、圖片都進過備份
    W.off('T');
    assert.ok(W.clear('T').ok);
    for (let i = 0; i < 3; i++) W.day();
    W.gas.autoSync();
    assert.deepStrictEqual([W.alert(), W.mails()], [null, 0]);
    later(5 * 24 * HOUR); W.day();
    assert.match(W.E.mails[W.E.mails.length - 1].subject, /一切正常/);
    W.ok('backupList').slots.forEach((x) => {
      const c = W.ok('backupCompare', { slot: x.slot });
      assert.deepStrictEqual([c.missing.length, c.reset.length, c.tampered.length, c.taken.length, c.msgs, c.imgs, c.logs], [0, 0, 0, 0, 0, 0, 0], x.slot + ' ' + x.kind);
    });
  });
  await test('清測試團的同一天，真的團也少了單、留言、圖片：照樣警告，而且只算真的', () => {
    const W = world();
    busy(W);
    W.day();
    W.off('T');
    W.del('A-0005'); // 清除之前就少了：清除前的備份要抓到
    const r = W.clear('T');
    assert.strictEqual(r.lost, true);
    assert.deepStrictEqual([W.alert().w, W.mails()], [{ o: 1 }, 1]);
    W.ok('backupAck');
    W.del('A-0006'); // 清除之後才少
    W.sheet('訂單問題').data.splice(1, 1);
    const s = W.sheet('訂單問題').data;
    assert.ok(!s.some((x) => x[1] === 'A-0001'));
    W.E.files[W.E.props.get('IMG_SS_ID')].getSheetByName('圖片').data.splice(1, 1);
    W.day();
    assert.deepStrictEqual(W.alert().w, { o: 1, m: 1, i: 1 });
    assert.strictEqual(W.mails(), 2);
    const c = W.ok('backupCompare', { slot: W.ok('adminList').backup.keep });
    assert.deepStrictEqual([c.missing.map((x) => x.id), c.msgs, c.imgs], [['A-0006'], 1, 1]);
  });
  await test('清除前有人直接在試算表改、刪過測試單，表單檔也先丟了：清除時不會因為測試團寄警告信', () => {
    const W = world();
    busy(W);
    W.day(); W.ok('backupAck'); W.E.mails.length = 0;
    W.off('T');
    delete W.E.files[W.sheet('產品來源').data[W.line('T')][2]];
    W.del('T-0002');
    W.sheet('訂單').data.find((r) => r[0] === 'T-0003')[W.F.name] = '手動亂改';
    const r = W.clear('T');
    assert.deepStrictEqual([r.ok, r.lost, W.alert(), W.E.mails.length], [true, false, null, 0]);
    W.day();
    assert.deepStrictEqual([W.alert(), W.mails()], [null, 0]);
  });
  await test('不能從備份補回來：補訂單、補留言、補圖片、整張重建、整份總表重建都不會', () => {
    const W = world();
    busy(W);
    W.day();
    const slot = W.gas.bkGood_(W.gas.bkIndex_())[0];
    W.off('T');
    assert.ok(W.clear('T').ok);
    later(HOUR);
    W.del('A-0007');
    const r = W.ok('backupRestore', { slot, what: 'orders', items: [{ id: 'T-0001', v: '' }, { id: 'A-0007', v: '' }] });
    assert.deepStrictEqual([r.count, r.skipped], [1, [{ id: 'T-0001', why: '這是清除過的測試單，不會補回來' }]]);
    assert.strictEqual(W.ok('backupRestore', { slot, what: 'msgs' }).count, 0);
    assert.strictEqual(W.ok('backupRestore', { slot, what: 'images' }).count, 0);
    W.sheet('訂單').data[0][3] = '壞掉的標題';
    assert.strictEqual(W.api('adminList').error, 'SCHEMA');
    assert.strictEqual(W.ok('backupRestore', { slot, what: 'sheet' }).count, 23);
    assert.deepStrictEqual([W.ids('T').length, W.ids('A').length], [0, 20]);
    delete W.E.files[W.E.props.get('SS_ID')];
    W.E.props.set('REBUILD_FROM', W.gas.bkIndex_().slots[slot].id);
    assert.strictEqual(W.gas.rebuildMaster(), 23);
    assert.deepStrictEqual([W.ids('T').length, W.line('T'), W.sheet('訂單問題').data.filter((x) => x && x[1] === 'T-0001').length, W.sheet('訂單問題').data.filter((x) => x && x[1] === 'A-0001').length], [0, -1, 0, 1]);
  });
  await test('同一個代碼再開一次測試團：正常匯入、批次從 1 開始、看不到上一團的紀錄；不誤報；還能再清一次', () => {
    const W = world();
    busy(W);
    W.off('T');
    assert.ok(W.clear('T').ok);
    later(HOUR);
    W.add('T', '【測試】第二次', 1); // 表單的回應比上次少，不可以說「表單回應變少」
    const rep = W.ok('sync').report.find((r) => r.product === 'T');
    assert.deepStrictEqual([rep.ok, rep.added], [true, 1]);
    assert.ok(!W.ok('log', { orderId: 'T-0001' }).entries.length, '上一團 T-0001 的紀錄不要混進來');
    W.day();
    assert.deepStrictEqual([W.alert(), W.mails()], [null, 0]);
    assert.ok(!('T1' in W.ok('adminList').batchInfo));
    const slot = W.ok('adminList').backup.last.slot;
    W.del('T-0001'); // 沒有從後台清、直接不見的，一樣提醒
    W.day();
    assert.deepStrictEqual(W.alert().w, { o: 1 });
    assert.strictEqual(W.ok('backupRestore', { slot, what: 'orders', items: [{ id: 'T-0001', v: '' }] }).count, 1, '沒清除過的測試單照樣補得回來');
    W.off('T');
    assert.ok(W.clear('T').ok);
    W.ok('backupAck'); W.day();
    assert.strictEqual(W.alert(), null);
  });
  await test('清掉之後，同一個代碼給真的團用：真的單少了照樣警告、補得回來', () => {
    const W = world();
    W.off('T');
    assert.ok(W.clear('T').ok);
    later(HOUR);
    W.add('T', '水滴燈塔勳章', 2);
    W.ok('sync');
    W.day();
    assert.strictEqual(W.alert(), null);
    W.del('T-0002');
    W.day();
    assert.deepStrictEqual(W.alert().w, { o: 1 });
    const keep = W.ok('adminList').backup.keep;
    assert.strictEqual(W.ok('backupRestore', { slot: keep, what: 'orders', items: [{ id: 'T-0002', v: '' }] }).count, 1);
    assert.strictEqual(W.get('T-0002')[W.F.productName], '水滴燈塔勳章');
  });
  await test('打不開的表單：清掉其中一團不會又警告一次，新的打不開才警告', () => {
    const W = world();
    const fileOf = (c) => W.sheet('產品來源').data[W.line(c)][2];
    delete W.E.files[fileOf('F')]; delete W.E.files[fileOf('T')];
    W.day();
    assert.deepStrictEqual(W.alert().w, { r: 'F、T' });
    W.ok('backupAck');
    W.off('T');
    assert.ok(W.clear('T').ok);
    W.day();
    assert.strictEqual(W.alert(), null);
    delete W.E.files[fileOf('A')];
    W.day();
    assert.deepStrictEqual(W.alert().w, { r: 'A、F' });
  });

  // ---------- 代碼規則 ----------
  await test('代碼不是 1 個英文字母：只擋那一團、說明原因，別團照常更新、照常自動更新', () => {
    const W = world({});
    const before = W.rows().length;
    ['TEST', 'T1', '1', 'Ｔ', '測'].forEach((c) => W.add(c, NAME, 2, { 匯款加減: '亂填' })); // 那一列別的格子填錯，也不能拖累別團
    const rep = W.ok('sync').report;
    ['TEST', 'T1', '1', 'Ｔ', '測'].forEach((c) => {
      const r = rep.find((x) => x.product === c);
      assert.strictEqual(r.ok, false, c);
      assert.ok(r.message.includes('產品代碼「' + c + '」不能用') && /1 個英文字母（A～Z，半形）/.test(r.message) && /其他團照常/.test(r.message), r.message);
    });
    ['A', 'F'].forEach((c) => assert.ok(rep.find((x) => x.product === c).ok));
    assert.strictEqual(W.rows().length, before);
    assert.strictEqual(W.ok('adminList').products.filter((p) => p.bad).length, 5);
    // 自動更新：沒有新訂單時不會因為它每 10 分鐘整個重跑
    const at = W.E.props.get('LAST_FULL_SYNC_MS');
    later(10 * 60000);
    W.gas.autoSync();
    assert.strictEqual(W.E.props.get('LAST_FULL_SYNC_MS'), at);
    assert.strictEqual(W.api('addOrder', { product: 'TEST', fields: {}, reason: '測試', reqId: 'abcdefgh-1' }).error, 'CONFIG');
  });
  await test('小寫字母照樣能用；兩列都是同一個不能用的代碼，也不影響別團', () => {
    const W = world({});
    W.add('t', NAME, 1); W.add('TEST', NAME, 1); W.add('TEST', NAME, 1);
    const rep = W.ok('sync').report;
    assert.deepStrictEqual(rep.map((r) => r.product + r.ok), ['Atrue', 'Ftrue', 'Ttrue', 'TESTfalse', 'TESTfalse']);
    W.off('t');
    assert.ok(W.clear('T').ok);
  });
  await test('以前用 TEST 匯入的單：選寄出日、分批時說代碼的問題，不再只說「請先選一團」', () => {
    const W = world({ T: 2 });
    W.orphan('T', 'TEST');
    assert.match(W.api('makeBatch', { product: 'TEST', orderIds: ['TEST-0001'] }).message, /產品代碼「TEST」不能用/);
    assert.match(W.api('setShipPlan', { product: 'TEST', ship: W.gas.addDays_(W.gas.today_(), 5) }).message, /產品代碼「TEST」不能用/);
    assert.strictEqual(W.api('makeBatch', { product: '', orderIds: ['TEST-0001'] }).message, '請先選一團');
    assert.throws(() => W.gas.moveProductOrders_('TEST', 'TEST2'), /1 個英文字母/);
    assert.strictEqual(W.gas.moveProductOrders_('TEST', 'T', NAME), 2);
  });

  // ---------- GB-4：預覽和真的後端一樣 ----------
  await test('預覽：權限、清單欄位、擋下的原因、清除後的結果和真的後端一樣', async () => {
    const W = world({ T: 4, U: 1 });
    W.off('T');
    await mock(null, 'mockReset');
    for (const who of ['admin@demo.tw', 'helper@demo.tw', 'x@demo.tw']) assert.strictEqual((await mock(who, 'clearTest', { code: 'T', count: 4 })).error, 'FORBIDDEN', who);
    const a = W.groups(), b = (await mock('sys@demo.tw', 'testGroups')).groups;
    assert.deepStrictEqual(Object.keys(b[0]).sort(), Object.keys(a[0]).sort());
    const t = (list, c) => list.find((g) => g.code === c);
    assert.deepStrictEqual(b.map((g) => g.code), ['T', 'U', 'TEST']);
    assert.strictEqual(t(b, 'U').why, t(a, 'U').why);
    const wrong = [W.clear('T', SYS, 1), await mock('sys@demo.tw', 'clearTest', { code: 'T', count: 1 })];
    assert.strictEqual(wrong[0].message, wrong[1].message);
    assert.strictEqual((await mock('sys@demo.tw', 'clearTest', { code: 'A', count: 40 })).message, W.clear('A').message);
    const real = W.clear('T');
    const demo = await mock('sys@demo.tw', 'clearTest', { code: 'T', count: 4 });
    assert.ok(real.ok && demo.ok, JSON.stringify([real, demo]));
    assert.deepStrictEqual(Object.keys(demo).sort(), Object.keys(real).sort());
    assert.ok((await mock('sys@demo.tw', 'clearTest', { code: 'TEST', count: 2 })).ok);
    const l = await mock('sys@demo.tw', 'adminList');
    assert.ok(!l.rows.some((r) => ['T', 'TEST'].includes(r[1])) && !l.products.some((p) => p.code === 'T') && !l.messages.some((m) => m.id === 'T-0002'));
    assert.strictEqual(l.rows.filter((r) => r[1] === 'A').length, 40);
    for (const x of (await mock('sys@demo.tw', 'backupList')).slots) {
      const c = await mock('sys@demo.tw', 'backupCompare', { slot: x.slot });
      assert.deepStrictEqual([c.missing.length, c.msgs], [0, 0], x.slot);
    }
    const back = await mock('sys@demo.tw', 'backupRestore', { slot: 'd02', what: 'orders', items: [{ id: 'T-0001', v: '' }] });
    assert.deepStrictEqual([back.count, back.skipped[0].why], [0, '這是清除過的測試單，不會補回來']);
    assert.strictEqual((await mock('admin@demo.tw', 'makeBatch', { product: 'TEST', orderIds: ['x'] })).message, W.api('makeBatch', { product: 'TEST', orderIds: ['x'] }).message);
  });

  results.forEach(([m, n, e]) => { console.log(m + ' ' + n); if (e) console.log('    ' + (e.stack || e).split('\n').slice(0, 14).join('\n    ')); });
  const bad = results.filter((r) => r[0] === '✘').length;
  console.log('\n清除測試團：' + (results.length - bad) + ' / ' + results.length + ' 通過');
  process.exit(bad ? 1 : 0);
})();
