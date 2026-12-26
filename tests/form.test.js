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
  setTitle(t) { this.title = t; return this; } getTitle() { return this.title; } getType() { return this.type; }
  setHelpText(t) { this.help = t; return this; } setRequired(b) { this.required = b; return this; }
  setChoiceValues(v) { this.options = v; return this; } showOtherOption(b) { this.other = b; return this; }
  setValidation(v) { this.valid = v; return this; }
}
class Form {
  constructor(files, name, pub) { Object.assign(this, { files, name, pub, items: [], got: [], acc: true, edits: true, email: false }); }
  add(t) { const i = new Item(t); this.items.push(i); return i; }
  addTextItem() { return this.add('text'); } addParagraphTextItem() { return this.add('long'); } addMultipleChoiceItem() { return this.add('choice'); }
  addPageBreakItem() { return this.add('page'); } addImageItem() { return this.add('image'); } setCustomClosedFormMessage(t) { if (!this.pub || !this.acc) throw new Error('資料更新表單無效。'); this.closed = t; return this; } // 真的 Google：沒發布、或額滿關著的時候設，都會停下來
  isAcceptingResponses() { return this.acc; } setAcceptingResponses(b) { if (!this.pub) throw new Error('還沒發布'); this.acc = b; return this; }
  setTitle(t) { this.title = t; return this; } setDescription(t) { this.description = t; return this; } setConfirmationMessage(t) { this.done = t; return this; }
  setCollectEmail(b) { this.email = b; return this; } collectsEmail() { return this.email; }
  setAllowResponseEdits(b) { this.edits = b; return this; } canEditResponse() { return this.edits; }
  setIsQuiz() { return this; } setLimitOneResponsePerUser(b) { this.one = b; return this; } setShowLinkToRespondAgain(b) { this.again = b; return this; } setPublishingSummary(b) { this.summary = b; return this; }
  setPublished(b) { this.pub = b; return this; } isPublished() { return this.pub; }
  getId() { return this.id; } deleteItem(x) { const i = this.items.indexOf(x); assert.ok(i >= 0); this.items.splice(i, 1); }
  getResponses() { return this.got.slice(); }
  deleteResponse(id) { const n = this.got.length; this.got = this.got.filter((r) => r.getId() !== id); assert.strictEqual(this.got.length, n - 1); return this; }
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
      if (a.raw) return v; // 不檢查格式：只比對系統怎麼整理
      if (i.required) assert.ok(v, i.title + ' 必填');
      if (i.valid) assert.ok(i.valid.test(v), i.title);
      return v;
    });
    const at = a.at || new Date(Date.now() - 864e5 + n * 6e4), email = a.email || 'form' + n + '@gmail.com';
    if (this.one && this.got.some((r) => r.getRespondentEmail() === email)) throw new Error('你已經填過了');
    const asks = this.asks(), id = 'R' + (++this.n || (this.n = 1));
    this.got.push({ getId: () => id, getTimestamp: () => at, getRespondentEmail: () => email, getItemResponses: () => asks.map((i, k) => ({ getItem: () => i, getResponse: () => row[k] })) });
    const head = this.sheet.getDataRange().getValues()[0]; // 刪掉的題目，回應試算表那一欄還在，只是之後都空白
    this.sheet.appendRow([at, email].concat(head.slice(2).map((t) => { const k = asks.findIndex((i) => i.title === t); return k < 0 ? '' : row[k]; })));
  }
}
const MAIL = 'help@example.com';
function run(E, more) {
  const forms = [];
  const saved = {};
  let slept = 0;
  const ctx = {
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in saved ? saved[k] : null), setProperty: (k, v) => { saved[k] = String(v); } }) },
    FormApp: { openById: (id) => forms.find((f) => f.id === id), create: (n, p) => { const f = new Form(E.files, n, p); f.id = 'FORM' + forms.length; forms.push(f); return f; }, createTextValidation: () => { const v = { t: null, setHelpText() { return v; }, requireTextMatchesPattern(p) { v.t = new RegExp(p); return v; }, build() { return v.t; } }; return v; }, DestinationType: { SPREADSHEET: 1 }, ItemType: { TEXT: 'text', PAGE_BREAK: 'page' }, Alignment: { CENTER: 1 } },
    SpreadsheetApp: { flush() {}, create: E.env.SpreadsheetApp.create, openById: (id) => { const f = E.files[id]; return (more || {}).慢 && slept < more.慢 ? { getSheets: () => [] } : f; } },
    Utilities: { sleep() { slept++; }, base64Decode: (t) => Buffer.from(t, 'base64'), newBlob: (b, type, name) => ({ b, type, name }) }, console: { log() {} },
  };
  vm.createContext(ctx);
  vm.runInContext((more || {}).code || code, ctx);
  if (!(more || {}).code) ctx['這一團'].聯絡信箱 = MAIL; // 公開的範本是空白的，團主自己填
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
  assert.match(src.產品名稱, /^【測試】/); // 試完才清得掉
  assert.match(out, /1 個英文字母 A～Z/);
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

