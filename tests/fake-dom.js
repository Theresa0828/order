// 測試用的假瀏覽器（不用裝東西）：記得住子元素、文字、按鈕。用在 refresh.test.js、expiry.test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '../docs', f), 'utf8');
const COMMON = read('assets/common.js');
const VER = (COMMON.match(/const VER = '([\w.-]+)'/) || [])[1];
const html = (v) => '<script src="assets/common.js?v=' + v + '"></script>';
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };

// 最小的假網頁：記得住子元素和文字
class Node {
  constructor(tag) { this.tag = tag; this.tagName = String(tag || '').toUpperCase(); this.style = { setProperty() {} }; this.kids = []; this.on = {}; this.cls = new Set(); this.attrs = {}; this.offsetWidth = 0;
    this.classList = { add: (c) => this.cls.add(c), remove: (c) => this.cls.delete(c), toggle: (c, on) => { if (on === undefined ? !this.cls.has(c) : on) this.cls.add(c); else this.cls.delete(c); }, contains: (c) => this.cls.has(c) }; }
  set className(v) { this.cls = new Set(v.split(' ')); }
  set textContent(v) { this.kids = [v]; }
  get textContent() { return this.kids.map((k) => (typeof k === 'string' ? k : k.textContent)).join(''); }
  get parentElement() { return this.parent || null; }
  get dataset() { return Object.fromEntries(Object.keys(this.attrs).filter((k) => k.startsWith('data-')).map((k) => [k.slice(5), this.attrs[k]])); }
  set value(v) { this.val = String(v); }
  get value() { return this.val !== undefined ? this.val : this.tag === 'textarea' ? this.textContent : this.tag === 'select' ? (this.kids.find((k) => k.selected) || this.kids[0] || { value: '' }).value : ''; }
  get firstChild() { return this.kids[0] || null; }
  setAttribute(k, v) { this.attrs[k] = v; }
  getAttribute(k) { return this.attrs[k]; }
  appendChild(c) { c.parent = this; this.kids.push(c); return c; }
  append(...cs) { cs.forEach((c) => this.appendChild(typeof c === 'string' ? text(c) : c)); }
  prepend(c) { c.parent = this; this.kids.unshift(c); }
  removeChild(c) { this.kids = this.kids.filter((k) => k !== c); }
  remove() { if (this.parent) this.parent.removeChild(this); }
  addEventListener(k, f) { (this.on[k] = this.on[k] || []).push(f); }
  click() { (this.on.click || []).forEach((f) => f({ target: this, currentTarget: this, preventDefault() {} })); }
  replaceWith(c) { if (this.parent) { const i = this.parent.kids.indexOf(this); c.parent = this.parent; this.parent.kids[i] = c; } }
  contains(c) { return c === this || this.all().includes(c); }
  scrollIntoView() {}
  getBoundingClientRect() { return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }; }
  focus() {}
  closest() { return null; }
  all() { return this.kids.flatMap((k) => (k instanceof Node ? [k, ...k.all()] : [])); }
  get isConnected() { return this.top ? true : !!this.parent && this.parent.isConnected; }
  has(sel) { return sel.split(',').some((s) => { const p = s.trim().split(' '); const m = p.pop().match(/^([a-z]*)((?:[.#][\w-]+)*)/i); return (!m[1] || m[1] === this.tag) && (m[2].match(/[.#][\w-]+/g) || []).every((x) => (x[0] === '.' ? this.cls.has(x.slice(1)) : this.attrs.id === x.slice(1))) && (!p.length || (() => { let q = this.parent; while (q) { if (q.has(p.join(' '))) return true; q = q.parent; } return false; })()); }); }
  querySelectorAll(sel) { return this.all().filter((k) => k.has(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
const text = (s) => { const n = new Node('#text'); n.kids = [String(s)]; return n; };

/** ua、touch＝哪一種手機；cfg＝config.js；hash＝網址 # 後面；google＝Google 登入的程式。
 *  打開一頁。session＝這個分頁的儲存空間（null＝被封鎖）；live＝線上的網頁；now＝現在的時間 */
function open(o = {}) {
  const session = o.session === undefined ? {} : o.session;
  const p = { reloads: 0, asked: [], went: [], urls: [], now: o.now || 1e12, live: o.live || (() => html(VER)), hidden: false };
  const body = new Node('body'); body.top = true;
  const on = {}, docOn = {};
  const add = (m) => (k, f) => { (m[k] = m[k] || []).push(f); };
  const box = (s) => ({ getItem: (k) => (k in s ? s[k] : null), setItem: (k, v) => { s[k] = String(v); }, removeItem: (k) => { delete s[k]; } });
  const doc = { body, head: new Node('head'), documentElement: { style: {} }, addEventListener: add(docOn), removeEventListener() {}, createElement: (t) => new Node(t), createElementNS: (n, t) => new Node(t), getElementById: (id) => body.querySelector('#' + id), createTextNode: text,
    querySelector: (s) => body.querySelector(s), querySelectorAll: (s) => body.querySelectorAll(s), get hidden() { return p.hidden; }, activeElement: body };
  const D = class extends Date { static now() { return p.now; } };
  const win = { Node, document: doc, google: o.google, navigator: { userAgent: o.ua || '', maxTouchPoints: o.touch || 0 }, localStorage: box({}), URLSearchParams, URL, console, AbortController, atob, Date: D, clearTimeout() {},
    setTimeout: (f, ms) => { if (!(ms > 1000)) setImmediate(f); return 1; }, setInterval() {}, crypto: globalThis.crypto, matchMedia: () => ({ matches: false }),
    fetch: async (u, q) => { p.asked.push([u, q.cache]); const t = await p.live(); return { ok: t !== 404, text: async () => t }; },
    APP_CONFIG: o.cfg || { API_URL: '' }, location: { origin: 'https://x.test', pathname: o.path || '/order/admin.html', search: o.search || '', hash: o.hash || '', href: o.path ? 'https://x.test' + o.path + (o.search || '') + (o.hash || '') : 'https://x.test/order/admin.html?b=A1#top', reload: () => { p.reloads++; }, assign: (u) => { p.went.push(u); }, replace: (u) => { p.went.push(u); } },
    history: { pushState() {}, replaceState(a, b, u) { p.url = u; p.urls.push(u); } }, scrollTo() {}, addEventListener: add(on), removeEventListener: (k, f) => { on[k] = (on[k] || []).filter((x) => x !== f); } };
  Object.defineProperty(win, 'sessionStorage', { get() { if (!session) throw new Error('封鎖'); return box(session); } });
  win.window = win; win.top = win; win.self = win;
  if (o.token !== null && session) session.gb_id_token = o.token || 'mock:a@example.com';
  vm.createContext(win);
  vm.runInContext(COMMON, win);
  const fire = (m) => (k, e) => (m[k] || []).forEach((f) => f(e || {}));
  return Object.assign(p, { win, GB: win.GB, body, session, doc, win_: fire(on), doc_: fire(docOn),
    show: async () => { fire(on)('pageshow', {}); await settle(); }, // 第一次打開
    leave: () => { p.hidden = true; fire(docOn)('visibilitychange'); p.now += 60e3; },
    back: async () => { p.hidden = false; fire(docOn)('visibilitychange'); await settle(); },
    bar: () => body.querySelector('.new-ver') });
}

/** 打開查詢頁。orders＝後端給的訂單；old＝沒有載入 progress.js；as＝團主預覽；board＝各團進度；community＝社群的邀請 */
async function consumerPage(orders, { old, as, board, community, session } = {}) {
  const p = open({ path: '/order/index.html', now: Date.now(), session });
  const el = (tag, id) => { const n = new Node(tag); n.attrs.id = id; p.body.appendChild(n); return n; };
  el('div', 'brand');
  p.root = el('div', 'view');
  if (as) p.GB.PREVIEW_AS = as;
  if (!old) vm.runInContext(read('assets/progress.js'), p.win);
  const settings = { hmItem: 21, hmShip: 39 };
  p.win.MockAPI = { handle: async (b) => (b.action === 'previewAs'
    ? { ok: true, preview: true, name: '王○明', email: 'a@example.com', phone: '', settings, emailOrders: orders, phoneOrders: [], board: board || null }
    : { ok: true, email: 'a@example.com', settings, orders, board: board || null, ...(community ? { community } : {}) }) };
  vm.runInContext(read('assets/consumer.js'), p.win);
  await settle();
  p.cards = () => p.root.querySelectorAll('.co').length;
  p.card = (id) => p.root.querySelectorAll('.co').filter((x) => x.textContent.includes(id))[0];
  p.lock = () => p.root.querySelector('.my-lock');
  p.press = async (t, inside) => { const x = (inside || p.body).querySelectorAll('button').filter((b) => b.textContent.includes(t))[0]; if (!x) throw new Error('找不到按鈕：' + t); x.click(); await settle(); };
  return p;
}
/** 什麼都弄好的一筆（假資料） */
const goodOrder = (more) => Object.assign({ orderId: 'A-0001', productName: '測試吊飾', variant: '紅色', qty: 1, amount: 100, expected: 100, payLast5: '00000', payStatus: '下單成功', payAsk: '', shipStatus: '未匯入',
  storeCode: '000001', storeName: '測試店', storeHint: null, storeLocked: false, storeBad: null, phoneBad: '', phoneOk: true, ship: null, packing: false, together: 1, payUnits: 1, meet: '', codItem: null, name: '王○明', phone: '0900-***-000', msgs: [], updatedAt: '' }, more);
module.exports = { read, VER, html, settle, Node, text, open, consumerPage, goodOrder };
