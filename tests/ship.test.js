// 出貨時間：網頁（common.js 的 GB.ship）和後端（Code.gs）算出來要一樣：node tests/ship.test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const store = { getItem: () => null, setItem() {}, removeItem() {} };
const win = { localStorage: store, sessionStorage: store, location: { search: '', hash: '', href: '', pathname: '/' }, navigator: { userAgent: '' }, addEventListener() {} };
win.window = win;
win.top = win.self = win;
win.document = { addEventListener() {}, querySelector: () => null, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), body: {}, documentElement: { style: {} } };
Object.assign(win, { URLSearchParams, URL, console, setTimeout, clearTimeout });
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../docs/assets/common.js'), 'utf8'), win);

const { gas } = require('./gas-mock').createEnv();
const S = win.GB.ship;
const same = (a, b, why) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), why);
same(S.HOLIDAYS, gas.HOLIDAYS, '兩邊的國定假日要一樣');
for (let d = '2026-12-15'; d <= '2027-12-31'; d = S.add(d, 1)) {
  same(S.arrive(d), gas.arriveOf_(d), d);
  ['2026-12-15', S.add(d, -1), S.add(d, -2), S.add(d, -9)].forEach((t) => same(S.dates(d, S.arrive(d), t), gas.planDates_(d, gas.arriveOf_(d), t), d + ' ' + t));
}
same(S.holidays('2026-12-31', '2027-01-03'), ['元旦']);
same(S.text('2026-12-28'), '12/28（一）');
same(S.pickBy('2026-12-30'), '2027-01-05');
console.log('出貨時間：通過');
