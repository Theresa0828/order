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
// 寄件編號 14 天（拿到那天算第 1 天）
same(S.noEnd({ noAt: '2026-12-20 10:00:00' }), '2027-01-02');
// 標籤倒數：常溫 24 小時作廢，剩 12 小時開始提醒；一律用台灣時間
const tw = (t) => Date.parse(t.replace(' ', 'T') + '+08:00');
const L = (now) => S.label({ printedAt: '2026-12-22 14:30:00' }, tw(now));
same(S.label({}), null);
same(S.label(undefined), null);
same([L('2026-12-22 14:30:00').rest, L('2026-12-22 14:30:00').until, L('2026-12-22 14:30:00').soon], ['還有 24 小時', '明天 14:30', false]);
same([L('2026-12-23 02:30:00').soon, L('2026-12-23 02:29:00').soon, L('2026-12-23 02:30:00').until], [true, false, '今天 14:30']);
same([L('2026-12-23 14:00:00').rest, L('2026-12-23 14:00:00').over], ['剩 30 分鐘', false]);
same([L('2026-12-23 14:30:00').over, L('2026-12-24 09:00:00').until, L('2026-12-26 09:00:00').until], [true, '昨天 14:30', '12/23 14:30']);
// 太晚交寄：晚上 8 點以後算隔天寄（12/24 晚上 9 點 → 12/28 到、1/3 前取）
same([S.sentDay(tw('2026-12-24 19:59:00')), S.sentDay(tw('2026-12-24 20:00:00')), S.sentDay(tw('2026-12-25 00:10:00'))], ['2026-12-24', '2026-12-25', '2026-12-25']);
same([S.arriveIf({ ship: '2026-12-24', arrive: '2026-12-27' }, '2026-12-25'), S.pickBy('2026-12-28')], ['2026-12-28', '2027-01-03']);
// 網頁和後端重算出來的到店日要一樣（自動算的、團主照公告填的都比）
for (let d = '2026-12-20'; d <= '2027-03-10'; d = S.add(d, 1)) {
  [S.arrive(d), S.add(d, 1), S.add(d, 9)].forEach((a) => [-3, -1, 1, 2, 6].forEach((n) => {
    const m = { ship: d, arrive: a, ans: '可以', at: '', extra: '' };
    same(S.arriveIf(m, S.add(d, n)), gas.sentMark_(m, S.add(d, n)).split('｜')[1], d + ' ' + a + ' ' + n);
  }));
}
console.log('出貨時間：通過');
