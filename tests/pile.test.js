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
assert.deepStrictEqual(Array.from(pile.group(rf).map((g) => g.name + '=' + g.items.length)), ['一組20條 ×1=1', '一組10條 ×1=2', '放退款的=2']);
assert.ok(rf.slice().sort(pile.cmp).slice(-2).every((x) => x.refund), '序號也排最後');
assert.strictEqual(pile.item(rf[4]), '一組20條 ×1');
['', '0', undefined].forEach((v) => assert.strictEqual(pile.name({ variant: '一組10條', qty: 1, refund: v }), '一組10條 ×1'));
console.log('分堆規則：通過');
