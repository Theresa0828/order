// 建表單的小程式（tools/cod-form.gs）：node tests/form.test.js
// 用假的 FormApp 建一張表單、填幾筆，再真的走一次：同步 → 分批 → 匯出，確認表單寫的金額＝系統＝好賣+檔案。資料都是假的。
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { createEnv } = require('./gas-mock');

const results = [];
function test(name, fn) { try { fn(); results.push(['✔', name]); } catch (e) { results.push(['✘', name, e]); } }
const code = fs.readFileSync(path.join(__dirname, '../tools/cod-form.gs'), 'utf8');

const ASK = ['text', 'long', 'choice']; // 會變成回應試算表一欄的題目（照片、換頁不會）
class Item {
  constructor(type) { this.type = type; this.title = ''; }
  setImage(b) { this.blob = b; return this; } setAlignment() { return this; }
  setTitle(t) { this.title = t; return this; } getTitle() { return this.title; }
  setHelpText(t) { this.help = t; return this; } setRequired(b) { this.required = b; return this; }
  setChoiceValues(v) { this.options = v; return this; } showOtherOption(b) { this.other = b; return this; }
  setValidation(v) { this.valid = v; return this; }
}
class Form {
  constructor(files, name, pub) { Object.assign(this, { files, name, pub, items: [], edits: true, email: false }); }
  add(t) { const i = new Item(t); this.items.push(i); return i; }
  addTextItem() { return this.add('text'); } addParagraphTextItem() { return this.add('long'); } addMultipleChoiceItem() { return this.add('choice'); }
  addPageBreakItem() { return this.add('page'); } addImageItem() { return this.add('image'); } setCustomClosedFormMessage(t) { this.closed = t; return this; }
  setTitle(t) { this.title = t; return this; } setDescription(t) { this.description = t; return this; } setConfirmationMessage(t) { this.done = t; return this; }
  setCollectEmail(b) { this.email = b; return this; } collectsEmail() { return this.email; }
  setAllowResponseEdits(b) { this.edits = b; return this; } canEditResponse() { return this.edits; }
  setIsQuiz() { return this; } setLimitOneResponsePerUser(b) { this.one = b; return this; } setShowLinkToRespondAgain(b) { this.again = b; return this; } setPublishingSummary(b) { this.summary = b; return this; }
  setPublished(b) { this.pub = b; return this; }
  getId() { return this.id; } deleteItem(x) { const i = this.items.indexOf(x); assert.ok(i >= 0); this.items.splice(i, 1); this.gone = (this.gone || 0) + (ASK.includes(x.type) ? 1 : 0); }
  getItems() { return this.items; } asks() { return this.items.filter((i) => ASK.includes(i.type)); } getEditUrl() { return 'https://example.test/edit'; } getPublishedUrl() { return 'https://example.test/view'; }
  setDestination(t, id) { // 真的 Google 會多開一個「表單回應 1」，標題＝時間戳記、電子郵件地址、每一題
    this.sheet = this.files[id].getSheets()[0];
    this.sheet.getRange(1, 1, 1, 2 + this.asks().length).setValues([['時間戳記', '電子郵件地址'].concat(this.asks().map((i) => i.title))]);
    return this;
  }
  /** 客人填一份：選項一定要是表單上有的 */
  fill(n, a) {
    const row = this.asks().map((i) => {
      const v = a[i.title] || '';
      if (i.type === 'choice') assert.ok(i.options.includes(v), i.title + ' 沒有這個選項：' + v);
      if (i.required) assert.ok(v, i.title + ' 必填');
      if (i.valid) assert.ok(i.valid.test(v), i.title);
      return v;
    });
    // 刪掉的題目，回應試算表那一欄還在，只是之後都空白
    this.sheet.appendRow([a.at || new Date(Date.now() - 864e5 + n * 6e4), a.email || 'form' + n + '@gmail.com'].concat(Array(this.gone || 0).fill(''), row));
  }
}
function run(E, more) {
  const forms = [];
  const saved = {};
  let slept = 0;
  const ctx = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in saved ? saved[k] : null), setProperty: (k, v) => { saved[k] = String(v); } }) },
    FormApp: { openById: (id) => forms.find((f) => f.id === id), create: (n, p) => { const f = new Form(E.files, n, p); f.id = 'FORM' + forms.length; forms.push(f); return f; }, createTextValidation: () => { const v = { t: null, setHelpText() { return v; }, requireTextMatchesPattern(p) { v.t = new RegExp(p); return v; }, build() { return v.t; } }; return v; }, DestinationType: { SPREADSHEET: 1 }, Alignment: { CENTER: 1 } },
    SpreadsheetApp: { flush() {}, create: E.env.SpreadsheetApp.create, openById: (id) => { const f = E.files[id]; return (more || {}).慢 && slept < more.慢 ? { getSheets: () => [] } : f; } },
    Utilities: { sleep() { slept++; }, base64Decode: (t) => Buffer.from(t, 'base64'), newBlob: (b, type, name) => ({ b, type, name }) }, console: { log() {} },
  };
  vm.createContext(ctx);
  vm.runInContext((more || {}).code || code, ctx);
  Object.assign(ctx['這一團'], more);
  let out = '', err = '';
  try { out = ctx['建立表單'](); } catch (e) { err = e.message; }
  return { form: forms[0], out, err, ctx };
}
const newEnv = () => { const E = createEnv(); E.gas.setup(); E.setSetting('GOOGLE_CLIENT_ID', E.CLIENT_ID); return E; };

