// 分堆規則（docs/assets/common.js 的 GB.pile）：node tests/pile.test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const store = { getItem: () => null, setItem() {}, removeItem() {} };
const win = { GB_CONFIG: {}, CONFIG: {}, localStorage: store, sessionStorage: store, location: { search: '', hash: '', href: '', hostname: 'localhost' }, navigator: { userAgent: '' }, addEventListener() {}, matchMedia: () => ({ matches: false }) };
win.window = win;
win.document = { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), body: {}, documentElement: {} };
Object.assign(win, { URLSearchParams, URL, console, setTimeout, clearTimeout });
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../docs/assets/common.js'), 'utf8'), win);
const { pile } = win.GB;

const many = (product, spec) => [].concat(...spec.map(([variant, n, qty]) => Array.from({ length: n }, () => ({ product, variant, qty: qty || 1 }))));
const groups = (xs) => { pile.learnAll(xs); return pile.group(xs).map((g) => g.name + '=' + g.items.length).join(' / '); };

// 漏填產品名稱、選到「選項 2」：和別人同一堆；條數多的仍在前面
assert.strictEqual(groups(many('A', [['飄帶迷你款吊飾・一組10條', 160], ['飄帶迷你款吊飾・一組20條', 22], ['一組10條', 1], ['選項 2・一組10條', 1]])), '一組20條 ×1=22 / 一組10條 ×1=162');
// 數量不同還是分開
assert.strictEqual(groups(many('A', [['飄帶迷你款吊飾・一組10條', 9], ['飄帶迷你款吊飾・一組10條', 2, 2]])), '一組10條 ×2=2 / 一組10條 ×1=9');
// 真的有不同款式：完全不動，漏填的也自己一堆（不知道他要哪一款）
[['黑色手環款・單個', '白色手環款・單個'], ['M・單個', 'L・單個'], ['M', 'L']].forEach(([a, b]) => {
  assert.strictEqual(pile.learnAll(many('C', [[a, 20], [b, 3], ['單個', 1]])), undefined);
  assert.strictEqual(pile.group(many('C', [[a, 20], [b, 3], ['單個', 1]])).length, 3, a);
});
// 前面那段是尺寸、數量，不是產品名稱：不動
assert.ok(groups(many('A', [['M・單個', 20], ['單個', 1]])).includes('M・單個 ×1=20'));
assert.ok(groups(many('A', [['一組10條裝・貼紙', 20]])).includes('一組10條裝・貼紙'));
assert.ok(groups(many('A', [['黑色款式：2・白色款式：1', 20], ['白色款式：1', 2]])).includes('黑色款式：2・白色款式：1 ×1=20'));
// 只有少數人多出一段（加購）：不動
assert.strictEqual(groups(many('A', [['刺青貼紙組・加購', 2], ['加購', 9]])).split(' / ').length, 2);
// 要放退款的：每包錢不同，自己一堆、排最後，不管買了幾條
const rf = many('A', [['一組10條', 3], ['一組20條', 2]]);
rf[4].refund = '21'; rf[0].refund = 100;
pile.learnAll(rf);
assert.deepStrictEqual(Array.from(pile.group(rf).map((g) => g.name + '=' + g.items.length)), ['一組20條 ×1=1', '一組10條 ×1=2', '最後包的=2']);
assert.ok(rf.slice().sort(pile.cmp).slice(-2).every((x) => x.refund), '序號也排最後');
assert.strictEqual(pile.item(rf[4]), '一組20條 ×1');
['', '0', undefined].forEach((v) => assert.strictEqual(pile.name({ variant: '一組10條', qty: 1, refund: v }), '一組10條 ×1'));
// 同一團下兩筆、合成一包的：也是最後包；沒合的不受影響
const jo = many('A', [['一組10條', 2], ['一組20條', 2]]).map((o, i) => Object.assign(o, { orderId: 'A-000' + i, batch: '', packedAt: i < 3 ? 'x' : '', refund: i === 1 ? '21' : '' }));
[1, 3].forEach((i) => { jo[i].join = 'A-0001+A-0003'; });
const ps = pile.parcels(jo);
assert.deepStrictEqual(Array.from(ps, (x) => x.orderId), ['A-0000', 'A-0001', 'A-0002']);
assert.strictEqual(pile.item(ps[1]), '一組10條 ×1＋一組20條 ×1');
assert.deepStrictEqual([ps[1].refund, ps[1].packedAt, pile.size(ps[1]), pile.last(ps[1])], [21, '', 30, true], '有一筆沒包好，整包就還沒包好');
assert.strictEqual(jo[1].also, undefined, '不能改到原本的訂單');
assert.deepStrictEqual(Array.from(pile.group(ps), (g) => g.name + '=' + g.items.length), ['一組20條 ×1=1', '一組10條 ×1=1', '最後包的=1']);
jo[3].batch = 'A1'; // 資料被改壞、不在同一批：不能當成同一包
assert.strictEqual(pile.parcels(jo).length, 4);
// 取貨時商品金額收幾份、多匯的還要退多少（完整比對在 wish.test.js）
const two = [{ orderId: 'A-1', noCut: '是' }, { orderId: 'A-2', noCut: '是' }];
assert.deepStrictEqual([pile.units(two), pile.extra(two, two[0], 21, 21), pile.extra(two, two[1], 21, 21)], [1, 0, 21], '兩筆都沒先扣：抵一份、退一份');
assert.strictEqual(pile.units([{ orderId: 'A-1', deliver: '面交', noCut: '是' }]), 0, '面交沒有最低金額');
// 團主自己備註寫到多匯：不用勾、不用填金額，一定排最後包
const ov = many('A', [['一組20條', 5]]);
ov[0].noteInternal = '他多匯 50'; ov[1].noteCustomer = '多 匯 100 元，出貨時退'; ov[2].noteInternal = '【好賣+退件：退款問題】 已聯絡'; ov[3].buyerNote = '我多匯了'; ov[4].noteInternal = '已私訊';
assert.deepStrictEqual(Array.from(pile.group(ov), (g) => g.name + '=' + g.items.length), ['一組20條 ×1=3', '最後包的=2'], '客人自己寫的、好賣+退件的原因不算');
assert.ok(ov.slice().sort(pile.cmp).slice(-2).every(pile.over), '序號也排最後');
assert.deepStrictEqual([pile.noMoney(ov[0]), pile.noMoney(Object.assign({ refund: '50' }, ov[0]))], [true, false]);
assert.strictEqual(pile.over({ orderId: 'A-1', deliver: '面交', noteInternal: '多匯 21', noCut: '是' }), false, '沒先扣的 21 已經抵掉，不用再退');
// 兩筆裝一包：抵得掉的不提醒；多匯超過 21、或兩筆都沒先扣（只抵得掉一筆）的，還有錢要退，要提醒
const pk = (n1, more1, n2, more2) => pile.noMoney(Object.assign({ orderId: 'A-1', noteInternal: n1, also: [Object.assign({ orderId: 'A-2', noteInternal: n2 }, more2)] }, more1));
const cutBy = (n) => ({ noCut: '是', amountCheck: '不符（多 ' + n + '）' });
assert.strictEqual(pk('', {}, '多匯 21', cutBy(21)), false);
assert.strictEqual(pk('', {}, '多匯 71', cutBy(71)), true, '抵掉 21，還要退 50');
assert.strictEqual(pk('多匯 21', cutBy(21), '多匯 21', cutBy(21)), true, '兩筆都沒先扣，還要退 21');
assert.strictEqual(pk('', {}, '多匯 71', Object.assign({ refund: '' }, cutBy(71))), true);
// 在問、在估計、請他補錢的，不是多匯
['問他匯多少', '匯多久了', '差不多 50 元到', '還要多付 21', '請多匯 21 補差額', '請他多匯 21', '要多收 50 元'].forEach((v) => assert.strictEqual(pile.over({ noteInternal: v }), false, v));
['他匯多了', '匯多 50', '要多匯的錢放包裹', '多匯多少要問他', '差不多多匯 50', '多匯，要他給帳號'].forEach((v) => assert.strictEqual(pile.over({ noteInternal: v }), true, v));
assert.strictEqual(pile.last({ over: true, qty: 1 }), true, '出貨幫手只拿到是或否');
// 多匯的各種寫法；數字後面接「組、條、月」等的是在講數量或日期，不算
const says = (v) => pile.over({ noteInternal: v });
['多匯 50', '匯多了', '溢匯', '溢繳 50', '溢付', '多付', '多轉50', '多繳 50', '匯款多了 50', '轉多了', '退款', '要退', '退他 50', '退他 50 元', '退給她５０', '退還 50', '退 $50', '退NT$50', '還他 50', '退他錢', '退差額', '多 50 元', '多給 50 元', '多收了 21 塊']
  .forEach((v) => assert.strictEqual(says(v), true, v));
['', '已私訊', '匯款多久了', '匯款多少', '退 2 組', '退他 12 條', '退 12/25 再說', '還他 2 個', '還 50 筆沒對', '多 2 組', '多買 50', '多給一張貼紙', '少匯 50 元，請補匯', '少 21 元', '退貨', '12/25 還沒回', '他多久會到', '還沒匯 50 元']
  .forEach((v) => assert.strictEqual(says(v), false, v));
console.log('分堆規則：通過');
