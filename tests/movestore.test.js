// 「這幾天能去取貨嗎？」選「可以取貨，但要改門市」：換好門市就算回答可以（Code.gs 的 apiSetStore_、mock.js 的 setStore、consumer.js 的 storeForm）
// 跑法：node tests/movestore.test.js。真的後端和預覽用的假後端各跑一次，結果要一樣。資料都是假的。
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

const { consumerPage, goodOrder, open } = require('./fake-dom.js');

// ---------- 真的後端 ----------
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
const REAL = {
  name: '正式後端', admin: owner, P: 'C',
  api: async (who, a, p) => { E.cache.map && E.cache.map.delete && E.cache.map.delete('settings'); return plain(E.call(who, a, p || {})); },
  get: async (id) => plain(objOf(gas.readOrders_().rows.find((x) => x[F.orderId] === id))),
  put: async (list) => { const t = gas.readOrders_(); const w = {}; Object.keys(list).forEach((id) => { const i = t.byId[id]; Object.keys(list[id]).forEach((k) => { t.rows[i][F[k]] = list[id][k]; }); w[i] = 1; }); gas.writeOrders_(t, w); gas.bumpDataVersion_(); },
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
  log: async () => MOCK.db().log,
};
const both = (name, fn) => [REAL, MOCK].reduce((p, B) => p.then(() => test(B.name + '：' + name, () => fn(B))), Promise.resolve());

const day = (n) => gas.addDays_(gas.today_(), n);
const OLD = ['022130', '六張黎店'];
const NEW = { storeCode: '022131', storeName: '樹林新柑園店' };
let n = 0;
/** 四筆同一天寄的：甲三筆（第三筆已經交給好賣+）、乙一筆。每次換一批新的人 */
async function setup(B, more) {
  n++;
  const a = 'mv.a' + n + '@example.com', b = 'mv.b' + n + '@example.com';
  const ids = (B.ids = B.ids || (B === REAL ? gas.readOrders_().rows.filter((r) => r[F.product] === 'C') : MOCK.db().rows.filter((r) => r[F.product] === 'C')).slice(0, 4).map((r) => r[F.orderId]));
  assert.strictEqual(ids.length, 4);
  const base = (k) => ({ email: k < 3 ? a : b, phone: '09000' + String(n).padStart(3, '0') + (k < 3 ? '01' : '02'), payLast5: '00000', payStatus: '下單成功', shipStatus: k === 2 ? '已匯入好賣+' : '未匯入', batch: '', seq: '', join: '', deliver: '', shipAsk: '',
    storeCode: OLD[0], storeName: OLD[1], storeCheck: '✓人工｜' + OLD.join('｜') });
  await B.put(Object.fromEntries(ids.map((id, k) => [id, Object.assign(base(k), (more || {})[k])])));
  const plan = (await B.api(B.admin, 'setShipPlan', { product: 'C', ship: day(5 + n), rest: true })).plans.C;
  return { ids, a, b, plan, ask: { ship: plan.ship, arrive: plan.arrive } };
}
const say = (ids, ask, more) => Object.assign({ orderId: ids[0], ids }, NEW, ask, more);

