// 加入社群前的提示「請用 Threads ID 當社群暱稱」：按確認才會打開 LINE。用試用版的假後端：node tests/nickname.test.js
const vm = require('vm');
const assert = require('assert');
const { read, settle, Node, open } = require('./fake-dom.js');

const results = [];
async function test(name, fn) {
  try { await fn(); results.push(['✔', name]); } catch (e) { results.push(['✘', name, e]); }
}
const URL1 = 'https://line.me/ti/g2/DEMO'; // 假後端裡的假網址、假密碼
const PW = 'demo1234';

let HOME = false; // true＝有「你現在要做什麼」第一頁（正式版）；false＝沒有載入 progress.js 時，直接停在要輸入的地方
/** 打開消費者頁，停在「輸入通關碼」那一步。url＝團主填的社群邀請網址 */
async function page(url = URL1, pw = PW, trail) {
  const p = open({ path: '/order/index.html', token: 'mock:pack31@example.com', now: Date.now() });
  ['brand', 'view'].forEach((id) => { const n = new Node('div'); n.attrs.id = id; p.body.appendChild(n); });
  if (HOME) vm.runInContext(read('assets/progress.js'), p.win);
  vm.runInContext(read('assets/mock.js'), p.win);
  const real = p.win.MockAPI.handle;
  p.win.MockAPI.handle = async (b) => {
    const r = await real(b);
    if (r.orders) r.orders.forEach((o) => { o.phoneOk = true; }); // 手機已經核對過
    if (r.community) Object.assign(r.community, { url, pw });
    return r;
  };
  // 瀏覽紀錄：最前面是進來之前的網站，倒退到那裡就是離開了
  p.trail = trail || ['別的網站', null];
  p.win.history = { get state() { return p.trail[p.trail.length - 1]; }, pushState: (s) => { p.trail.push(s); }, replaceState() {}, go(n) { p.trail.splice(n); setImmediate(() => p.win_('popstate', { state: p.trail[p.trail.length - 1] })); }, back() { this.go(-1); } };
  p.phoneBack = async () => { p.win.history.back(); await settle(); };
  p.clip = []; p.block = false; // block＝手機不讓網頁複製
  p.win.navigator.clipboard = { writeText: async (t) => { if (p.block) throw new Error('不給複製'); p.clip.push(t); } };
  vm.runInContext(read('assets/consumer.js'), p.win);
  await settle();
  p.all = (sel, t) => p.body.querySelectorAll(sel).filter((x) => !t || x.textContent.includes(t));
  p.box = () => p.all('.nk')[0];
  p.join = () => { const b = p.all('.jc-line')[0]; assert.ok(b, '找不到「點此進入社群」'); b.click(); };
  if (HOME && !trail) { p.all('button', '開始做')[0].click(); await settle(); }
  p.base = p.trail.slice(); // 打開提示之前的瀏覽紀錄
  /** 按下去，回傳瀏覽器會不會真的打開連結 */
  p.follow = (x) => { let stop = false; (x.on.click || []).forEach((f) => f({ target: x, currentTarget: x, preventDefault() { stop = true; } })); return !stop; };
  return p;
}
const links = (p) => p.all('a').filter((a) => String(a.attrs.href || '').includes('line.me'));

