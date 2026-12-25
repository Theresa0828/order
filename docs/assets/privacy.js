// 隱私權政策：把 config.js 裡的聯絡方式、生效日期填進頁面（沒填就保留「請填寫」）
(function () {
  'use strict';
  const P = (window.APP_CONFIG && window.APP_CONFIG.PRIVACY) || {};
  document.querySelectorAll('[data-cfg]').forEach((el) => {
    const v = P[el.getAttribute('data-cfg')];
    if (v) el.textContent = v;
  });
  // 聯絡方式以後台「設定」填的為準（信箱不寫在公開的檔案裡）；拿不到就留 config.js 的
  const url = window.APP_CONFIG && window.APP_CONFIG.API_URL;
  if (url) {
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: '{"action":"contact"}', referrerPolicy: 'no-referrer', credentials: 'omit' })
      .then((r) => r.json())
      .then((res) => { if (res.ok && res.contact) document.querySelectorAll('[data-cfg="CONTACT"]').forEach((el) => { el.textContent = res.contact; }); })
      .catch(() => {});
  }
})();
