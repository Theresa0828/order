// 手動改單、補單、修改紀錄、系統管理者：node tests/orders.test.js
'use strict';
const assert = require('assert');
const { createEnv } = require('./gas-mock');

const results = [];
function test(name, fn) {
  try { fn(); results.push(['✔', name]); } catch (e) { results.push(['✘', name, e]); }
}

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
const orders = () => gas.readOrders_().rows;
const byId = (id) => orders().find((r) => r[F.orderId] === id);
const logSheet = () => E.master.getSheetByName('修改紀錄');
const logOf = (id) => call(owner, 'log', { orderId: id }).entries;
const edit = (id, fields, o = {}) => call(o.who || SYS, 'editOrder', { orderId: id, version: o.version || byId(id)[F.version], fields, reason: o.reason === undefined ? '客人私訊要改' : o.reason });
let seq = 0;
const GOOD = { name: '補單人', phone: '0987654321', qty: 2, amount: 900, expected: 884, payLast5: '01234', payAmount: 884, variant: '一組20條' };
const add = (fields, o = {}) => call(o.who || SYS, 'addOrder', { product: o.product || 'A', fields, reason: o.reason === undefined ? '表單關了，客人私訊補單' : o.reason, reqId: o.reqId || 'test-req-' + (++seq) });
const srcSheet = (code) => {
  const v = E.master.getSheetByName('產品來源').getDataRange().getValues().slice(1).find((r) => r[0] === code);
  return E.files[v[2]].getSheets()[0];
};
const colOf = (code, header) => srcSheet(code).getDataRange().getValues()[0].indexOf(header) + 1;
const sync = (p) => Object.fromEntries(call(owner, 'sync', p || {}).report.map((r) => [r.product, r]));

test('系統管理者：改單、補單的權限和團主一樣，身分分得出來；出貨幫手和消費者不能改單、補單', () => {
  const res = call(SYS, 'adminList');
  assert.ok(res.ok);
  const me = res.staff.find((x) => x.email === SYS);
  assert.deepStrictEqual([me.role, me.name], ['系統管理者', '小系']);
  assert.strictEqual(res.staff.find((x) => x.email === owner).role, '團主');
  assert.strictEqual(call(SYS, 'shipList').isAdmin, true);
  ['sync', 'update', 'log', 'messages', 'editOrder', 'addOrder'].forEach((a) => {
    assert.notStrictEqual(call(SYS, a, {}).error, 'FORBIDDEN', a);
    assert.strictEqual(call(HELPER, a, {}).error, 'FORBIDDEN', '出貨幫手 ' + a);
    assert.strictEqual(call('nobody@gmail.com', a, {}).error, 'FORBIDDEN', '消費者 ' + a);
    assert.strictEqual(call('', a, {}).error, 'AUTH', '沒登入 ' + a);
  });
});

test('改單：每個欄位的舊值、新值、誰、身分、原因都記下來；沒改的欄位不記', () => {
  const o = byId('A-0005');
  const res = edit('A-0005', { name: '王改名', qty: 3, amount: 1350, expected: 1334, phone: String(o[F.phone]) });
  assert.ok(res.ok, JSON.stringify(res));
  const n = byId('A-0005');
  assert.deepStrictEqual([n[F.name], n[F.qty], n[F.amount], n[F.expected], n[F.phone]], ['王改名', 3, 1350, 1334, o[F.phone]]);
  assert.strictEqual(n[F.version], o[F.version] + 1);
  assert.strictEqual(n[F.updatedBy], SYS);
  const L = logOf('A-0005').filter((e) => e[2] === '手動改單');
  const name = L.find((e) => e[4] === '姓名');
  assert.deepStrictEqual(name.slice(1), [SYS, '手動改單', 'A-0005', '姓名', o[F.name], '王改名', '客人私訊要改', '系統管理者']);
  assert.ok(!L.some((e) => e[4] === '電話'), '電話沒變，不用記');
  assert.ok(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(name[0]));
});

test('改單：沒寫原因、格式不對、不能改的欄位、版本過期，都整筆不寫也不留紀錄', () => {
  const before = JSON.stringify(byId('A-0006'));
  const rows = logSheet().getLastRow();
  const bad = (f, o) => assert.strictEqual(edit('A-0006', f, o).error, 'BAD_REQUEST', JSON.stringify(f));
  bad({ name: '有改' }, { reason: '' });
  bad({ name: '有改' }, { reason: ' 　 ' });
  bad({ name: '有改', qty: 0 });
  bad({ qty: '兩組' });
  bad({ phone: '02-12345678' });
  bad({ payLast5: '123' });
  bad({ amount: -5 });
  bad({ amount: '' });
  bad({ name: '' });
  bad({ orderId: 'A-0007' });
  bad({ rawEmail: 'x@gmail.com' });
  bad({ payStatus: '下單成功' });
  bad({ constructor: 'x' });
  bad({});
  bad({ name: byId('A-0006')[F.name] });
  assert.strictEqual(edit('A-0006', { name: '有改' }, { version: 99 }).error, 'CONFLICT');
  assert.strictEqual(edit('A-0006x', { name: '有改' }, { version: 1 }).error, undefined || 'NOT_FOUND');
  assert.strictEqual(JSON.stringify(byId('A-0006')), before);
  assert.strictEqual(logSheet().getLastRow(), rows);
});