const CODE = '一滴成島 💧 群內優先 驗證碼';
const VIP = { 團名: '測試勳章', 款式: [['三個一組', 195]], 款式說明: '一組 3 個', 單位: '組', 每人上限: 1, 總數: 180, VIP驗證碼: 'Drop島2027' };

test('VIP：第一頁只有驗證碼，不對就不能往下；不分大小寫', () => {
  const { form, err } = run(newEnv(), VIP);
  assert.strictEqual(err, '');
  assert.deepStrictEqual(form.items.map((i) => [i.type, i.title]).slice(0, 3), [['text', CODE], ['page', '下單資料'], ['text', '姓名']]);
  const c = form.items[0];
  assert.strictEqual(c.required, true);
  assert.deepStrictEqual(['Drop島2027', ' drop島2027 ', 'DROP島2027', 'Drop島202', 'Drop島20277', 'xDrop島2027', '', 'Drop島 2027'].map((x) => c.valid.test(x)), [true, true, true, false, false, false, false, false]);
  // 驗證碼不能寫在客人看得到的字裡
  assert.ok(![form.title, form.description, form.done, form.closed].concat(form.items.map((i) => i.title + i.help)).some((t) => /島2027/i.test(t)));
});

test('每人限購 1 組：不問數量；每個帳號只能填一次；說明寫清楚額滿規則', () => {
  const real = run(newEnv(), Object.assign({}, VIP, { 測試: false }));
  assert.deepStrictEqual([real.form.one, real.form.again, real.form.pub], [true, false, false]);
  assert.ok(!real.form.items.some((i) => i.title === '數量'));
  assert.match(real.form.description, /・一組 \$195＋包材 5 元＋運費 39 元，取貨時付 \$239/);
  assert.match(real.form.items.find((i) => i.title === '款式').help, /^一組 3 個。一組 \$195＋包材 5 元＋好賣\+運費 39 元，取貨時付 \$239$/);
  assert.match(real.form.description, /每人限購 1 組。共 180 組/);
  assert.match(real.form.description, /前 180 份成立.*同一支手機只算最早/);
  assert.match(real.form.description, /會在 LINE 社群公告名單.*名單上有您，才算買到/);
  assert.ok(!/填「無」/.test(real.form.items.find((i) => i.title === 'LINE 社群暱稱').help), 'VIP 都在社群裡');
  assert.ok(!/https?:/.test(real.form.done), '填完先等名單，不要給查詢網址');
  assert.ok(!/第一波/.test(real.form.done));
  assert.match(real.form.done, /前 180 名[\s\S]*信箱[\s\S]*貨到付款[\s\S]*黑名單/);
  assert.match(real.form.closed, /名單上有您才算買到/);
  assert.match(real.out, /回覆副本.*一律/);
  assert.match(real.out, /工作表名稱：匯入名單/);
  assert.match(real.out, /回覆限制.*填 180/);
  const t = run(newEnv(), VIP);
  assert.deepStrictEqual([t.form.one, t.form.pub], [true, true]);
  assert.match(t.out, /填 2 →/);
});

