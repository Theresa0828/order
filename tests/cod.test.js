// 取貨付款的團（不用匯款、不用對帳，取貨時付全額）：node tests/cod.test.js
// 能兩邊跑的情境，在真的後端（Code.gs）和預覽用的假後端（mock.js）各跑一次，結果要一樣。資料都是假的。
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
const plain = (x) => JSON.parse(JSON.stringify(x));

// ---------- 真的後端：另外加一團 F（取貨付款）----------
const HEAD = ['時間戳記', '電子郵件地址', '姓名', '電話', '款式（單選）', '數量', '社群帳號', '備註'];
const T0 = Date.now() - 5 * 864e5;
const reply = (i, o) => { const x = Object.assign({ email: 'cod' + i + '@gmail.com', name: '取貨' + '甲乙丙丁戊己庚辛壬癸'[i % 10], phone: '09000003' + String(i).padStart(2, '0'), style: '藍色 $450', qty: '1', social: '', note: '' }, o); return [new Date(T0 + i * 6e4), x.email, x.name, x.phone, x.style, x.qty, x.social, x.note]; };
function realEnv() {
  const E = createEnv();
  E.gas.setup();
  E.setSetting('GOOGLE_CLIENT_ID', E.CLIENT_ID);
  return E;
}
/** 加一團取貨付款：more 可以改「產品來源」的任何一欄 */
function addSource(E, code, head, rows, more) {
  const file = E.env.SpreadsheetApp.create('【測試】' + code);
  const sh = file.getSheets()[0];
  sh.getRange(1, 1, 1 + rows.length, head.length).setValues([head].concat(rows));
  const src = E.master.getSheetByName('產品來源');
  const cols = src.getDataRange().getValues()[0];
  const v = Object.assign({ 產品代碼: code, 產品名稱: '小魚燈籠吊飾', 回應試算表ID或網址: file.getId(), 啟用: '是', 匯款加減: '+5', 收款方式: '取貨付款',
    '欄:時間': '時間戳記', '欄:Email': '電子郵件地址', '欄:姓名': '姓名', '欄:電話': '電話', '欄:款式': '款式', '欄:數量': '數量', '欄:總金額': '款式', '欄:社群帳號': '社群帳號', '欄:消費者備註': '備註' }, more);
  src.appendRow(cols.map((c) => (v[c] === undefined ? '' : v[c])));
  E.cache.clear();
  return sh;
}

const E = realEnv();
const { gas, owner } = E;
gas.createDemoData();
addSource(E, 'F', HEAD, [0, 1, 2, 3, 4, 5].map((i) => reply(i)).concat([reply(6, { style: '看照片' }), reply(7, { style: '橘色 $450', qty: '2' })]), { '欄:總金額': '款式' });
const F = gas.F;
const FIELDS = gas.ORDER_FIELDS.map((f) => f[0]);
const objOf = (r) => Object.fromEntries(FIELDS.map((k, i) => [k, r[i]]));

// ---------- 預覽用的假後端 ----------
const mem = {};
const store = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
const win = { localStorage: store, sessionStorage: store, location: { search: '', hash: '', href: 'http://127.0.0.1/', pathname: '/' }, navigator: { userAgent: '' }, addEventListener() {}, APP_CONFIG: { API_URL: '' } };
win.window = win; win.top = win.self = win;
win.document = { addEventListener() {}, querySelector: () => null, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), body: {}, documentElement: { style: {} } };
Object.assign(win, { URLSearchParams, URL, console, setTimeout: (f) => setTimeout(f, 0), clearTimeout, Date, JSON, Math });
vm.createContext(win);
['common', 'mock'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(__dirname, '../docs/assets/' + f + '.js'), 'utf8'), win));
const { pile } = win.GB;

const REAL = {
  name: '正式後端', admin: owner,
  api: async (who, a, p) => { E.cache.clear(); return plain(E.call(who, a, p || {})); },
  get: async (id) => { const r = gas.readOrders_().rows.find((x) => x[F.orderId] === id); return r && plain(objOf(r)); },
  put: async (list) => { const t = gas.readOrders_(); const w = {}; Object.keys(list).forEach((id) => { const i = t.byId[id]; Object.keys(list[id]).forEach((k) => { t.rows[i][F[k]] = list[id][k]; }); w[i] = 1; }); gas.writeOrders_(t, w); gas.bumpDataVersion_(); },
};
const MOCK = {
  name: '預覽', admin: 'admin@demo.tw',
  api: async (who, a, p) => plain(await win.MockAPI.handle(Object.assign({ action: a }, who ? { token: 'mock:' + who } : {}, p || {}))),
  db: () => JSON.parse(mem[win.MockAPI.KEY] || mem['gb_' + win.MockAPI.KEY]),
  get: async (id) => { const r = MOCK.db().rows.find((x) => x[0] === id); return r && Object.fromEntries(FIELDS.map((k, i) => [k, r[i]])); },
  put: async (list) => { const db = MOCK.db(); Object.keys(list).forEach((id) => { const r = db.rows.find((x) => x[0] === id); Object.keys(list[id]).forEach((k) => { r[F[k]] = list[id][k]; }); }); store.setItem(win.MockAPI.KEY in mem ? win.MockAPI.KEY : 'gb_' + win.MockAPI.KEY, JSON.stringify(db)); },
};
const both = (name, fn) => [REAL, MOCK].reduce((p, B) => p.then(() => test(B.name + '：' + name, () => fn(B))), Promise.resolve());

