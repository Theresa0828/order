// 備份與還原：模擬 10 種資料遺失的狀況，用真正的 Code.gs 跑一遍：node tests/backup.test.js
'use strict';
const assert = require('assert');
const { createEnv } = require('./gas-mock');

// 可以快轉的時鐘（每日備份、版本先後都看時間）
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
function test(name, fn) {
  try { fn(); results.push(['✔', name]); } catch (e) { results.push(['✘', name, e]); }
}

const SYS = 'sys.admin@gmail.com';
const HELPER = 'helper.one@gmail.com';
const JPG = 'data:image/jpeg;base64,/9j/' + 'A'.repeat(100000);
/** 每個狀況都從乾淨的系統開始：5 團各 500 筆，幾筆已經對帳、填門市、有留言和圖片，並做好第一份每日備份 */
function world() {
  const E = createEnv();
  const { gas, call, owner } = E;
  gas.setup();
  E.setSetting('GOOGLE_CLIENT_ID', E.CLIENT_ID);
  gas.createDemoData();
  call(owner, 'sync');
  const admins = E.master.getSheetByName('管理員');
  admins.appendRow([SYS, '小系', '是', '系統管理者']);
  admins.appendRow([HELPER, '小幫', '是', '出貨幫手']);
  E.cache.clear();
  const F = gas.F;
  const W = {
    E, gas, call, owner, F,
    rows: () => gas.readOrders_().rows,
    get: (id) => gas.readOrders_().rows.find((r) => r[F.orderId] === id),
    sheet: (n) => E.files[E.props.get('SS_ID')].getSheetByName(n),
    api: (a, p) => { E.cache.clear(); const r = call(SYS, a, p || {}); return r; },
    ok: (a, p) => { const r = W.api(a, p); assert.ok(r.ok, a + ' ' + JSON.stringify(r).slice(0, 300)); return r; },
    set: (id, fields) => { const o = W.get(id); const r = W.ok('update', { changes: [{ orderId: id, version: o[F.version], fields }] }); assert.ok(r.results[0].ok, JSON.stringify(r.results)); },
    src: (code) => { const v = W.sheet('產品來源').getDataRange().getValues().slice(1).find((r) => r[0] === code); return E.files[v[2]]; },
    good: () => gas.bkGood_(gas.bkIndex_()),
    slot: (k) => gas.bkIndex_().slots[k],
    health: () => W.ok('adminList').backup,
    delRow: (sheet, id) => { const i = sheet.data.findIndex((r) => r[0] === id); assert.ok(i > 0, id); sheet.data.splice(i, 1); },
  };
  ['A-0002', 'A-0003', 'A-0004'].forEach((id) => W.set(id, { payStatus: '下單成功', storeCode: '022130', storeName: '六張黎店', noteInternal: '重要備註 ' + id }));
  const mine = W.rows().filter((r) => r[F.email] === owner);
  W.mine = mine[0][F.orderId];
  assert.ok(call(owner, 'ask', { orderId: W.mine, text: '請問何時寄出？', image: JPG }).ok);
  assert.ok(W.api('reply', { orderId: W.mine, text: '下週寄' }).ok);
  gas.installAutoBackup();
  later(HOUR);
  return W;
}
const nextDay = (W) => { later(24 * HOUR); W.gas.autoBackup(); };
/** 內容（不含版本、時間）和之前一樣 */
const same = (W, a, b) => {
  const skip = ['version', 'updatedAt', 'updatedBy', 'storeCheck'].map((k) => W.F[k]);
  a.forEach((v, i) => { if (!skip.includes(i)) assert.strictEqual(String(b[i]), String(v), W.gas.ORDER_FIELDS[i][1]); });
};

test('每日備份：總表 6 張、5 團表單、圖片都存到；內容逐格一樣，電話的 0 還在；不影響總表', () => {
  const W = world();
  assert.deepStrictEqual(W.E.triggers.map((t) => t.getHandlerFunction() + ' ' + t.when), ['autoBackup every 1 day at 3']);
  assert.deepStrictEqual(W.good(), ['d01']);
  const bk = W.E.files[W.slot('d01').id];
  assert.deepStrictEqual(bk.getSheets().map((s) => s.getName()).sort(), ['備份資訊', '修改紀錄', '產品來源', '管理員', '表單 A', '表單 B', '表單 C', '表單 D', '表單 E', '設定', '訂單', '訂單問題'].sort());
  assert.deepStrictEqual(bk.getSheetByName('訂單').getDataRange().getValues(), W.sheet('訂單').getDataRange().getValues());
  assert.ok(bk.getSheetByName('訂單').getDataRange().getValues().slice(1).every((r) => typeof r[W.F.phone] === 'string'));
  assert.strictEqual(bk.getSheetByName('表單 A').getLastRow(), 501);
  const img = W.E.files[W.E.props.get('BK_IMG_ID')].getSheetByName('圖片');
  const main = W.E.files[W.E.props.get('IMG_SS_ID')].getSheetByName('圖片');
  assert.deepStrictEqual(img.getDataRange().getValues(), main.getDataRange().getValues());
  const c = W.ok('backupCompare', { slot: 'd01' });
  ['missing', 'reset', 'tampered', 'taken', 'changed'].forEach((k) => assert.strictEqual(c[k].length, 0, k));
  assert.deepStrictEqual([c.msgs, c.logs, c.imgs, c.broken], [0, 0, 0, '']);
});