test('更新訂單不會把人工改的內容洗掉', () => {
  const rep = sync();
  assert.strictEqual(rep.A.changed, 0);
  assert.strictEqual(rep.A.verified, true);
  const n = byId('A-0005');
  assert.deepStrictEqual([n[F.name], n[F.qty], n[F.amount], n[F.expected]], ['王改名', 3, 1350, 1334]);
  assert.strictEqual(n[F.changed], '');
});

test('改完之後消費者又改表單：保留人工改的、提醒團主、記下表單新的值；沒改過的欄位照常更新', () => {
  const sh = srcSheet('A');
  sh.getRange(6, colOf('A', '名字')).setValue('表單新名字');
  sh.getRange(6, colOf('A', '電話')).setValue("'0900111222");
  const rep = sync();
  assert.strictEqual(rep.A.changed, 1);
  const n = byId('A-0005');
  assert.strictEqual(n[F.name], '王改名', '人工改的保留');
  assert.strictEqual(n[F.phone], '0900111222', '沒有人工改過的照表單更新');
  assert.strictEqual(n[F.changed], '是');
  assert.strictEqual(JSON.parse(n[F.edited]).name, '表單新名字', '記得表單現在寫什麼');
  assert.ok(logOf('A-0005').some((e) => e[2] === '同步：表單有改，保留人工修改' && e[4] === '姓名' && e[6] === '表單：表單新名字'));
  assert.strictEqual(sync().A.changed, 0, '同一個變動只提醒一次');
});

test('改回和表單一樣：不再算人工修改，之後照常跟著表單', () => {
  const r = edit('A-0005', { name: '表單新名字' });
  assert.ok(r.ok);
  assert.ok(!('name' in JSON.parse(byId('A-0005')[F.edited])));
  srcSheet('A').getRange(6, colOf('A', '名字')).setValue('再改一次');
  sync();
  assert.strictEqual(byId('A-0005')[F.name], '再改一次');
});

test('「人工修改」欄被改壞：那一團停止同步，不會默默蓋掉', () => {
  const t = gas.readOrders_();
  const i = t.byId['B-0003'];
  t.rows[i][F.edited] = '壞掉了';
  gas.writeOrders_(t, { [i]: 1 });
  const rep = sync();
  assert.strictEqual(rep.B.ok, false);
  assert.ok(rep.B.message.includes('B-0003'));
  assert.strictEqual(rep.A.ok, true, '其他團照常');
  t.rows[i][F.edited] = '';
  gas.writeOrders_(t, { [i]: 1 });
  assert.strictEqual(sync().B.ok, true);
});

test('補上匯款末五碼：沒填後五碼的自動進待對帳；金額比對重新算', () => {
  const r = orders().find((x) => x[F.payStatus] === '未匯款' && x[F.product] === 'C');
  const id = r[F.orderId];
  const res = edit(id, { payLast5: '０１２３４', payAmount: Number(r[F.expected]) - 50 });
  assert.ok(res.ok, JSON.stringify(res));
  const n = byId(id);
  assert.deepStrictEqual([n[F.payLast5], n[F.payStatus], n[F.amountCheck]], ['01234', '待對帳', '不符（少 50）']);
  assert.ok(logOf(id).some((e) => e[4] === '對帳狀態' && e[5] === '未匯款' && e[6] === '待對帳'));
});

test('包好之後改款式或數量：改回未包貨並提醒；只改姓名不影響；已寄出的不動包貨紀錄', () => {
  const t = gas.readOrders_();
  ['D-0004', 'D-0005', 'D-0006'].forEach((id) => {
    const r = t.rows[t.byId[id]];
    r[F.payStatus] = '下單成功'; r[F.batch] = 'D1'; r[F.seq] = 1; r[F.packedAt] = '2026-12-19 10:00:00';
    if (id === 'D-0006') r[F.shipStatus] = '已出貨';
    gas.writeOrders_(t, { [t.byId[id]]: 1 });
  });
  const q = (id) => Number(byId(id)[F.qty]) + 1;
  const a = edit('D-0004', { qty: q('D-0004') });
  assert.strictEqual(a.repack, true);
  assert.strictEqual(byId('D-0004')[F.packedAt], '');
  assert.ok(logOf('D-0004').some((e) => e[4] === '包好時間' && e[6] === ''));
  assert.strictEqual(edit('D-0005', { name: '換名字' }).repack, false);
  assert.ok(byId('D-0005')[F.packedAt]);
  assert.strictEqual(edit('D-0006', { qty: q('D-0006') }).repack, false);
  assert.ok(byId('D-0006')[F.packedAt]);
});

