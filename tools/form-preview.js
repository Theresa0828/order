// 試用表單：讀建表單小程式的內容和規則，畫一張長得像 Google 表單的網頁。送出後訂單只進試用後台（瀏覽器裡的假資料），不會傳到 Google。
// 平常不用自己跑：python demo/build.py <建表單的檔案> 會一起做好。
// 試用版可能會放到網路上，所以驗證碼一律換成 test1234，不會把真的寫進網頁。
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(process.argv[2] || 'tools/cod-form.gs', 'utf8'), ctx);
const g = ctx['這一團'];
g.測試 = false;
g.聯絡信箱 = 'help@example.com'; // 試用版可能會放到網路上，不放真的信箱
if (g.VIP驗證碼) g.VIP驗證碼 = 'test1234';
const t = ctx.formText_(g);
const pic = ctx['照片'].replace(/\s/g, '');
const e = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const pages = [[]];
t.items.forEach((i) => (i.type === 'page' ? pages.push([i]) : pages[pages.length - 1].push(i)));

const ask = (i) => (i.type === 'page' ? `<div class="c"><p class="t"><b>${e(i.title)}</b></p></div>`
  : `<div class="c q" data-title="${e(i.title)}"${i.required ? ' data-need' : ''}${i.rule ? ` data-rule="${e(i.rule)}" data-wrong="${e(i.wrong)}"` : ''}>
<p class="t">${e(i.title)}${i.required ? ' <i>*</i>' : ''}</p>${i.help ? `<p class="h">${e(i.help)}</p>` : ''}
${i.options ? i.options.map((o) => `<label class="o"><input type="radio" name="${e(i.title)}" value="${e(o)}">${e(o)}</label>`).join('') : `<input class="x" aria-label="${e(i.title)}" placeholder="您的回答">`}
<p class="err" role="alert" hidden></p></div>`);
const head = (d) => `<div class="c head"><h1>${e(t.title)}</h1>${d ? `<p class="d">${e(d)}</p>` : ''}</div>`;
const page = (items, k) => `<section${k ? ' hidden' : ''}>${head(k ? '' : t.description)}${!k && pic ? `<div class="c"><p class="t">${e(g.團名)}</p><img src="data:image/jpeg;base64,${pic}" alt="${e(g.團名)}"></div>` : ''}
${items.map(ask).join('\n')}<p class="b">${k ? '<button class="w" data-go="-1">返回</button>' : ''}<button data-go="1">${k === pages.length - 1 ? '提交' : '繼續'}</button></p></section>`;

const NEXT = '<button id="next">用同一個帳號去查訂單 ›</button>';
const POST = ['money_', 'surname_', 'when_', 'who_', 'postText_'].map((n) => ctx[n].toString()).join('\n') + '\nconst TWO_CHAR = ' + JSON.stringify(ctx.TWO_CHAR) + ';';
const out = process.argv[3] || 'demo/dist/form.html';
const demo = { [ctx.CODE_TITLE]: 'test1234', 姓名: '魏試填', 電話: '0900000777', '脆 ID': 'demo_vip', 'LINE 社群暱稱': '小試', 備註: '' };
// 試用後台多一團：名稱、價錢、上限都和表單一樣
const cfg = path.join(path.dirname(out), 'config.js');
if (fs.existsSync(cfg)) fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace(/\n?window\.APP_CONFIG\.DEMO_FORM = .*\n?/, '') + '\nwindow.APP_CONFIG.DEMO_FORM = ' + JSON.stringify({ name: g.團名, opts: g.款式, max: g.每人上限, total: g.總數, adjust: g.包材 }) + ';\n');