/** 執行記錄印出來的「產品來源」要填什麼 */
const printed = (out) => Object.fromEntries(out.slice(out.indexOf('「產品來源」這樣填')).split('\n').filter((l) => l.startsWith('　')).map((l) => { const i = l.indexOf('：'); return [l.slice(1, i), l.slice(i + 1).replace('（留空白）', '')]; }));
/** 照著填進「產品來源」 */
function connect(E, src) {
  const sh = E.master.getSheetByName('產品來源');
  const cols = sh.getDataRange().getValues()[0];
  Object.keys(src).forEach((k) => assert.ok(cols.includes(k), '「產品來源」沒有這一欄：' + k));
  sh.appendRow(cols.map((c) => (c === '產品代碼' ? 'F' : c === '啟用' ? '是' : src[c] === undefined ? '' : src[c])));
  E.cache.clear();
}

test('建出來的表單：只收需要的、不能改回覆、沒有「其他」、沒有匯款題目；手機格式會擋', () => {
  const { form, err } = run(newEnv());
  assert.strictEqual(err, '');
  assert.deepStrictEqual(form.items.map((i) => [i.title, i.required]), [['姓名', true], ['電話', true], ['款式', true], ['數量', true], ['脆 ID', true], ['LINE 社群暱稱', true], ['備註', false]]);
  assert.deepStrictEqual([form.edits, form.email, form.one, form.summary, form.pub], [false, true, false, false, true]);
  assert.ok(form.items.filter((i) => i.type === 'choice').every((i) => i.other === false));
  const tel = form.items[1].valid;
  assert.deepStrictEqual(['0900000001', '090000000', '09000000011', '0200000001', '0900-000001', 'a', '09abcdefgh', '０９００００００００１'].map((x) => tel.test(x)), [true, false, false, false, false, false, false, false]);
  const id = form.items.find((i) => i.title === '脆 ID').valid;
  assert.deepStrictEqual(['demo_id.1', '@demo_id', '無', ' demo_id ', '小明', 'https://www.threads.net/@demo', '沒有', 'a', ''].map((x) => id.test(x)), [true, true, true, true, false, false, false, false, false]);
});

test('正式表單建好先不開放', () => {
  const { form, out } = run(newEnv(), { 測試: false });
  assert.strictEqual(form.pub, false);
  assert.match(out, /還沒開放/);
  assert.ok(!/測試/.test(form.title));
});

