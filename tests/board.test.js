// 各團進度：不用登入的進度頁、團主改進度、請補匯款截圖（Code.gs 的 boards_、apiSetBoard_、payAsk_ 和 progress.js、mock.js）：node tests/board.test.js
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
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(sortKeys(a)), JSON.stringify(sortKeys(b)), msg);
const sortKeys = (x) => (Array.isArray(x) ? x.map(sortKeys) : x && typeof x === 'object' ? Object.keys(x).sort().reduce((o, k) => Object.assign(o, { [k]: sortKeys(x[k]) }), {}) : x);

// ---------- 真的後端 ----------
const E = createEnv();
const { gas, call, owner } = E;
gas.setup();
E.setSetting('GOOGLE_CLIENT_ID', E.CLIENT_ID);
gas.createDemoData();
call(owner, 'sync');
const HELPER = 'helper.one@gmail.com';
E.master.getSheetByName('管理員').appendRow([HELPER, '小幫', '是', '出貨幫手']);
E.cache.clear();
const F = gas.F;
const all = () => gas.readOrders_().rows.filter((r) => r[F.orderId]);
const T = gas.today_();
const day = (n) => gas.addDays_(T, n);
const open = () => JSON.parse(gas.doPost({ postData: { contents: '{"action":"board"}' } }).getContent()); // 沒登入的人打開進度頁
const group = (code) => open().groups.find((g) => g.code === code);
/** 直接改幾筆訂單（像團主做完那些步驟一樣） */
function put(ids, o) {
  const t = gas.readOrders_();
  const w = {};
  ids.forEach((id) => { const i = t.byId[id]; Object.keys(o).forEach((k) => { t.rows[i][F[k]] = o[k]; }); w[i] = 1; });
  gas.writeOrders_(t, w);
}
const setBoard = (o, who) => call(who === undefined ? owner : who, 'setBoard', Object.assign({ product: 'A', on: true, stage: 'make', eta: null, note: '', paid: false }, o));
/** 數一數訂單表被整張讀了幾次 */
function reads(fn) {
  const sh = E.master.getSheetByName(gas.SHEETS.ORDERS);
  const real = sh.getRange;
  let n = 0;
  sh.getRange = function (r, c, rows, cols) { if (r === 2 && rows > 1 && cols === gas.ORDER_FIELDS.length) n++; return real.apply(this, arguments); };
  try { fn(); } finally { delete sh.getRange; }
  return n;
}
/** 過了 ms 毫秒之後 */
function later(ms, fn) {
  const real = Date.now;
  Date.now = () => real() + ms;
  try { return fn(); } finally { Date.now = real; }
}

