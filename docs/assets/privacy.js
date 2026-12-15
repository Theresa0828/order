// 隱私權政策：把 config.js 裡的聯絡方式、生效日期填進頁面（沒填就保留「請填寫」）
(function () {
  'use strict';
  const P = (window.APP_CONFIG && window.APP_CONFIG.PRIVACY) || {};
  document.querySelectorAll('[data-cfg]').forEach((el) => {
    const v = P[el.getAttribute('data-cfg')];
    if (v) el.textContent = v;
  });
})();