test('回應分頁慢幾秒才出現也等得到；真的等不到，還是印得出網址和要填的內容', () => {
  const a = run(newEnv(), { 慢: 3 });
  assert.strictEqual(a.err, '');
  assert.ok(!/還沒準備好/.test(a.out));
  const b = run(newEnv(), { 慢: 99 });
  assert.strictEqual(b.err, '');
  assert.match(b.out, /給客人的網址：https/);
  assert.match(b.out, /還沒準備好/);
  assert.match(b.out, /欄:Email：電子郵件地址/);
  assert.match(b.out, /啟用：否/); // 留空白＝啟用，會馬上開始同步
});

test('有匯款題目就不開放', () => {
  const E = newEnv();
  const { ctx, form } = run(E);
  ['匯款末五碼', '帳號後 5 碼', '匯款金額', '匯款時間', '轉帳時間'].forEach((t) => { form.items[5].title = t; assert.strictEqual(ctx.checkForm_(form).length, 1, t); });
  form.items[5].title = '備註'; form.edits = true;
  assert.match(ctx.checkForm_(form)[0], /修改回覆/);
});

test('資料填錯會停下來，不會建出錯的表單', () => {
  [[{ 款式: [] }, /至少/], [{ 款式: [['藍色 2', 450]] }, /最後不要是數字/], [{ 款式: [['藍, 橘', 450]] }, /逗號/], [{ 款式: [['藍色', '450']] }, /整數/], [{ 款式: [['藍色', 450], ['藍色', 500]] }, /重複/],
    [{ 款式: [['藍色', 9000]], 每人上限: 3 }, /20000/], [{ 每人上限: 0 }, /上限/], [{ 團名: '' }, /團名/]].forEach(([m, re]) => {
    const r = run(newEnv(), m);
    assert.match(r.err, re);
    assert.strictEqual(r.form, undefined);
  });
});

test('表單寫的金額＝系統算的＝好賣+檔案；照印出來的「產品來源」填就能同步', () => {
  const E = newEnv();
  const { form, out } = run(E, { 款式: [['藍色', 450], ['限定橘色', 1200]] });
  const src = printed(out);
  assert.deepStrictEqual([src.匯款加減, src.收款方式, src['欄:Email'], src['欄:匯款末五碼']], ['+5', '取貨付款', '電子郵件地址', '']);
  connect(E, src);

  const want = [];
  [['藍色 $450', 450], ['限定橘色 $1200', 1200]].forEach(([opt, p]) => [1, 2, 3].forEach((n) => {
    form.fill(want.length, { 姓名: '測試' + '甲乙丙丁戊己'[want.length], 電話: '090000050' + want.length, '脆 ID': 'demo_' + want.length, 'LINE 社群暱稱': '暱稱' + want.length, 款式: opt, 數量: String(n) });
    want.push({ variant: opt.split(' ')[0], qty: n, amount: p * n, expected: p * n + 5, pay: p * n + 5 + 39 });
  }));
  const rep = E.call(E.owner, 'sync').report.find((r) => r.product === 'F');
  assert.ok(rep.ok, rep.message);
  const F = E.gas.F;
  const rows = E.gas.readOrders_().rows;
  assert.deepStrictEqual(rows.map((r) => ({ variant: r[F.variant], qty: r[F.qty], amount: r[F.amount], expected: r[F.expected], pay: r[F.expected] + 39 })), want);
  assert.ok(rows.every((r) => r[F.payStatus] === '下單成功' && r[F.payRaw] === ''));
  want.forEach((w) => assert.ok(form.description.includes('・' + w.qty + ' 個：取貨時付 $' + String(w.pay).replace(/\B(?=(\d{3})+(?!\d))/g, ',')), '表單上要寫 ' + w.pay));
  // 匯出：每一包的金額
  want.forEach((w, i) => assert.strictEqual(E.gas.itemDue_([rows[i]]) + 39, w.pay));
});

const VIP = { 團名: '測試勳章', 款式: [['三個一組', 195]], 款式說明: '一組 3 個', 單位: '組', 每人上限: 1, 總數: 180, VIP驗證碼: 'Drop島2027' };