async function all() {
  await test('畫面上沒有可以直接跳到社群的連結，要先按按鈕看提示', async () => {
    const p = await page();
    assert.strictEqual(p.all('.jc-line')[0].tag, 'button');
    assert.strictEqual(links(p).length, 0);
    assert.ok(!p.box());
  });

  await test('按了先跳提示：寫著請用 Threads ID 當社群暱稱，念給看不到畫面的人聽也是這一句', async () => {
    const p = await page();
    p.join();
    assert.ok(p.box().textContent.includes('請用Threads ID當社群暱稱'), p.box().textContent);
    const card = p.all('.nk .nk-card')[0];
    assert.strictEqual(card.attrs['aria-label'], '請用 Threads ID 當社群暱稱');
    assert.strictEqual(card.attrs.role, 'alertdialog');
    const how = p.all('#' + card.attrs['aria-describedby'])[0];
    assert.ok(how.textContent.includes('沒有脆的人，用姓氏＋手機末 3 碼，例：沈123'), how.textContent);
  });

  await test('按「確認」才打開社群，網址就是團主填的那個；打開後提示會收掉', async () => {
    const p = await page();
    p.join();
    p.now += 2000;
    const [go] = links(p);
    assert.ok(go.textContent.startsWith('確認'));
    assert.deepStrictEqual([links(p).length, go.attrs.href, go.attrs.target, go.attrs.rel], [1, URL1, '_blank', 'noopener noreferrer']);
    assert.strictEqual(p.follow(go), true);
    await settle();
    assert.ok(!p.box());
  });

  await test('加入密碼只在提示框裡，可以複製；複製後提示框還開著，才能接著按確認', async () => {
    const p = await page();
    assert.ok(!p.body.textContent.includes(PW), '外面的畫面不再放密碼');
    assert.ok(p.body.textContent.includes('加入密碼，按上面的按鈕就看得到'));
    p.join();
    assert.ok(p.box().textContent.includes('加入密碼 ' + PW));
    p.all('.nk button', '複製密碼')[0].click();
    await settle();
    assert.deepStrictEqual(p.clip, [PW]);
    assert.ok(p.box() && p.all('.nk button', '複製好了')[0]);
  });

  await test('手機不讓網頁複製：把密碼秀出來讓他自己選，不會說複製好了', async () => {
    const p = await page();
    p.block = true;
    p.join();
    p.all('.nk button', '複製密碼')[0].click();
    await settle();
    assert.ok(!p.all('.nk button', '複製好了')[0]);
    assert.ok(p.all('.ask')[0].textContent.includes(PW));
  });

  await test('社群沒有設密碼：不顯示密碼那一格', async () => {
    const p = await page(URL1, '');
    assert.ok(!p.body.textContent.includes('加入密碼'));
    p.join();
    assert.ok(!p.box().textContent.includes('密碼'));
    assert.strictEqual(links(p).length, 1);
  });

  await test('連按兩下：第二下不會直接跳走，也不會把提示關掉', async () => {
    const p = await page();
    p.join();
    p.now += 200;
    assert.strictEqual(p.follow(links(p)[0]), false);
    p.box().click();
    await settle();
    assert.ok(p.box());
  });

  await test('按「先不要」或旁邊暗掉的地方：收掉，不會打開社群；下次按還是會跳提示', async () => {
    const p = await page();
    for (const shut of [() => p.all('.nk button', '先不要')[0].click(), () => p.box().click()]) {
      p.join();
      p.now += 2000;
      shut();
      assert.ok(!p.box());
      assert.strictEqual(links(p).length, 0);
    }
    p.join();
    assert.ok(p.box());
  });

  await test('手機按「上一頁」：只收掉提示，不會離開網站', async () => {
    const p = await page();
    p.join();
    await p.phoneBack();
    assert.ok(!p.box());
    assert.deepStrictEqual(p.trail, p.base);
    p.join();
    assert.ok(p.box(), '下次按還是會跳提示');
  });

  await test('按「先不要」：倒退回原本那一筆，不會離開網站', async () => {
    const p = await page();
    p.join();
    p.now += 2000;
    const no = p.all('.nk button', '先不要')[0];
    no.click();
    await settle();
    assert.deepStrictEqual([!!p.box(), p.trail], [false, p.base]);
  });

  await test('按「確認」不倒退（會打斷打開 LINE）；重複打開很多次，上一頁也不會越積越多', async () => {
    const p = await page();
    for (let i = 0; i < 3; i++) {
      p.join();
      p.now += 2000;
      p.follow(links(p)[0]);
      await settle();
      assert.ok(!p.box());
      assert.strictEqual(p.trail.length, p.base.length + 1);
    }
    p.join();
    p.now += 2000;
    await p.phoneBack();
    assert.deepStrictEqual([!!p.box(), p.trail], [false, p.base]);
  });

  await test('按 Esc 會收掉', async () => {
    const p = await page();
    p.join();
    p.box().on.keydown.forEach((f) => f({ key: 'Escape', preventDefault() {} }));
    assert.ok(!p.box());
  });

  await test('社群網址還沒填好：沒有按鈕，寫晚一點再回來', async () => {
    const p = await page('');
    assert.strictEqual(p.all('.jc-line').length, 0);
    assert.ok(p.body.textContent.includes('社群連結還在準備中'));
  });

  await test('原本的規則沒有變：還沒輸入通關碼，看不到填門市的地方', async () => {
    const p = await page();
    p.join();
    p.now += 2000;
    p.follow(links(p)[0]);
    await settle();
    assert.ok(p.all('.jc-in')[0], '還是停在輸入通關碼');
    assert.strictEqual(p.all('.store-form').length, 0);
  });

}

(async () => {
  await all();
  HOME = true; // 正式版：先看到第一頁，按「開始做」才進來。上面每一項再跑一次
  const n = results.length;
  await all();
  results.slice(n).forEach((r) => { r[1] = '從第一頁進來：' + r[1]; });

  await test('去 LINE 拿通關碼回來，手機重新載入網頁：還停在輸入通關碼，不用再從第一頁進來', async () => {
    const p = await page();
    p.join();
    p.now += 2000;
    p.follow(links(p)[0]);
    await settle();
    const q = await page(URL1, PW, p.trail); // 同一份瀏覽紀錄，網頁重新載入
    assert.ok(q.all('.jc-in')[0], q.body.textContent.slice(0, 200));
  });

  await test('打開過提示，再按「回第一頁」或輸入完：按一次就回到第一頁，不會停在原地，也不會離開網站', async () => {
    const p = await page();
    p.join();
    p.now += 2000;
    p.follow(links(p)[0]);
    await settle();
    p.all('button', '回第一頁')[0].click();
    await settle();
    assert.ok(p.all('button', '開始做')[0] && !p.all('.jc-in')[0], p.body.textContent.slice(0, 200));
    assert.deepStrictEqual(p.trail, ['別的網站', null]);
  });

  results.forEach(([m, n, e]) => console.log(m, n, e ? '\n   ' + (e.stack || e).toString().split('\n').slice(0, 4).join('\n   ') : ''));
  const ok = results.filter((r) => r[0] === '✔').length;
  console.log('\n社群暱稱提示：' + ok + ' / ' + results.length + ' 通過');
  if (ok !== results.length) process.exit(1);
})();
