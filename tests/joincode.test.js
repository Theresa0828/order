// 社群通關碼（某一團、某個時間以後下單的人，要先輸入通關碼才能填門市）：node tests/joincode.test.js
// 能兩邊跑的情境，在真的後端（Code.gs）和預覽用的假後端（mock.js）各跑一次，結果要一樣。資料、通關碼都是假的。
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

const SINCE = '2026-12-20 20:30:00';
const EARLY = '2026-12-10 10:00:00';
const LATE = '2026-12-20 20:31:00';
const CODE = 'Ab-12 Cd';
const URL1 = 'https://line.me/ti/g2/FAKE';
const PW = 'fakepw99';
const KEYS = ['通關碼：哪一團', '通關碼：什麼時候開始', '通關碼', '社群邀請網址', '社群加入密碼'];

// ---------- 真的後端：把示範資料的 C 團當成「有第二波的團」----------
const E = createEnv();
const { gas, owner } = E;
gas.setup();
E.setSetting('GOOGLE_CLIENT_ID', E.CLIENT_ID);
gas.createDemoData();
E.call(owner, 'sync');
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
const { gate } = win.GB;

const REAL = {
  name: '正式後端', admin: owner, P: 'C',
  api: async (who, a, p) => { E.cache.map && E.cache.map.delete && E.cache.map.delete('settings'); return plain(E.call(who, a, p || {})); },
  get: async (id) => plain(objOf(gas.readOrders_().rows.find((x) => x[F.orderId] === id))),
  put: async (list) => { const t = gas.readOrders_(); const w = {}; Object.keys(list).forEach((id) => { const i = t.byId[id]; Object.keys(list[id]).forEach((k) => { t.rows[i][F[k]] = list[id][k]; }); w[i] = 1; }); gas.writeOrders_(t, w); gas.bumpDataVersion_(); },
  setGate: async (v) => { KEYS.forEach((k, i) => E.setSetting(k, v[i] || '')); },
  log: async () => plain(E.master.getSheetByName('修改紀錄').getDataRange().getValues()),
};
const MOCK = {
  name: '預覽', admin: 'admin@demo.tw', P: 'C',
  api: async (who, a, p) => plain(await win.MockAPI.handle(Object.assign({ action: a }, who ? { token: 'mock:' + who } : {}, p || {}))),
  key: () => (win.MockAPI.KEY in mem ? win.MockAPI.KEY : 'gb_' + win.MockAPI.KEY),
  db: () => JSON.parse(mem[MOCK.key()]),
  save: (db) => store.setItem(MOCK.key(), JSON.stringify(db)),
  get: async (id) => Object.fromEntries(FIELDS.map((k, i) => [k, MOCK.db().rows.find((x) => x[0] === id)[i]])),
  put: async (list) => { const db = MOCK.db(); Object.keys(list).forEach((id) => { const r = db.rows.find((x) => x[0] === id); Object.keys(list[id]).forEach((k) => { r[F[k]] = list[id][k]; }); }); MOCK.save(db); },
  setGate: async (v) => { const db = MOCK.db(); db.gate = { product: v[0] || '', since: v[1] || '', code: v[2] || '', url: v[3] || '', pw: v[4] || '' }; MOCK.save(db); },
  log: async () => MOCK.db().log,
};
const both = (name, fn) => [REAL, MOCK].reduce((p, B) => p.then(() => test(B.name + '：' + name, () => fn(B))), Promise.resolve());

/**
 * 五筆 C 團：1、2＝只買第二波的甲（兩筆）；3＝第一波的乙；4＝乙在第二波又買（Email 寫法不同、手機不同）；5＝第二波的丙
 * A-0001＝甲在別團的匯款訂單（有末五碼，可以用電話查）。n 換一次就是一批新的人（輸錯次數不會互相影響）
 */