test('VIP：第一頁只有驗證碼，不對就不能往下；不分大小寫', () => {
  const { form, err } = run(newEnv(), VIP);
  assert.strictEqual(err, '');
  assert.deepStrictEqual(form.items.map((i) => [i.type, i.title]).slice(0, 3), [['text', 'VIP 驗證碼'], ['page', '下單資料'], ['text', '姓名']]);
  const c = form.items[0];
  assert.strictEqual(c.required, true);
  assert.deepStrictEqual(['Drop島2027', ' drop島2027 ', 'DROP島2027', 'Drop島202', 'Drop島20277', 'xDrop島2027', '', 'Drop島 2027'].map((x) => c.valid.test(x)), [true, true, true, false, false, false, false, false]);
  // 驗證碼不能寫在客人看得到的字裡
  assert.ok(![form.title, form.description, form.done, form.closed].concat(form.items.map((i) => i.title + i.help)).some((t) => /島2027/i.test(t)));
});

test('每人限購 1 組：不問數量；正式表單每個帳號只能填一次，測試表單可以多填；說明寫清楚額滿規則', () => {
  const real = run(newEnv(), Object.assign({}, VIP, { 測試: false }));
  assert.deepStrictEqual([real.form.one, real.form.again, real.form.pub], [true, false, false]);
  assert.ok(!real.form.items.some((i) => i.title === '數量'));
  assert.match(real.form.description, /一組 \$195，取貨時付 \$239/);
  assert.match(real.form.description, /每人限購 1 組。共 180 組/);
  assert.match(real.form.description, /前 180 份成立.*同一支手機只算最早/);
  assert.match(real.form.description, /名單上有你，才算買到/);
  assert.ok(!/https?:/.test(real.form.done), '填完先等名單，不要給查詢網址');
  assert.match(real.form.done, /前 180 名[\s\S]*信箱[\s\S]*貨到付款[\s\S]*黑名單/);
  assert.match(real.form.closed, /名單上有你才算買到/);
  assert.match(real.out, /回覆副本.*一律/);
  assert.match(real.out, /工作表名稱：匯入名單/);
  assert.match(real.out, /回覆上限.*填 180/);
  const t = run(newEnv(), VIP);
  assert.deepStrictEqual([t.form.one, t.form.pub], [false, true]);
  assert.match(t.out, /填 2（/);
});

test('限購 1 組的訂單：同步後是 1 組 $195、取貨付 $239，不會卡在要處理', () => {
  const E = newEnv();
  const { form, out, ctx } = run(E, VIP);
  connect(E, printed(out));
  form.fill(0, { 'VIP 驗證碼': 'drop島2027', 姓名: '測試甲', 電話: '0900000501', '脆 ID': '@demo_id', 'LINE 社群暱稱': '小測試', 款式: '三個一組 $195' });
  assert.match(E.call(E.owner, 'sync').report.find((r) => r.product === 'F').message, /找不到工作表「匯入名單」/); // 還沒排名單，誰都不會進系統
  ctx['公告名單']();
  const rep = E.call(E.owner, 'sync').report.find((r) => r.product === 'F');
  assert.ok(rep.ok, rep.message);
  const F = E.gas.F;
  const r = E.gas.readOrders_().rows[0];
  assert.deepStrictEqual([r[F.variant], r[F.qty], r[F.amount], r[F.expected], r[F.payStatus], r[F.payRaw]], ['三個一組', 1, 195, 200, '下單成功', '']);
  assert.strictEqual(r[F.social], '@demo_id 小測試'); // 兩題合在一格，團主搜尋哪一個都找得到
  assert.strictEqual(E.gas.itemDue_([r]) + 39, 239);
  assert.ok(!r.some((v) => /島2027/i.test(String(v))), '驗證碼不用存進訂單');
});

