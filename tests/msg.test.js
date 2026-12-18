// 訊息處理狀態的規則（docs/assets/common.js 的 GB.msgState）：node tests/msg.test.js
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

const R = { 他: '消費者', 我: '團主', 舊: '已處理' };
const st = (...xs) => win.GB.msgState(xs.map((x) => (R[x] ? { r: R[x], x: '' } : { r: '狀態', x })));
assert.strictEqual(st(), '');
assert.strictEqual(st('他'), '待回覆');
assert.strictEqual(st('他', '我'), '處理中', '回覆完不會消失，要自己標處理完');
assert.strictEqual(st('他', '我', '處理完'), '處理完');
assert.strictEqual(st('他', '處理中'), '處理中', '還沒回也可以先標處理中');
assert.strictEqual(st('他', '我', '處理完', '我'), '處理完', '處理完後補一句，不會變回處理中');
assert.strictEqual(st('他', '我', '處理完', '他'), '待回覆', '他又留言就跳回來');
assert.strictEqual(st('他', '封存', '他'), '待回覆', '封存了也一樣');
assert.strictEqual(st('他', '舊'), '處理完', '舊版的「不用回覆」');
assert.strictEqual(st('他', '處理完', '處理中'), '處理中', '可以改回來');
console.log('訊息狀態規則：通過');
