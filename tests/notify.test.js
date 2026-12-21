// 寄信通知：只寄給系統管理者、該寄才寄、不重複、信裡沒有客人個資：node tests/notify.test.js
'use strict';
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
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const later = (ms) => { shift += ms; };

const results = [];
function test(name, fn) {
  try { fn(); results.push(['✔', name]); } catch (e) { results.push(['✘', name, e]); }
}

const SYS = 'sys.admin@gmail.com';
const SYS2 = 'sys.two@gmail.com';
const OFF = 'sys.off@gmail.com';
const HELPER = 'helper.one@gmail.com';
const everyMail = []; // 全部測試寄出的信，最後一起檢查收件人和個資
let customers = null;
function world() {
  const E = createEnv();
  const { gas, call, owner } = E;
  gas.setup();
  E.setSetting('GOOGLE_CLIENT_ID', E.CLIENT_ID);
  gas.createDemoData();
  call(owner, 'sync');
  const admins = E.master.getSheetByName('管理員');
  [[SYS, '小系', '是', '系統管理者'], [SYS2, '小二', '是', '系統管理者'], [OFF, '離職', '否', '系統管理者'], [HELPER, '小幫', '是', '出貨幫手']].forEach((r) => admins.appendRow(r));
  E.cache.clear();
  const F = gas.F;
  if (!customers) customers = gas.readOrders_().rows.slice(0, 500).flatMap((r) => [r[F.name], r[F.phone], r[F.rawEmail]]).filter((x) => String(x).length > 2 && x !== owner);
  const push = E.mails.push.bind(E.mails);
  E.mails.push = (m) => { everyMail.push(m); return push(m); };
  const W = {
    E, gas, call, owner, F,
    sheet: (n) => E.files[E.props.get('SS_ID')].getSheetByName(n),
    tick: (n = 1) => { for (let i = 0; i < n; i++) { later(10 * MIN); E.cache.clear(); gas.autoSync(); } },
    /** 寄出的主旨（兩位系統管理者各一封，只算一次），看完清空 */
    got: () => { const x = E.mails.splice(0); assert.deepStrictEqual(x.filter((m) => m.to === SYS).map((m) => m.subject), x.filter((m) => m.to === SYS2).map((m) => m.subject)); return x.filter((m) => m.to === SYS).map((m) => m.subject.replace('【一滴成島】', '')); },
    set: (ids, fields, who) => { const t = gas.readOrders_(); const r = call(who || owner, 'update', { changes: ids.map((id) => ({ orderId: id, version: t.rows[t.byId[id]][F.version], fields })) }); assert.ok(r.ok && r.results.every((x) => x.ok), JSON.stringify(r).slice(0, 200)); },
  };
  gas.installAutoSync();
  gas.installAutoBackup();
  return W;
}
const ids = (p, a, n) => Array.from({ length: n }, (_, i) => p + '-' + String(a + i).padStart(4, '0'));

test('平常不吵：第一次寄每週報告，之後每週一封；正常使用不會多寄', () => {
  const W = world();
  assert.deepStrictEqual(W.got(), ['每週報告：一切正常']);
  W.tick(3);
  W.set(ids('A', 2, 5), { payStatus: '已取消' });
  W.tick(2);
  for (let d = 1; d <= 6; d++) { later(23 * HOUR); W.gas.autoBackup(); W.tick(6); }
  assert.deepStrictEqual(W.got(), []);
  later(23 * HOUR); W.gas.autoBackup();
  assert.deepStrictEqual(W.got(), ['每週報告：一切正常']);
});

test('狀況 1｜總表被刪：偶爾打不開一次不寄；連續兩次就寄，名單讀不到也寄得到；3 天後再提醒；救回後再發生會重寄', () => {
  const W = world(); W.tick(); W.got();
  const id = W.E.props.get('SS_ID');
  const file = W.E.files[id];
  delete W.E.files[id]; W.tick(); W.E.files[id] = file; W.tick(3);
  assert.deepStrictEqual(W.got(), []);
  delete W.E.files[id]; W.tick(2);
  assert.deepStrictEqual(W.got(), ['團購管理總表打不開']);
  W.tick(20); W.gas.autoBackup();
  assert.deepStrictEqual(W.got(), [], '同一件事不重複寄');
  later(73 * HOUR); W.tick();
  assert.deepStrictEqual(W.got(), ['團購管理總表打不開']);
  W.gas.rebuildMaster(); W.gas.autoBackup(); W.tick(2); W.got();
  delete W.E.files[W.E.props.get('SS_ID')]; W.tick(2);
  assert.deepStrictEqual(W.got(), ['團購管理總表打不開']);
});

test('狀況 2、3、4、8｜少了訂單、留言：凌晨備份比對完就寄，只寄一次', () => {
  const W = world(); W.got();
  W.sheet('訂單').data.splice(5, 1);
  later(23 * HOUR); W.gas.autoBackup();
  assert.deepStrictEqual(W.got(), ['備份發現資料少了']);
  later(23 * HOUR); W.E.cache.clear(); W.gas.autoBackup();
  assert.deepStrictEqual(W.got(), []);
});