test('輪流 14 份：第 15 天蓋掉最舊的；手動備份另外 4 份，不會擠掉每日的；圖片只存一次', () => {
  const W = world();
  for (let i = 0; i < 15; i++) nextDay(W);
  assert.strictEqual(W.good().filter((k) => k[0] === 'd').length, 14);
  assert.strictEqual(W.good()[0], 'd02');
  for (let i = 0; i < 6; i++) { later(HOUR); W.ok('backupNow'); }
  assert.deepStrictEqual([W.good().filter((k) => k[0] === 'd').length, W.good().filter((k) => k[0] === 'h').length], [14, 4]);
  assert.strictEqual(W.E.files[W.E.props.get('BK_IMG_ID')].getSheetByName('圖片').getLastRow(), 2);
  assert.strictEqual(W.api('backupNow').error, 'LIMIT');
  assert.ok(W.E.props.get('BK_INDEX').length * 3 < 9000, '目錄要放得進指令碼屬性（9KB）');
  assert.strictEqual(W.health().alert, null, '正常使用不會誤報');
});

test('權限：出貨幫手、消費者、沒登入都不能碰備份', () => {
  const W = world();
  ['backupList', 'backupNow', 'backupAck', 'backupCompare', 'backupRestore', 'backupRead', 'backupSaved'].forEach((a) => {
    assert.strictEqual(W.call(HELPER, a, { slot: 'd01' }).error, 'FORBIDDEN', a);
    assert.strictEqual(W.call('nobody@gmail.com', a, { slot: 'd01' }).error, 'FORBIDDEN', a);
    assert.strictEqual(W.call('', a, { slot: 'd01' }).error, 'AUTH', a);
  });
  ['', 'd99', '__proto__', 'constructor'].forEach((slot) => assert.strictEqual(W.api('backupCompare', { slot }).error, 'NOT_FOUND', slot));
});

test('狀況 1｜整份總表被刪：消費者只看到「維護中」；rebuildMaster 重建後訂單、門市、留言、權限都在', () => {
  const W = world();
  const before = W.rows().map((r) => r.slice());
  delete W.E.files[W.E.props.get('SS_ID')];
  W.E.cache.clear();
  const r = W.call(W.owner, 'myOrders');
  assert.deepStrictEqual([r.error, r.message], ['MASTER', '系統維護中，請稍後再試']);
  W.gas.autoBackup();
  assert.match(W.E.mails.pop().subject, /總表打不開/);
  assert.strictEqual(W.good().length, 1, '總表不見時，不會用空的蓋掉好的備份');
  assert.strictEqual(W.gas.rebuildMaster(), 2500);
  const after = W.rows();
  before.forEach((x, i) => assert.deepStrictEqual(after[i].map(String), x.map(String)));
  assert.strictEqual(W.ok('adminList').messages.length, 2);
  assert.strictEqual(W.call(HELPER, 'shipList').ok, true);
  assert.strictEqual(W.call(HELPER, 'adminList').error, 'HELPER');
  assert.ok(W.ok('sync').report.every((x) => x.verified && x.added === 0), '重建後同步：筆數一致、沒有重複匯入');
  assert.throws(() => W.gas.rebuildMaster(), /不用重建/);
});