(async () => {
  await MOCK.api(MOCK.admin, 'adminList'); // 預覽的假資料要先打開一次才會有
  await both('兩筆一起改門市，同時算回答可以；交給好賣+的、別人的都不動', async (B) => {
    const { ids, a, b, ask } = await setup(B);
    const was = await B.get(ids[0]);
    const res = await B.api(a, 'setStore', say(ids, ask)); // 就算把別人的編號也送來
    assert.ok(res.ok, JSON.stringify(res));
    assert.deepStrictEqual([res.count, res.orders.map((o) => o.orderId).sort()], [2, ids.slice(0, 2).sort()]);
    res.orders.forEach((o) => assert.deepStrictEqual([o.storeCode, o.storeName, o.ship.ans, o.ship.date, !!o.storeBad], ['022131', '樹林新柑園店', 'yes', ask.ship, false]));
    const now = await B.get(ids[0]);
    assert.strictEqual(Number(now.version), Number(was.version) + 1, '門市改了，版本要跳：團主同時在改同一筆會被提醒');
    assert.match(now.shipAsk, new RegExp('^' + ask.ship + '｜' + ask.arrive + '｜可以｜'));
    for (const k of [2, 3]) { const r = await B.get(ids[k]); assert.deepStrictEqual([r.storeCode, r.shipAsk], [OLD[0], '']); }
    const log = (await B.log()).filter((e) => e[3] === ids[1]).slice(-2).map((e) => [e[2], e[6]]);
    assert.deepStrictEqual(log, [['消費者確認取貨時間', '可以（' + ask.ship + ' 寄・' + ask.arrive + ' 到店）'], ['消費者填門市', '022131 樹林新柑園店']]);
    assert.strictEqual((await B.api(b, 'myOrders')).orders[0].ship.ans, '');
  });

  await both('只改畫面上列的：他自己同一天、之前回答過的另一筆，門市不會被一起改掉', async (B) => {
    const { ids, a, ask } = await setup(B);
    const res = await B.api(a, 'setStore', say([ids[1]], ask));
    assert.strictEqual(res.count, 1);
    const r = await B.get(ids[0]);
    assert.deepStrictEqual([r.storeCode, r.shipAsk], [OLD[0], '']);
  });

  await both('選回原本那間，也算回答可以；按兩次結果一樣', async (B) => {
    const { ids, a, ask } = await setup(B);
    for (let i = 0; i < 2; i++) {
      const res = await B.api(a, 'setStore', say([ids[0]], ask, { storeCode: OLD[0], storeName: OLD[1] }));
      assert.deepStrictEqual([res.ok, res.count, res.orders[0].ship.ans, res.orders[0].storeCode], [true, 1, 'yes', OLD[0]]);
    }
  });

  await both('本來說不方便，改成可以但要換門市', async (B) => {
    const { ids, a, ask } = await setup(B);
    assert.strictEqual((await B.api(a, 'shipAnswer', Object.assign({ ok: false, after: day(40) }, ask))).orders[0].ship.ans, 'no');
    const o = (await B.api(a, 'setStore', say([ids[0]], ask))).orders[0];
    assert.deepStrictEqual([o.ship.ans, o.ship.after, o.storeCode], ['yes', '', '022131']);
  });

  await both('擋下的：日期改過、已交給好賣+、店號店名不合、別人的、只給一半日期。門市和回答都不能改到', async (B) => {
    const { ids, a, b, ask } = await setup(B);
    const bad = async (who, req, want) => assert.strictEqual((await B.api(who, 'setStore', req)).error, want, JSON.stringify(req));
    await bad(a, say([ids[0]], { ship: day(2), arrive: day(4) }), 'STATE');
    await bad(a, say([ids[0]], { ship: ask.ship }), 'STATE');
    await bad(a, say([ids[2]], ask), 'STATE');
    await bad(a, say([ids[0]], ask, { storeName: '六張黎店' }), 'STORE');
    await bad(b, say([ids[0]], ask), 'FORBIDDEN');
    for (const id of ids) { const r = await B.get(id); assert.deepStrictEqual([r.storeCode, r.shipAsk], [OLD[0], '']); }
  });

  await both('用電話＋末五碼查的人也可以', async (B) => {
    const { ids, ask } = await setup(B);
    const who = { phone: (await B.get(ids[0])).phone, last5: '00000' };
    const res = await B.api('', 'setStore', Object.assign(say(ids.slice(0, 2), ask), who));
    assert.deepStrictEqual([res.ok, res.count], [true, 2], JSON.stringify(res));
  });

  await both('原本填門市的方法不變：不會順便回答時間', async (B) => {
    const { ids, a } = await setup(B);
    const o = (await B.api(a, 'setStore', Object.assign({ orderId: ids[0] }, NEW))).orders[0];
    assert.deepStrictEqual([o.storeCode, o.ship.ans], ['022131', '']);
  });

  // ---------- 客人頁 ----------
  const S = open({ now: Date.now() }).GB.ship, T = S.today();
  const plan = (k, more) => { const d = S.add(T, k), x = S.arrive(d); return Object.assign({ date: d, arrive: x, pickBy: S.pickBy(x), askBy: '', open: true, ans: '' }, more); };
  const good = (more) => goodOrder(Object.assign({ updatedAt: T + ' 09:00:00', ship: plan(5) }, more));
  const gate = (p) => p.root.querySelector('.gate').textContent;

  await test('客人頁：三個選項都在；按了去填門市，寫現在寄到哪、簡訊會傳給誰；可以回上一步', async () => {
    const p = await consumerPage([good(), good({ orderId: 'A-0002', productName: '另一團' })]);
    await p.press('開始做');
    assert.ok(/可以取貨.*可以取貨，但要改門市例如請親友代領.*這次不方便/.test(gate(p)), gate(p));
    await p.press('可以取貨，但要改門市');
    assert.ok(/測試吊飾.*另一團.*現在寄到 全家測試店.*簡訊會傳到你的手機/.test(gate(p)), gate(p));
    assert.ok(/2 筆都寄到這間/.test(gate(p)) && /想寄到不同門市/.test(gate(p)));
    p.root.querySelectorAll('.st-two input').forEach((x) => assert.strictEqual(x.value, '', '不能先填好舊的門市'));
    await p.press('回上一步');
    assert.ok(/這次不方便/.test(gate(p)));
  });

  await test('客人頁：有一筆交給好賣+了，就沒有「要改門市」；「這次不方便」裡也不提', async () => {
    const p = await consumerPage([good(), good({ orderId: 'A-0002', storeLocked: true })]);
    await p.press('開始做');
    assert.ok(!/要改門市/.test(gate(p)), gate(p));
    await p.press('這次不方便');
    assert.ok(!/要改門市/.test(gate(p)), gate(p));
  });

  results.forEach(([m, name, e]) => { console.log(m + ' ' + name); if (e) console.log(e.stack || e); });
  const bad = results.filter((r) => r[2]).length;
  console.log(bad ? '✘ ' + bad + ' 個沒過' : 'movestore.test.js：可以取貨，但要改門市 全部通過');
  process.exit(bad ? 1 : 0);
})();
