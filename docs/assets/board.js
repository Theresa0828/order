// 各團進度頁：不用登入。先放這支手機上次看到的，再換成最新的
(function () {
  'use strict';
  const { h, clear } = window.GB;
  const B = GB.board;
  const view = document.querySelector('#view');
  document.querySelector('#brand').appendChild(GB.drop());
  GB.mockBanner();

  const KEEP = 'gb_board'; // 只有團名、步驟、日期，沒有個人資料
  const saved = () => { try { const s = JSON.parse(GB.ls.get(KEEP)); return s && Array.isArray(s.groups) ? s : null; } catch (e) { return null; } };
  // 查詢頁要用 Google 登入，LINE 裡面不行：從 LINE 按過去，直接用手機的瀏覽器打開
  const MINE = (GB.CFG.DEMO_USERS ? 'consumer.html' : './') + (/\bLine\//i.test(navigator.userAgent || '') ? '?openExternalBrowser=1' : '');

  let data = GB.MOCK ? null : saved();
  let trouble = '';
  let busy = false;

  function draw() {
    const T = GB.ship.today();
    const { live, over } = B.sort(data.groups, T);
    const items = live.map((x) => x.list.map((l) => ({ name: x.g.name, code: x.g.code, l }))).flat();
    document.querySelector('#day').textContent = '今天 ' + GB.ship.text(T);
    clear(document.querySelector('#again')).appendChild(h('button', { class: 'btn sm', type: 'button', disabled: busy, onclick: () => load() }, busy ? '更新中…' : '⟳ 更新'));
    clear(view).append(h('a', { class: 'btn go big full bd-cta', href: MINE }, '我有買，看我要做什麼 ›'));
    if (trouble) view.appendChild(h('div', { class: 'bd-off', role: 'status' }, '現在連不上，下面是 ' + data.when + ' 看到的進度。', h('button', { class: 'btn', type: 'button', onclick: () => load() }, '再試一次')));
    if (!live.length) view.appendChild(h('div', { class: 'card empty-c' }, h('h2', null, over.length ? '現在沒有進行中的團' : '團主還沒放上進度'), h('p', null, '有新的進度會寫在這裡。')));
    const ov = live.length > 1 ? B.overview(items, { today: T, title: '時間安排', go: (code) => slide(document.getElementById('g-' + code)) }) : null;
    if (ov) view.append(h('section', { class: 'card ov-c', id: 'all', tabindex: '-1' }, ov), h('h2', { class: 'do-h', id: 'each', tabindex: '-1' }, '每一團的進度（' + live.length + ' 團）'));
    live.forEach((x) => view.appendChild(B.card(x.g, { list: x.list, today: T, id: 'g-' + x.g.code, once: 'bd-' + x.g.code })));
    if (live.some((x) => x.list.length > 1)) view.appendChild(h('p', { class: 'bd-foot' }, '不知道自己是哪一天寄的？按最上面的「看我要做什麼」。'));
    if (over.length) {
      view.appendChild(h('details', { class: 'card mo-fold bd-over' }, h('summary', null, '結束的團（' + over.length + '）'),
        h('div', null, over.map((x) => h('div', { class: 'bd-line' }, h('b', null, x.g.name), h('span', { class: 'grow' }, GB.ship.md(x.list.map((l) => l.pickBy).sort().pop()) + ' 是最後取貨日'))))));
    }
    view.appendChild(h('p', { class: 'bd-foot' }, '日期是預計的，實際到店以全家簡訊為準。', h('br'), h('a', { href: 'privacy.html' }, '隱私權政策'), h('br'), GB.credit()));
    guide();
  }

  function slide(el) {
    el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    el.focus({ preventScroll: true });
  }
  // 手機第一眼只看得到時間表：下面放一顆「往下滑，看每一團」；滑下去之後換成「回時間表」
  const down = h('button', { class: 'btn bd-go', type: 'button', hidden: true, onclick: () => slide(document.getElementById('each')) }, h('span', { class: 'bd-drip', 'aria-hidden': 'true' }, GB.drop()), '往下滑，看每一團 ↓');
  const up = h('button', { class: 'btn bd-up', type: 'button', hidden: true, onclick: () => slide(document.getElementById('all')) }, '↑ 時間表');
  document.body.append(down, up);
  function guide() {
    const el = document.getElementById('each');
    const y = el ? el.getBoundingClientRect().top : 0;
    down.hidden = !el || y < innerHeight - 60;
    up.hidden = !el || y > -innerHeight / 2;
  }
  window.addEventListener('scroll', guide, { passive: true });
  window.addEventListener('resize', guide);
  view.addEventListener('toggle', guide, true); // 打開、收合後高度變了，下面的按鈕要跟著換

  async function load() {
    if (busy) return;
    busy = true;
    if (data) draw(); else clear(view).appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), '讀取中'));
    try {
      const res = await GB.api('board', {}, true);
      const now = new Date(Date.now() + 8 * 3600e3).toISOString();
      data = { groups: res.groups, when: GB.ship.md(now.slice(0, 10)) + ' ' + now.slice(11, 16) };
      trouble = '';
      if (!GB.MOCK) GB.ls.set(KEEP, JSON.stringify(data));
    } catch (e) { trouble = e.message; }
    busy = false;
    if (data) { draw(); return; }
    clear(view).appendChild(h('div', { class: 'card empty-c' }, h('h2', null, '暫時看不到'), h('p', null, trouble), h('button', { class: 'btn go big full', type: 'button', onclick: () => load() }, '再試一次')));
  }

  // 試用版：旁邊的團主後台改了進度，這裡馬上跟著更新
  if (GB.MOCK) {
    let t;
    window.addEventListener('storage', (e) => { if (e.key && e.key.indexOf('gb_mock') !== 0) return; clearTimeout(t); t = setTimeout(load, 150); });
  }
  // 放著沒關、隔天再打開：日期要換成今天的
  document.addEventListener('visibilitychange', () => { if (!document.hidden && data) load(); });

  load();
})();