test('狀況 2｜「訂單」裡的列被刪掉（補單）：隔天備份會提醒並留住前一份；一鍵補回，和原本一樣', () => {
  const W = world();
  const { row } = W.ok('addOrder', { product: 'A', reason: '客人私訊補單', reqId: 'req-0001', fields: { name: '補單人', phone: '0987654321', qty: 1, amount: 450, expected: 434, payLast5: '01234', payAmount: 434, variant: '一組10條' } });
  nextDay(W);
  const id = row[W.F.orderId];
  const was = W.get(id).slice();
  W.delRow(W.sheet('訂單'), id);
  nextDay(W);
  const h = W.health();
  assert.deepStrictEqual([h.alert.w.o, h.keep], [1, 'd02']);
  for (let i = 0; i < 20; i++) nextDay(W);
  assert.ok(W.good().includes('d02'), '過了 20 天，出事前那份還在');
  const c = W.ok('backupCompare', { slot: 'd02' });
  assert.deepStrictEqual(c.missing.map((x) => x.id), [id]);
  const r = W.ok('backupRestore', { slot: 'd02', what: 'orders', items: c.missing });
  assert.deepStrictEqual([r.count, r.skipped.length], [1, 0]);
  same(W, was, W.get(id));
  assert.ok(W.ok('log', { orderId: id }).entries.some((e) => e[2] === '備份還原' && e[8] === '系統管理者' && /的備份還原/.test(e[7])));
  assert.deepStrictEqual([W.health().alert, W.health().keep], [null, ''], '全部補齊就自動收起提醒');
  nextDay(W);
  assert.strictEqual(W.health().alert, null, '補回之後不再誤報');
});

test('狀況 3｜列被刪掉又被自動同步重新匯入：看起來沒少，但對帳、門市被洗掉；抓得到也補得回', () => {
  const W = world();
  const was = W.get('A-0003').slice();
  W.delRow(W.sheet('訂單'), 'A-0003');
  W.ok('sync');
  assert.strictEqual(W.rows().length, 2500);
  assert.notStrictEqual(W.get('A-0003')[W.F.noteInternal], was[W.F.noteInternal]);
  const c = W.ok('backupCompare', { slot: 'd01' });
  assert.deepStrictEqual([c.missing.length, c.reset.map((x) => x.id)], [0, ['A-0003']]);
  W.ok('backupRestore', { slot: 'd01', what: 'orders', items: c.reset });
  same(W, was, W.get('A-0003'));
  assert.ok(W.ok('sync').report.every((x) => x.verified), '補回後同步正常');
  assert.strictEqual(W.rows().length, 2500);
  nextDay(W);
  assert.strictEqual(W.health().alert, null);
});

test('狀況 4｜有人直接在試算表貼錯蓋掉：沒走後台所以沒有紀錄，也抓得到', () => {
  const W = world();
  const was = W.get('B-0010').slice();
  const sh = W.sheet('訂單');
  const at = sh.data.findIndex((r) => r[0] === 'B-0010') + 1;
  sh.getRange(at, W.F.name + 1, 1, 2).setValues([['貼錯的人', "'0900000000"]]);
  const c = W.ok('backupCompare', { slot: 'd01' });
  assert.deepStrictEqual(c.tampered.map((x) => [x.id, x.d.map((d) => d[0])]), [['B-0010', ['姓名', '電話']]]);
  assert.deepStrictEqual(c.changed.length, 0);
  W.ok('backupRestore', { slot: 'd01', what: 'orders', items: c.tampered });
  same(W, was, W.get('B-0010'));
});

test('狀況 5｜一次按錯一大批：分得出是哪一次改的；別人後來又改過的、已有寄件編號的不會被蓋掉', () => {
  const W = world();
  const ids = W.rows().filter((r) => r[W.F.product] === 'C').slice(0, 40).map((r) => r[W.F.orderId]);
  const was = new Map(ids.map((id) => [id, W.get(id).slice()]));
  W.ok('update', { changes: ids.map((id) => ({ orderId: id, version: W.get(id)[W.F.version], fields: { payStatus: '已取消' } })) });
  later(HOUR);
  W.set('A-0002', { noteInternal: '備份之後正常改的' });
  const c = W.ok('backupCompare', { slot: 'd01' });
  const wrong = c.changed.filter((x) => x.id[0] === 'C');
  assert.strictEqual(new Set(wrong.map((x) => x.at + x.by)).size, 1, '同一次改的時間和人一樣');
  W.set(ids[0], { noteInternal: '比對之後又有人改' });
  W.set(ids[1], { shipNo: '81234567890' });
  const items = wrong.map((x) => (x.id === ids[1] ? Object.assign({}, x, { v: W.get(ids[1])[W.F.version] }) : x));
  const r = W.ok('backupRestore', { slot: 'd01', what: 'orders', items });
  assert.strictEqual(r.count, wrong.length - 2);
  assert.deepStrictEqual(r.skipped.map((x) => x.why).sort(), ['剛剛又有人改過', '已經有寄件編號，不能退回']);
  same(W, was.get(ids[5]), W.get(ids[5]));
  assert.strictEqual(W.get('A-0002')[W.F.noteInternal], '備份之後正常改的', '沒選的不動');
  // 還原錯了也回得去：還原前那份
  const undo = W.good().find((k) => W.slot(k).k === 'before');
  const back = W.ok('backupCompare', { slot: undo });
  assert.strictEqual(back.changed.filter((x) => x.id === ids[5])[0].d[0][2], '已取消');
});