// 五筆資料都好了的取貨付款訂單：每個情境開始前重設
const IDS = ['F-0001', 'F-0002', 'F-0003', 'F-0004', 'F-0005'];
const day = gas.addDays_(gas.today_(), 10);
const SHIP = 39;
async function clean(B, more) {
  const plan = (await B.api(B.admin, 'setShipPlan', { product: 'F', ship: day, rest: true })).plans.F;
  const list = {};
  IDS.forEach((id, n) => {
    list[id] = Object.assign({
      name: '測試' + '甲乙丙丁戊'[n], email: 'codt' + n + '@gmail.com', rawEmail: 'codt' + n + '@gmail.com', phone: '090000040' + n, social: 'cod_user_' + n, buyerNote: '', payStatus: '下單成功', shipStatus: '未匯入', payWay: '取貨付款',
      variant: '藍色', qty: 1, amount: 450, expected: 455, payAmount: '', payLast5: '', payTime: '', payRaw: '', amountCheck: '取貨付款', storeCode: '022130', storeName: '六張黎店', storeCheck: '✓人工｜022130｜六張黎店', phoneCheck: '090000040' + n + '｜x', shipAsk: gas.shipMark_(plan.ship, plan.arrive, '可以', 'x'),
      batch: '', seq: '', packedAt: '', labeledAt: '', exportedAt: '', haomaiNo: '', shipNo: '', hmStore: '', refund: '', join: '', deliver: '', noCut: '', wishSeen: '', noteInternal: '', noteCustomer: '', changed: '', sourceMissing: '', edited: '',
    }, (more || {})[n]);
  });
  await B.put(list);
}
const same0 = { name: '測試甲', email: 'codt0@gmail.com', phone: '0900000400', phoneCheck: '0900000400｜x' }; // 和第 0 筆同一個人
const seen = async (B, ids) => Object.fromEntries(await Promise.all(ids.map(async (id) => [id, { note: (await B.get(id)).buyerNote, own: '', msgs: 99 }])));
const edit = async (B, id, fields) => B.api(B.admin, 'editOrder', { orderId: id, version: (await B.get(id)).version, fields, reason: '測試改單' });
const upd = async (B, id, fields) => (await B.api(B.admin, 'update', { changes: [{ orderId: id, version: (await B.get(id)).version, fields }] })).results[0];
const batchAndExport = async (B, ids) => {
  const b = await B.api(B.admin, 'makeBatch', { product: 'F', orderIds: ids });
  if (!b.ok) return b;
  return Object.assign({ skippedBatch: b.skipped }, await B.api(B.admin, 'exportHaomai', { orderIds: ids, oneBox: true }));
};
const consumer = async (B, email, id) => (await B.api(email, 'myOrders')).orders.find((x) => x.orderId === id);
/** 好賣+檔案上會寫的商品金額（後台 downloadHaomai 用同一個 GB.pile.due） */
const fileDue = async (B, ids) => pile.due(await Promise.all(ids.map((id) => B.get(id))), 21);