test('客人看得到的字：一律用「您」；有問題寄信給表單管理員，不寫私訊團主', () => {
  const ask = '有問題請寄 Email 至 ' + MAIL + '（表單管理員）';
  [{}, VIP, Object.assign({}, VIP, { VIP驗證碼: '' })].forEach((m) => {
    const { ctx } = run(newEnv(), m);
    const g = Object.assign(ctx['這一團'], { 第二波數量: 60 });
    [false, true].forEach((second) => {
      const t = ctx.formText_(g, second);
      const closed = ctx.closedText_(g, second);
      const all = JSON.stringify(t) + closed + ctx.postText_(g, [{ sec: 1.8e9, name: '測試甲', tel: '0900000501' }], second);
      assert.ok(!/[你妳]|私訊/.test(all), (all.match(/.{12}([你妳]|私訊).{12}/) || [])[0]);
      [t.description, t.done, closed].forEach((x) => assert.ok(x.includes(ask), x));
    });
  });
});

test('聯絡信箱沒填、填錯會停下來，不會建出沒有聯絡方式的表單', () => {
  ['', '  ', 'abc', 'a@b', 'a b@example.com', undefined].forEach((v) => {
    const r = run(newEnv(), { 聯絡信箱: v });
    assert.match(r.err, /聯絡信箱/);
    assert.strictEqual(r.form, undefined);
  });
});