const LAST = { 測試: false, 總數: 5 };
const man = (n, more) => Object.assign({ 'VIP 驗證碼': 'drop島2027', 姓名: '測試' + n, 電話: '09000006' + String(n).padStart(2, '0'), '脆 ID': 'demo_' + n, 'LINE 社群暱稱': '無', 款式: '三個一組 $195' }, more);
const tabOf = (E, form, name) => { const ss = Object.values(E.files).find((f) => f.getSheets().includes(form.sheet)); const s = ss.getSheetByName(name); return s ? s.getDataRange().getValues() : null; };
const fSync = (E) => { const r = E.call(E.owner, 'sync').report.find((x) => x.product === 'F'); assert.ok(r.ok && r.verified, r.message); return E.gas.readOrders_().rows; };

test('公告名單：照送出時間排前幾名；手機重複、多收的不進系統；公告只有時間、姓、末 3 碼', () => {
  const E = newEnv();
  const { form, out, ctx } = run(E, Object.assign({}, VIP, LAST));
  connect(E, printed(out));
  form.fill(1, man(1, { 姓名: '歐陽小明' }));
  form.fill(2, man(2, { 姓名: '=1+1' })); // 亂填公式也不能壞掉
  form.fill(3, man(1, { 姓名: '歐陽小明', email: 'second@gmail.com' })); // 同一個人換帳號再填
  [4, 5, 6, 7, 8].forEach((n) => form.fill(n, man(n)));
  const log = ctx['公告名單']();
  assert.match(log, /共 5 名（這次新增 5 名）/);
  assert.match(log, /同一支手機[^\n]*\n\d+\/\d+ [\d:]+｜歐陽○○｜601/);
  assert.match(log, /多收了 2 份/);
  const list = tabOf(E, form, '匯入名單');
  assert.deepStrictEqual(list.slice(1).map((r) => String(r[4]).slice(-3)), ['601', '602', '604', '605', '606']);
  const post = tabOf(E, form, '公告名單').map((r) => r[0]).join('\n');
  assert.match(post, /^【測試勳章】前 5 名名單\n/);
  assert.match(post, /\n1｜\d+\/\d+ \d\d:\d\d:\d\d｜歐陽○○｜601\n2｜/);
  assert.match(post, /取貨時付 \$239[\s\S]*黑名單/);
  assert.ok(!/小明|測試\d|@|09\d{8}|demo_/.test(post), '不可以有全名、Email、完整手機、社群帳號');
  const F = E.gas.F;
  const rows = fSync(E);
  assert.deepStrictEqual(rows.map((r) => r[F.orderId]), ['F-0001', 'F-0002', 'F-0003', 'F-0004', 'F-0005']);
  assert.deepStrictEqual(rows.map((r) => r[F.phone]), ['0900000601', '0900000602', '0900000604', '0900000605', '0900000606']); // 開頭的 0 還在
  assert.ok(rows.every((r) => r[F.expected] === 200 && r[F.payStatus] === '下單成功'));
});

test('再執行一次公告名單：不會重複，順序不變', () => {
  const E = newEnv();
  const { form, out, ctx } = run(E, Object.assign({}, VIP, LAST));
  connect(E, printed(out));
  [1, 2, 3].forEach((n) => form.fill(n, man(n)));
  assert.match(ctx['公告名單'](), /還差 2 名.*改成 5/);
  const a = JSON.stringify(tabOf(E, form, '匯入名單'));
  fSync(E);
  assert.match(ctx['公告名單'](), /共 3 名（這次新增 0 名）/);
  assert.strictEqual(JSON.stringify(tabOf(E, form, '匯入名單')), a);
  [4, 5].forEach((n) => form.fill(n, man(n)));
  ctx['公告名單']();
  assert.strictEqual(fSync(E).length, 5);
});