test('狀況 5｜1 小時內取消 10 筆以上就寄，一筆一筆按也算；馬上復原的不算；還原不算', () => {
  const W = world(); W.tick(); W.got();
  W.set(ids('C', 2, 12), { payStatus: '已取消' });
  W.set(ids('C', 2, 12), { payStatus: '待對帳' });
  W.tick();
  assert.deepStrictEqual(W.got(), [], '已經復原');
  later(2 * HOUR);
  W.set(ids('C', 20, 6), { payStatus: '已取消' }); W.tick();
  assert.deepStrictEqual(W.got(), []);
  ids('C', 30, 5).forEach((x) => W.set([x], { payStatus: '已退款' })); W.tick();
  assert.deepStrictEqual(W.got(), ['有人一次改了 11 筆訂單，請確認']);
  W.tick(3);
  assert.deepStrictEqual(W.got(), []);
});

test('狀況 6｜工作表被插入欄位：20 分鐘內寄，之後不重複', () => {
  const W = world(); W.tick(); W.got();
  W.sheet('訂單').data.forEach((r) => r.splice(3, 0, '多的'));
  W.tick(2);
  assert.deepStrictEqual(W.got(), ['工作表被改壞了，系統已停止寫入']);
  W.tick(12);
  assert.deepStrictEqual(W.got(), []);
});

test('狀況 7｜表單被刪列馬上寄；表單打不開連續兩次才寄', () => {
  const W = world(); W.tick(); W.got();
  const ref = (c) => W.sheet('產品來源').getDataRange().getValues().find((r) => r[0] === c)[2];
  W.E.files[ref('A')].getSheets()[0].data.splice(50, 3);
  W.tick();
  assert.deepStrictEqual(W.got(), ['1 團的表單有問題，已暫停更新']);
  const V = world(); V.tick(); V.got();
  delete V.E.files[V.sheet('產品來源').getDataRange().getValues().find((r) => r[0] === 'B')[2]];
  V.tick();
  assert.deepStrictEqual(V.got(), []);
  V.tick();
  assert.deepStrictEqual(V.got(), ['1 團的表單有問題，已暫停更新']);
});

test('狀況 9｜備份失敗馬上寄；排程不見超過 36 小時也會寄；修好後不再寄', () => {
  const W = world(); W.tick(); W.got();
  const create = W.E.env.SpreadsheetApp.create;
  W.E.env.SpreadsheetApp.create = () => { throw new Error('儲存空間已滿'); };
  W.gas.autoBackup();
  assert.match(W.E.mails[0].body, /儲存空間已滿/);
  assert.deepStrictEqual(W.got(), ['今天的自動備份沒有成功']);
  W.E.env.SpreadsheetApp.create = create;
  W.gas.autoBackup(); W.tick(); W.got();
  later(37 * HOUR); W.tick(5);
  assert.deepStrictEqual(W.got(), ['自動備份停了']);
  W.gas.autoBackup(); W.tick(3);
  assert.deepStrictEqual(W.got(), []);
});

test('信寄不出去：同步和備份照常，後台看得到；備份失敗時改由 Google 通知；恢復後補寄', () => {
  const W = world(); W.tick(); W.got();
  W.E.mails.down = true;
  W.sheet('訂單').data.splice(5, 1);
  later(23 * HOUR); W.E.cache.clear(); W.gas.autoBackup(); W.tick();
  assert.strictEqual(W.call(SYS, 'backupList').mail.err, 1);
  assert.strictEqual(W.call(SYS, 'testMail').error, 'MAIL');
  const create = W.E.env.SpreadsheetApp.create;
  W.E.env.SpreadsheetApp.create = () => { throw new Error('儲存空間已滿'); };
  assert.throws(() => W.gas.autoBackup(), /已滿/, '信也寄不出去：丟出錯誤，讓 Google 寄通知');
  W.E.mails.down = false;
  W.gas.autoBackup();
  assert.deepStrictEqual(W.got(), ['今天的自動備份沒有成功']);
  W.E.env.SpreadsheetApp.create = create;
});

test('同一個人隔天又按錯一批：要再寄；沒寄成功的下次補寄', () => {
  const W = world(); W.tick(); W.got();
  W.set(ids('C', 2, 12), { payStatus: '已取消' }); W.tick();
  assert.strictEqual(W.got().length, 1);
  later(24 * HOUR);
  W.E.mails.down = true;
  W.set(ids('C', 20, 12), { payStatus: '已取消' }); W.tick();
  W.E.mails.down = false; W.tick();
  assert.deepStrictEqual(W.got(), ['有人一次改了 12 筆訂單，請確認']);
  W.tick(8);
  assert.deepStrictEqual(W.got(), []);
});