test('限購 1 組的訂單：同步後是 1 組 $195、取貨付 $239，不會卡在要處理', () => {
  const E = newEnv();
  const { form, out, ctx } = run(E, VIP);
  connect(E, printed(out));
  form.fill(0, { [CODE]: 'drop島2027', 姓名: '測試甲', 電話: '0900000501', '脆 ID': '@demo_id', 'LINE 社群暱稱': '小測試', 款式: '三個一組 $195' });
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
const man = (n, more) => Object.assign({ [CODE]: 'drop島2027', 姓名: '測試' + n, 電話: '09000006' + String(n).padStart(2, '0'), '脆 ID': 'demo_' + n, 'LINE 社群暱稱': '無', 款式: '三個一組 $195' }, more);
const tabOf = (E, form, name) => { const ss = Object.values(E.files).find((f) => f.getSheets().includes(form.sheet)); const s = ss.getSheetByName(name); return s ? s.getDataRange().getValues() : null; };
const fSync = (E) => { const r = E.call(E.owner, 'sync').report.find((x) => x.product === 'F'); assert.ok(r.ok && r.verified, r.message); return E.gas.readOrders_().rows; };
const posted = (E, form, tab) => tabOf(E, form, tab || '公告名單').map((r) => String(r[0]));
const tails = (E, form, tab) => posted(E, form, tab).filter((x) => /^\d+｜/.test(x)).map((x) => x.split('｜').pop());
/** 建好、接上系統、第 1～n 個人填好 */
const start = (n, g) => { const E = newEnv(); const r = run(E, Object.assign({}, VIP, LAST, g)); connect(E, printed(r.out)); for (let i = 1; i <= n; i++) r.form.fill(i, man(i)); return Object.assign(r, { E, 名單: () => r.ctx['公告名單'](), 開放: () => r.ctx['開放給大家'](), g: r.ctx['這一團'] }); };

test('公告名單：照送出時間排前幾名；手機重複、多收的不進系統；公告只有時間、姓、末 3 碼', () => {
  const { E, form, 名單 } = start(0);
  form.fill(1, man(1, { 姓名: '歐陽小明' }));
  form.fill(2, man(2, { 姓名: '=1+1' })); // 亂填公式也不能壞掉
  form.fill(3, man(1, { 姓名: '歐陽小明', email: 'second@gmail.com' })); // 同一個人換帳號再填
  [4, 5, 6, 7, 8].forEach((n) => form.fill(n, man(n)));
  const log = 名單();
  assert.match(log, /共 5 名（這次新增 5 名）/);
  assert.match(log, /這幾份不算[^\n]*\n\d+\/\d+ [\d:]+｜歐陽○○｜601\n/);
  assert.match(log, /多收了 2 份/);
  assert.match(log, /貼到 LINE 社群/);
  assert.deepStrictEqual(tails(E, form), ['601', '602', '604', '605', '606']);
  const post = posted(E, form).join('\n');
  assert.match(post, /^【測試勳章】前 5 名名單\n/);
  assert.match(post, /\n1｜\d+\/\d+ \d\d:\d\d:\d\d｜歐陽○○｜601\n2｜/);
  assert.match(post, /取貨時付 \$239[\s\S]*黑名單[\s\S]*可以再填一次/);
  assert.ok(!/小明|測試\d|@|09\d{8}|demo_/.test(post), '不可以有全名、Email、完整手機、社群帳號');
  assert.ok(!JSON.stringify(tabOf(E, form, '匯入名單')).includes('島2027'), '驗證碼不用放進系統讀的那一頁');
  const F = E.gas.F;
  const rows = fSync(E);
  assert.deepStrictEqual(rows.map((r) => r[F.orderId]), ['F-0001', 'F-0002', 'F-0003', 'F-0004', 'F-0005']);
  assert.deepStrictEqual(rows.map((r) => r[F.phone]), ['0900000601', '0900000602', '0900000604', '0900000605', '0900000606']); // 開頭的 0 還在
  assert.strictEqual(rows[1][F.name], '=1+1');
  assert.ok(rows.every((r) => r[F.expected] === 200 && r[F.payStatus] === '下單成功' && r[F.formTime]));
});

test('再執行一次公告名單：不會重複，順序不變；回應試算表被排序也不影響', () => {
  const { E, form, 名單 } = start(3);
  assert.match(名單(), /還差 2 名.*改成 5/);
  const a = JSON.stringify(tabOf(E, form, '匯入名單'));
  fSync(E);
  form.sheet.data = [form.sheet.data[0]].concat(form.sheet.data.slice(1).reverse());
  assert.match(名單(), /共 3 名（這次新增 0 名）/);
  assert.strictEqual(JSON.stringify(tabOf(E, form, '匯入名單')), a);
  [4, 5].forEach((n) => form.fill(n, man(n)));
  名單();
  assert.strictEqual(fSync(E).length, 5);
});

test('第二波：沒買到的 VIP 要重填才算、沒有優先；買過的不能再填，換帳號也不算', () => {
  const { E, form, 名單, 開放, g } = start(7); // 1～5 買到，6、7 沒買到
  assert.throws(開放, /第二波數量/);
  g.第二波數量 = 2;
  assert.throws(開放, /先執行「公告名單」/);
  名單();
  const before = fSync(E).map((r) => r.slice(0, 8).join());
  assert.throws(() => form.fill(6, man(6)), /已經填過/); // 開放之前還不能重填
  const first = posted(E, form);
  form.acc = false; // 正式的時候：收滿就自己關了
  const log = 開放();
  assert.strictEqual(form.acc, false, '改完字要關回去，等團主調好上限自己打開');
  assert.match(form.closed, /脆和 LINE 社群公告/);
  assert.match(log, /買到的 5 位：不能再填/);
  assert.match(log, /沒買到的 2 份：舊的不算/);
  assert.match(log, /回覆限制改成 7 /); // 第一波 5 份還在＋第二波 2 份
  assert.ok(!form.items.some((i) => /驗證碼|下單資料/.test(i.title)));
  assert.match(form.description, /每人限購 1 組。這次開放 2 組/);
  assert.match(form.description, /第一波買到的人不能再買。第一波沒買到的人可以再填一次/);
  assert.ok([form.description, form.done, form.closed].every((t) => /脆和 LINE 社群/.test(t)), '沒加社群的人要看得到名單');
  assert.match(form.items.find((i) => i.title === 'LINE 社群暱稱').help, /沒有加入就填「無」/);

  // Google 對填過的帳號顯示的就是送出後那段字：第一波買到的人不能看了以為沒買到
  assert.match(form.done, /還不代表買到[^\n]*\n第一波名單上已經有您的，就是買到了，不用再填/);

  const later = (m) => new Date(Date.now() + m * 6e4);
  assert.throws(() => form.fill(1, man(1)), /已經填過/); // 買過的帳號，Google 就擋下來
  form.fill(31, man(31, { at: later(1) })); // 新的人先填
  form.fill(32, man(1, { at: later(2), email: 'again@gmail.com' })); // 買過的人換帳號、同一支手機
  form.fill(6, man(6, { at: later(3) })); // 沒買到的 VIP 重填
  form.fill(33, man(33, { at: later(4) }));
  g.第二波數量 = 0; // 重貼電腦上的檔案，數量變回 0
  assert.throws(名單, /第二波數量/);
  assert.strictEqual(tabOf(E, form, '公告名單（第二波）'), null, '停下來時不能先寫出 0 名的公告');
  g.第二波數量 = 2;
  const l2 = 名單();
  assert.match(l2, /第二波的名單排好了，共 2 名（這次新增 2 名）/);
  assert.match(l2, /這幾份不算[^\n]*\n[^\n]*｜601\n/);
  assert.match(l2, /多收了 1 份/);
  assert.match(l2, /共 7 筆/);
  assert.match(l2, /貼到脆和 LINE 社群/);
  const W2 = '公告名單（第二波）';
  assert.ok(l2.includes('「' + W2 + '」那一頁'));
  assert.deepStrictEqual(posted(E, form), first, '第一波的公告要留著，不能被第二波蓋掉');
  assert.match(posted(E, form, W2)[0], /第二波前 2 名名單/);
  assert.deepStrictEqual(tails(E, form, W2), ['631', '606']); // 只列第二波，照時間；沒重填的 7 號不在
  const F = E.gas.F;
  const rows = fSync(E);
  assert.deepStrictEqual(rows.slice(0, 5).map((r) => r.slice(0, 8).join()), before);
  assert.deepStrictEqual(rows.slice(5).map((r) => [r[F.orderId], r[F.phone], r[F.expected]]), [['F-0006', '0900000631', 200], ['F-0007', '0900000606', 200]]);
  assert.throws(開放, /已經開放過了/); // 不小心再按，第二波的人不會被當成第一波
  assert.strictEqual(form.getResponses().length, 9);
});

test('第二波：做到一半斷線，再執行一次會接著做；沒買到的人兩個帳號都填過，兩個都能再填', () => {
  const { form, 名單, 開放, g } = start(6);
  form.fill(8, man(6, { email: 'six-b@gmail.com' })); // 6 號沒買到，換帳號又填一份
  名單();
  g.第二波數量 = 3;
  const del = form.deleteResponse;
  form.deleteResponse = () => { throw new Error('斷線'); };
  assert.throws(開放, /斷線/);
  form.deleteResponse = del;
  assert.match(開放(), /沒買到的 2 份/);
  assert.strictEqual(form.getResponses().length, 5);
  form.fill(6, man(6, { at: new Date(Date.now() + 6e4) }));
  assert.match(名單(), /共 1 名（這次新增 1 名）[\s\S]*還差 2 名.*改成 8/);
});

test('正式表單有人填以後，不小心又按到「建立表單」：不會多建一張，原本的還找得到', () => {
  const { form, ctx, 名單 } = start(0);
  form.fill(1, man(1));
  assert.throws(() => ctx['建立表單'](), /有人填了.*是不是「公告名單」/);
  assert.match(名單(), /共 1 名/);
});

test('團主自己改過表單：驗證碼那題改了標題，照樣拿得掉；姓名那幾題改了標題，會停下來說是哪一題', () => {
  const { form, 名單, 開放, g } = start(6);
  const code = form.items[0], name = form.items.find((i) => i.title === '姓名');
  code.title = '團主改的標題';
  name.title = '真實姓名';
  assert.throws(名單, /找不到這幾題：姓名/);
  g.第二波數量 = 1;
  assert.throws(開放, /找不到這幾題：姓名/);
  assert.strictEqual(form.getResponses().length, 6); // 停下來時什麼都還沒動
  name.title = '姓名';
  名單();
  const n = form.items.length;
  assert.match(開放(), /拿掉的題目：團主改的標題/);
  assert.ok(!form.items.includes(code) && form.items.length === n - 2, '只拿掉驗證碼和換頁');
  assert.strictEqual(form.items[0].title, '姓名');
});

test('有人取消要遞補：總數加 1，下一位排進來，前面不變', () => {
  const { E, form, 名單, g } = start(7);
  名單(); fSync(E);
  g.總數 = 6;
  assert.match(名單(), /共 6 名（這次新增 1 名）/);
  assert.deepStrictEqual(tails(E, form), ['601', '602', '603', '604', '605', '606']);
  assert.strictEqual(fSync(E).length, 6);
});

test('測試表單：兩個帳號就試得到整個流程', () => {
  const { form, out, 名單, 開放, g } = start(2, { 測試: true });
  assert.strictEqual(form.one, true);
  assert.match(out, /測試怎麼試（要 2 個 Google 帳號/);
  assert.match(名單(), /共 1 名[\s\S]*多收了 1 份/);
  g.第二波數量 = 1;
  assert.match(開放(), /回覆限制改成 2 /);
  assert.throws(() => form.fill(1, man(1)), /已經填過/);
  form.fill(2, man(2, { at: new Date(Date.now() + 6e4) }));
  assert.match(名單(), /第二波的名單排好了，共 1 名/);
});

test('公告名單：沒人填、換了專案、名單被改過，都會停下來說原因', () => {
  const { E, form, ctx, 名單 } = start(0);
  assert.throws(名單, /還沒有人填/);
  [1, 2].forEach((n) => form.fill(n, man(n)));
  名單();
  const ss = Object.values(E.files).find((f) => f.getSheets().includes(form.sheet));
  ss.getSheetByName('匯入名單').data[1][0] = '昨天';
  assert.throws(名單, /第 2 列的時間看不懂/);
  ctx['這一團'].團名 = '別團';
  assert.throws(名單, /找不到正式表單「別團」/);
  const b = run(newEnv());
  assert.throws(() => b.ctx['公告名單'](), /沒有填「總數」/);
});

test('大量：205 份、同一秒送出、跨年：180 名＋不算 4＋多收 21，一個都沒漏', () => {
  const { E, form, 名單 } = start(0, { 總數: 180 });
  const t0 = Date.UTC(2026, 11, 31, 15, 59, 0);
  for (let n = 0; n < 205; n++) form.fill(n, man(n, { 電話: '09' + String(10000000 + (n % 50 === 49 ? 0 : n)), at: new Date(t0 + Math.floor(n / 3) * 1000 + (n % 3) * 100) }));
  const log = 名單();
  assert.match(log, /共 180 名/);
  assert.match(log, /多收了 21 份/);
  assert.strictEqual((log.match(/｜000/g) || []).length, 4);
  assert.strictEqual(tails(E, form).length, 180);
  assert.ok(posted(E, form).join('\n').length < 10000, 'LINE 一則最多 10000 字');
  assert.strictEqual(fSync(E).length, 180);
});

test('只留姓：複姓、英文、空白', () => {
  const { ctx } = run(newEnv());
  assert.deepStrictEqual(['林小明', '歐陽小明', '歐陽', ' 張 簡大同', 'amy chen', '', '𠮷田'].map((x) => ctx.surname_(x)), ['林○○', '歐陽○○', '歐○○', '張簡○○', 'A○○', '（沒寫）', '𠮷○○']);
  assert.strictEqual(ctx.when_(Date.UTC(2026, 11, 31, 16, 0, 5) / 1000), '1/1 00:00:05'); // 台灣時間，跨年
});

test('照片放在最上面，不會變成回應的一欄', () => {
  const { form, err } = run(newEnv(), Object.assign({ code: code.replace('var 照片 = ``', 'var 照片 = `\nQUJD\nREVG\n`'), 聯絡信箱: MAIL }, VIP));
  assert.strictEqual(err, '');
  assert.deepStrictEqual([form.items[0].type, form.items[0].title, String(form.items[0].blob.b), form.items[0].blob.type], ['image', '測試勳章', 'ABCDEF', 'image/jpeg']);
  assert.deepStrictEqual(form.sheet.getDataRange().getValues()[0], ['時間戳記', '電子郵件地址', CODE, '姓名', '電話', '款式', '脆 ID', 'LINE 社群暱稱', '備註']);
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
      connect(E, Object.assign(printed(out), { 產品名稱: g.團名 })); // 試用表單演的是正式的團，名稱沒有「【測試】」
      form.fill(1, Object.assign({}, a, { at: new Date(), raw: true }));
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