test('拿掉驗證碼再開放：多收的人不用重填、排最前面；買過的順序不變；沒改總數會停下來', () => {
  const E = newEnv();
  const { form, out, ctx } = run(E, Object.assign({}, VIP, LAST));
  connect(E, printed(out));
  [1, 2, 3, 4, 5, 6].forEach((n) => form.fill(n, man(n)));
  assert.throws(() => ctx['開放給大家'](), /先執行「公告名單」/);
  ctx['公告名單']();
  const before = fSync(E).map((r) => r.slice(0, 8).join());
  assert.throws(() => ctx['開放給大家'](), /名都滿了.*先把「總數」/);
  assert.ok(form.items.some((i) => i.title === 'VIP 驗證碼'));
  ctx['這一團'].總數 = 8;
  const log = ctx['開放給大家']();
  assert.match(log, /回覆上限改成 8 /);
  assert.match(log, /多收的 1 份不用重填/);
  assert.ok(!form.items.some((i) => /驗證碼|下單資料/.test(i.title)));
  assert.match(form.description, /共 8 組/);
  assert.strictEqual(form.one, true); // 買過的帳號還是不能再填
  [7, 8].forEach((n) => form.fill(n, man(n)));
  assert.match(ctx['公告名單'](), /共 8 名（這次新增 3 名）/);
  const F = E.gas.F;
  const rows = fSync(E);
  assert.deepStrictEqual(rows.slice(0, 5).map((r) => r.slice(0, 8).join()), before);
  assert.deepStrictEqual(rows.slice(5).map((r) => [r[F.orderId], r[F.phone], r[F.expected]]), [['F-0006', '0900000606', 200], ['F-0007', '0900000607', 200], ['F-0008', '0900000608', 200]]);
});

test('正式表單有人填以後，不小心又按到「建立表單」：不會多建一張，原本的還找得到', () => {
  const E = newEnv();
  const { form, ctx } = run(E, Object.assign({}, VIP, LAST));
  ctx['建立表單'](); // 還沒人填，可以重建
  const again = run(E, Object.assign({}, VIP, LAST));
  again.form.fill(1, man(1));
  assert.throws(() => again.ctx['建立表單'](), /有人填了.*是不是「公告名單」/);
  assert.match(again.ctx['公告名單'](), /共 1 名/);
  assert.ok(form);
});

test('有人取消要遞補：總數加 1，下一位排進來，前面不變', () => {
  const E = newEnv();
  const { form, out, ctx } = run(E, Object.assign({}, VIP, LAST));
  connect(E, printed(out));
  [1, 2, 3, 4, 5, 6, 7].forEach((n) => form.fill(n, man(n)));
  ctx['公告名單'](); fSync(E);
  ctx['這一團'].總數 = 6;
  assert.match(ctx['公告名單'](), /共 6 名（這次新增 1 名）/);
  const post = tabOf(E, form, '公告名單').map((r) => r[0]);
  assert.deepStrictEqual(post.filter((x) => /^\d+｜/.test(x)).map((x) => x.split('｜').pop()), ['601', '602', '603', '604', '605', '606']);
  assert.strictEqual(fSync(E).length, 6);
});

test('測試表單：先排 2 名，再開放多 2 名，整個流程試得到', () => {
  const E = newEnv();
  const { form, ctx } = run(E, VIP);
  [1, 2, 3].forEach((n) => form.fill(n, man(n)));
  assert.match(ctx['公告名單'](), /共 2 名[\s\S]*多收了 1 份/);
  assert.match(ctx['開放給大家'](), /回覆上限改成 4 /);
  form.fill(4, man(4));
  assert.match(ctx['公告名單'](), /共 4 名（這次新增 2 名）/);
});

test('公告名單：沒人填、換了專案、時間被改過，都會停下來說原因', () => {
  const E = newEnv();
  const { form, ctx } = run(E, Object.assign({}, VIP, LAST));
  assert.throws(() => ctx['公告名單'](), /還沒有人填/);
  form.fill(1, man(1, { at: '昨天' }));
  assert.throws(() => ctx['公告名單'](), /第 2 列的時間看不懂/);
  ctx['這一團'].團名 = '別團';
  assert.throws(() => ctx['公告名單'](), /找不到正式表單「別團」/);
  const b = run(newEnv());
  assert.throws(() => b.ctx['公告名單'](), /沒有填「總數」/);
});

test('只留姓：複姓、英文、空白', () => {
  const { ctx } = run(newEnv());
  assert.deepStrictEqual(['林小明', '歐陽小明', '歐陽', ' 張 簡大同', 'amy chen', '', '𠮷田'].map((x) => ctx.surname_(x)), ['林○○', '歐陽○○', '歐○○', '張簡○○', 'A○○', '（沒寫）', '𠮷○○']);
  assert.strictEqual(ctx.when_(Date.UTC(2026, 11, 31, 16, 0, 5)), '1/1 00:00:05'); // 台灣時間，跨年
});