let n = 0;
async function clean(B, more, g) {
  n++;
  const p = String(n).padStart(3, '0');
  const who = { a: ['jc.a' + p + '@gmail.com', '09000' + p + '01'], b: ['jcb' + p + '@gmail.com', '09000' + p + '02'], b2: ['j.c.b' + p + '+x@gmail.com', '09000' + p + '03'], c: ['jcc' + p + '@gmail.com', '09000' + p + '04'] };
  const row = (w, t) => ({ email: who[w][0], rawEmail: who[w][0], phone: who[w][1], phoneCheck: who[w][1] + '｜x', formTime: t, importedAt: t, joinOk: '', storeCode: '', storeName: '', storeCheck: '', storeAt: '', payStatus: '下單成功', shipStatus: '未匯入', batch: '', seq: '', shipAsk: '', deliver: '', join: '', wishSeen: '', buyerNote: '', noteInternal: '', exportedAt: '', haomaiNo: '', shipNo: '', packedAt: '', labeledAt: '', payLast5: '11223', name: '測試' + w });
  const list = { 'C-0001': row('a', LATE), 'C-0002': row('a', LATE), 'C-0003': row('b', EARLY), 'C-0004': row('b2', LATE), 'C-0005': row('c', LATE), 'A-0001': row('a', EARLY) };
  Object.keys(more || {}).forEach((id) => Object.assign(list[id], more[id]));
  await B.put(list);
  await B.setGate(g || ['C', SINCE, CODE, URL1, PW]);
  return { a: who.a[0], b: who.b[0], c: who.c[0], b2: who.b2[0], telA: who.a[1], telB: who.b[1] };
}
const OFF = ['', '', '', '', ''];
const STORE = { storeCode: '022130', storeName: '六張黎店' };
const orders = async (B, who) => Object.fromEntries((await B.api(who, 'myOrders')).orders.map((o) => [o.orderId, o]));
const upd = async (B, id, fields) => (await B.api(B.admin, 'update', { changes: [{ orderId: id, version: Number((await B.get(id)).version), fields }] }));