fs.writeFileSync(out, `<!doctype html>
<html lang="zh-Hant-TW"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>表單預覽</title>
<style>
body{margin:0;background:#f0ebf8;font:15px/1.6 Roboto,"Noto Sans TC","Microsoft JhengHei",sans-serif;color:#202124}
main{max-width:640px;margin:0 auto;padding:12px}.n{background:#2F2C2A;color:#fff;padding:10px 14px;text-align:center;font-weight:700}
.c{background:#fff;border:1px solid #dadce0;border-radius:8px;padding:20px 22px;margin-bottom:12px}.c.bad{border-color:#d93025}
.head{border-top:10px solid #673ab7}h1{font-size:28px;line-height:1.3;margin:0 0 10px;font-weight:500}.d{white-space:pre-wrap;margin:0}
.t{margin:0;font-size:16px}.t i{color:#d93025;font-style:normal}.h{margin:2px 0 0;color:#5f6368;font-size:13px}img{display:block;max-width:100%;margin:12px auto 0;border-radius:4px}
.x{width:100%;box-sizing:border-box;border:0;border-bottom:1px solid #9aa0a6;padding:10px 0;margin-top:10px;font:inherit;font-size:16px}.bad .x{border-bottom:2px solid #d93025}
.o{display:flex;gap:10px;align-items:center;min-height:44px}.o input{width:20px;height:20px}.err{color:#d93025;margin:8px 0 0}.b{display:flex;gap:12px;margin:0}
.who label{display:block;color:#5f6368;font-size:13px}.who input{display:block;width:100%;box-sizing:border-box;border:0;border-bottom:1px solid #9aa0a6;padding:6px 0;font:inherit;font-size:16px;color:#202124}.n button{background:#fff;color:#2F2C2A;padding:4px 12px;margin-top:8px;min-height:40px}
[hidden]{display:none!important}button{font:inherit;font-weight:500;border:0;border-radius:4px;background:#673ab7;color:#fff;padding:9px 24px;min-height:44px;cursor:pointer}.w{background:#fff;color:#673ab7;border:1px solid #dadce0}
</style></head><body>
<div class="n">試用表單：填了只會進試用後台，請填假資料${g.VIP驗證碼 ? '<br>試用驗證碼：test1234（正式表單才用您設定的那組）' : ''}<br><button id="fill">✏️ 幫我填這一頁</button> <button id="full">看額滿的樣子</button></div>
<main><div class="c who"><label>用哪個 Google 帳號填（真的表單會自動帶入）<input id="who" type="email" value="vip.buyer@gmail.com"></label></div>
${pages.map(page).join('\n')}<section hidden>${head(t.done)}<p class="b">${ctx.listed_(g) ? '<button id="post">額滿了，看社群公告的樣子 ›</button>' : NEXT}<button class="w" data-go="0">再填一份</button></p></section>
<section hidden id="list"><div class="c"><p class="h">團主會把這段貼到 LINE 社群。試用只放幾個假的人，最後一個是你；試用版已經幫你匯入系統了</p><p class="d" id="ptext"></p></div><p class="b">${ctx.listed_(g) ? NEXT : ''}</p></section>
<section hidden id="closed">${head('')}<div class="c"><p class="t">${e(ctx.closedText_(g))}</p></div><p class="b"><button class="w" data-go="0">回到表單</button></p></section></main>
<script>if (!window.name) window.name = 'form'; // 單獨打開也和試用頁裡一樣：下一頁先看到登入，不會自動變成別人</script>
<script src="config.js"></script><script src="assets/common.js"></script><script src="assets/mock.js"></script>
<script>
const S = [...document.querySelectorAll('section:not(#closed):not(#list)')];
const list = document.getElementById('list');
const who = document.getElementById('who');
const closed = document.getElementById('closed');
const DEMO = ${JSON.stringify(demo)};
let at = 0;
const val = (q) => { const r = q.querySelector('input:checked'); return r ? r.value : q.querySelector('.x') ? q.querySelector('.x').value : ''; };
const check = (q) => { // 和 Google 表單一樣：必填沒填、格式不對，就不能往下
  const v = val(q);
  const msg = !v.trim() ? ('need' in q.dataset ? '必須回答這個問題' : '') : q.dataset.rule && !new RegExp(q.dataset.rule).test(v) ? q.dataset.wrong : '';
  const p = q.querySelector('.err'); p.textContent = msg; p.hidden = !msg; q.classList.toggle('bad', !!msg);
  return !msg;
};
const show = () => { closed.hidden = list.hidden = true; S.forEach((s, i) => { s.hidden = i !== at; }); who.closest('.c').hidden = at >= S.length - 1; scrollTo(0, 0); };
${POST}
const G = ${JSON.stringify({ 團名: g.團名, 款式: g.款式, 包材: g.包材, 運費: g.運費, 查詢網址: g.查詢網址, VIP驗證碼: g.VIP驗證碼 })};
let me = null;
const post = () => { // 和正式的公告用同一段程式排
  const at = Math.floor(Date.now() / 1000);
  const fake = [['陳小美', '0900000118'], ['歐陽小明', '0900000302'], ['林大同', '0900000556'], ['Amy', '0900000940']].map((x, i) => ({ sec: at - 90 + i * 7, name: x[0], tel: x[1] }));
  document.getElementById('ptext').textContent = postText_(G, fake.concat(me || { sec: at, name: DEMO.姓名, tel: DEMO.電話 }));
  S.forEach((s) => { s.hidden = true; }); list.hidden = false; scrollTo(0, 0);
};
const full = () => { list.hidden = true; S.forEach((s) => { s.hidden = true; }); closed.hidden = false; scrollTo(0, 0); };
const send = async (btn) => { // 送進試用後台：看不出是哪一題就不送
  const a = { email: who.value };
  document.querySelectorAll('.q').forEach((q) => { a[q.dataset.title] = val(q); });
  btn.disabled = true;
  const res = await MockAPI.handle({ action: 'mockForm', answers: a });
  btn.disabled = false;
  if (res.ok) { me = { sec: Math.floor(Date.now() / 1000), name: a.姓名, tel: GB.normPhone(a.電話) }; GB.ls.set('gb_mock_form', who.value.trim().toLowerCase()); GB.ls.set('gb_mock_tel', GB.normPhone(a.電話)); at++; show(); } else if (res.error === 'FULL') full(); else alert(res.message);
};
document.getElementById('full').addEventListener('click', full);
if (document.getElementById('post')) document.getElementById('post').addEventListener('click', post);
document.getElementById('next').addEventListener('click', () => { GB.signOut(); location.href = 'consumer.html'; });
document.getElementById('fill').addEventListener('click', () => {
  S[at].querySelectorAll('.q').forEach((q) => { const x = q.querySelector('.x'); if (x) x.value = DEMO[q.dataset.title] || ''; else q.querySelector('input').checked = true; check(q); });
});
document.querySelectorAll('.q').forEach((q) => q.addEventListener('change', () => check(q)));
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-go]'); if (!b) return;
  const d = Number(b.dataset.go);
  if (d > 0) { const bad = [...S[at].querySelectorAll('.q')].filter((q) => !check(q)); if (bad.length) { bad[0].scrollIntoView({ block: 'center' }); return; }
    if (at === S.length - 2) { send(b); return; } }
  at = d ? at + d : 0;
  show();
});
</script></body></html>
`);
console.log('好了：' + out);