test('照片放在最上面，不會變成回應的一欄', () => {
  const { form, err } = run(newEnv(), Object.assign({ code: code.replace('var 照片 = ``', 'var 照片 = `\nQUJD\nREVG\n`') }, VIP));
  assert.strictEqual(err, '');
  assert.deepStrictEqual([form.items[0].type, form.items[0].title, String(form.items[0].blob.b), form.items[0].blob.type], ['image', '測試勳章', 'ABCDEF', 'image/jpeg']);
  assert.deepStrictEqual(form.sheet.getDataRange().getValues()[0], ['時間戳記', '電子郵件地址', 'VIP 驗證碼', '姓名', '電話', '款式', '脆 ID', 'LINE 社群暱稱', '備註']);
});

test('VIP 驗證碼、總數填錯會停下來', () => {
  [[{ VIP驗證碼: '請改這裡' }, /還沒填/], [{ VIP驗證碼: 'abc' }, /4～20/], [{ VIP驗證碼: 'ab cd' }, /4～20/], [{ VIP驗證碼: 'ab.*' }, /4～20/], [{ 每人上限: 2 }, /每人上限要是 1/], [{ 總數: 1.5 }, /總數/]].forEach(([m, re]) => {
    const r = run(newEnv(), Object.assign({}, VIP, m));
    assert.match(r.err, re);
    assert.strictEqual(r.form, undefined);
  });
});

// 要給團主貼上的那一份（不進 GitHub）：node tests/form.test.js <檔案>
if (process.argv[2]) test('這一份可以直接用：' + path.basename(process.argv[2]), () => {
  const mine = fs.readFileSync(process.argv[2], 'utf8');
  const blank = /VIP驗證碼:\s*'請改/.test(mine); // 程式裡本來就有「請改」兩個字，只看驗證碼那一行
  const stop = run(newEnv(), { code: mine });
  if (blank) assert.match(stop.err, /還沒填 VIP 驗證碼/); else assert.strictEqual(stop.err, '');
  const { form, out, err } = run(newEnv(), Object.assign({ code: mine, 測試: false }, blank ? { VIP驗證碼: 'test1234' } : {}));
  assert.strictEqual(err, '');
  console.log(['【' + form.title + '】', form.description].concat(form.items.map((i) => '［' + i.type + '］' + i.title + (i.required ? ' *' : '') + (i.help ? '｜' + i.help : '') + (i.options ? '｜' + i.options.join('／') : '') + (i.blob ? '｜' + i.blob.b.length + ' bytes' : '')), '--- 送出後', form.done, '--- 執行記錄', out).join('\n'));
});

// ---------- 試用表單（demo/dist/form.html）送進試用後台的訂單，要和真的同步進來的一樣 ----------
function mockEnv(g) {
  const mem = {};
  const store = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const win = { localStorage: store, sessionStorage: store, location: { search: '', hash: '', href: 'http://127.0.0.1/', pathname: '/' }, navigator: { userAgent: '' }, addEventListener() {}, APP_CONFIG: { API_URL: '', DEMO_FORM: { name: g.團名, opts: g.款式, max: g.每人上限, total: g.總數, adjust: 5 } } };
  win.window = win; win.top = win.self = win;
  win.document = { addEventListener() {}, querySelector: () => null, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), body: {}, documentElement: { style: {} } };
  Object.assign(win, { URLSearchParams, URL, console, setTimeout: (f) => setTimeout(f, 0), clearTimeout, Date, JSON, Math });
  vm.createContext(win);
  ['common', 'mock'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(__dirname, '../docs/assets/' + f + '.js'), 'utf8'), win));
  return { send: (answers) => win.MockAPI.handle({ action: 'mockForm', answers }), rows: () => JSON.parse(mem[Object.keys(mem).find((k) => (JSON.parse(mem[k]) || {}).rows)]).rows, call: (who, action) => win.MockAPI.handle({ action, token: 'mock:' + who }) };
}
async function testAsync(name, fn) { try { await fn(); results.push(['✔', name]); } catch (e) { results.push(['✘', name, e]); } }