(async () => {
  await MOCK.api(null, 'mockReset');

  // ---------- 同步 ----------
  await test('同步：取貨付款的訂單直接「下單成功」，應收＝商品＋5；匯款的團照舊', () => {
    const rep = Object.fromEntries(E.call(owner, 'sync').report.map((r) => [r.product, r]));
    assert.ok(rep.F.ok, rep.F.message);
    assert.strictEqual(rep.F.added, 8);
    const f = gas.readOrders_().rows.filter((r) => r[F.product] === 'F').map(objOf);
    assert.ok(f.every((o) => o.payWay === '取貨付款' && o.payStatus === '下單成功' && o.amountCheck === '取貨付款' && o.payLast5 === '' && o.payAmount === ''));
    assert.deepStrictEqual([f[0].variant, f[0].qty, f[0].amount, f[0].expected], ['藍色', 1, 450, 455]);
    const a = gas.readOrders_().rows.filter((r) => r[F.product] === 'A').map(objOf);
    assert.ok(a.length && a.every((o) => o.payWay === '' && ['未匯款', '待對帳'].includes(o.payStatus)));
    assert.strictEqual(E.call(owner, 'adminList').products.find((p) => p.code === 'F').payWay, '取貨付款');
  });

  await test('金額怎麼算：款式和數量分兩題要相乘；看不出來就留空白，不會少收', () => {
    const E2 = realEnv();
    const X = (style, qty) => reply(0, { style, qty });
    const cases = [
      ['藍色 $450', '1', 450], ['藍色 $450', '2', 900], ['藍色 $450', '３', 1350], ['藍色 $450', '兩個', 900], ['藍色 $1,200', '2', 2400],
      ['藍色 $450, 橘色 $450', '1', 900], ['藍色 $450, 橘色 $450', '2', ''], ['看照片', '1', ''], ['藍色', '2', ''], ['藍色 $450', '兩個藍一個橘', ''], ['藍色 $450', '0', ''], ['藍色 $450', '-1', ''], ['藍色 $450', '1.5', ''], ['藍色 $450', '', ''], ['450', '1', ''],
      ['藍色 $450（限量 30）', '2', 900], ['藍色 450元', '2', 900], ['一組10條 450', '2', ''], ['尺寸 30', '1', ''], ['藍色 L 100', '2', ''], ['藍色 $450', '2件', ''], ['藍色 $450', '2組5張', ''], ['藍色 $450', '2 個', 900], ['藍色（原價 $500 特價 $450）', '1', ''], ['2026款藍色', '1', ''], ['藍色 $450（滿 2 件折 $50）', '2', ''],
    ];
    addSource(E2, 'F', HEAD, cases.map((c) => X(c[0], c[1])));
    const rep = E2.call(E2.owner, 'sync').report.find((r) => r.product === 'F');
    assert.ok(rep.ok, rep.message);
    const o = E2.gas.readOrders_().rows.map(objOf);
    cases.forEach((c, i) => {
      assert.deepStrictEqual([o[i].amount, o[i].expected], [c[2], c[2] === '' ? '' : c[2] + 5], c[0] + '／' + c[1]);
      if (c[2] === '') { assert.ok(o[i].payRaw, '要說原因：' + c[0] + '／' + c[1]); assert.ok(pile.codBad([o[i]], 39), '擋下來'); }
    });
    // 單價寫在題目上、款式另外一題；同一題同時是款式和數量；團主自己打字的金額題不收
    const E3 = realEnv();
    const H = ['時間戳記', '電子郵件地址', '姓名', '電話', '款式', '數量（1 個 $450）', '訂購內容', '訂購金額'];
    const R = (i, q, item, m) => [new Date(T0 + i * 6e4), 'x' + i + '@gmail.com', '甲', '0900000300', '藍色', q, item, m];
    addSource(E3, 'F', H, [R(0, '2', '', ''), R(1, '2個藍1個橘', '', '')], { '欄:數量': '數量', '欄:總金額': '數量', '欄:社群帳號': '', '欄:消費者備註': '' });
    addSource(E3, 'G', H, [R(0, '', '藍色 $450, 橘色 $450', '')], { '欄:款式': '訂購內容', '欄:數量': '訂購內容', '欄:總金額': '訂購內容', '欄:社群帳號': '', '欄:消費者備註': '' });
    addSource(E3, 'H', H, [R(0, '1', '', '10')], { '欄:數量': '數量', '欄:總金額': '訂購金額', '欄:社群帳號': '', '欄:消費者備註': '' });
    assert.ok(E3.call(E3.owner, 'sync').report.filter((r) => 'FGH'.includes(r.product)).every((r) => r.ok));
    assert.deepStrictEqual(E3.gas.readOrders_().rows.map(objOf).filter((x) => 'FGH'.includes(x.product)).map((x) => [x.orderId, x.variant, x.qty, x.amount]),
      [['F-0001', '藍色', 2, 900], ['F-0002', '藍色', 2, ''], ['G-0001', '藍色、橘色', 2, 900], ['H-0001', '藍色', 1, '']]);
  });

  await test('同步按兩次不會重複、不會改到東西', () => {
    const before = JSON.stringify(gas.readOrders_().rows);
    const rep = E.call(owner, 'sync').report.find((r) => r.product === 'F');
    assert.deepStrictEqual([rep.ok, rep.added, rep.changed], [true, 0, 0], rep.message);
    assert.strictEqual(JSON.stringify(gas.readOrders_().rows), before);
  });

  await test('收款方式寫死在訂單：之後改「產品來源」，已經進來的不變、新的才照新的', () => {
    const E2 = realEnv();
    addSource(E2, 'F', HEAD, [reply(0)]);
    E2.call(E2.owner, 'sync');
    const src = E2.master.getSheetByName('產品來源');
    const v = src.getDataRange().getValues();
    const at = [v.findIndex((r) => r[0] === 'F') + 1, v[0].indexOf('收款方式') + 1];
    src.getRange(at[0], at[1]).setValue('匯款');
    const sh = E2.files[v[at[0] - 1][2]].getSheets()[0];
    sh.appendRow(reply(1));
    E2.cache.clear();
    const rep = E2.call(E2.owner, 'sync').report.find((r) => r.product === 'F');
    assert.ok(rep.ok, rep.message);
    const o = E2.gas.readOrders_().rows.filter((r) => r[F.product] === 'F').map(objOf);
    assert.deepStrictEqual(o.map((x) => [x.payWay, x.payStatus]), [['取貨付款', '下單成功'], ['', '未匯款']]);
  });

  await test('改了「產品來源」的收款方式，舊訂單的金額不會被重算（取貨付款和匯款都是）', () => {
    const E2 = realEnv();
    addSource(E2, 'F', HEAD, [reply(0, { qty: '2' })]);
    addSource(E2, 'G', HEAD, [reply(1, { qty: '2' })], { 收款方式: '匯款' });
    E2.call(E2.owner, 'sync');
    const src = E2.master.getSheetByName('產品來源');
    const v = src.getDataRange().getValues();
    const at = v[0].indexOf('收款方式') + 1;
    src.getRange(v.findIndex((r) => r[0] === 'F') + 1, at).setValue('匯款');
    src.getRange(v.findIndex((r) => r[0] === 'G') + 1, at).setValue('取貨付款');
    E2.cache.clear();
    const rep = E2.call(E2.owner, 'sync').report.filter((r) => 'FG'.includes(r.product));
    assert.deepStrictEqual(rep.map((r) => [r.ok, r.changed]), [[true, 0], [true, 0]]);
    assert.deepStrictEqual(E2.gas.readOrders_().rows.filter((r) => 'FG'.includes(r[F.product])).map(objOf).map((o) => [o.payWay, o.amount]), [['取貨付款', 900], ['', 450]]);
  });

  await test('收款方式和匯款加減一起改（真的會這樣改）：舊訂單照原本的加減，新訂單照新的，也不會被「變動太多」擋住', () => {
    const E2 = realEnv();
    const many = (n) => Array.from({ length: n }, (_, i) => reply(i, { phone: '09000005' + String(i).padStart(2, '0') }));
    const fs1 = addSource(E2, 'F', HEAD, many(12));
    const gs1 = addSource(E2, 'G', HEAD, many(12).concat([reply(20, { style: '看照片' })]), { 收款方式: '匯款', 匯款加減: '+5-21' });
    E2.call(E2.owner, 'sync');
    const get = (c) => E2.gas.readOrders_().rows.filter((r) => r[F.product] === c).map(objOf);
    // 團主改過一筆的應收：之後也不能被動到
    const one = get('F')[1];
    assert.ok(E2.call(E2.owner, 'editOrder', { orderId: one.orderId, version: one.version, fields: { expected: '500' }, reason: '測試改單' }).ok);
    const was = JSON.stringify([get('F'), get('G')]);
    const src = E2.master.getSheetByName('產品來源');
    const v = src.getDataRange().getValues();
    const set = (c, k, x) => src.getRange(v.findIndex((r) => r[0] === c) + 1, v[0].indexOf(k) + 1).setValue(x);
    set('F', '收款方式', '匯款'); set('F', '匯款加減', '+5-21'); set('G', '收款方式', '取貨付款'); set('G', '匯款加減', '+5');
    fs1.appendRow(reply(30)); gs1.appendRow(reply(31));
    E2.cache.clear();
    const rep = E2.call(E2.owner, 'sync').report.filter((r) => 'FG'.includes(r.product));
    assert.deepStrictEqual(rep.map((r) => [r.ok, r.added, r.changed]), [[true, 1, 0], [true, 1, 0]], JSON.stringify(rep));
    assert.strictEqual(JSON.stringify([get('F').slice(0, -1), get('G').slice(0, -1)]), was, '舊訂單一個字都沒變');
    assert.deepStrictEqual([get('F').pop(), get('G').pop()].map((o) => [o.payWay, o.expected]), [['', 434], ['取貨付款', 455]]);
  });

  await both('同一支手機用兩個 Email 下單：取貨付款的不叫他輸入末五碼，匯款的照舊', async (B) => {
    await clean(B, { 0: { phone: '0900000888' }, 1: { phone: '0900000888' } });
    const a = await B.api('codt0@gmail.com', 'myOrders');
    assert.deepStrictEqual([a.otherPhoneOrders, a.otherPhoneGmail], [1, 1]);
    await B.put({ 'F-0002': { payWay: '', payLast5: '12345' } }); // 另一筆是匯款的：可以用末五碼查
    const b = await B.api('codt0@gmail.com', 'myOrders');
    assert.deepStrictEqual([b.otherPhoneOrders, b.otherPhoneGmail], [1, 0]);
  });

  await test('設定填錯就停下來說原因，不會默默當成匯款，也不影響別團', () => {
    const E2 = realEnv();
    E2.gas.createDemoData();
    addSource(E2, 'F', HEAD, [reply(0)], { 收款方式: '貨到付款' });
    addSource(E2, 'G', HEAD, [reply(0)], { 匯款加減: '+5-21' });
    addSource(E2, 'H', HEAD.concat('匯款末五碼'), [reply(0).concat('12345')], { '欄:匯款末五碼': '匯款末五碼' });
    addSource(E2, 'I', HEAD.concat('你的帳號後 5 碼'), [reply(0).concat('12345')]);
    addSource(E2, 'J', HEAD, [reply(0)], { 收款方式: ' 取貨 付款 ' });
    const rep = Object.fromEntries(E2.call(E2.owner, 'sync').report.map((r) => [r.product, r]));
    assert.match(rep.F.message, /只能填「取貨付款」/);
    assert.match(rep.G.message, /匯款加減.*少收錢/);
    assert.match(rep.H.message, /欄:匯款末五碼.*留空白/);
    assert.match(rep.I.message, /不能有「末五碼」/);
    assert.ok(rep.J.ok, '多打空白看得懂');
    assert.ok(rep.A.ok && rep.A.added > 0, '別團照常');
    assert.deepStrictEqual(['F', 'G', 'H', 'I'].map((c) => E2.gas.readOrders_().rows.filter((r) => r[F.product] === c).length), [0, 0, 0, 0]);
    const add = E2.call(E2.owner, 'addOrder', { product: 'F', reqId: 'abcdefgh1', reason: '測試', fields: { name: '王', phone: '0900000001', qty: 1, amount: 450, expected: 455 } });
    assert.match(add.message, /只能填「取貨付款」/);
  });

  await test('表單沒有匯款題目、又沒寫收款方式（空白，或根本沒有這一欄）：停下來問，不會叫客人去匯款', () => {
    const E2 = realEnv();
    E2.gas.createDemoData();
    addSource(E2, 'F', HEAD, [reply(0)], { 收款方式: '' });
    addSource(E2, 'G', HEAD, [reply(1)], { 收款方式: '匯款' });
    addSource(E2, 'H', HEAD.concat('匯款末五碼'), [reply(2).concat('12345')], { 收款方式: '', '欄:匯款末五碼': '匯款末五碼' });
    addSource(E2, 'I', HEAD.concat('匯款末五碼'), [reply(3).concat('12345')], { 收款方式: '' }); // 有題目、只是沒對應：照舊
    const run = () => { E2.cache.clear(); return Object.fromEntries(E2.call(E2.owner, 'sync').report.map((r) => [r.product, r])); };
    let rep = run();
    assert.match(rep.F.message, /沒有匯款題目.*「收款方式」是空白.*請填「取貨付款」/);
    assert.deepStrictEqual(['A', 'G', 'H', 'I'].map((c) => rep[c].ok), [true, true, true, true]);
    const src = E2.master.getSheetByName('產品來源');
    src.data[0][src.data[0].indexOf('收款方式')] = '收款方法'; // 標題打錯字
    rep = run();
    assert.match(rep.F.message, /找不到「收款方式」這一欄/);
    assert.ok(rep.A.ok && rep.H.ok, '匯款的團不受影響');
    assert.strictEqual(E2.gas.readOrders_().rows.filter((r) => r[F.product] === 'F').length, 0);
  });

  await test('舊的「產品來源」沒有「收款方式」欄、舊訂單沒有這一欄：照常運作，都算匯款', () => {
    const E2 = realEnv();
    const src = E2.master.getSheetByName('產品來源');
    const c = src.data[0].indexOf('收款方式');
    src.data.forEach((r) => r.splice(c, 1));
    E2.gas.createDemoData();
    assert.ok(E2.call(E2.owner, 'sync').report.every((r) => r.ok));
    const sh = E2.master.getSheetByName('訂單');
    const n = FIELDS.indexOf('payWay');
    sh.data.forEach((r) => { r.length = Math.min(r.length, n); });
    E2.cache.clear();
    const l = E2.call(E2.owner, 'adminList');
    assert.ok(l.ok, l.message);
    assert.ok(l.rows.every((r) => r[n] === ''));
    assert.strictEqual(sh.data[0][n], '收款方式', '自動補標題');
    assert.ok(E2.call(E2.owner, 'sync').report.every((r) => r.ok && !r.changed));
  });

  await test('匯出好賣+之後表單又改：系統保留原本的金額（和包裹上收的一樣），放到「要處理」', async () => {
    const E2 = realEnv();
    const sh = addSource(E2, 'F', HEAD, [reply(0), reply(1)]);
    E2.call(E2.owner, 'sync');
    const t = E2.gas.readOrders_();
    const i = t.byId['F-0001'];
    Object.assign(t.rows[i], { [F.shipStatus]: '已匯入好賣+', [F.batch]: 'F1', [F.seq]: 1, [F.exportedAt]: 'x' });
    E2.gas.writeOrders_(t, { [i]: 1 });
    sh.data[1][4] = sh.data[2][4] = '藍色 $450, 橘色 $450'; // 第 2 筆還沒匯出：照表單更新
    const rep = E2.call(E2.owner, 'sync').report.find((r) => r.product === 'F');
    assert.ok(rep.ok, rep.message);
    const [o, p] = E2.gas.readOrders_().rows.map(objOf);
    assert.deepStrictEqual([o.variant, o.amount, o.expected, o.changed], ['藍色', 450, 455, '是']);
    assert.strictEqual(JSON.parse(o.edited).expected, '905', '表單上的新金額記著，團主看得到');
    assert.deepStrictEqual([p.variant, p.amount, p.expected, p.changed, p.amountCheck, p.payStatus], ['藍色、橘色', 900, 905, '是', '取貨付款', '下單成功']);
    assert.strictEqual(E2.call(E2.owner, 'sync').report.find((r) => r.product === 'F').changed, 0, '不會一直跳');
  });

  // ---------- 金額：後台、檔案、客人頁三處一樣 ----------
  await both('一筆：取貨付 494，客人頁、好賣+檔案一樣', async (B) => {
    await clean(B);
    const x = await batchAndExport(B, ['F-0001']);
    assert.ok(x.ok, JSON.stringify(x));
    assert.deepStrictEqual(x.skipped, []);
    const c = await consumer(B, 'codt0@gmail.com', 'F-0001');
    assert.deepStrictEqual([c.codItem + SHIP, await fileDue(B, ['F-0001']) + SHIP], [494, 494]);
  });

  await both('兩筆裝一包：取貨付 944，包材、運費都只收一次；拆開各付 494', async (B) => {
    await clean(B, { 1: same0 });
    const ids = ['F-0001', 'F-0002'];
    const w = await B.api(B.admin, 'makeBatch', { product: 'F', orderIds: ids });
    assert.strictEqual(w.ok, false, '同一個人下兩筆，要先選怎麼寄');
    const j = await B.api(B.admin, 'joinOrders', { groups: [ids], on: true, noCut: ids, seen: await seen(B, ids) });
    assert.ok(j.ok, JSON.stringify(j));
    assert.deepStrictEqual([(await B.get('F-0001')).noCut, (await B.get('F-0002')).noCut], ['', ''], '取貨付款沒有「沒先扣 21」');
    const c = await consumer(B, 'codt0@gmail.com', 'F-0002');
    assert.deepStrictEqual([c.codItem + SHIP, c.together, await fileDue(B, ids) + SHIP], [944, 2, 944]);
    const x = await batchAndExport(B, ids);
    assert.ok(x.ok && !x.skipped.length && x.rows.length === 2, JSON.stringify(x).slice(0, 300));
    await clean(B, { 1: same0 });
    assert.strictEqual((await consumer(B, 'codt0@gmail.com', 'F-0002')).codItem + SHIP, 494);
  });

  await both('面交：收 455，不收運費；兩筆一起面交收 905，包材只收一次', async (B) => {
    await clean(B, { 1: same0 });
    const r = await B.api(B.admin, 'setWish', { act: 'meet', orderIds: ['F-0003'], noCut: ['F-0003'], seen: await seen(B, ['F-0003']) });
    assert.ok(r.ok, JSON.stringify(r));
    assert.strictEqual((await B.get('F-0003')).noCut, '');
    const c = await consumer(B, 'codt2@gmail.com', 'F-0003');
    assert.deepStrictEqual([c.meet, c.codItem], ['wait', 455]);
    const ids = ['F-0001', 'F-0002'];
    await B.api(B.admin, 'joinOrders', { groups: [ids], on: true, seen: await seen(B, ids) });
    const m = await B.api(B.admin, 'setWish', { act: 'meet', orderIds: ids, seen: await seen(B, ids) });
    assert.ok(m.ok, JSON.stringify(m));
    assert.strictEqual((await consumer(B, 'codt0@gmail.com', 'F-0001')).codItem, 905);
    assert.ok((await B.api(B.admin, 'setWish', { act: 'done', orderIds: ['F-0003'] })).ok);
  });

  await both('面交沒有先按「裝同一包」：同一個人的還是見面一次付 905，和後台面交頁一樣', async (B) => {
    const tel0 = { phone: same0.phone, phoneCheck: same0.phoneCheck }; // 只有手機一樣，Email 不同
    await clean(B, { 1: same0, 2: tel0 });
    const due = async (id, n) => { const c = await consumer(B, 'codt' + n + '@gmail.com', id); return [c.codItem, c.together]; };
    const all = async () => Promise.all(IDS.map((id) => B.get(id)));
    const admin = async (id) => { const os = await all(); return pile.due(pile.meetWith(os.find((o) => o.orderId === id), os)); }; // 後台的算法
    const act = async (a, ids) => { const r = await B.api(B.admin, 'setWish', { act: a, orderIds: ids, seen: await seen(B, ids) }); assert.ok(r.ok, JSON.stringify(r)); };
    await act('meet', ['F-0001']);
    assert.deepStrictEqual([await due('F-0001', 0), await due('F-0002', 0)], [[455, 1], [455, 1]], '另一筆還是要寄的：不算在一起');
    await act('meet', ['F-0002', 'F-0004']);
    assert.deepStrictEqual([await due('F-0001', 0), await due('F-0002', 0), await due('F-0004', 3)], [[905, 2], [905, 2], [455, 1]], '別人的不算進來');
    assert.deepStrictEqual([await admin('F-0001'), await admin('F-0002'), await admin('F-0004')], [905, 905, 455]);
    await act('meet', ['F-0003']);
    assert.deepStrictEqual([await due('F-0001', 0), await due('F-0003', 2), await admin('F-0003')], [[1355, 3], [1355, 3], 1355], '手機一樣就是同一個人');
    await act('done', ['F-0003']);
    assert.deepStrictEqual([await due('F-0001', 0), await admin('F-0001')], [[905, 2], 905], '已經交了的不再算');
    assert.ok((await upd(B, 'F-0002', { payStatus: '已取消' })).ok);
    assert.deepStrictEqual([await due('F-0001', 0), await admin('F-0001')], [[455, 1], 455], '取消的不算');
  });

  await both('舊分頁匯出裝同一包的會多收 5 元：擋下來、什麼都不改；一筆一包的照常', async (B) => {
    await clean(B, { 1: same0 });
    const ids = ['F-0001', 'F-0002'];
    assert.ok((await B.api(B.admin, 'joinOrders', { groups: [ids], on: true, seen: await seen(B, ids) })).ok);
    assert.ok((await B.api(B.admin, 'makeBatch', { product: 'F', orderIds: ids.concat('F-0003') })).ok);
    for (const old of [{}, { oneBox: 'true' }]) {
      const x = await B.api(B.admin, 'exportHaomai', Object.assign({ orderIds: ['F-0003'].concat(ids) }, old));
      assert.ok(!x.ok && /舊版/.test(x.message), JSON.stringify(x).slice(0, 200));
    }
    assert.deepStrictEqual([(await B.get('F-0001')).shipStatus, (await B.get('F-0003')).shipStatus], ['未匯入', '未匯入']);
    assert.strictEqual((await B.api(B.admin, 'exportHaomai', { orderIds: ['F-0003'] })).rows.length, 1);
    assert.strictEqual((await B.api(B.admin, 'exportHaomai', { orderIds: ids, oneBox: true })).rows.length, 2);
  });

  await both('水滴燈塔勳章：一組付 239，兩波裝同一包付 434（195＋195＋5＋39）；匯出後訂購金額也鎖住', async (B) => {
    const g = { amount: 195, expected: 200 };
    await clean(B, { 0: g, 1: Object.assign({}, g, same0), 2: g });
    const ids = ['F-0001', 'F-0002'];
    assert.strictEqual((await consumer(B, 'codt2@gmail.com', 'F-0003')).codItem + SHIP, 239);
    assert.ok((await B.api(B.admin, 'joinOrders', { groups: [ids], on: true, seen: await seen(B, ids) })).ok);
    for (const id of ids) {
      const c = await consumer(B, 'codt0@gmail.com', id);
      assert.deepStrictEqual([c.codItem + SHIP, await fileDue(B, ids) + SHIP], [434, 434]);
      assert.strictEqual(pile.codParts(c, c.codItem, c.together, SHIP), '2 筆商品 $390＋包材 $5＋運費 $39');
    }
    assert.ok((await batchAndExport(B, ids)).ok);
    assert.match((await edit(B, 'F-0002', { amount: '200' })).message, /已經匯出好賣\+/, '改訂購金額也會改變整包收多少');
    assert.strictEqual((await consumer(B, 'codt0@gmail.com', 'F-0001')).codItem + SHIP, 434);
  });

  await both('兩筆一包、其中一筆取消：剩下的只收自己的', async (B) => {
    await clean(B, { 1: same0 });
    const ids = ['F-0001', 'F-0002'];
    await B.api(B.admin, 'joinOrders', { groups: [ids], on: true, seen: await seen(B, ids) });
    assert.ok((await upd(B, 'F-0002', { payStatus: '已取消' })).ok);
    assert.strictEqual((await consumer(B, 'codt0@gmail.com', 'F-0001')).codItem, 455);
    assert.ok((await upd(B, 'F-0002', { payStatus: '下單成功' })).ok, '恢復後直接是下單成功');
    assert.strictEqual((await consumer(B, 'codt0@gmail.com', 'F-0001')).codItem, 905);
  });

  // ---------- 金額不對就擋 ----------
  await both('金額空白、0、超過 20000、太少：分批和匯出都擋下來並說原因，其他筆照常', async (B) => {
    await clean(B, { 0: { expected: '', amount: '' }, 1: { expected: 0 }, 2: { expected: 19962, qty: 44 }, 3: { expected: 15 } });
    const b = await B.api(B.admin, 'makeBatch', { product: 'F', orderIds: IDS });
    assert.ok(b.ok, JSON.stringify(b));
    assert.deepStrictEqual(b.skipped.map((x) => [x.orderId, x.reason]), [['F-0001', '取貨金額看不懂'], ['F-0002', '取貨金額看不懂'], ['F-0003', '取貨金額超過 20000'], ['F-0004', '取貨金額太少，好賣+不收']]);
    assert.strictEqual((await consumer(B, 'codt0@gmail.com', 'F-0001')).codItem, 0, '還不知道收多少，客人頁不寫數字');
    // 排進去之後才變成不對的（直接改試算表）：匯出再擋一次
    await B.put({ 'F-0005': { expected: '' } });
    const x = await B.api(B.admin, 'exportHaomai', { orderIds: ['F-0005'] });
    assert.deepStrictEqual(x.skipped, [{ orderId: 'F-0005', reason: '取貨金額看不懂' }]);
    assert.strictEqual((await upd(B, 'F-0005', { shipStatus: '已匯入好賣+' })).reason, 'MONEY', '直接改出貨狀態也擋');
    await clean(B, { 0: { expected: 19961 } });
    assert.ok((await B.api(B.admin, 'makeBatch', { product: 'F', orderIds: ['F-0001'] })).ok, '剛好 20000 可以');
  });

  await both('兩筆加起來超過 20000：不能裝同一包，分開寄可以', async (B) => {
    await clean(B, { 0: { expected: 12000 }, 1: Object.assign({ expected: 9000 }, same0) });
    const ids = ['F-0001', 'F-0002'];
    const j = await B.api(B.admin, 'joinOrders', { groups: [ids], on: true, seen: await seen(B, ids) });
    assert.match(j.message, /加起來取貨金額超過 20000，不能合成一包/);
  });

  await both('取貨付款和匯款的訂單不能裝同一包', async (B) => {
    await clean(B, { 1: Object.assign({ payWay: '' }, same0) });
    const ids = ['F-0001', 'F-0002'];
    const j = await B.api(B.admin, 'joinOrders', { groups: [ids], on: true, seen: await seen(B, ids) });
    assert.match(j.message, /收款方式不一樣/);
  });

  await both('面交的金額看不懂：不能按「交貨了」，改好才行', async (B) => {
    await clean(B, { 0: { expected: '', deliver: '面交' } });
    assert.match((await B.api(B.admin, 'setWish', { act: 'done', orderIds: ['F-0001'] })).message, /取貨金額看不懂/);
    assert.ok((await edit(B, 'F-0001', { expected: '455' })).ok);
    assert.ok((await B.api(B.admin, 'setWish', { act: 'done', orderIds: ['F-0001'] })).ok);
    assert.match((await edit(B, 'F-0001', { expected: '555' })).message, /已經面交了/);
  });

  // ---------- 改單、補單、狀態 ----------
  await both('改單：改數量一定要一起確認應收；改好後三處跟著變', async (B) => {
    await clean(B);
    assert.match((await edit(B, 'F-0001', { qty: '2' })).message, /一起確認「應收金額」/);
    const e = await edit(B, 'F-0001', { qty: '2', amount: '900', expected: '905' });
    assert.ok(e.ok, JSON.stringify(e));
    assert.strictEqual((await B.get('F-0001')).amountCheck, '取貨付款');
    assert.deepStrictEqual([(await consumer(B, 'codt0@gmail.com', 'F-0001')).codItem + SHIP, await fileDue(B, ['F-0001']) + SHIP], [944, 944]);
    assert.ok((await edit(B, 'F-0002', { qty: '2', expected: '455' })).ok, '數量變、錢不變（例：多送一個）：說清楚就可以');
    assert.match((await edit(B, 'F-0003', { expected: '0' })).message, /大於 0/);
    assert.match((await edit(B, 'F-0003', { payLast5: '12345' })).message, /不用填匯款資料/);
    assert.ok((await edit(B, 'F-0003', { name: '改名字' })).ok, '其他欄位照常');
  });

  await both('匯出好賣+以後，取貨金額不能只改系統這邊', async (B) => {
    await clean(B);
    assert.ok((await batchAndExport(B, ['F-0001'])).ok);
    assert.match((await edit(B, 'F-0001', { expected: '555' })).message, /已經匯出好賣\+/);
    await B.put({ 'F-0001': { shipStatus: '已出貨' } });
    assert.match((await edit(B, 'F-0001', { expected: '555' })).message, /已經寄出/);
    assert.ok((await edit(B, 'F-0001', { buyerNote: '補記' })).ok);
  });

  await both('對帳狀態只能是下單成功、已取消、已退款', async (B) => {
    await clean(B);
    for (const s of ['未匯款', '待對帳', '金額有誤']) assert.strictEqual((await upd(B, 'F-0001', { payStatus: s })).reason, 'COD', s);
    assert.ok((await upd(B, 'F-0001', { payStatus: '已取消' })).ok);
    assert.ok((await upd(B, 'F-0001', { payStatus: '下單成功' })).ok);
  });

  await both('補單：直接下單成功，不能填匯款資料，應收要大於 0；同一張按兩次只有一筆', async (B) => {
    const good = { name: '補單人', phone: '0987654321', qty: 1, amount: 450, expected: 455, variant: '藍色' };
    let n = 0;
    const add = (f, id) => B.api(B.admin, 'addOrder', { product: 'F', fields: Object.assign({}, good, f), reason: '客人私訊補單', reqId: id || 'cod-req-000' + (++n) });
    const r = await add({}, 'cod-req-same');
    const again = B === REAL ? plain(E.call(owner, 'addOrder', { product: 'F', fields: good, reason: '客人私訊補單', reqId: 'cod-req-same' })) : await add({}, 'cod-req-same'); // 不清快取
    assert.ok(r.ok, JSON.stringify(r));
    const o = Object.fromEntries(FIELDS.map((k, i) => [k, r.row[i]]));
    assert.deepStrictEqual([o.payWay, o.payStatus, o.amountCheck, o.expected], ['取貨付款', '下單成功', '取貨付款', 455]);
    assert.strictEqual(again.again, true);
    assert.match((await add({ payLast5: '12345' })).message, /不用填匯款資料/);
    assert.match((await add({ payStatus: '待對帳' })).message, /不用對帳/);
    assert.match((await add({ expected: '0' })).message, /大於 0/);
  });

  await both('團主看客人的畫面：取貨付款的人不能用電話查，就不出現那一頁', async (B) => {
    await clean(B, { 0: { phone: '0900000999' } });
    const r = await B.api(B.admin, 'previewAs', { orderId: 'F-0001' });
    assert.deepStrictEqual([r.ok, r.emailOrders.length > 0, r.phone, r.phoneOrders.length], [true, true, '', 0]);
    const a = await B.api(B.admin, 'previewAs', { orderId: 'A-0001' });
    assert.ok(a.ok && a.phoneOrders.length > 0, '匯款的照舊');
  });

  await both('每一步都數得到：不管走到哪，沒有訂單不見（和後台的六格一樣分）', async (B) => {
    const step = (o) => (['已取消', '已退款'].includes(o.payStatus) ? '取消' : o.payStatus !== '下單成功' ? '對帳' : o.shipStatus === '已出貨' ? '寄出' : o.deliver === '面交' ? '面交' : o.batch ? '出貨' : !o.storeCode ? '門市' : '分批');
    const count = async () => { const n = {}; for (const id of IDS) { const s = step(await B.get(id)); n[s] = (n[s] || 0) + 1; } return n; };
    await clean(B, { 0: { storeCode: '', storeName: '' }, 1: { deliver: '面交' } });
    assert.deepStrictEqual(await count(), { 門市: 1, 面交: 1, 分批: 3 });
    await B.api(B.admin, 'makeBatch', { product: 'F', orderIds: ['F-0003', 'F-0004'] });
    assert.deepStrictEqual(await count(), { 門市: 1, 面交: 1, 出貨: 2, 分批: 1 });
    await B.api(B.admin, 'exportHaomai', { orderIds: ['F-0003', 'F-0004'] });
    await upd(B, 'F-0005', { payStatus: '已取消' });
    assert.ok((await B.api(B.admin, 'setWish', { orderIds: ['F-0002'], act: 'done', seen: await seen(B, ['F-0002']) })).ok);
    assert.deepStrictEqual(await count(), { 門市: 1, 寄出: 1, 出貨: 2, 取消: 1 });
  });

  await both('好賣+檔案來回：取消重匯（新舊兩行）、門市不同、認不得的編號、合一包只有一張單', async (B) => {
    await clean(B, { 1: same0 });
    assert.ok((await B.api(B.admin, 'joinOrders', { groups: [['F-0001', 'F-0002']], on: true, seen: await seen(B, ['F-0001', 'F-0002']) })).ok);
    const x = await batchAndExport(B, ['F-0001', 'F-0002', 'F-0003', 'F-0004', 'F-0005']);
    assert.strictEqual(x.rows.length, 5, JSON.stringify(x.skipped));
    const it = (orderId, haomaiNo, more) => Object.assign({ orderId, haomaiNo, storeCode: '022130', storeName: '六張黎店', shipNo: '8123456' + haomaiNo.slice(-4) }, more);
    const r = await B.api(B.admin, 'importHaomai', { items: [
      it('F-0001', 'L26COD0001'), it('F-0003', 'L26COD0003', { cancelled: true }), it('F-0003', 'L26COD0013'), it('F-0004', 'L26COD0004', { storeCode: '022131', storeName: '樹林新柑園店' }), it('F-0005', 'L26COD0005', { cancelled: true }), it('F-9999', 'L26COD9999'), it('', 'L26COD8888'),
    ] });
    assert.ok(r.ok, r.message);
    assert.deepStrictEqual([r.mismatch, r.cancelled, r.unknown.length], [['F-0004'], ['F-0005'], 2]);
    const o = {}; for (const id of IDS) o[id] = await B.get(id);
    assert.deepStrictEqual(IDS.map((id) => o[id].haomaiNo), ['L26COD0001', 'L26COD0001', 'L26COD0013', 'L26COD0004', '']);
    assert.ok(IDS.every((id) => o[id].expected === 455 && o[id].payWay === '取貨付款'), '匯入不會動到金額');
    assert.strictEqual(await fileDue(B, ['F-0001', 'F-0002']) + SHIP, 944);
    // 好賣+說那一行有錯：拿掉那一筆，其他不變；同一個動作按兩次不會重複
    const rj = { orderId: 'F-0005', batch: o['F-0005'].batch, reason: '金額錯誤' };
    assert.ok((await B.api(B.admin, 'rejectHaomai', rj)).ok);
    assert.ok(!(await B.api(B.admin, 'rejectHaomai', rj)).ok);
    assert.deepStrictEqual([(await B.get('F-0005')).shipStatus, (await B.get('F-0004')).shipStatus], ['未匯入', '已匯入好賣+']);
  });

  // ---------- 匯款的團不受影響 ----------
  await test('設定的好賣+商品金額不對：匯款的團照舊整檔擋下，取貨付款的不受影響；運費不對兩種都擋', async () => {
    await clean(REAL);
    E.setSetting('好賣+商品金額', '5');
    assert.ok((await REAL.api(owner, 'makeBatch', { product: 'F', orderIds: ['F-0001', 'F-0002'] })).ok);
    assert.match((await REAL.api(owner, 'exportHaomai', { orderIds: ['F-0001', 'A-0001'] })).message, /「設定」分頁的好賣\+金額不對/);
    const x = await REAL.api(owner, 'exportHaomai', { orderIds: ['F-0001'] });
    assert.ok(x.ok && x.rows.length === 1, JSON.stringify(x));
    E.setSetting('好賣+運費', '300');
    assert.strictEqual((await REAL.api(owner, 'exportHaomai', { orderIds: ['F-0002'] })).skipped[0].reason, '好賣+運費的設定不對');
    E.setSetting('好賣+商品金額', '21'); E.setSetting('好賣+運費', '39');
  });

  await test('網頁和後端算的錢、擋的原因完全一樣（匯款、取貨付款、面交、合包、取消混在一起比）', () => {
    const pick = (a, i) => a[i % a.length];
    let n = 0;
    for (let i = 0; i < 600; i++) {
      const cod = i % 3 !== 0;
      const rows = Array.from({ length: 1 + (i % 4) }, (_, k) => {
        const r = FIELDS.map(() => '');
        const j = i * 7 + k * 5 + (i >> 3);
        Object.assign(r, { [F.orderId]: 'F-' + (1000 + i * 5 + k), [F.payWay]: cod ? '取貨付款' : '', [F.expected]: pick([455, 905, '', 0, -5, 455.5, 'abc', 19961, 15, '455', 10000], j), [F.amount]: pick([450, 900, '450', '', 450.5, 440, 'abc', 10], j >> 1), [F.payStatus]: pick(['下單成功', '下單成功', '下單成功', '已取消'], j >> 1),
          [F.deliver]: i % 5 === 0 ? '面交' : '', [F.noCut]: pick(['', '是', ''], j), [F.shipStatus]: pick(['未匯入', '已匯入好賣+', '已出貨', '缺貨'], j >> 2), [F.batch]: pick(['', 'F1'], j), [F.exportedAt]: pick(['', 'x'], j >> 1), [F.amountCheck]: pick(['取貨付款', '不符（多 21）'], j), [F.noteInternal]: pick(['', '多匯 50'], j >> 1) });
        return r;
      });
      const live = rows.filter((r) => r[F.payStatus] !== '已取消');
      const rs = live.length ? live : rows; // 後端的 packRows_ 已經先拿掉取消的
      const os = rows.map(objOf);
      assert.strictEqual(pile.due(os, 21), gas.itemDue_(rs), JSON.stringify(os));
      assert.strictEqual(pile.codBad(os, 39), gas.codBad_(rs), JSON.stringify(os));
      rows.forEach((r) => { assert.strictEqual(pile.codLocked(objOf(r)), gas.codLocked_(r)); assert.strictEqual(pile.noteOver(objOf(r), os), gas.noteOver_(r, rs)); });
      if (pile.codBad(os, 39)) n++;
    }
    assert.ok(n > 50, '真的有比到擋下來的：' + n);
  });

  await test('面交一起付的人：網頁和後端找出來的一樣（Email、手機一個連一個；取消、別團、要寄的不算）', () => {
    const pick = (list, n) => list[n % list.length];
    let many = 0;
    let seed = 7;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
    for (let i = 0; i < 600; i++) {
      const rows = Array.from({ length: 6 }, (_, k) => {
        const r = FIELDS.map(() => '');
        return Object.assign(r, { [F.orderId]: 'F-' + (2000 + k), [F.product]: pick(['F', 'F', 'F', 'G'], rnd(4)), [F.payWay]: pick(['取貨付款', '取貨付款', '取貨付款', ''], rnd(4)), [F.deliver]: pick(['面交', '面交', '面交', ''], rnd(4)),
          [F.payStatus]: pick(['下單成功', '下單成功', '下單成功', '已取消', '已退款'], rnd(5)), [F.shipStatus]: pick(['未匯入', '未匯入', '未匯入', '已出貨'], rnd(4)), [F.email]: pick(['a@gmail.com', 'b@gmail.com', 'c@gmail.com', 'd@gmail.com', ''], rnd(5)), [F.phone]: pick(['0900000001', '0900000002', '0900000003', '0900000004', '123', ''], rnd(6)), [F.amount]: 195, [F.expected]: 200 });
      });
      const t = { rows, byId: Object.fromEntries(rows.map((r, k) => [r[F.orderId], k])) };
      const os = rows.map(objOf);
      rows.forEach((r, k) => {
        if (r[F.deliver] !== '面交' || r[F.payWay] !== '取貨付款' || /已取消|已退款/.test(r[F.payStatus])) return;
        const a = gas.payRows_(t, r), b = pile.meetWith(os[k], os);
        assert.deepStrictEqual(plain(a.map((x) => x[F.orderId]).sort()), plain(b.map((x) => x.orderId).sort()));
        assert.strictEqual(gas.itemDue_(a), pile.due(b, 21));
        assert.strictEqual(pile.due(b, 21), 195 * b.length + 5, '包材只收一份');
        if (b.length > 1) many++;
      });
    }
    assert.ok(many > 100, '真的有比到好幾筆一起的：' + many);
  });

  await test('裝同一包只收一份包材：和人工算的一樣；團主改過金額、沒有包材的不會扣錯', () => {
    const o = (amount, expected, more) => Object.assign({ payWay: '取貨付款', payStatus: '下單成功', amount, expected }, more);
    [
      ['一筆', [o(195, 200)], 200],
      ['兩筆', [o(195, 200), o(195, 200)], 395],
      ['三筆', [o(195, 200), o(195, 200), o(195, 200)], 590],
      ['一筆買兩個', [o(390, 395), o(195, 200)], 590],
      ['沒有包材費的團', [o(195, 195), o(195, 195)], 390],
      ['團主先把第二筆的包材拿掉了：不再扣一次', [o(195, 200), o(195, 195)], 395],
      ['團主把一筆多收 30', [o(195, 200), o(195, 230)], 425],
      ['團主把一筆少收 20', [o(195, 200), o(195, 180)], 380],
      ['只改應收、沒改訂購金額（差太多，不是包材）', [o(195, 395), o(195, 395)], 790],
      ['沒有訂購金額', [o('', 200), o('', 200)], 400],
      ['有一筆取消', [o(195, 200), o(195, 200, { payStatus: '已取消' })], 200],
      ['有一筆看不懂', [o(195, 200), o('', '')], 0],
    ].forEach(([name, os, want]) => {
      const rows = os.map((x) => Object.assign(FIELDS.map(() => ''), Object.fromEntries(Object.keys(x).map((k) => [F[k], x[k]])))).filter((r) => r[F.payStatus] !== '已取消');
      assert.deepStrictEqual([pile.due(os, 21), gas.itemDue_(rows)], [want, want], name);
    });
  });

  await test('匯款的團和改之前一樣：單筆 21、兩筆 42、一筆沒先扣 21、面交沒先扣 0', () => {
    const b = (more) => Object.assign({ orderId: 'A-1', payStatus: '下單成功', expected: 434, payWay: '' }, more);
    assert.deepStrictEqual([
      pile.due([b()], 21), pile.due([b(), b({ orderId: 'A-2' })], 21), pile.due([b({ noCut: '是' }), b({ orderId: 'A-2' })], 21), pile.due([b({ noCut: '是', deliver: '面交' })], 21), pile.codBad([b({ expected: '' })], 39),
    ], [21, 42, 21, 0, '']);
    assert.strictEqual(pile.over({ orderId: 'A-1', noteInternal: '多匯 50' }), true);
    assert.strictEqual(pile.over({ orderId: 'F-1', payWay: '取貨付款', noteInternal: '多匯 50' }), false);
  });

  await test('填表單的人只看得到自己的訂單，改不到別人的', () => {
    const E2 = realEnv();
    E2.gas.createDemoData();
    addSource(E2, 'F', HEAD, [reply(0)]);
    E2.call(E2.owner, 'sync');
    const other = E2.gas.readOrders_().rows.map(objOf).find((o) => o.product === 'A' && /^\d{5}$/.test(o.payLast5) && /^09\d{8}$/.test(o.phone));
    addSource(E2, 'G', HEAD, [reply(0, { email: 'someone.new@gmail.com', phone: other.phone })]);
    assert.ok(E2.call(E2.owner, 'sync').report.find((r) => r.product === 'G').ok);
    const mine = E2.call('someone.new@gmail.com', 'myOrders');
    assert.strictEqual(mine.orders.length, 1);
    assert.strictEqual(mine.orders[0].payWay, undefined, '客人只拿到需要的欄位');
    assert.ok(!JSON.stringify(mine).includes(other.orderId));
    ['', '00000', '12345'].filter((l) => l !== other.payLast5).forEach((l) => assert.ok(!E2.call(null, 'lookup', { phone: other.phone, last5: l }).ok, l));
    assert.ok(!E2.call('someone.new@gmail.com', 'setStore', { orderId: other.orderId, storeCode: '022130', storeName: '六張黎店' }).ok);
    const after = E2.gas.readOrders_().rows.map(objOf).find((o) => o.orderId === other.orderId);
    assert.strictEqual(after.storeCode, other.storeCode);
  });

  results.forEach(([m, n, e]) => console.log(m, n, e ? '\n   ' + (e.stack || String(e)).split('\n').slice(0, 14).join('\n   ') : ''));
  const bad = results.filter((r) => r[0] === '✘').length;
  console.log('\n取貨付款：' + (results.length - bad) + ' / ' + results.length + ' 通過');
  process.exit(bad ? 1 : 0);
})();
