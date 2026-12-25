// 表單預覽：讀建表單小程式的內容和規則，畫一張長得像 Google 表單的網頁。不會送出任何資料。
// 用法：node tools/form-preview.js <建表單的檔案> demo/dist/form.html
// 先跑 python demo/build.py（它會清掉 demo/dist），再跑這支。驗證碼一律換成 test1234，不會把真的寫進網頁。
'use strict';
const fs = require('fs');
const vm = require('vm');

const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(process.argv[2] || 'tools/cod-form.gs', 'utf8'), ctx);
const g = ctx['這一團'];
g.測試 = false;
if (g.VIP驗證碼) g.VIP驗證碼 = 'test1234';
const t = ctx.formText_(g);
const pic = ctx['照片'].replace(/\s/g, '');
const e = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const pages = [[]];
t.items.forEach((i) => (i.type === 'page' ? pages.push([i]) : pages[pages.length - 1].push(i)));

const ask = (i) => (i.type === 'page' ? `<div class="c"><p class="t"><b>${e(i.title)}</b></p></div>`
  : `<div class="c q"${i.required ? ' data-need' : ''}${i.rule ? ` data-rule="${e(i.rule)}" data-wrong="${e(i.wrong)}"` : ''}>
<p class="t">${e(i.title)}${i.required ? ' <i>*</i>' : ''}</p>${i.help ? `<p class="h">${e(i.help)}</p>` : ''}
${i.options ? i.options.map((o) => `<label class="o"><input type="radio" name="${e(i.title)}" value="${e(o)}">${e(o)}</label>`).join('') : `<input class="x" aria-label="${e(i.title)}" placeholder="您的回答">`}
<p class="err" role="alert" hidden></p></div>`);
const head = (d) => `<div class="c head"><h1>${e(t.title)}</h1>${d ? `<p class="d">${e(d)}</p>` : ''}</div>`;
const page = (items, k) => `<section${k ? ' hidden' : ''}>${head(k ? '' : t.description)}${!k && pic ? `<div class="c"><p class="t">${e(g.團名)}</p><img src="data:image/jpeg;base64,${pic}" alt="${e(g.團名)}"></div>` : ''}
${items.map(ask).join('\n')}<p class="b">${k ? '<button class="w" data-go="-1">返回</button>' : ''}<button data-go="1">${k === pages.length - 1 ? '提交' : '繼續'}</button></p></section>`;

fs.writeFileSync(process.argv[3] || 'demo/dist/form.html', `<!doctype html>
<html lang="zh-Hant-TW"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>表單預覽</title>
<style>
body{margin:0;background:#f0ebf8;font:15px/1.6 Roboto,"Noto Sans TC","Microsoft JhengHei",sans-serif;color:#202124}
main{max-width:640px;margin:0 auto;padding:12px}.n{background:#2F2C2A;color:#fff;padding:10px 14px;text-align:center;font-weight:700}
.c{background:#fff;border:1px solid #dadce0;border-radius:8px;padding:20px 22px;margin-bottom:12px}.c.bad{border-color:#d93025}
.head{border-top:10px solid #673ab7}h1{font-size:28px;line-height:1.3;margin:0 0 10px;font-weight:500}.d{white-space:pre-wrap;margin:0}
.t{margin:0;font-size:16px}.t i{color:#d93025;font-style:normal}.h{margin:2px 0 0;color:#5f6368;font-size:13px}img{display:block;max-width:100%;margin:12px auto 0;border-radius:4px}
.x{width:100%;box-sizing:border-box;border:0;border-bottom:1px solid #9aa0a6;padding:10px 0;margin-top:10px;font:inherit;font-size:16px}.bad .x{border-bottom:2px solid #d93025}
.o{display:flex;gap:10px;align-items:center;min-height:44px}.o input{width:20px;height:20px}.err{color:#d93025;margin:8px 0 0}.b{display:flex;gap:12px;margin:0}
button{font:inherit;font-weight:500;border:0;border-radius:4px;background:#673ab7;color:#fff;padding:9px 24px;min-height:44px;cursor:pointer}.w{background:#fff;color:#673ab7;border:1px solid #dadce0}
</style></head><body>
<div class="n">這是預覽，填的資料不會送出、不會存${g.VIP驗證碼 ? '。試用驗證碼：test1234' : ''}</div>
<main>${pages.map(page).join('\n')}<section hidden>${head(t.done)}<p class="b"><button class="w" data-go="0">從頭看</button></p></section></main>
<script>
const S = [...document.querySelectorAll('section')];
let at = 0;
const val = (q) => { const r = q.querySelector('input:checked'); return r ? r.value : q.querySelector('.x') ? q.querySelector('.x').value : ''; };
const check = (q) => { // 和 Google 表單一樣：必填沒填、格式不對，就不能往下
  const v = val(q);
  const msg = !v.trim() ? ('need' in q.dataset ? '必須回答這個問題' : '') : q.dataset.rule && !new RegExp(q.dataset.rule).test(v) ? q.dataset.wrong : '';
  const p = q.querySelector('.err'); p.textContent = msg; p.hidden = !msg; q.classList.toggle('bad', !!msg);
  return !msg;
};
document.querySelectorAll('.q').forEach((q) => q.addEventListener('change', () => check(q)));
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-go]'); if (!b) return;
  const d = Number(b.dataset.go);
  if (d > 0) { const bad = [...S[at].querySelectorAll('.q')].filter((q) => !check(q)); if (bad.length) { bad[0].scrollIntoView({ block: 'center' }); return; } }
  at = d ? at + d : 0;
  S.forEach((s, i) => { s.hidden = i !== at; }); scrollTo(0, 0);
});
</script></body></html>
`);
console.log('好了：' + (process.argv[3] || 'demo/dist/form.html'));
