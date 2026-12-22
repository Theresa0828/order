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
// ③ 分批的步驟：整團一起算，手機、門市還沒好的也算「還沒回覆」
same([['none', true], ['wait', true], ['wait', false], ['no', true], ['yes', true], ['yes', false]].map((x) => S.kind(...x)), ['wait', 'wait', 'wait', 'no', 'fix', 'yes']);
const team = (yes, wait, no, fix) => ({ yes, wait, no: no || 0, fix: fix || 0 });
const plan = S.dates('2026-12-25', '2026-12-28', '2026-12-22'); // 12/23 分批
same([S.step(team(0, 50), null, '2026-12-22'), S.step(team(0, 50), plan, '2026-12-22')], [0, 1]); // 沒有人核對手機也能選日期、開始問
same(S.step(team(1, 49), plan, '2026-12-22'), 1, '只有一個人回覆，不能說可以分批了');
same([S.step(team(1, 49), plan, '2026-12-23'), S.step(team(1, 49), plan, '2026-12-22', true), S.step(team(46, 0, 4), plan, '2026-12-22')], [2, 2, 2]); // 分批日到了、按現在就分批、都回了
same([S.step(team(0, 49, 1), plan, '2026-12-23'), S.step(team(0, 0, 1, 3), plan, '2026-12-23')], [1, 1]); // 沒有一筆能排，就不到第 3 步
same([S.step(team(0, 0, 5), plan, '2026-12-22'), S.step(team(9, 9), plan, '2026-12-26')], [0, 0]); // 都不方便、日期過了：重選
// 跨年、跨月：12/31 選 1/4 寄（1/1 元旦）→ 1/2 分批、1/1 回覆截止；1/4 過了就要重選
const ny = S.dates('2027-01-04', S.arrive('2027-01-04'), '2026-12-31');
same([ny.batchOn, ny.askBy, ny.arrive], ['2027-01-02', '2027-01-01', '2027-01-06']);
same([S.step(team(1, 1), ny, '2026-12-31'), S.step(team(1, 1), ny, '2027-01-02'), S.step(team(1, 1), ny, '2027-01-04'), S.step(team(1, 1), ny, '2027-01-05')], [1, 2, 2, 0]);
same([S.arrive('2026-12-31'), S.arrive('2026-12-24'), S.pickBy(S.arrive('2027-01-29'))], ['2027-01-03', '2026-12-27', '2027-02-06']); // 1/31 到店、2/6 前取；元旦、行憲紀念日不配送；取貨期限跨月
// 寄出日選在 12/25（國定假日）：當天不收件，從 12/26 起算
same(S.arrive('2026-12-25'), '2026-12-28');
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