test('補單：編號從 9001 開始、標成補單、逐欄留紀錄；同步和筆數核對不受影響', () => {
  const a = add(GOOD);
  assert.ok(a.ok, JSON.stringify(a));
  const r = byId('A-9001');
  assert.ok(r);
  assert.deepStrictEqual([r[F.origin], r[F.sourceRow], r[F.payStatus], r[F.shipStatus], r[F.amountCheck], r[F.payLast5], r[F.version]], ['補單', '', '待對帳', '未匯入', '相符', '01234', 1]);
  const L = logOf('A-9001');
  assert.ok(L.every((e) => e[2] === '手動補單' && e[7] === '表單關了，客人私訊補單' && e[8] === '系統管理者'));
  ['姓名', '電話', '數量', '應付金額', '應匯金額', '匯款末五碼'].forEach((k) => assert.ok(L.some((e) => e[4] === k), k));
  assert.strictEqual(add(GOOD, { who: owner, product: 'B' }).row[F.orderId], 'B-9001');
  assert.strictEqual(add(GOOD).row[F.orderId], 'A-9002');
  const rep = sync();
  assert.deepStrictEqual([rep.A.ok, rep.A.verified, rep.A.added, rep.A.missing], [true, true, 0, 0]);
  assert.strictEqual(byId('A-9001')[F.name], '補單人');
  const look = call('', 'lookup', { phone: '0987654321', last5: '01234' });
  assert.ok(look.ok && look.orders.some((o) => o.orderId === 'A-9001'), '客人用電話＋末五碼查得到');
});

test('補單：網路不穩重按同一次只會有一筆', () => {
  const n = orders().length;
  const a = add(GOOD, { reqId: 'same-request-1' });
  const b = add(GOOD, { reqId: 'same-request-1' });
  assert.strictEqual(b.row[F.orderId], a.row[F.orderId]);
  assert.strictEqual(b.again, true);
  assert.strictEqual(orders().length, n + 1);
});

test('補單：必填沒填、門市只填一半、產品不對、沒原因，都不會寫入', () => {
  const n = orders().length;
  const rows = logSheet().getLastRow();
  const bad = (f, o) => assert.strictEqual(add(Object.assign({}, GOOD, f), o).error, 'BAD_REQUEST', JSON.stringify([f, o]));
  ['name', 'phone', 'qty', 'amount', 'expected'].forEach((k) => bad({ [k]: '' }));
  bad({ storeCode: '022130' });
  bad({ storeName: '六張黎店' });
  bad({ email: 'abc' });
  bad({ payStatus: '已出貨' });
  bad({ batch: 'A1' });
  bad({}, { product: 'ZZ' });
  bad({}, { reason: '' });
  bad({}, { reqId: 'x' });
  assert.strictEqual(orders().length, n);
  assert.strictEqual(logSheet().getLastRow(), rows);
});

test('補單填了門市：可以照一般流程分批；公式文字原樣存', () => {
  const a = add(Object.assign({}, GOOD, { storeCode: '022130', storeName: '六張黎店', payStatus: '下單成功', email: 'Sub.Order@gmail.com', buyerNote: '=1+1' }));
  assert.ok(a.ok, JSON.stringify(a));
  const id = a.row[F.orderId];
  assert.strictEqual(byId(id)[F.buyerNote], '=1+1');
  assert.match(call(SYS, 'makeBatch', { product: 'A', orderIds: [id] }).message, /門市還沒檢查完/);
  call(SYS, 'checkStores');
  // 補單的手機一樣要核對：本人用 Gmail 登入再打一次
  assert.match(call(SYS, 'makeBatch', { product: 'A', orderIds: [id] }).message, /手機還沒核對/);
  assert.ok(call('suborder@gmail.com', 'checkPhone', { orderId: id, phone: GOOD.phone }).same);
  // 備註、同一個人下兩筆的，團主先看過、選好怎麼寄
  assert.match(call(SYS, 'makeBatch', { product: 'A', orderIds: [id] }).message, /要先看的/);
  assert.ok(call(SYS, 'setWish', { act: 'send', orderIds: [id], seen: { [id]: { note: '=1+1', msgs: 0 } } }).ok);
  // 再選寄出日，本人確認可以取貨
  assert.match(call(SYS, 'makeBatch', { product: 'A', orderIds: [id] }).message, /還沒選寄出日/);
  const p = call(SYS, 'setShipPlan', { product: 'A', ship: gas.addDays_(gas.today_(), 5), rest: true }).plans.A;
  assert.ok(call('suborder@gmail.com', 'shipAnswer', { ship: p.ship, arrive: p.arrive, ok: true }).ok);
  const b = call(SYS, 'makeBatch', { product: 'A', orderIds: [id] });
  assert.ok(b.ok && b.rows.length === 1, JSON.stringify(b));
  assert.ok(call('suborder@gmail.com', 'myOrders').orders.some((o) => o.orderId === id), '客人登入 Gmail 查得到');
});