test('備份失敗後排程又不見：要寄「停了」；每天失敗、或失敗後手動備份過，不會誤報停了', () => {
  const full = (W, fn) => { const c = W.E.env.SpreadsheetApp.create; W.E.env.SpreadsheetApp.create = () => { throw new Error('滿了'); }; fn(); W.E.env.SpreadsheetApp.create = c; };
  const W = world(); W.tick(); W.got();
  full(W, () => W.gas.autoBackup()); W.got();
  later(37 * HOUR); W.tick(2);
  assert.deepStrictEqual(W.got(), ['自動備份停了']);
  const V = world(); V.tick(); V.got();
  full(V, () => { for (let d = 0; d < 3; d++) { later(23 * HOUR); V.gas.autoBackup(); V.tick(); } });
  assert.deepStrictEqual(V.got(), ['今天的自動備份沒有成功']);
  assert.ok(V.call(V.owner, 'backupNow').ok);
  later(20 * HOUR); V.tick();
  assert.deepStrictEqual(V.got(), []);
});

test('資料少了：信沒寄成功會補寄；沒處理 3 天後再提醒；處理好就停', () => {
  const W = world(); W.tick(); W.got();
  W.sheet('訂單').data.splice(5, 1);
  W.E.mails.down = true;
  later(23 * HOUR); W.E.cache.clear(); W.gas.autoBackup();
  W.E.mails.down = false; W.tick(3);
  assert.deepStrictEqual(W.got(), ['備份發現資料少了']);
  later(73 * HOUR); W.gas.autoBackup(); W.got(); W.tick();
  const again = W.E.props.get('NT_STATE');
  assert.match(again, /"lost"/);
  later(73 * HOUR); W.gas.autoBackup(); W.tick();
  assert.ok(W.got().includes('備份發現資料少了'));
  assert.ok(W.call(W.owner, 'backupAck').ok); W.tick();
  later(73 * HOUR); W.gas.autoBackup(); W.tick();
  assert.ok(!W.got().includes('備份發現資料少了'));
});

test('怪輸入：空白、超長、特殊字、內建屬性名稱都只會回「找不到」或「請先選」，不會當掉', () => {
  const W = world(); W.got();
  const c = (a, p) => W.call(W.owner, a, p);
  const slot = c('backupList').slots[0].slot;
  const big = 'x'.repeat(50000);
  ['', null, {}, [], '__proto__', 'constructor', '<img src=x onerror=1>', big].forEach((s) => {
    ['backupCompare', 'backupRead', 'backupRestore'].forEach((a) => assert.strictEqual(c(a, { slot: s, what: 'orders' }).error, 'NOT_FOUND'));
  });
  [null, [], 'a', {}].forEach((items) => assert.strictEqual(c('backupRestore', { slot, what: 'orders', items }).error, 'BAD_REQUEST'));
  [null, '', {}, '<b>'].forEach((what) => assert.strictEqual(c('backupRestore', { slot, what }).error, 'BAD_REQUEST'));
  assert.strictEqual(c('backupRestore', { slot, what: 'orders', items: [null, {}, { id: '=1+1', v: big }] }).count, 0);
});

test('測試信：只有團主和系統管理者能按、5 分鐘一次；沒有系統管理者會說明；換人馬上生效', () => {
  const W = world(); W.got();
  assert.strictEqual(W.call(HELPER, 'testMail').error, 'FORBIDDEN');
  assert.strictEqual(W.call('', 'testMail').error, 'AUTH');
  const r = W.call(W.owner, 'testMail');
  assert.deepStrictEqual(r.mail, { to: [SYS, SYS2], err: 0 });
  assert.deepStrictEqual(W.got(), ['測試信']);
  assert.strictEqual(W.call(W.owner, 'testMail').error, 'LIMIT');
  W.sheet('管理員').data.forEach((x) => { if (x[3] === '系統管理者') x[2] = '否'; });
  W.E.cache.clear();
  assert.strictEqual(W.call(W.owner, 'testMail').error, 'BAD_REQUEST');
  assert.throws(() => W.gas.testNotify(), /沒有啟用的「系統管理者」/);
  assert.strictEqual(W.E.mails.length, 0);
});

test('全部的信：只寄給啟用的系統管理者，內容沒有客人的姓名、電話、Email', () => {
  assert.ok(everyMail.length > 20);
  assert.deepStrictEqual([...new Set(everyMail.map((m) => m.to))].sort(), [SYS, SYS2].sort());
  everyMail.forEach((m) => {
    const x = m.subject + '\n' + m.body;
    customers.forEach((c) => assert.ok(!x.includes(String(c)), '信裡有客人資料：' + m.subject));
    assert.ok(!/09\d{8}|@/.test(x), m.subject);
  });
});

results.forEach(([m, n, e]) => { console.log(m + ' ' + n); if (e) console.log('    ' + (e.stack || e).split('\n').slice(0, 8).join('\n    ')); });
const bad = results.filter((r) => r[0] === '✘').length;
console.log('\n寄信通知：' + (results.length - bad) + ' / ' + results.length + ' 通過');
process.exit(bad ? 1 : 0);