test('狀況 6｜「訂單」被插入欄位、整欄刪掉、整張刪掉：重建後連備份之後的新修改也救回來', () => {
  const W = world();
  W.set('A-0004', { noteInternal: '備份之後才寫的' });
  const n = W.rows().length;
  W.sheet('訂單').data.forEach((r, i) => r.splice(3, 0, i ? '' : '多的欄'));
  assert.strictEqual(W.api('adminList').error, 'SCHEMA');
  let c = W.ok('backupCompare', { slot: 'd01' });
  assert.match(c.broken, /欄位被改動/);
  let r = W.ok('backupRestore', { slot: 'd01', what: 'sheet' });
  assert.deepStrictEqual([r.count, r.saved], [n, n]);
  assert.strictEqual(W.get('A-0004')[W.F.noteInternal], '備份之後才寫的');
  assert.ok(W.sheet(r.kept), '壞的那張留著');
  // 整欄刪掉：那一欄用備份補，其他用最新的
  const phone = W.get('A-0004')[W.F.phone];
  later(HOUR);
  W.sheet('訂單').data.forEach((x) => x.splice(W.F.phone, 1));
  r = W.ok('backupRestore', { slot: 'd01', what: 'sheet' });
  assert.deepStrictEqual([W.get('A-0004')[W.F.phone], W.get('A-0004')[W.F.noteInternal]], [phone, '備份之後才寫的']);
  // 整張刪掉：只能回到備份，並列出備份之後要重做的修改
  later(HOUR);
  const M = W.E.files[W.E.props.get('SS_ID')];
  M.deleteSheet(W.sheet('訂單'));
  M.deleteSheet(W.sheet('修改紀錄'));
  assert.strictEqual(W.api('adminList').error, 'SETUP');
  r = W.ok('backupRestore', { slot: 'd01', what: 'sheet' });
  assert.deepStrictEqual([r.count, r.saved], [n, 0]);
  assert.strictEqual(W.ok('adminList').rows.length, n);
  assert.strictEqual(W.ok('backupRestore', { slot: 'd01', what: 'sheet' }).count, 0, '好的時候再按也不會動到');
});

test('狀況 6-2｜「訂單」整張刪掉但修改紀錄還在：列出備份之後的修改', () => {
  const W = world();
  W.set('A-0004', { noteInternal: '備份之後才寫的' });
  W.E.files[W.E.props.get('SS_ID')].deleteSheet(W.sheet('訂單'));
  const r = W.ok('backupRestore', { slot: 'd01', what: 'sheet' });
  assert.deepStrictEqual(r.after.map((x) => [x[2], x[4]]), [['A-0004', '備份之後才寫的']]);
});

test('狀況 7｜表單回應被刪列、整張表單被刪：訂單不受影響，備份沿用上一份並提醒，20 天後還在', () => {
  const W = world();
  const a = W.src('A').getSheets()[0];
  a.data.splice(100, 5);
  delete W.E.files[W.src('B').getId()];
  nextDay(W);
  assert.deepStrictEqual([W.health().alert.w.f, W.health().alert.w.r], ['A', 'B']);
  for (let i = 0; i < 20; i++) nextDay(W);
  assert.strictEqual(W.E.files[W.slot(W.good()[0]).id].getSheetByName('表單 B').getLastRow(), 501, '最新一份還有 B 團表單');
  assert.strictEqual(W.E.files[W.slot('d01').id].getSheetByName('表單 A').getLastRow(), 501, '留住的那份有完整的 A 團表單');
  assert.strictEqual(W.rows().length, 2500);
  assert.strictEqual(W.ok('backupAck').health.alert, null, '看過之後可以自己收起');
});