test('表單沒有的題目（例：虎爺沒有門市題），補單填了也不會讓那團停止同步', () => {
  const sh = srcSheet('E');
  const c = colOf('E', '脆帳號/LINE');
  if (c > 0) { // 把這題拿掉，模擬本來就沒有這題的表單
    sh.data.forEach((r) => r.splice(c - 1, 1));
    const t = gas.readOrders_();
    const touched = {};
    t.rows.forEach((r, i) => { if (r[F.product] === 'E') { r[F.social] = ''; touched[i] = 1; } });
    gas.writeOrders_(t, touched);
  }
  assert.strictEqual(sync().E.ok, true);
  assert.ok(add(Object.assign({}, GOOD, { social: '@someone' }), { product: 'E' }).ok);
  assert.ok(edit('E-0002', { social: 'other' }).ok);
  const rep = sync();
  assert.strictEqual(rep.E.ok, true, rep.E.message);
  assert.strictEqual(byId('E-0002')[F.social], 'other');
  assert.strictEqual(byId('E-9001')[F.social], 'someone');
});

test('訂單寫入失敗：紀錄會補一筆「寫入失敗」，不會看起來像改成功', () => {
  const sh = E.master.getSheetByName('訂單');
  const real = sh.getRange;
  const v = byId('A-0010')[F.version];
  sh.getRange = function (r, c, nr, nc) {
    const x = real.call(this, r, c, nr, nc);
    if (nc > 5 && r > 1) x.setValues = () => { throw new Error('Service error'); };
    return x;
  };
  let res;
  try { res = edit('A-0010', { name: '不會成功' }, { version: v }); } finally { sh.getRange = real; }
  assert.strictEqual(res.error, 'SERVER');
  assert.notStrictEqual(byId('A-0010')[F.name], '不會成功');
  assert.strictEqual(logOf('A-0010')[0][2], '寫入失敗');
});

test('查紀錄：只看改單補單、照人、照文字找；一頁一頁往前翻不會漏也不會重複', () => {
  const total = logSheet().getLastRow() - 1;
  const all = [];
  let before = 0;
  do {
    const r = call(owner, 'log', { limit: 7, before });
    all.push(...r.entries);
    before = r.next;
  } while (before);
  assert.strictEqual(all.length, total);
  const manual = call(owner, 'log', { kind: 'manual', limit: 2000 }).entries;
  assert.ok(manual.length && manual.every((e) => /^手動|^寫入失敗/.test(e[2])));
  assert.strictEqual(manual.length, all.filter((e) => /^手動|^寫入失敗/.test(e[2])).length);
  const mine = call(owner, 'log', { who: owner, kind: 'manual' }).entries;
  assert.ok(mine.length && mine.every((e) => e[1] === owner && e[8] === '團主'));
  assert.ok(call(owner, 'log', { q: '王改名' }).entries.length >= 1);
  const byIds = call(owner, 'log', { q: '沒有這個字', ids: ['A-9001'] }).entries;
  assert.ok(byIds.length && byIds.every((e) => e[3] === 'A-9001'));
});

test('舊的修改紀錄（沒有原因、身分兩欄）：自動補標題，舊紀錄不動', () => {
  const sh = logSheet();
  const keep = sh.data.map((r) => r.slice());
  sh.data = sh.data.map((r) => r.slice(0, 7));
  const old = JSON.stringify(sh.data.slice(1));
  assert.strictEqual(call(owner, 'log', { limit: 5 }).entries[0].length, 9);
  assert.ok(edit('A-0011', { name: '新紀錄' }).ok);
  assert.deepStrictEqual(sh.data[0].slice(7, 9), ['原因', '身分']);
  assert.strictEqual(JSON.stringify(sh.data.slice(1, keep.length)), old);
  assert.strictEqual(logOf('A-0011')[0][7], '客人私訊要改');
});

let fail = 0;
results.forEach(([mark, name, err]) => {
  console.log(mark + ' ' + name);
  if (err) { fail++; console.log('   ' + (err.stack || err).split('\n').slice(0, 5).join('\n   ')); }
});
console.log(`\n改單補單：${results.length - fail} / ${results.length} 通過`);
process.exit(fail ? 1 : 0);