(async () => {
  await MOCK.api(null, 'mockReset');

  await both('沒有設定：和以前一樣，不用輸入就能填門市，也沒有多傳東西', async (B) => {
    const w = await clean(B, {}, OFF);
    const res = await B.api(w.a, 'myOrders');
    assert.ok(res.orders.every((o) => o.codeNeed === false));
    assert.ok(!('community' in res));
    assert.strictEqual((await B.api(w.a, 'setStore', Object.assign({ orderId: 'C-0001', applyAll: true }, STORE))).count, 3);
    assert.deepStrictEqual((await B.api(B.admin, 'adminList')).gate, { on: false, product: '', since: '', bad: [], weak: false });
    assert.deepStrictEqual([(await B.api(w.a, 'joinCode', { code: CODE })).count], [0]);
  });

  await both('誰要輸入：只買第二波的要；第一波買過的（Email 或手機一樣）第二波再買也不用', async (B) => {
    const w = await clean(B);
    const a = await orders(B, w.a);
    assert.deepStrictEqual([a['C-0001'].codeNeed, a['C-0002'].codeNeed, a['A-0001'].codeNeed], [true, true, false]);
    const b = await orders(B, w.b);
    assert.deepStrictEqual([b['C-0003'].codeNeed, b['C-0004'].codeNeed], [false, false]);
    assert.strictEqual((await orders(B, w.c))['C-0005'].codeNeed, true);
    await B.put({ 'C-0005': { phone: w.telB } }); // Email 不同、手機和第一波的一樣
    assert.strictEqual((await orders(B, w.c))['C-0005'].codeNeed, false);
    // 後台看到的名單（common.js）和後端判斷一樣
    const res = await B.api(B.admin, 'adminList');
    const rows = res.rows.map((r) => Object.fromEntries(res.fields.map((k, i) => [k, r[i]])));
    const set = gate.need(rows, res.gate);
    assert.deepStrictEqual(['C-0001', 'C-0002', 'C-0003', 'C-0004', 'C-0005', 'A-0001'].map((id) => set.has(id)), [true, true, false, false, false, false]);
    assert.deepStrictEqual(['C-0001', 'C-0003', 'A-0001'].map((id) => gate.state(rows.find((o) => o.orderId === id), res.gate, set)), ['need', 'free', '']);
  });

  await both('邊界：剛好開始那一秒要輸入，前一秒不用；改表單後時間變晚、匯入時間早的不用；時間看不懂的要輸入', async (B) => {
    const w = await clean(B, { 'C-0005': { formTime: SINCE, importedAt: SINCE } });
    const need = async () => (await orders(B, w.c))['C-0005'].codeNeed;
    assert.strictEqual(await need(), true);
    await B.put({ 'C-0005': { formTime: '2026-12-20 20:29:59' } });
    assert.strictEqual(await need(), false);
    await B.put({ 'C-0005': { formTime: LATE, importedAt: EARLY } });
    assert.strictEqual(await need(), false);
    await B.put({ 'C-0005': { formTime: '不知道', importedAt: '' } });
    assert.strictEqual(await need(), true);
  });

  await both('沒輸入就填門市：直接填、跟著別團一起填、用電話查來填，都擋下來', async (B) => {
    const w = await clean(B);
    assert.strictEqual((await B.api(w.a, 'setStore', Object.assign({ orderId: 'C-0001' }, STORE))).error, 'CODE');
    const r = await B.api(w.a, 'setStore', Object.assign({ orderId: 'A-0001', applyAll: true }, STORE));
    assert.deepStrictEqual([r.ok, r.count], [true, 1], '別團可以填，但只填那一筆');
    const tel = { phone: w.telA, last5: '11223' };
    assert.strictEqual((await B.api(null, 'setStore', Object.assign({ orderId: 'C-0002', applyAll: true }, tel, STORE))).error, 'CODE');
    for (const id of ['C-0001', 'C-0002']) assert.strictEqual((await B.get(id)).storeCode, '');
    // 不用輸入的人照常
    assert.strictEqual((await B.api(w.b, 'setStore', Object.assign({ orderId: 'C-0003', applyAll: true }, STORE))).count, 2);
  });

  await both('邀請網址和加入密碼只給要輸入的人；通關碼不會回傳', async (B) => {
    const w = await clean(B);
    const a = await B.api(w.a, 'myOrders');
    assert.deepStrictEqual(a.community, { url: URL1, pw: PW, ready: true });
    assert.deepStrictEqual((await B.api(null, 'lookup', { phone: w.telA, last5: '11223' })).community, { url: URL1, pw: PW, ready: true });
    assert.deepStrictEqual((await B.api(B.admin, 'previewAs', { orderId: 'C-0001' })).community, { url: URL1, pw: PW, ready: true });
    const others = [await B.api(w.b, 'myOrders'), await B.api('nobody' + n + '@gmail.com', 'myOrders'), await B.api(null, 'lookup', { phone: w.telB, last5: '11223' }), await B.api(B.admin, 'previewAs', { orderId: 'C-0003' }), await B.api(B.admin, 'adminList')];
    others.forEach((x, i) => { assert.ok(x.ok, i + JSON.stringify(x).slice(0, 200)); assert.ok(!('community' in x)); assert.ok(!JSON.stringify(x).includes(URL1) && !JSON.stringify(x).includes(PW), '第 ' + i + ' 個不該看到'); });
    [a].concat(others).forEach((x) => assert.ok(!JSON.stringify(x).includes(CODE)));
    // 輸入對了以後也不再給
    assert.strictEqual((await B.api(w.a, 'joinCode', { code: CODE })).count, 2);
    assert.ok(!('community' in (await B.api(w.a, 'myOrders'))));
  });

  await both('輸入對了：他這一團的都記住，可以填門市；別人的不受影響；只有一筆紀錄寫「本人輸入」', async (B) => {
    const w = await clean(B);
    const v0 = Number((await B.get('C-0001')).version);
    const r = await B.api(w.a, 'joinCode', { code: CODE });
    assert.deepStrictEqual([r.ok, r.count, r.orders.length, r.orders.some((o) => o.codeNeed)], [true, 2, 2, false]);
    assert.match((await B.get('C-0001')).joinOk, /^本人輸入｜\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    assert.strictEqual(Number((await B.get('C-0001')).version), v0, '團主正在改同一筆時不會被打斷');
    assert.strictEqual((await B.get('C-0005')).joinOk, '');
    assert.strictEqual((await B.api(w.a, 'joinCode', { code: CODE })).count, 0, '再按一次不會重複');
    assert.strictEqual((await B.api(w.a, 'setStore', Object.assign({ orderId: 'C-0001', applyAll: true }, STORE))).count, 3);
    // 之後他再買一筆（同一支手機、別的 Email）：不用再輸入
    await B.put({ 'C-0005': { phone: w.telA } });
    assert.strictEqual((await orders(B, w.c))['C-0005'].codeNeed, false);
  });

  await both('用電話查的人也可以輸入', async (B) => {
    const w = await clean(B);
    const r = await B.api(null, 'joinCode', { phone: w.telA, last5: '11223', code: CODE });
    assert.deepStrictEqual([r.ok, r.count], [true, 2]);
    assert.ok(!(await B.api(null, 'joinCode', { phone: w.telA, last5: '99999', code: CODE })).ok, '末五碼不對不行');
  });

  await both('前後空白、全形、大小寫、連「通關碼：」一起貼都算對；少一個字不對', async (B) => {
    for (const ok of ['  Ab-12 Cd ', 'ａｂ－１２ｃｄ', 'AB-12CD', '通關碼：ab-12 cd', '「Ab-12 Cd」', '\u200BAb-12\u00A0Cd\n', '　Ａｂ－１２　Ｃｄ']) {
      const w = await clean(B);
      assert.strictEqual((await B.api(w.a, 'joinCode', { code: ok })).count, 2, JSON.stringify(ok));
    }
    const w = await clean(B);
    for (const no of ['Ab-12 C', 'Ab12Cd', '通關碼']) assert.ok(!(await B.api(w.a, 'joinCode', { code: no })).ok, no);
    for (const no of ['', '   ', null, undefined]) assert.strictEqual((await B.api(w.a, 'joinCode', { code: no })).error, 'BAD_REQUEST');
    for (const no of [{ a: 1 }, ['x'], true, 'x'.repeat(5000)]) assert.ok(!(await B.api(w.a, 'joinCode', { code: no })).ok);
    assert.strictEqual((await B.get('C-0001')).joinOk, '');
  });

  await both('猜太多次就鎖住：第 10 次以後，打對也不行；別人不受影響；打的內容不會留在紀錄', async (B) => {
    const w = await clean(B);
    for (let i = 1; i <= 10; i++) {
      const r = await B.api(w.a, 'joinCode', { code: 'guess-secret-' + i });
      assert.strictEqual(r.error, 'CODE', i + JSON.stringify(r));
      assert.match(r.message, i < 10 ? new RegExp('還能試 ' + (10 - i) + ' 次') : /6 小時後再試/);
      assert.ok(!r.message.includes(CODE));
    }
    assert.strictEqual((await B.api(w.a, 'joinCode', { code: CODE })).error, 'LIMIT');
    assert.strictEqual((await B.api(w.a, 'setStore', Object.assign({ orderId: 'C-0001' }, STORE))).error, 'CODE');
    assert.strictEqual((await B.api(w.c, 'joinCode', { code: CODE })).count, 1);
    const log = JSON.stringify(await B.log());
    assert.ok(!log.includes('guess-secret') && !log.includes(CODE) && !log.includes('ab-12cd'));
  });

  await both('沒有要輸入的訂單的人：打對打錯都一樣，不能拿來試通關碼', async (B) => {
    const w = await clean(B);
    for (const who of [w.b, 'stranger' + n + '@gmail.com']) {
      const [x, y] = [await B.api(who, 'joinCode', { code: CODE }), await B.api(who, 'joinCode', { code: 'nope' })];
      assert.deepStrictEqual(x, y);
      assert.strictEqual(x.count, 0);
    }
  });

  await both('團主：單筆放行、取消放行、留紀錄；放行一筆不會連別筆；本人輸入過的不能取消', async (B) => {
    const w = await clean(B);
    assert.ok((await upd(B, 'C-0001', { joinOk: '人工' })).results[0].ok);
    assert.match((await B.get('C-0001')).joinOk, /^團主放行｜/);
    let a = await orders(B, w.a);
    assert.deepStrictEqual([a['C-0001'].codeNeed, a['C-0002'].codeNeed], [false, true]);
    assert.ok((await B.api(w.a, 'setStore', Object.assign({ orderId: 'C-0001', applyAll: true }, STORE))).ok);
    assert.strictEqual((await B.get('C-0002')).storeCode, '', '沒放行的那筆不會跟著填');
    assert.ok((await upd(B, 'C-0001', { joinOk: '' })).results[0].ok);
    a = await orders(B, w.a);
    assert.strictEqual(a['C-0001'].codeNeed, true);
    const lines = (await B.log()).filter((x) => x[3] === 'C-0001' && x[4] === '社群通關碼');
    assert.ok(lines.length >= 2 && /^團主放行/.test(lines[lines.length - 1][5]) && lines[lines.length - 1][6] === '');
    await B.api(w.a, 'joinCode', { code: CODE });
    await upd(B, 'C-0001', { joinOk: '' });
    assert.match((await B.get('C-0001')).joinOk, /^本人輸入/);
    await upd(B, 'C-0001', { joinOk: '人工' });
    assert.match((await B.get('C-0001')).joinOk, /^本人輸入/);
    assert.strictEqual((await upd(B, 'C-0005', { joinOk: '本人輸入｜x' })).error, 'BAD_REQUEST', '不能自己寫別的內容');
    assert.strictEqual((await B.api(w.a, 'update', { changes: [{ orderId: 'C-0001', version: 1, fields: { joinOk: '人工' } }] })).error, 'FORBIDDEN', '消費者不能放行自己');
  });

  await both('就算門市已經有了，沒輸入也排不進批次；放行後就可以', async (B) => {
    const day = gas.addDays_(gas.today_(), 10);
    const plan = (await B.api(B.admin, 'setShipPlan', { product: 'C', ship: day, rest: true })).plans.C;
    const ready = Object.assign({ storeCheck: '✓人工｜022130｜六張黎店', shipAsk: gas.shipMark_(plan.ship, plan.arrive, '可以', 'x') }, STORE);
    await clean(B, { 'C-0005': ready });
    const r = await B.api(B.admin, 'makeBatch', { product: 'C', orderIds: ['C-0005'] });
    assert.ok(!r.ok && /C-0005 還沒輸入社群通關碼/.test(r.message), JSON.stringify(r).slice(0, 300));
    await upd(B, 'C-0005', { joinOk: '人工' });
    const r2 = await B.api(B.admin, 'makeBatch', { product: 'C', orderIds: ['C-0005'] });
    assert.deepStrictEqual([r2.ok, r2.skipped], [true, []]);
  });

  await both('開了但通關碼沒填：客人看到「準備中」，後台會提醒；還是不能填門市', async (B) => {
    const w = await clean(B, {}, ['C', SINCE, '', URL1, PW]);
    assert.strictEqual((await B.api(w.a, 'myOrders')).community.ready, false);
    assert.strictEqual((await B.api(w.a, 'joinCode', { code: 'x' })).error, 'STATE');
    assert.strictEqual((await B.api(w.a, 'setStore', Object.assign({ orderId: 'C-0001' }, STORE))).error, 'CODE');
    const g = (await B.api(B.admin, 'adminList')).gate;
    assert.deepStrictEqual([g.on, g.bad], [true, ['「通關碼」還沒填']]);
    await B.setGate(['C', SINCE, CODE, '', '']);
    assert.deepStrictEqual((await B.api(B.admin, 'adminList')).gate.bad, ['「社群邀請網址」還沒填', '「社群加入密碼」還沒填']);
    await B.setGate(['', '', CODE, URL1, PW]); // 看不出是哪一團：不擋人，但要提醒
    const h = (await B.api(B.admin, 'adminList')).gate;
    assert.deepStrictEqual([h.on, h.bad.length], [false, 2]);
    assert.strictEqual((await orders(B, w.a))['C-0001'].codeNeed, false);
    await B.setGate(['C', SINCE, '1234', URL1, PW]);
    assert.strictEqual((await B.api(B.admin, 'adminList')).gate.weak, true);
  });

  await both('取消、面交、已經交給好賣+的：不會叫他輸入', async (B) => {
    for (const x of [{ payStatus: '已取消' }, { deliver: '面交' }, { shipStatus: '已出貨' }]) {
      const w = await clean(B, { 'C-0005': x });
      const res = await B.api(w.c, 'myOrders');
      assert.strictEqual(res.orders[0].codeNeed, false, JSON.stringify(x));
      assert.ok(!('community' in res));
    }
  });

  await both('冒充第一波：先填第一波買家的手機混過，再改回自己的手機，還是排不進批次', async (B) => {
    const w = await clean(B);
    await B.put({ 'C-0005': { phone: w.telB } });
    assert.ok((await B.api(w.c, 'setStore', Object.assign({ orderId: 'C-0005' }, STORE))).ok);
    await B.put({ 'C-0005': { phone: '0900099999' } });
    assert.strictEqual((await orders(B, w.c))['C-0005'].codeNeed, true);
    // 也不能把手機改成別人用過的
    const r = await B.api(w.c, 'setPhone', { orderId: 'C-0005', phone: w.telB, confirmed: true });
    assert.ok(!r.ok, JSON.stringify(r).slice(0, 200));
  });

  await both('在詳細資料直接改出貨狀態：沒輸入一樣擋；放行後可以；代碼填錯兩邊說法一樣', async (B) => {
    const ready = Object.assign({ storeCheck: '✓人工｜022130｜六張黎店', shipAsk: gas.shipMark_('2027-01-05', '2027-01-07', '可以', 'x') }, STORE);
    await clean(B, { 'C-0005': ready });
    for (const s of ['已匯入好賣+', '已出貨']) assert.strictEqual((await upd(B, 'C-0005', { shipStatus: s })).results[0].reason, 'CODE_WAIT', s);
    assert.strictEqual((await B.get('C-0005')).shipStatus, '未匯入');
    await upd(B, 'C-0005', { joinOk: '人工' });
    assert.ok((await upd(B, 'C-0005', { shipStatus: '已匯入好賣+' })).results[0].ok);
    await clean(B, { 'C-0003': ready });
    assert.ok((await upd(B, 'C-0003', { shipStatus: '已匯入好賣+' })).results[0].ok, '以前買過的不擋');
    await clean(B, {}, ['Z', SINCE, CODE, URL1, PW]);
    assert.deepStrictEqual((await B.api(B.admin, 'adminList')).gate, { on: false, product: 'Z', since: SINCE, bad: ['「通關碼：哪一團」填的 Z，在「產品來源」找不到'], weak: false });
  });

  // ---------- 只有真的後端 ----------
  const info = async (v) => { await REAL.setGate(v); return (await REAL.api(owner, 'adminList')).gate; };
  await test('設定的寫法：日期存成日期、上午下午、全形、小寫都看得懂；少了時間、網址不對會說', async () => {
    for (const t of ['2026-12-29 20:30', '2026/12/29 20:30:00', '2026/12/29 下午 8:30:00', '２０２６－１２－２９　２０：３０', new Date(Date.UTC(2026, 11, 29, 12, 30))]) {
      assert.strictEqual((await info(['c', t, CODE, URL1, PW])).since, '2026-12-29 20:30:00', String(t));
    }
    assert.deepStrictEqual(plain(await info(['ｃ', SINCE, CODE, URL1, PW])), { on: true, product: 'C', since: SINCE, bad: [], weak: false });
    assert.strictEqual(gas.gateCell_(KEYS[1], new Date('2026-12-29T12:30:00Z'), '2026-12-29'), '2026-12-29 20:30:00', '試算表只顯示日期、裡面有時間');
    assert.strictEqual(gas.gateCell_(KEYS[1], new Date('2026-12-28T16:00:00Z'), '2026-12-29'), '2026-12-29', '沒填時間：要提醒，不能當成半夜 0 點');
    for (const t of ['12/29 20:30', '晚上八點半']) assert.strictEqual((await info(['C', t, CODE, URL1, PW])).on, false, t);
    for (const t of ['2026-13-45 20:30', '2026-02-30 20:30', '2026-12-29 25:00']) E.gas.gateCell_(KEYS[1], t, t); // 只是不能當掉
    for (const [t, ok] of [['2026-13-45 20:30:00', false], ['2026-02-30 20:30:00', false], ['2026-12-29 25:00:00', false], ['2026-12-29 20:30:00', true]]) assert.strictEqual(E.gas.isTime_(t), ok, t);
    for (const u of ['http://line.me/x', 'https://line.me.evil.example/x', 'javascript:alert(1)', 'https://evil.example/?https://line.me/']) assert.strictEqual((await info(['C', SINCE, CODE, u, PW])).bad.length, 1, u);
    const z = await info(['Z', SINCE, CODE, URL1, PW]);
    assert.match(z.bad[0], /在「產品來源」找不到/);
    assert.strictEqual(z.on, false, '一個人都沒擋到，不能說成客人會卡住');
    assert.strictEqual(gas.gateCell_('通關碼', new Date(), '12-25'), '12-25', '通關碼照試算表上看到的字');
    for (const [c, weak] of [['abc', true], ['12345', true], ['123456', false], ['abcd', false], ['一滴成島', false]]) assert.strictEqual((await info(['C', SINCE, c, URL1, PW])).weak, weak, c);
  });

  await test('通關碼全程沒有出現在任何回傳：後台、紀錄、備份下載、幫手頁', async () => {
    const w = await clean(REAL);
    await REAL.api(w.a, 'joinCode', { code: 'wrong-one' });
    await REAL.api(w.a, 'joinCode', { code: CODE });
    gas.autoBackup();
    const ls = await REAL.api(owner, 'backupList');
    const slot = ls.slots[0].slot;
    const got = [ls, await REAL.api(owner, 'adminList'), await REAL.api(owner, 'log', { limit: 2000 }), await REAL.api(owner, 'log', { orderId: 'C-0001' }), await REAL.api(owner, 'shipList'), await REAL.api(owner, 'backupCompare', { slot })];
    const first = await REAL.api(owner, 'backupRead', { slot });
    got.push(first);
    for (const s of first.sheets) got.push(await REAL.api(owner, 'backupRead', { slot, sheet: s }));
    const set = got[got.length - 1 - (first.sheets.length - 1 - first.sheets.indexOf('設定'))];
    assert.ok(set.rows.some((r) => r[0] === '通關碼' && r[1] === ''), '備份檔裡這一格是空的');
    got.forEach((x, i) => { assert.ok(x.ok, i + JSON.stringify(x).slice(0, 200)); const s = JSON.stringify(x).toLowerCase(); assert.ok(!s.includes(CODE.toLowerCase()) && !s.includes('ab-12cd') && !s.includes('wrong-one'), '第 ' + i + ' 個有通關碼'); });
  });

  await test('舊的「設定」沒有這五列：照常運作，自動補上空白的一次，不動原本的內容', async () => {
    const sh = E.master.getSheetByName('設定');
    await REAL.setGate(OFF);
    sh.data = sh.data.filter((r) => !KEYS.includes(r[0]));
    const was = plain(sh.data);
    E.cache.clear();
    assert.deepStrictEqual((await REAL.api(owner, 'adminList')).gate, { on: false, product: '', since: '', bad: [], weak: false });
    gas.watch_(); gas.watch_(); E.cache.clear(); gas.watch_();
    assert.deepStrictEqual(plain(sh.data).slice(0, was.length), was);
    assert.deepStrictEqual(sh.data.slice(was.length).map((r) => [r[0], r[1]]), KEYS.map((k) => [k, '']));
  });

  await test('填一半會寄信給系統管理者：寫缺哪一格、卡住幾筆，沒有客人資料也沒有加入密碼；填好就不再寄', async () => {
    const SYS = 'sys.admin@gmail.com';
    E.master.getSheetByName('管理員').appendRow([SYS, '小系', '是', '系統管理者']);
    await clean(REAL, {}, ['C', SINCE, '', URL1, PW]);
    const res = await REAL.api(owner, 'adminList');
    const stuck = gate.need(res.rows.map((r) => Object.fromEntries(res.fields.map((x, i) => [x, r[i]]))).filter((o) => o.payStatus !== '已取消'), res.gate).size;
    assert.ok(stuck >= 3);
    const k = E.mails.length;
    gas.watch_();
    assert.strictEqual(E.mails.length, k, '正在填的時候不會馬上寄');
    gas.watch_();
    const m = E.mails.slice(k);
    assert.strictEqual(m.length, 1);
    const s = JSON.stringify(m[0]);
    assert.ok(/「通關碼」還沒填/.test(s) && s.includes('\\n' + stuck + ' 筆訂單現在不能輸入通關碼'), s);
    assert.ok(!s.includes(PW) && !s.includes(URL1) && !/@gmail\.com/.test(s.replace(SYS, '')) && !/09\d{8}/.test(s));
    await REAL.setGate(['C', SINCE, CODE, URL1, PW]);
    gas.watch_(); gas.watch_(); gas.watch_();
    assert.strictEqual(E.mails.length, k + 1);
    await REAL.setGate(['Z', SINCE, CODE, URL1, PW]); // 代碼填錯：也要寄信，說沒有擋到人
    E.env.CacheService.getScriptCache().remove('settings');
    gas.watch_(); gas.watch_();
    assert.strictEqual(E.mails.length, k + 2);
    assert.match(JSON.stringify(E.mails[k + 1]), /找不到.*現在沒有開啟/);
  });

  await test('設定一改，客人馬上看到新的，不會拿到舊的暫存', async () => {
    const w = await clean(REAL, {}, OFF);
    assert.strictEqual(E.call(w.a, 'myOrders').orders[0].codeNeed, false);
    KEYS.forEach((key, i) => { const sh = E.master.getSheetByName('設定'); const at = sh.data.findIndex((r) => r[0] === key); sh.data[at][1] = ['C', SINCE, CODE, URL1, PW][i]; });
    E.env.CacheService.getScriptCache().remove('settings');
    const r = E.call(w.a, 'myOrders');
    assert.ok(r.orders.filter((o) => /^C-/.test(o.orderId)).every((o) => o.codeNeed));
    assert.strictEqual(r.community.pw, PW);
  });

  await test('還原備份：現在已經輸入過的不會被退回去', () => {
    const row = new Array(FIELDS.length).fill('');
    const cur = row.slice(); cur[F.joinOk] = '本人輸入｜x';
    const old = row.slice();
    gas.bkKeepConfirm_(old, cur);
    assert.strictEqual(old[F.joinOk], '本人輸入｜x');
  });

  await test('網頁：通關碼不會寫死在程式裡，說明只說「在社群歡迎訊息，或最上面的公告」', () => {
    const js = fs.readFileSync(path.join(__dirname, '../docs/assets/consumer.js'), 'utf8');
    assert.ok(js.includes('通關碼在社群歡迎訊息，或最上面的公告'));
    ['docs/assets/consumer.js', 'docs/assets/admin.js', 'docs/assets/common.js', 'apps-script/Code.gs', 'docs/assets/mock.js'].forEach((f) => {
      const urls = fs.readFileSync(path.join(__dirname, '..', f), 'utf8').match(/https:\/\/line\.me\/ti\/[A-Za-z0-9/_-]+/g) || [];
      assert.deepStrictEqual(urls.filter((u) => u !== 'https://line.me/ti/g2/DEMO'), [], f + ' 不可以有真的社群網址');
    });
  });

  results.forEach(([m, name, e]) => { console.log(m, name); if (e) console.log('  ', String(e.stack || e).split('\n').slice(0, 12).join('\n   ')); });
  const bad = results.filter((r) => r[0] === '✘').length;
  console.log('\n社群通關碼：' + (results.length - bad) + ' / ' + results.length + ' 通過');
  process.exit(bad ? 1 : 0);
})();