test('狀況 8｜留言、修改紀錄被清掉，圖片試算表被刪：都補得回，順序不亂，現有的不動', () => {
  const W = world();
  nextDay(W);
  const msgs = W.ok('messages').messages;
  const img = msgs.find((m) => m.img).img;
  const logs = W.sheet('修改紀錄').getLastRow();
  W.sheet('訂單問題').data.splice(1);
  W.sheet('修改紀錄').data.splice(1, 5);
  delete W.E.files[W.E.props.get('IMG_SS_ID')];
  W.E.props.set('MSG_VERSION', 'x');
  later(HOUR);
  assert.ok(W.api('reply', { orderId: W.mine, text: '清掉之後的新回覆' }).ok);
  nextDay(W);
  const w = W.health().alert.w;
  assert.deepStrictEqual([w.m, w.i], [1, 1]);
  const slot = W.health().keep;
  const c = W.ok('backupCompare', { slot });
  assert.deepStrictEqual([c.msgs, c.imgs], [2, 1]);
  assert.ok(c.logs >= 5);
  W.ok('backupRestore', { slot, what: 'msgs' });
  W.ok('backupRestore', { slot, what: 'log' });
  assert.ok(W.health().alert, '圖片還沒補，提醒要留著');
  W.ok('backupRestore', { slot, what: 'images' });
  assert.strictEqual(W.health().alert, null);
  assert.deepStrictEqual(W.ok('messages').messages.map((m) => m.x), ['請問何時寄出？', '下週寄', '清掉之後的新回覆']);
  assert.ok(W.sheet('修改紀錄').getLastRow() > logs);
  const times = W.sheet('修改紀錄').getDataRange().getValues().slice(1).map((r) => r[0] instanceof Date ? r[0].getTime() : String(r[0]));
  assert.deepStrictEqual(times, times.slice().sort());
  assert.strictEqual(W.ok('getImage', { id: img }).image, JPG);
  assert.strictEqual(W.ok('backupRestore', { slot, what: 'msgs' }).count, 0, '再按一次不會重複');
});

test('狀況 9｜備份悄悄停了、寫壞、寫到一半當掉、備份檔被刪：後台會紅，壞的不會當成好的', () => {
  const W = world();
  assert.strictEqual(W.health().late, false);
  later(40 * HOUR);
  assert.strictEqual(W.health().late, true, '超過 36 小時沒備份');
  W.ok('backupNow');
  assert.strictEqual(W.health().late, true, '手動備份不能蓋掉「自動的停了」這個提醒');
  W.gas.bkSaveIndex_(Object.assign(W.gas.bkIndex_(), { slots: { d01: W.slot('d01') } }));
  // 雲端硬碟滿了：寫不進去
  const create = W.E.env.SpreadsheetApp.create;
  W.E.env.SpreadsheetApp.create = () => { throw new Error('儲存空間已滿'); };
  W.gas.autoBackup(); // 不丟錯誤：已經寄信給系統管理者
  W.E.env.SpreadsheetApp.create = create;
  assert.match(W.health().err.m, /已滿/);
  assert.deepStrictEqual(W.good(), ['d01']);
  assert.ok(!W.E.props.has('BK_BUSY'), '失敗後不會卡住下一次');
  // 寫進去的內容不對：核對抓到，不算數
  const wrap = (name) => { const s = create(name); const ins = s.insertSheet.bind(s); s.insertSheet = (n) => { const x = ins(n); if (n === '訂單') { const g = x.getRange.bind(x); x.getRange = (...a) => { const r = g(...a); const sv = r.setValues.bind(r); r.setValues = (v) => sv(v.map((y, i) => (i === 3 ? y.map(() => '') : y))); return r; }; } return x; }; return s; };
  W.E.env.SpreadsheetApp.create = wrap;
  W.gas.autoBackup();
  assert.match(W.health().err.m, /核對不一致/);
  W.E.env.SpreadsheetApp.create = create;
  assert.deepStrictEqual(W.good(), ['d01']);
  assert.strictEqual(W.api('backupCompare', { slot: 'd02' }).error, 'NOT_FOUND');
  delete W.E.files[W.gas.bkIndex_().slots.d02.id];
  W.gas.autoBackup();
  assert.deepStrictEqual([W.good()[0], W.health().late, W.health().err], ['d02', false, null]);
  // 備份檔被人刪掉：那份打不開會說明，下次輪到時自動重建
  delete W.E.files[W.slot('d02').id];
  assert.match(W.api('backupCompare', { slot: 'd02' }).message, /請選別份/);
  nextDay(W);
  assert.strictEqual(W.ok('backupCompare', { slot: W.good()[0] }).missing.length, 0);
});