(async () => {
  for (const [label, g, more] of [['限購 1 組', VIP, {}], ['一次可買好幾個', { 團名: '測試吊飾', 款式: [['藍色', 450], ['限定橘色', 1200]], 每人上限: 3, 總數: 0 }, { 款式: '限定橘色 $1200', 數量: '2' }]]) {
    await testAsync('試用表單送出的訂單，每一欄都和真的同步進來的一樣（' + label + '）', async () => {
      const a = Object.assign({ email: ' Demo.VIP@Gmail.com', 姓名: ' 測試甲 ', 電話: '０９００-000-501', '脆 ID': '@demo_id', 'LINE 社群暱稱': '小測試', 款式: '三個一組 $195', 備註: '要面交 ' }, more);
      const E = newEnv();
      const { form, out, ctx } = run(E, g);
      connect(E, printed(out));
      form.sheet.appendRow([new Date(), a.email].concat(form.asks().map((i) => a[i.title] || '')));
      if (g.總數) ctx['公告名單']();
      const rep = E.call(E.owner, 'sync').report.find((r) => r.product === 'F');
      assert.ok(rep.ok, rep.message);
      const names = E.gas.ORDER_FIELDS.map((f) => f[0]);
      const skip = ['orderId', 'product', 'formTime', 'importedAt', 'updatedAt', 'updatedBy']; // 編號、時間、誰按的更新本來就不同
      const obj = (r) => Object.fromEntries(names.map((k, i) => [k, String(r[i])]).filter(([k]) => !skip.includes(k)));
      const M = mockEnv(g);
      const res = await M.send(a);
      assert.ok(res.ok, res.message);
      assert.deepStrictEqual(obj(M.rows().find((r) => r[0] === res.orderId)), obj(E.gas.readOrders_().rows[0]));
    });
  }
  await testAsync('試用表單：同一個帳號只能填一次、額滿會擋，試用後台更新訂單不會多出假單', async () => {
    const M = mockEnv(Object.assign({}, VIP, { 總數: 2 }));
    const a = (n) => ({ email: 'v' + n + '@gmail.com', 姓名: '測試', 電話: '090000050' + n, 款式: '三個一組 $195' });
    assert.deepStrictEqual([(await M.send(a(1))).orderId, (await M.send(a(1))).error, (await M.send(a(2))).orderId, (await M.send(a(3))).error], ['G-0001', 'ONCE', 'G-0002', 'FULL']);
    assert.ok((await M.call('admin@demo.tw', 'sync')).ok);
    assert.strictEqual(M.rows().filter((r) => r[0].startsWith('G-')).length, 2);
  });
  await testAsync('試用表單和假資料同一團：填單和假的更新輪流做，訂單編號不會重複', async () => {
    const M = mockEnv({ 團名: '小魚燈籠吊飾', 款式: [['藍色', 450], ['橘色', 450]], 每人上限: 3, 總數: 0 });
    for (let i = 0; i < 6; i++) {
      const r = await M.send({ email: 'w' + i + '@gmail.com', 姓名: '測試', 電話: '090000060' + i, 款式: '藍色 $450', 數量: '1' });
      assert.ok(r.ok, r.message);
      assert.ok((await M.call('admin@demo.tw', 'sync')).ok);
    }
    const ids = M.rows().map((r) => r[0]);
    assert.strictEqual(new Set(ids).size, ids.length);
  });

  results.forEach(([m, n, e]) => console.log(m, n, e ? '\n   ' + (e.stack || String(e)).split('\n').slice(0, 12).join('\n   ') : ''));
  const bad = results.filter((r) => r[0] === '✘').length;
  console.log('\n建表單：' + (results.length - bad) + ' / ' + results.length + ' 通過');
  process.exit(bad ? 1 : 0);
})();
