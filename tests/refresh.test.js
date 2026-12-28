// 舊分頁自己換成新版（common.js 的 checkNew）、幫手頁換人登入不留前一個人的清單（ship.js）：node tests/refresh.test.js
const vm = require('vm');
const assert = require('assert');
const { read, VER, html, settle, Node, open } = require('./fake-dom.js');

const SHIP = read('assets/ship.js');
const NEW = () => html('new1');

(async () => {
  // 1 五個 html 的 ?v= 全部一樣，而且和 common.js 的 VER 一樣（少改一個，舊分頁就不會更新，或會多更新一次）
  assert.ok(VER);
  ['index.html', 'board.html', 'admin.html', 'ship.html', 'privacy.html'].forEach((f) => {
    const vs = read(f).match(/\?v=[\w.-]+/g);
    assert.ok(vs.length >= 3, f);
    vs.forEach((v) => assert.strictEqual(v, '?v=' + VER, f + ' 的版本號要和 common.js 的 VER 一樣'));
    if (f !== 'privacy.html') assert.ok(/connect-src 'self'/.test(read(f)), f + ' 的 CSP 要允許讀自己的網頁');
  });

  // 2 版本一樣：不動
  {
    const p = open();
    await p.show(); p.leave(); await p.back();
    assert.strictEqual(p.reloads, 0);
    assert.ok(!p.bar());
    assert.strictEqual(p.asked.length, 2);
    assert.deepStrictEqual(p.asked[0], ['https://x.test/order/admin.html?b=A1', 'reload'], '和重新整理的是同一個網址，而且不看暫存');
  }

  // 3 切回來時有新版：重新整理一次。拿到的還是舊的（GitHub 還在暫存）也不會一直重來；10 分鐘後才再試
  {
    const p = open();
    await p.show();
    p.live = NEW; p.leave(); await p.back();
    assert.strictEqual(p.reloads, 1);
    p.leave(); await p.back();
    assert.strictEqual(p.reloads, 1);
    const q = open({ session: p.session, live: NEW }); // 重新整理後還是舊程式
    q.now = p.now;
    await q.show();
    for (let i = 0; i < 5; i++) { q.leave(); await q.back(); }
    assert.strictEqual(q.reloads, 0);
    assert.ok(!q.bar(), '按了也沒用，不要叫他按');
    q.now += 6 * 60e3; q.leave(); await q.back();
    assert.strictEqual(q.reloads, 1);
  }

  // 3b 兩台主機給的版本不同，輪流跳：每一版只試一次就停
  {
    const s = {};
    const a = open({ session: s, live: NEW }); await a.show();
    const K = 'gb_ver_try_/order/admin.html';
    s[K] = JSON.stringify(Object.assign(JSON.parse(s[K]), { [VER]: a.now }));
    const b = open({ session: s, live: NEW }); await b.show();
    assert.strictEqual(a.reloads + b.reloads, 1);
  }

  // 3c 後台更新過，同一個分頁換到幫手頁，那一頁也是暫存的舊版：一樣會更新
  {
    const s = {};
    await open({ session: s, live: NEW }).show();
    const b = open({ session: s, live: NEW, path: '/order/ship.html' }); await b.show();
    assert.strictEqual(b.reloads, 1);
  }

  // 4 打開就是舊的（瀏覽器拿暫存的）：也會更新；退回舊版也一樣（只看一不一樣，不看誰比較新）
  { const p = open({ live: () => html('20200101a') }); await p.show(); assert.strictEqual(p.reloads, 1); }

  // 5 沒有網路、404、看不懂的內容：什麼都不做，之後還是會再看
  for (const live of [() => { throw new Error('offline'); }, () => 404, () => '<html>請登入 WiFi</html>', () => '']) {
    const p = open({ live });
    await p.show(); p.leave(); await p.back();
    assert.strictEqual(p.reloads, 0);
    assert.ok(!p.bar());
    p.live = NEW; p.leave(); await p.back();
    assert.strictEqual(p.reloads, 1);
  }

  // 5b 已經知道有新版，但現在沒有網路：不能重新整理（會變成「沒有網路」的畫面），按「更新」也一樣；網路回來才更新
  {
    const p = open(); await p.show();
    p.live = NEW; p.GB.page.hold = () => true; p.leave(); await p.back();
    assert.ok(p.bar());
    p.GB.page.hold = () => false; p.live = () => { throw new Error('offline'); }; p.leave(); await p.back();
    assert.strictEqual(p.reloads, 0);
    p.bar().querySelector('button').click(); await settle();
    assert.strictEqual(p.reloads, 0);
    assert.ok(p.doc.documentElement.style.display !== 'none');
    assert.ok(p.body.querySelector('.ask').textContent.includes('連不上網路'));
    p.body.querySelector('.ask').remove();
    p.live = NEW; p.leave(); await p.back();
    assert.strictEqual(p.reloads, 1);
  }

  // 5c 有提示之後，線上又退回這一版：提示收起來
  { const p = open(); await p.show(); p.live = NEW; p.GB.page.hold = () => true; p.leave(); await p.back(); assert.ok(p.bar()); p.live = () => html(VER); p.leave(); await p.back(); assert.ok(!p.bar()); }

  // 6 在忙：不重新整理，放提示；忙完再切回來才更新
  const busy = async (name, start, stop) => {
    const p = open();
    await p.show();
    p.live = NEW;
    const undo = await start(p);
    p.leave(); await p.back();
    assert.strictEqual(p.reloads, 0, name);
    assert.ok(p.bar(), name + '：有提示');
    p.leave(); await p.back();
    assert.strictEqual(p.body.querySelectorAll('.new-ver').length, 1, name + '：提示只有一條');
    if (stop === false) return p;
    await undo();
    p.leave(); await p.back();
    assert.strictEqual(p.reloads, 1, name + '：忙完就更新');
    return p;
  };
  const el = (tag, cls, parent) => (p) => { const n = new Node(tag); n.className = cls; if (parent) { const b = new Node('div'); b.className = parent; b.appendChild(n); p.body.appendChild(b); return () => b.remove(); } p.body.appendChild(n); return () => n.remove(); };
  await busy('正在儲存', (p) => { let done; p.win.MockAPI = { handle: () => new Promise((r) => { done = () => r({ ok: true }); }) }; p.GB.api('shipMark', {}); return () => { done(); return settle(); }; });
  await busy('開著視窗', el('div', 'sheet-bg'));
  await busy('開著對話', el('div', 'cv-bg'));
  await busy('看大圖', el('div', 'img-view'));
  await busy('還沒看到的錯誤', el('div', 'toast error'));
  await busy('還能復原', el('button', '', 'toast'));
  for (const type of ['textarea', 'text', 'tel', 'email', 'date', 'search']) await busy('打到一半 ' + type, (p) => { const i = new Node('input'); i.type = type; i.value = '1'; p.body.appendChild(i); p.doc_('input', { target: i }); return () => { i.value = ''; }; });
  await busy('正在 Google 登入', (p) => { p.doc.activeElement = { tagName: 'IFRAME' }; return () => { p.doc.activeElement = null; }; });
  await busy('那一頁說先不要', (p) => { p.GB.page.hold = () => true; return () => { p.GB.page.hold = () => false; }; });
  await busy('那一頁說有草稿', (p) => { p.GB.page.unsaved = () => '草稿'; return () => { p.GB.page.unsaved = () => ''; }; });

  // 6b 只是勾選、選單：不算打字
  { const p = open(); await p.show(); p.live = NEW; const i = new Node('input'); i.type = 'checkbox'; i.value = 'on'; p.body.appendChild(i); p.doc_('input', { target: i }); p.leave(); await p.back(); assert.strictEqual(p.reloads, 1); }

  // 6c 切回來馬上就按了東西、選好檔案：不打斷
  for (const k of ['pointerdown', 'keydown', 'change', 'wheel']) {
    const p = open(); await p.show(); p.leave();
    p.live = async () => { p.doc_(k, { target: new Node('i') }); return NEW(); };
    await p.back();
    assert.strictEqual(p.reloads, 0, k);
    assert.ok(p.bar(), k);
  }

  // 6d 等的時候又切走了：先不動，下次回來再更新
  { const p = open(); await p.show(); p.leave(); p.live = async () => { p.hidden = true; return NEW(); }; await p.back(); assert.strictEqual(p.reloads, 0); assert.ok(!p.bar()); p.live = NEW; await p.back(); assert.strictEqual(p.reloads, 1); }

  // 7 儲存空間被封鎖，記不住重來過幾次：不自動更新，只提示
  { const p = open({ session: null, live: NEW }); await p.show(); p.leave(); await p.back(); assert.strictEqual(p.reloads, 0); assert.ok(p.bar()); }

  // 8 切來切去不會一直去抓；兩個事件一起來也只抓一次
  {
    const p = open();
    p.win_('pageshow'); p.doc_('visibilitychange'); await settle();
    assert.strictEqual(p.asked.length, 1);
    p.now += 5e3; await p.back(); await p.back();
    assert.strictEqual(p.asked.length, 1);
    p.now += 30e3; await p.back();
    assert.strictEqual(p.asked.length, 2);
  }

  // 9 按提示上的「更新」：沒有東西會不見就直接更新；有的話先問；還在儲存就請他等
  {
    const p = await busy('按更新', el('div', 'sheet-bg'), false);
    p.body.querySelector('.sheet-bg').remove();
    p.GB.page.keep = () => ({ view: 'ship' });
    p.GB.page.unsaved = () => '要再打一次手機。';
    p.bar().querySelector('button').click(); await settle();
    const q = p.body.querySelector('.ask');
    assert.ok(q.textContent.includes('現在更新，要再打一次手機。'));
    q.querySelectorAll('button')[0].click(); await settle();
    assert.strictEqual(p.reloads, 0, '等一下');
    let done; p.win.MockAPI = { handle: () => new Promise((r) => { done = () => r({ ok: true }); }) };
    p.GB.api('shipMark', {});
    p.bar().querySelector('button').click(); await settle();
    assert.ok(p.body.querySelector('.ask').textContent.includes('還在儲存'));
    p.body.querySelector('.ask').remove(); done(); await settle();
    p.GB.page.unsaved = () => '';
    p.bar().querySelector('button').click(); await settle();
    assert.strictEqual(p.reloads, 1);
    const again = open({ session: p.session });
    assert.strictEqual(again.GB.kept().view, 'ship', '回到原本那一頁');
    assert.strictEqual(again.GB.kept().view, undefined, '只用一次');
  }

  // 10 按上一頁回來、已經登出過：照舊整頁重來，不用再看版本
  { const p = open(); await p.show(); const n = p.asked.length; p.win_('pagehide'); delete p.session.gb_id_token; p.now += 60e3; p.win_('pageshow'); await settle(); assert.strictEqual(p.reloads, 1); assert.strictEqual(p.asked.length, n); }

  // ---------- 幫手頁換人登入 ----------
  const item = (n) => ({ orderId: 'A-' + n, batch: 'A1', seq: n, name: '測試' + n, last3: '00' + n, variant: '一組', qty: 1, product: 'A', shipStatus: '未匯入', packed: false, labeled: false });
  const ship = async () => {
    const p = open({ path: '/order/ship.html' });
    ['brand', 'root', 'reloadBtn', 'logoutBtn'].forEach((id) => { const n = new Node('div'); n.attrs.id = id; p.body.appendChild(n); });
    p.calls = [];
    p.win.MockAPI = { handle: () => new Promise((ok) => { p.calls.push({ ok: (r) => ok(Object.assign({ ok: true }, r)), no: (code) => ok({ ok: false, error: code, message: 'x' }) }); }) };
    p.win.GB.resetDemo = () => {};
    vm.runInContext(SHIP, p.win);
    p.root = p.doc.querySelector('#root');
    p.reload = () => p.doc.querySelector('#reloadBtn').click();
    p.leaks = () => /A1|測試|包裹/.test(p.root.textContent);
    p.list = (c) => { c.ok({ items: [item(1), item(2)], products: [{ code: 'A', name: '甲團' }], batchInfo: {} }); return settle(); };
    await p.list(p.calls[0]);
    assert.ok(p.leaks(), '先看得到清單');
    return p;
  };
  const relogin = async (p) => { p.session.gb_id_token = 'mock:b@example.com'; p.root.querySelector('.mock-g').click(); await settle(); p.body.querySelectorAll('.g-acc')[0].click(); await settle(); };

  // 11 A 登入過期 → 沒有權限的人登入 → 按上一頁：看不到 A 的清單
  {
    const p = await ship();
    p.reload(); p.calls[1].no('AUTH'); await settle();
    assert.ok(!p.leaks());
    assert.ok(!p.session.gb_id_token);
    await relogin(p);
    p.calls[2].no('FORBIDDEN'); await settle();
    assert.ok(p.root.textContent.includes('沒有出貨權限'));
    p.win_('popstate'); await settle();
    assert.ok(!p.leaks());
    assert.ok(p.root.textContent.includes('沒有出貨權限'));
  }

  // 12 過期時還沒回來的（清單、包好了）晚到：也不能畫出來
  {
    const p = await ship();
    p.reload(); p.reload();
    p.calls[2].no('AUTH'); await settle();
    await relogin(p);
    p.calls[3].no('FORBIDDEN'); await settle();
    await p.list(p.calls[1]);
    assert.ok(!p.leaks());
    p.win_('popstate'); await settle();
    assert.ok(!p.leaks());
  }

  // 13 同一個人重新登入：清單照常回來；上一頁照常能用
  {
    const p = await ship();
    p.reload(); p.calls[1].no('AUTH'); await settle();
    await relogin(p);
    await p.list(p.calls[2]);
    assert.ok(p.leaks());
    p.win_('popstate'); await settle();
    assert.ok(p.leaks());
  }
  console.log('refresh.test.js 全部通過');
})().catch((e) => { console.error(e); process.exit(1); });