test('狀況 10｜Google 帳號不能用：下載到電腦的那份，放到新環境可以整份重建', () => {
  const W = world();
  const before = W.rows().map((r) => r.map(String));
  assert.strictEqual(W.health().dlLate, true);
  const first = W.ok('backupRead', { slot: 'd01' });
  const book = {};
  first.sheets.forEach((name) => {
    book[name] = [];
    for (let from = 1; from;) { const p = W.ok('backupRead', { slot: 'd01', sheet: name, from }); book[name].push(...p.rows); from = p.next; }
  });
  assert.strictEqual(book['訂單'].length, 2501);
  assert.strictEqual(W.ok('backupSaved').health.dlLate, false);
  assert.strictEqual(W.sheet('修改紀錄').getDataRange().getValues().filter((r) => r[2] === '備份：下載到電腦').length, 1, '下載個資要留紀錄');
  later(8 * 24 * HOUR);
  assert.strictEqual(W.health().dlLate, true, '超過 7 天提醒再下載');

  const N = createEnv({ standalone: true, owner: 'new.owner@gmail.com' });
  const up = N.env.SpreadsheetApp.create('上傳的備份');
  Object.keys(book).forEach((name) => { const sh = up.insertSheet(name); if (book[name].length) sh.getRange(1, 1, 1, 1); sh.maxRows = 9999; book[name].length && sh.getRange(1, 1, book[name].length, book[name][0].length).setValues(book[name].map((r) => r.map((v) => (typeof v === 'number' || v === '' ? v : "'" + v)))); });
  N.props.set('REBUILD_FROM', up.getUrl());
  assert.strictEqual(N.gas.rebuildMaster(), 2500);
  assert.deepStrictEqual(N.gas.readOrders_().rows.map((r) => r.map(String)), before);
  assert.ok(N.call(SYS, 'adminList').ok, '權限名單也在');
});

test('邊界：編號被新的補單用走時不蓋掉；批次序號已經給別人就不重複；沒選東西、亂選會擋', () => {
  const W = world();
  const add = (name, reqId) => W.ok('addOrder', { product: 'E', reason: '客人私訊補單', reqId, fields: { name, phone: '0987654321', qty: 1, amount: 250, expected: 234, payLast5: '01234', payAmount: 234, variant: '黑' } }).row[W.F.orderId];
  const id = add('原本的人', 'req-0001');
  const ids = ['A-0002', 'A-0003'];
  const t = W.gas.readOrders_();
  ids.forEach((x, i) => { const r = t.rows[t.byId[x]]; r[W.F.batch] = 'A1'; r[W.F.seq] = i + 1; r[W.F.version]++; });
  W.gas.writeOrders_(t, Object.fromEntries(ids.map((x) => [t.byId[x], 1])));
  nextDay(W);
  const slot = W.good()[0];
  W.delRow(W.sheet('訂單'), id);
  W.delRow(W.sheet('訂單'), 'A-0002');
  later(HOUR);
  assert.strictEqual(add('後來的人', 'req-0002'), id);
  const t2 = W.gas.readOrders_();
  const r3 = t2.rows[t2.byId['A-0004']];
  r3[W.F.batch] = 'A1'; r3[W.F.seq] = 1; r3[W.F.version]++;
  W.gas.writeOrders_(t2, { [t2.byId['A-0004']]: 1 });
  const c = W.ok('backupCompare', { slot });
  assert.deepStrictEqual([c.taken.map((x) => x.id), c.missing.map((x) => x.id)], [[id], ['A-0002']]);
  const r = W.ok('backupRestore', { slot, what: 'orders', items: c.taken.concat(c.missing, [{ id: 'A-0009', v: 1 }]) });
  assert.strictEqual(r.count, 1);
  assert.strictEqual(W.get(id)[W.F.name], '後來的人');
  assert.deepStrictEqual(r.moved, [{ id: 'A-0002', seat: 'A1-1' }]);
  assert.strictEqual(W.get('A-0002')[W.F.batch], '');
  assert.strictEqual(W.api('backupRestore', { slot, what: 'orders', items: [] }).error, 'BAD_REQUEST');
  assert.strictEqual(W.api('backupRestore', { slot, what: '管理員' }).error, 'BAD_REQUEST');
});

test('還原手動備份時，還原前的保險備份不會蓋掉正在用的那份', () => {
  const W = world();
  for (let i = 0; i < 4; i++) { later(HOUR); W.ok('backupNow'); }
  W.set('A-0004', { noteInternal: '改掉了' });
  const oldest = W.good().filter((k) => k[0] === 'h').pop();
  const c = W.ok('backupCompare', { slot: oldest });
  const t = W.slot(oldest).t;
  W.ok('backupRestore', { slot: oldest, what: 'orders', items: c.changed });
  assert.strictEqual(W.slot(oldest).t, t);
  assert.strictEqual(W.get('A-0004')[W.F.noteInternal], '重要備註 A-0004');
});

test('清個資：purgeBackups 後，舊備份和圖片備份都沒有客人資料，只剩一份新的', () => {
  const W = world();
  nextDay(W);
  const sh = W.sheet('訂單');
  sh.data.splice(1);
  const img = W.E.files[W.E.props.get('IMG_SS_ID')].getSheetByName('圖片');
  img.data.splice(1);
  W.gas.purgeBackups();
  assert.strictEqual(W.good().length, 1);
  const all = Object.values(W.gas.bkIndex_().slots).map((s) => W.E.files[s.id]);
  all.forEach((f) => { const o = f.getSheetByName('訂單'); assert.ok(o.getLastRow() <= 1); });
  assert.strictEqual(W.E.files[W.E.props.get('BK_IMG_ID')].getSheetByName('圖片').getLastRow(), 1);
});

