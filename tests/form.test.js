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

class Item {
  constructor(type) { this.type = type; this.title = ''; }
  setTitle(t) { this.title = t; return this; } getTitle() { return this.title; }
  setHelpText(t) { this.help = t; return this; } setRequired(b) { this.required = b; return this; }
  setChoiceValues(v) { this.options = v; return this; } showOtherOption(b) { this.other = b; return this; }
  setValidation(v) { this.valid = v; return this; }
}
class Form {
  constructor(files, name, pub) { Object.assign(this, { files, name, pub, items: [], edits: true, email: false }); }
  add(t) { const i = new Item(t); this.items.push(i); return i; }
  addTextItem() { return this.add('text'); } addParagraphTextItem() { return this.add('long'); } addMultipleChoiceItem() { return this.add('choice'); }
  setTitle(t) { this.title = t; return this; } setDescription(t) { this.description = t; return this; } setConfirmationMessage(t) { this.done = t; return this; }
  setCollectEmail(b) { this.email = b; return this; } collectsEmail() { return this.email; }
  setAllowResponseEdits(b) { this.edits = b; return this; } canEditResponse() { return this.edits; }
  setIsQuiz() { return this; } setLimitOneResponsePerUser(b) { this.one = b; return this; } setShowLinkToRespondAgain() { return this; } setPublishingSummary(b) { this.summary = b; return this; }
  setPublished(b) { this.pub = b; return this; }
  getItems() { return this.items; } getEditUrl() { return 'https://example.test/edit'; } getPublishedUrl() { return 'https://example.test/view'; }
  setDestination(t, id) { // 真的 Google 會多開一個「表單回應 1」，標題＝時間戳記、電子郵件地址、每一題
    this.sheet = this.files[id].getSheets()[0];
    this.sheet.getRange(1, 1, 1, 2 + this.items.length).setValues([['時間戳記', '電子郵件地址'].concat(this.items.map((i) => i.title))]);
    return this;
  }
  /** 客人填一份：選項一定要是表單上有的 */
  fill(n, a) {
    const row = this.items.map((i) => {
      const v = a[i.title] || '';
      if (i.type === 'choice') assert.ok(i.options.includes(v), i.title + ' 沒有這個選項：' + v);
      if (i.valid) assert.ok(i.valid.test(v), i.title);
      return v;
    });
    this.sheet.appendRow([new Date(Date.now() - 864e5 + n * 6e4), a.email || 'form' + n + '@gmail.com'].concat(row));
  }
}
function run(E, more) {
  const forms = [];
  let slept = 0;
  const v = { t: null, setHelpText() { return v; }, requireTextMatchesPattern(p) { v.t = new RegExp(p); return v; }, build() { return v.t; } };
  const ctx = {
    FormApp: { create: (n, p) => { const f = new Form(E.files, n, p); forms.push(f); return f; }, createTextValidation: () => v, DestinationType: { SPREADSHEET: 1 } },
    SpreadsheetApp: { flush() {}, create: E.env.SpreadsheetApp.create, openById: (id) => { const f = E.files[id]; return (more || {}).慢 && slept < more.慢 ? { getSheets: () => [] } : f; } },
    Utilities: { sleep() { slept++; } }, console: { log() {} },
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  Object.assign(ctx['這一團'], more);
  let out = '', err = '';
  try { out = ctx['建立表單'](); } catch (e) { err = e.message; }
  return { form: forms[0], out, err, ctx };
}
const newEnv = () => { const E = createEnv(); E.gas.setup(); E.setSetting('GOOGLE_CLIENT_ID', E.CLIENT_ID); return E; };

test('建出來的表單：只收需要的、不能改回覆、沒有「其他」、沒有匯款題目；手機格式會擋', () => {
  const { form, err } = run(newEnv());
  assert.strictEqual(err, '');
  assert.deepStrictEqual(form.items.map((i) => [i.title, i.required]), [['姓名', true], ['電話', true], ['款式', true], ['數量', true], ['社群帳號', false], ['備註', false]]);
  assert.deepStrictEqual([form.edits, form.email, form.one, form.summary, form.pub], [false, true, false, false, true]);
  assert.ok(form.items.filter((i) => i.type === 'choice').every((i) => i.other === false));
  const tel = form.items[1].valid;
  assert.deepStrictEqual(['0900000001', '090000000', '09000000011', '0200000001', '0900-000001'].map((x) => tel.test(x)), [true, false, false, false, false]);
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
  const src = Object.fromEntries(out.split('\n').filter((l) => l.startsWith('　')).map((l) => { const i = l.indexOf('：'); return [l.slice(1, i), l.slice(i + 1).replace('（留空白）', '')]; }));
  assert.deepStrictEqual([src.匯款加減, src.收款方式, src['欄:Email'], src['欄:匯款末五碼']], ['+5', '取貨付款', '電子郵件地址', '']);
  const sh = E.master.getSheetByName('產品來源');
  const cols = sh.getDataRange().getValues()[0];
  Object.keys(src).forEach((k) => assert.ok(cols.includes(k), '「產品來源」沒有這一欄：' + k));
  sh.appendRow(cols.map((c) => (c === '產品代碼' ? 'F' : c === '啟用' ? '是' : src[c] === undefined ? '' : src[c])));
  E.cache.clear();

  const want = [];
  [['藍色 $450', 450], ['限定橘色 $1200', 1200]].forEach(([opt, p]) => [1, 2, 3].forEach((n) => {
    form.fill(want.length, { 姓名: '測試' + '甲乙丙丁戊己'[want.length], 電話: '090000050' + want.length, 款式: opt, 數量: String(n) });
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

results.forEach(([m, n, e]) => console.log(m, n, e ? '\n   ' + (e.stack || String(e)).split('\n').slice(0, 12).join('\n   ') : ''));
const bad = results.filter((r) => r[0] === '✘').length;
console.log('\n建表單：' + (results.length - bad) + ' / ' + results.length + ' 通過');
process.exit(bad ? 1 : 0);