// ---------- 網頁（progress.js）和預覽用的假後端（mock.js） ----------
const mem = {};
const store = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
const win = { localStorage: store, sessionStorage: store, location: { search: '', hash: '', href: 'http://127.0.0.1/', pathname: '/' }, navigator: { userAgent: '' }, addEventListener() {}, APP_CONFIG: { API_URL: '' } };
win.window = win.top = win.self = win;
win.document = { addEventListener() {}, querySelector: () => null, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), body: {}, documentElement: { style: {} } };
Object.assign(win, { URLSearchParams, URL, console, setTimeout: (f) => setTimeout(f, 0), clearTimeout, Date, JSON, Math });
vm.createContext(win);
['common.js', 'progress.js', 'mock.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(__dirname, '../docs/assets', f), 'utf8'), win));
const B = win.GB.board;
const mock = (email, action, payload) => win.MockAPI.handle(Object.assign({ action }, email ? { token: 'mock:' + email } : {}, payload || {}));

const PUBLIC = ['at', 'code', 'cod', 'eta', 'left', 'name', 'note', 'plan', 'stage', 'trips'].sort();

(async () => {
  await test('上線當天：團主還沒寫任何進度，進度頁是空的，查訂單照常', () => {
    E.props.delete('BOARD');
    same(open(), { ok: true, groups: [] });
    const r = all().find((x) => /@gmail\.com$/.test(x[F.email]));
    const res = call(r[F.email], 'myOrders');
    assert.ok(res.ok);
    same(res.board, []);
    assert.ok(res.orders.every((o) => o.payAsk === ''), '沒有人會突然被要求補截圖');
    same(call(owner, 'adminList').board, {});
  });

  await test('不用登入：只拿得到放上去的團，只有該給的欄位；沒有姓名、電話、Email、筆數、批號、訂單編號', () => {
    assert.ok(setBoard({ product: 'A', note: ' 工廠說  會趕在\n過年前做好 ', eta: { ym: T.slice(0, 7), part: '月底' } }).ok);
    assert.ok(setBoard({ product: 'B', on: false }).ok);
    const ids = all().filter((r) => r[F.product] === 'A').slice(0, 3).map((r) => r[F.orderId]);
    put(ids, { payStatus: '下單成功', shipStatus: '已出貨', batch: 'A7', deliver: '', shipAsk: [day(-1), day(1), '可以', T].join('｜') });
    E.cache.clear();
    const res = open();
    same(Object.keys(res).sort(), ['groups', 'ok']);
    same(res.groups.map((g) => g.code), ['A']);
    const g = res.groups[0];
    same(Object.keys(g).sort(), PUBLIC);
    same(g.trips, [{ ship: day(-1), arrive: day(1), sent: true }]);
    same(Object.keys(g.eta).sort(), ['part', 'ym']);
    assert.strictEqual(g.note, '工廠說 會趕在 過年前做好');
    assert.strictEqual(g.at, T, '只寫到哪一天，不寫幾點');
    const s = JSON.stringify(res);
    assert.ok(!/09\d{8}/.test(s) && !/@/.test(s) && !/A7|[A-Z]-\d{4}/.test(s), s);
    all().forEach((r) => [F.name, F.payLast5, F.social].forEach((k) => { const v = String(r[k] || ''); if (v.length > 1) assert.ok(!s.includes(v), '混進了客人的資料'); }));
  });

  await test('後端、網頁算的進度完全一樣（600 種訂單組合，含格式壞掉的日期）', () => {
    let seed = 7;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
    const pick = (a) => a[rnd(a.length)];
    const pay = ['下單成功', '下單成功', '下單成功', '待對帳', '未匯款', '金額有誤', '已取消', '已退款'];
    const shp = ['未匯入', '已匯入好賣+', '已出貨', '已出貨', '缺貨'];
    const mark = (s, a, ans, more) => [day(s), day(a), ans, 'x', more || ''].join('｜');
    const marks = ['', mark(-9, -7, '可以'), mark(-9, -7, '可以'), mark(-1, 1, '可以'), mark(3, 5, '可以'), mark(3, 5, '不行'), mark(3, 5, ''), mark(3, 5, '可以', '延後'), mark(3, 6, '可以') + '｜' + day(2) + '｜' + day(4),
      '王小明 0900000000｜x｜可以', '2026-13-40｜2026-02-30｜可以', day(3) + '｜｜可以', '2026-02-30｜2026-03-02｜可以'];
    const plans = [undefined, { ship: day(3), arrive: day(5), askBy: day(1), batchOn: day(1), at: 'x', by: 'x@example.com' }, { ship: T, arrive: day(2) }, { ship: day(-1), arrive: day(1), askBy: day(-3) }];
    const sets = [{ on: true, stage: 'order', eta: null, note: '', at: T + ' 09:00:00' }, { on: true, stage: 'make', eta: { ym: '2027-01', part: '月底' }, note: '哈囉', at: '' }, { on: true, stage: 'ready' }, { on: true, stage: 'constructor2' }, { on: true, stage: 'ready', paid: true, paidAt: T, at: T }];
    let trips = 0;
    for (let i = 0; i < 600; i++) {
      const os = Array.from({ length: rnd(7) }, () => ({ payStatus: pick(pay), shipStatus: pick(shp), batch: pick(['', 'A1', 'A2']), deliver: pick(['', '', '', '面交']), shipAsk: pick(marks) }));
      const rows = os.map((o) => { const r = gas.ORDER_FIELDS.map(() => ''); Object.keys(o).forEach((k) => { r[F[k]] = o[k]; }); return r; });
      const p = { code: 'A', name: '團', cod: i % 2 === 0 };
      const plan = pick(plans), set = pick(sets);
      const a = gas.boardOf_(p, rows, plan, set, T);
      same(a, B.make(p, os, plan, set, T), JSON.stringify({ os, plan, set }));
      same(Object.keys(a).sort(), PUBLIC); // 對帳完畢、什麼時候按的都不公開
      assert.ok(!/王小明|09000|example/.test(JSON.stringify(a)), '格裡亂打的字不會跑到進度頁');
      trips += a.trips.length;
    }
    assert.ok(trips > 200, '真的有比到分批的');
    same(gas.BOARD_STAGE, B.STAGE_TEXT); same(gas.BOARD_PARTS, B.PARTS); assert.strictEqual(gas.BOARD_NOTE_MAX, B.NOTE_MAX);
  });

  await test('同一團分批寄：不同天分開、同一天合在一起；面交、取消、說不方便的不會變成一趟', () => {
    const o = (x) => Object.assign({ payStatus: '下單成功', shipStatus: '已出貨', batch: 'A1', deliver: '', shipAsk: '2026-12-24｜2026-12-28｜可以' }, x);
    const g = B.make({ code: 'A', name: '團' }, [o(), o({ batch: 'A2' }), o({ shipStatus: '未匯入', batch: 'A3', shipAsk: '2026-12-29｜2026-12-31｜可以' }), o({ shipStatus: '未匯入', batch: 'A3', shipAsk: '2026-12-29｜2026-12-31｜不行' }),
      o({ deliver: '面交', shipAsk: '2026-12-01｜2026-12-03｜可以' }), o({ payStatus: '已取消', shipAsk: '2026-12-02｜2026-12-04｜可以' })], null, { on: true, stage: 'ready' }, '2026-12-28');
    same(g.trips, [{ ship: '2026-12-24', arrive: '2026-12-28', sent: true }, { ship: '2026-12-29', arrive: '2026-12-31', sent: false }]);
    assert.strictEqual(g.left, true, '說不方便的還沒寄到');
    same(B.legs(g, '2026-12-28').map((l) => [l.ship || '', l.at, !!l.later]), [['2026-12-24', 4, false], ['2026-12-29', 2, false], ['', 2, true]]);
  });

  await test('日期邊界：寄出當天、到店前一天、到店日、最晚取貨日、隔天；跨年、元旦；14 天後不再列', () => {
    const arrive = gas.arriveOf_('2026-12-30');
    assert.strictEqual(arrive, '2027-01-02', '元旦不配送，順延一天');
    const at = (d, sent) => B.tripLeg({ ship: '2026-12-30', arrive, sent }, d);
    assert.strictEqual(at('2026-12-29', false).at, 2);
    assert.strictEqual(at('2026-12-30', false).late, undefined, '寄出當天還不算晚');
    assert.strictEqual(at('2026-12-31', false).late, true, '隔天還沒寄：不再給舊的日期');
    assert.strictEqual(at('2026-12-30', true).at, 3);
    assert.strictEqual(at('2027-01-01', true).at, 3);
    assert.strictEqual(at('2027-01-02', true).at, 4);
    assert.strictEqual(at('2027-01-02', true).pickBy, '2027-01-08');
    assert.strictEqual(at('2027-01-08', true).at, 4, '最後一天還可以取');
    assert.strictEqual(at('2027-01-09', true).at, 5);
    const g = { trips: [{ ship: '2026-12-30', arrive, sent: true }], left: false };
    assert.strictEqual(B.legs(g, '2027-01-22').length, 1);
    assert.strictEqual(B.legs(g, '2027-01-23').length, 0);
    assert.ok(!B.etaLate({ ym: '2026-12', part: '月底' }, '2026-12-31') && B.etaLate({ ym: '2026-12', part: '月底' }, '2027-01-01'), '跨年');
  });

  await test('只有團主能改；沒登入、客人、出貨幫手都不行，資料沒變', () => {
    const before = E.props.get('BOARD');
    const buyer = all().find((x) => /@gmail\.com$/.test(x[F.email]))[F.email];
    ['', buyer, HELPER].forEach((who) => { const r = setBoard({ note: '亂改' }, who); assert.strictEqual(r.ok, false, who); });
    assert.strictEqual(setBoard({}, buyer).error, 'FORBIDDEN');
    assert.strictEqual(E.props.get('BOARD'), before);
  });

  await test('填錯會擋下，後端和預覽講的話一樣；測試團、不存在的團不能放', async () => {
    await mock(null, 'mockReset');
    const next = (n) => B.monthAdd(T.slice(0, 7), n);
    const cases = [{ stage: '' }, { stage: 'constructor' }, { stage: '收單中' }, { eta: { ym: next(-1), part: '月底' } }, { eta: { ym: next(13), part: '月底' } }, { eta: { ym: '2027-13', part: '月底' } }, { eta: { ym: '2027-00', part: '月底' } }, { eta: { ym: next(1), part: '上旬' } },
      { eta: { ym: '<b>', part: '月底' } }, { eta: 'x' }, { note: '字'.repeat(41) }, { note: '😀'.repeat(41) }, { product: '' }, { product: 'Z' }, { product: 'constructor' }, { product: '__proto__' },
      { eta: { ym: next(0), part: '月初' } }, { eta: { ym: next(12), part: '月中' } }, { note: '😀'.repeat(40) }, { note: '<img src=x onerror=alert(1)>' }, { note: '=1+1' }];
    for (const c of cases) {
      const o = Object.assign({ product: 'A', on: true, stage: 'make', eta: null, note: '', paid: false }, c);
      const a = call(owner, 'setBoard', o);
      const b = await mock('admin@demo.tw', 'setBoard', o);
      const label = JSON.stringify(c);
      assert.strictEqual(a.ok, b.ok, label + ' ' + a.message + '／' + b.message);
      assert.strictEqual(a.message, b.message, label);
      if (a.ok) { const x = Object.assign({}, a.board.A, { at: '' }), y = Object.assign({}, b.board.A, { at: '' }); same(x, y, label); }
    }
    assert.strictEqual(cases.filter((c) => call(owner, 'setBoard', Object.assign({ product: 'A', on: true, stage: 'make' }, c)).ok).length, 5);
    const src = E.master.getSheetByName(gas.SHEETS.SOURCES);
    const v = src.getDataRange().getValues();
    const name = src.getRange(3, v[0].indexOf('產品名稱') + 1);
    const was = name.getValues()[0][0];
    name.setValue('【測試】不要放');
    assert.strictEqual(setBoard({ product: v[2][v[0].indexOf('產品代碼')] }).ok, false);
    name.setValue(was);
  });

  await test('改一團不會動到別團；修改紀錄看得到改了什麼；按兩次結果一樣', () => {
    setBoard({ product: 'A', note: '甲' });
    setBoard({ product: 'B', note: '乙', stage: 'ready' });
    const r = setBoard({ product: 'A', note: '丙', eta: { ym: B.monthAdd(T.slice(0, 7), 1), part: '月中' } });
    assert.strictEqual(r.board.B.note, '乙');
    assert.strictEqual(r.board.A.note, '丙');
    const again = setBoard({ product: 'A', note: '丙', eta: { ym: B.monthAdd(T.slice(0, 7), 1), part: '月中' } });
    same(Object.assign({}, again.board.A, { at: '' }), Object.assign({}, r.board.A, { at: '' }));
    const log = E.master.getSheetByName(gas.SHEETS.LOG).getDataRange().getValues().filter((x) => x[2] === '改各團進度');
    const mine = log[log.length - 2].map((x) => String(x).replace(/^'/, ''));
    assert.strictEqual(mine[4], 'A 進度');
    assert.match(mine[5], /放在進度頁・製作中・甲/);
    assert.match(mine[6], /放在進度頁・製作中・預計 \d+ 月中・丙/);
  });

  await test('兩個人同時改同一團：後存的會被擋下，不會蓋掉剛按的「對帳完畢」；後端和預覽一樣', async () => {
    const o = { product: 'B', on: true, stage: 'ready', eta: null, note: '' };
    await mock(null, 'mockReset');
    call(owner, 'setBoard', o);
    const old = JSON.parse(E.props.get('BOARD')); old.B.at = '2026-12-01 09:00:00'; E.props.set('BOARD', JSON.stringify(old)); // 兩個人都是這時候打開的
    assert.ok(call(owner, 'setBoard', Object.assign({ seen: old.B.at, paid: true }, o)).ok);
    const late = call(owner, 'setBoard', Object.assign({ seen: old.B.at, paid: false }, o, { note: '晚一步' }));
    assert.strictEqual(late.error, 'CONFLICT');
    assert.strictEqual(JSON.parse(E.props.get('BOARD')).B.paid, true, '「對帳完畢」還在');
    const m = await mock('admin@demo.tw', 'setBoard', Object.assign({ seen: '2026-12-01 09:00:00', paid: false }, o));
    assert.strictEqual(m.error, 'CONFLICT'); assert.strictEqual(m.message, late.message);
    delete old.B; E.props.set('BOARD', JSON.stringify(old));
    assert.strictEqual(setBoard({ product: 'B', seen: 'x' }).error, 'CONFLICT');
    assert.ok(setBoard({ product: 'B', seen: '' }).ok, '第一次寫：本來就沒有');
  });

  await test('26 團都寫滿 40 個字，也存得進去（Google 一格最多 9KB）', () => {
    const one = { on: true, stage: 'order', eta: { ym: '2027-01', part: '月底' }, note: '😀'.repeat(40), paid: true, paidAt: '2026-12-28 21:00:00', at: '2026-12-28 21:00:00' };
    const full = {};
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((c) => { full[c] = one; });
    const size = Buffer.byteLength(JSON.stringify(full), 'utf8');
    assert.ok(size < 9000, '現在是 ' + size); // 用位元組算，不是字數
  });

  await test('很多人同時打開：1 分鐘內只讀一次訂單表；過了 1 分鐘只有一個人重算，其他人先看剛剛的', () => {
    setBoard({ product: 'A' });
    E.cache.clear();
    assert.strictEqual(reads(open), 1);
    assert.strictEqual(reads(() => { for (let i = 0; i < 20; i++) open(); }), 0);
    later(61000, () => {
      const real = gas.SHEETS.ORDERS;
      let inside = -1;
      const sh = E.master.getSheetByName(real);
      const range = sh.getRange;
      const n = reads(() => {
        const counted = sh.getRange;
        let once = false;
        sh.getRange = function () { if (!once && arguments[0] === 2 && arguments[2] > 1) { once = true; inside = 0; const g = open(); assert.ok(g.ok && g.groups.length); inside = 1; } return counted.apply(this, arguments); };
        open();
        sh.getRange = counted;
      });
      assert.strictEqual(inside, 1, '重算到一半，別人打開也馬上有畫面');
      assert.strictEqual(n, 1, '只重讀一次');
      assert.strictEqual(typeof range, 'function');
      assert.strictEqual(reads(open), 0);
    });
  });

  await test('團主改進度、選寄出日、取消寄出日：進度頁馬上變；分批寄出最慢 1 分鐘', () => {
    setBoard({ product: 'A', stage: 'ready' });
    assert.strictEqual(group('A').stage, 'ready');
    call(owner, 'setShipPlan', { product: 'A', clear: true });
    assert.strictEqual(group('A').plan, null);
    assert.ok(call(owner, 'setShipPlan', { product: 'A', ship: day(9) }).ok);
    same(Object.keys(group('A').plan).sort(), ['arrive', 'askBy', 'ship']);
    assert.strictEqual(group('A').plan.ship, day(9));
    call(owner, 'setShipPlan', { product: 'A', clear: true });
    assert.strictEqual(group('A').plan, null);
    const id = all().find((r) => r[F.product] === 'A' && r[F.shipStatus] === '未匯入')[F.orderId];
    put([id], { payStatus: '下單成功', shipStatus: '已出貨', batch: 'A8', deliver: '', shipAsk: [T, day(2), '可以', T].join('｜') });
    assert.ok(later(61000, () => group('A')).trips.some((t) => t.ship === T && t.sent));
    setBoard({ product: 'A', on: false });
    assert.strictEqual(group('A'), undefined, '拿下來就看不到');
    setBoard({ product: 'A' });
  });

  await test('停止收單的團（啟用填「否」）進度還在；「產品來源」別列填錯，進度頁也不會壞', () => {
    const src = E.master.getSheetByName(gas.SHEETS.SOURCES);
    const v = src.getDataRange().getValues();
    const col = (n) => v[0].indexOf(n) + 1;
    const on = src.getRange(2, col('啟用')), adj = src.getRange(3, col('匯款加減'));
    const was = [on.getValues()[0][0], adj.getValues()[0][0]];
    on.setValue('否'); adj.setValue('亂填');
    E.cache.clear();
    assert.ok(group(String(v[1][col('產品代碼') - 1])), '停用的那一團還在');
    on.setValue(was[0]); adj.setValue(was[1]);
  });

  await test('試算表壞掉：沒登入的人只看到「暫時看不到」，不會看到訂單編號；查訂單不受影響', () => {
    setBoard({ product: 'A' });
    const sh = E.master.getSheetByName(gas.SHEETS.SOURCES);
    const head = sh.getRange(1, 1), was = head.getValues()[0][0];
    head.setValue('壞掉');
    E.cache.clear();
    const res = open();
    same(res, { ok: false, error: 'BOARD', message: '暫時看不到各團進度，請等一下再試' });
    const r = all().find((x) => /@gmail\.com$/.test(x[F.email]));
    const mine = call(r[F.email], 'myOrders');
    assert.ok(mine.ok && mine.orders.length);
    same(mine.board, []);
    head.setValue(was);
    E.cache.clear();
  });

  await test('剛改完進度、剛選好寄出日：已經先算好了，大家同時打開都不用再讀訂單表', () => {
    E.cache.clear();
    setBoard({ product: 'A', note: '剛改好' });
    assert.strictEqual(reads(() => { for (let i = 0; i < 20; i++) assert.strictEqual(group('A').note, '剛改好'); }), 0);
    assert.ok(call(owner, 'setShipPlan', { product: 'A', ship: day(8) }).ok);
    assert.strictEqual(reads(() => { for (let i = 0; i < 20; i++) assert.strictEqual(group('A').plan.ship, day(8)); }), 0);
    call(owner, 'setShipPlan', { product: 'A', clear: true });
    assert.strictEqual(reads(() => assert.strictEqual(group('A').plan, null)), 0);
  });

  await test('修改紀錄寫不進去：進度也不會變，不會畫面說失敗、大家卻看到新的', () => {
    setBoard({ product: 'A', note: '舊的' });
    const before = E.props.get('BOARD');
    const sh = E.master.getSheetByName(gas.SHEETS.LOG);
    const name = sh.getLastRow;
    sh.getLastRow = () => { throw new Error('試算表忙碌'); };
    let r;
    const quiet = console.error; console.error = () => {};
    try { r = setBoard({ product: 'A', note: '新的' }); } finally { sh.getLastRow = name; console.error = quiet; }
    assert.strictEqual(r.ok, false);
    assert.strictEqual(E.props.get('BOARD'), before);
    assert.strictEqual(group('A').note, '舊的');
  });

  await test('對帳完畢後還查不到匯款的人：不會讓這一團永遠不結束；還沒對完帳、說這次不方便的照樣算', () => {
    const o = (x) => Object.assign({ payStatus: '下單成功', shipStatus: '已出貨', batch: 'A1', deliver: '', shipAsk: '2026-11-24｜2026-11-26｜可以' }, x);
    const wait = o({ payStatus: '待對帳', shipStatus: '未匯入', batch: '', shipAsk: '' });
    const legs = (os, paid) => B.legs(B.make({ code: 'A', name: '團' }, os, null, { on: true, stage: 'ready', paid }, '2026-12-05'), '2026-12-05');
    assert.ok(legs([o(), wait], false).some((l) => l.later), '還在對帳：還有人沒寄');
    assert.ok(legs([o(), wait], true).every((l) => l.at === 5), '對完了：算結束');
    assert.ok(legs([o(), wait, o({ shipStatus: '未匯入', batch: '', shipAsk: '2026-11-24｜2026-11-26｜不行' })], true).some((l) => l.later), '說不方便的還要再寄');
  });

  await test('請補匯款截圖：記得什麼時候按「對帳完畢」；之後只改別的，時間不會變；關掉再打開才算新的', async () => {
    const both = async (o) => { const x = Object.assign({ product: 'B', on: true, stage: 'ready', eta: null, note: '' }, o); return [call(owner, 'setBoard', x), await mock('admin@demo.tw', 'setBoard', x)].map((r) => r.board.B.paidAt); };
    await both({ paid: false });
    const a = await both({ paid: true });
    assert.ok(a.every((t) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(t)), a.join());
    const old = JSON.parse(E.props.get('BOARD')); old.B.paidAt = a[0] = '2026-12-01 09:00:00'; E.props.set('BOARD', JSON.stringify(old)); // 假裝是很久以前按的
    const b = await both({ paid: true, note: '改一句話' });
    assert.strictEqual(b[0], a[0]); assert.strictEqual(b[1], a[1]);
    same(await both({ paid: false }), ['', '']);
    const r = all().find((x) => x[F.product] === 'B' && /@gmail\.com$/.test(x[F.email]));
    put([r[F.orderId]], { payStatus: '待對帳' });
    gas.bumpDataVersion_();
    const c = await both({ paid: true });
    const mine = call(r[F.email], 'myOrders').orders.find((x) => x.orderId === r[F.orderId]);
    assert.strictEqual(mine.payAsk, c[0], '客人那邊拿到的是按的時間');
  });

  await test('請補匯款截圖：團主按「對帳完畢」後，只有還在「待對帳」的人看到，而且馬上看到；取貨付款的團沒有這件事', () => {
    const r = all().find((x) => x[F.product] === 'A' && /@gmail\.com$/.test(x[F.email]) && !String(x[F.batch]));
    const ask = () => { const o = call(r[F.email], 'myOrders').orders.find((x) => x.orderId === r[F.orderId]); return !!o.payAsk; };
    const pay = (s) => { put([r[F.orderId]], { payStatus: s }); gas.bumpDataVersion_(); };
    setBoard({ product: 'A', paid: false });
    pay('待對帳');
    assert.strictEqual(ask(), false, '還沒對完，不要催');
    setBoard({ product: 'A', paid: true });
    assert.strictEqual(ask(), true);
    ['下單成功', '未匯款', '金額有誤', '已取消', '已退款'].forEach((s) => { pay(s); assert.strictEqual(ask(), false, s); });
    pay('待對帳');
    assert.strictEqual(ask(), true);
    setBoard({ product: 'A', paid: true, on: false });
    assert.strictEqual(ask(), true, '沒放進度頁也一樣算');
    setBoard({ product: 'A', paid: 'true' });
    assert.strictEqual(ask(), false, '只認真的勾選');
    // 取貨付款
    const src = E.master.getSheetByName(gas.SHEETS.SOURCES);
    const v = src.getDataRange().getValues();
    const c = v[0].indexOf('收款方式') + 1;
    assert.ok(c > 0, '「產品來源」有收款方式');
    const cell = src.getRange(2, c), was = cell.getValues()[0][0];
    cell.setValue('取貨付款');
    const res = setBoard({ product: String(v[1][v[0].indexOf('產品代碼')]), paid: true });
    assert.strictEqual(res.board[String(v[1][v[0].indexOf('產品代碼')])].paid, false);
    cell.setValue(was);
  });

  await test('預覽：放上去的團、欄位、補截圖的條件和真的後端一樣', async () => {
    await mock(null, 'mockReset');
    const a = await mock('admin@demo.tw', 'adminList');
    const b = await mock(null, 'board');
    const fi = (k) => a.fields.indexOf(k);
    const T2 = win.GB.ship.today();
    b.groups.forEach((g) => {
      same(Object.keys(g).sort(), PUBLIC);
      const rows = a.rows.filter((r) => r[fi('product')] === g.code).map((r) => { const x = gas.ORDER_FIELDS.map(() => ''); a.fields.forEach((k, i) => { x[F[k]] = r[i]; }); return x; });
      same(g, gas.boardOf_({ code: g.code, name: g.name, cod: g.cod }, rows, a.plans[g.code], a.board[g.code], T2), g.name);
    });
    assert.ok(b.groups.length >= 7);
    assert.ok(!/09\d{8}|@/.test(JSON.stringify(b)));
  });

  await test('團主後台：網頁自動更新、iPhone 重新登入之後，回到剛剛那一頁（各團進度也一樣），選好的那一團還在', async () => {
    const { open: openPage, settle, Node, read } = require('./fake-dom.js');
    const admin = async (keep) => {
      const p = openPage({ path: '/order/admin.html', now: Date.now(), token: 'mock:admin@demo.tw', session: keep ? { gb_keep_admin: JSON.stringify(keep) } : {} });
      const wrap = new Node('div'); wrap.className = 'wrap'; p.body.appendChild(wrap);
      for (const m of read('admin.html').matchAll(/<(\w+)[^>]*\bid="([^"]+)"/g)) { const n = new Node(m[1]); n.attrs.id = m[2]; wrap.appendChild(n); }
      ['progress.js', 'mock.js', 'admin.js'].forEach((f) => vm.runInContext(read('assets/' + f), p.win));
      await settle(); await settle();
      return p;
    };
    const p = await admin();
    const press = async (q, t) => { const b = q.body.querySelectorAll('button').filter((x) => x.textContent.includes(t))[0]; assert.ok(b, '找不到按鈕：' + t); b.click(); await settle(); };
    await press(p, '更多'); await press(p, '📅 各團進度'); await press(p, '刺青吊飾');
    const keep = p.GB.page.keep();
    assert.strictEqual([keep.view, keep.product].join(), 'board,A');
    const q = await admin(keep);
    assert.strictEqual([q.GB.page.keep().view, q.GB.page.keep().product].join(), 'board,A');
    assert.ok(q.body.querySelectorAll('.ib-head').some((x) => x.textContent.includes('📅 各團進度')), q.body.textContent.slice(0, 200));
    assert.strictEqual(q.body.querySelectorAll('.bs-acts').length, 2, '上面一排按鈕＋只有那一團的卡片');
    // 記得住的頁，回來都要真的回得去：以後多一頁，忘了列進去會在這裡被抓到（備份、清除測試團要重新打開才有清單，不算）
    const views = read('assets/admin.js').match(/\(\{ home: viewHome[^}]*\}\)\[S\.view\]/)[0].match(/(\w+): view/g).map((x) => x.replace(': view', ''));
    assert.ok(views.length >= 13 && views.includes('board'));
    for (const v of views.filter((x) => x !== 'home')) assert.strictEqual((await admin({ view: v, product: 'A' })).GB.page.keep().view, v, v);
  });

  results.forEach(([m, n, e]) => console.log(m, n, e ? '\n   ' + (e.stack || e).split('\n').slice(0, 6).join('\n   ') : ''));
  const bad = results.filter((r) => r[0] === '✘').length;
  console.log('\n各團進度：' + (results.length - bad) + ' / ' + results.length + ' 通過');
  process.exit(bad ? 1 : 0);
})();