test('消費者核對手機、確認取貨時間不算「資料被亂改」：隔天不會寄假警報；還原別的欄位時，他的確認還在', () => {
  const W = world();
  const { F, gas, call, owner, api, ok } = W;
  const r = W.rows().find((x) => x[F.payStatus] !== '已取消' && x[F.email] && x[F.email] !== owner && gas.normPhone_(x[F.phone]).length === 10);
  const id = r[F.orderId];
  W.set(id, { payStatus: '下單成功', storeCode: '022130', storeName: '六張黎店', phoneCheck: '', shipAsk: '' });
  const plan = ok('setShipPlan', { product: r[F.product], ship: gas.addDays_(gas.today_(), 6) }).plans[r[F.product]];
  nextDay(W); // 確認之前的備份
  const slot = W.good()[0];
  assert.ok(call(r[F.email], 'checkPhone', { orderId: id, phone: gas.normPhone_(r[F.phone]) }).same);
  assert.ok(call(r[F.email], 'shipAnswer', { ship: plan.ship, arrive: plan.arrive, ok: true }).ok);
  const mine = W.get(id).slice();
  assert.ok(mine[F.phoneCheck] && /可以/.test(mine[F.shipAsk]));
  const c = ok('backupCompare', { slot });
  assert.deepStrictEqual([c.tampered.length, c.reset.length, c.changed.length], [0, 0, 0]);
  nextDay(W);
  assert.ok(!W.health().alert, '不能提醒「資料少了」');
  W.set(id, { noteInternal: '按錯的' });
  const c2 = ok('backupCompare', { slot });
  assert.strictEqual(ok('backupRestore', { slot, what: 'orders', items: c2.changed.filter((x) => x.id === id) }).count, 1);
  assert.deepStrictEqual([W.get(id)[F.noteInternal], W.get(id)[F.phoneCheck], W.get(id)[F.shipAsk]], ['', mine[F.phoneCheck], mine[F.shipAsk]]);
  // 整列不見：備份裡的確認一起補回來
  const slot2 = W.good().find((k) => W.slot(k).k === 'before') && ok('backupNow') && W.good()[0];
  W.delRow(W.sheet('訂單'), id);
  ok('backupRestore', { slot: slot2, what: 'orders', items: ok('backupCompare', { slot: slot2 }).missing });
  assert.deepStrictEqual([W.get(id)[F.phoneCheck], W.get(id)[F.shipAsk]], [mine[F.phoneCheck], mine[F.shipAsk]]);
  // 整張壞掉重建也一樣
  W.E.files[W.E.props.get('SS_ID')].deleteSheet(W.sheet('訂單'));
  ok('backupRestore', { slot: slot2, what: 'sheet' });
  assert.deepStrictEqual([W.get(id)[F.phoneCheck], W.get(id)[F.shipAsk]], [mine[F.phoneCheck], mine[F.shipAsk]]);
});

test('隨包裹退款：備份裡有；上線前的舊備份、舊「訂單」沒有這一欄，也照樣能用', () => {
  const W = world();
  const { F } = W;
  const id = 'A-0002';
  const sh = W.sheet('訂單');
  const col = F.refund;
  // 線上現在的「訂單」工作表還沒有這一欄：第一次打開就自動補上標題，資料一格不變
  const before = JSON.stringify(sh.data.slice(1).map((r) => r.slice(0, col)));
  sh.data.forEach((r) => { r.length = Math.min(r.length, col); });
  W.ok('backupNow');
  const old = W.good().find((k2) => W.slot(k2).k === 'hand');
  W.set(id, { refund: '21' });
  sh.data.find((r) => r[0] === id)[F.join] = id + '+A-9999';
  assert.deepStrictEqual([sh.data[0][col], sh.data[0][F.join]], ['隨包裹退款', '合成一包']);
  assert.strictEqual(JSON.stringify(sh.data.slice(1).map((r) => r.slice(0, col)).filter((r) => r[0] !== id)), JSON.stringify(JSON.parse(before).filter((r) => r[0] !== id)));
  later(5 * 60 * 1000);
  W.ok('backupNow');
  const now = W.good().filter((k2) => W.slot(k2).k === 'hand').find((k2) => k2 !== old);
  // 有這一欄的備份：列被刪掉，補回來金額還在
  const back = (slot) => { W.delRow(sh, id); W.ok('backupRestore', { slot, what: 'orders', items: W.ok('backupCompare', { slot }).missing }); return W.get(id); };
  assert.strictEqual(back(now)[F.refund], '21');
  assert.strictEqual(W.get(id)[F.join], id + '+A-9999', '合成一包的編號也備份得到');
  assert.strictEqual(back(old)[F.refund], '', '舊備份沒有這一欄＝沒有退款');
  assert.strictEqual(W.get(id)[F.noteInternal], '重要備註 ' + id);
});

const seenOf = (W, ids) => Object.fromEntries(ids.map((id) => [id, { note: W.get(id)[W.F.buyerNote], msgs: 0 }])); // 團主看過備註了
test('批次解散後才還原：不會把人放回已經解散的批次，也不會留著「已匯出好賣+」', () => {
  const W = world();
  const { F, gas, ok } = W;
  const ids = ['A-0002', 'A-0003'];
  const plan = ok('setShipPlan', { product: 'A', ship: gas.addDays_(gas.today_(), 6) }).plans.A;
  ids.forEach((id) => W.set(id, { phoneCheck: '人工', shipAsk: '人工', storeCheck: '人工' }));
  ids.forEach((id) => assert.ok(gas.phoneOk_(W.get(id)) && gas.readMark_(W.get(id)).ship === plan.ship));
  ok('setWish', { act: 'send', orderIds: ids, seen: seenOf(W, ids) });
  const made = ok('makeBatch', { product: 'A', orderIds: ids });
  assert.strictEqual(W.get('A-0002')[F.batch], made.batch, JSON.stringify(made).slice(0, 300));
  ok('exportHaomai', { orderIds: ids });
  assert.strictEqual(W.get('A-0002')[F.shipStatus], '已匯入好賣+');
  nextDay(W);
  const slot = W.good()[0];
  ok('dissolveBatch', { batch: made.batch, cancelled: true });
  const c = ok('backupCompare', { slot });
  const r = ok('backupRestore', { slot, what: 'orders', items: c.changed.filter((x) => ids.includes(x.id)) });
  assert.strictEqual(r.moved.length, 2, '要告訴團主這幾筆要重新分批');
  ids.forEach((id) => assert.deepStrictEqual([W.get(id)[F.batch], W.get(id)[F.shipStatus], W.get(id)[F.exportedAt]], ['', '未匯入', '']));
});

test('合成一包的兩筆被刪掉再還原：兩筆都回到原本的序號，不會互相當成「位置被佔了」；另一筆已經不在時也拆得開', () => {
  const W = world();
  const { F, gas, ok } = W;
  const ids = ['A-0002', 'A-0003'];
  const col = W.rows()[0].length;
  const sh = W.sheet('訂單');
  assert.ok(col > F.join);
  const put = (id, k, v) => { sh.data.find((r) => r[0] === id)[F[k]] = v; };
  ok('setShipPlan', { product: 'A', ship: gas.addDays_(gas.today_(), 6) });
  put('A-0003', 'phone', W.get('A-0002')[F.phone]);
  ids.forEach((id) => W.set(id, { phoneCheck: '人工', shipAsk: '人工', storeCheck: '人工' }));
  ok('joinOrders', { groups: [ids], on: true, seen: seenOf(W, ids) });
  const b = ok('makeBatch', { product: 'A', orderIds: ['A-0002'] }).batch;
  const seat = ids.map((id) => [W.get(id)[F.batch], W.get(id)[F.seq]]);
  assert.deepStrictEqual(seat, [[b, seat[0][1]], [b, seat[0][1]]]);
  nextDay(W);
  const slot = W.good()[0];
  ids.forEach((id) => W.delRow(sh, id));
  const r = ok('backupRestore', { slot, what: 'orders', items: ok('backupCompare', { slot }).missing });
  assert.strictEqual((r.moved || []).length, 0, JSON.stringify(r).slice(0, 300));
  assert.deepStrictEqual(ids.map((id) => [W.get(id)[F.batch], W.get(id)[F.seq]]), seat);
  // 其中一筆的批次不見了（例：從舊備份還原）：擋下來，而且拆得開
  ['batch', 'seq'].forEach((k) => put('A-0003', k, ''));
  assert.match(W.api('makeBatch', { product: 'A', orderIds: ['A-0003'] }).message, /另一筆不在一起/);
  ok('joinOrders', { groups: [['A-0003']], on: false });
  assert.strictEqual(W.get('A-0003')[F.join], '');
});

results.forEach(([m, n, e]) => { console.log(m + ' ' + n); if (e) console.log('    ' + (e.stack || e).split('\n').slice(0, 6).join('\n    ')); });
const bad = results.filter((r) => r[0] === '✘').length;
console.log('\n備份還原：' + (results.length - bad) + ' / ' + results.length + ' 通過');
process.exit(bad ? 1 : 0);
