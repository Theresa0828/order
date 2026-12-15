// ===== 部署時只需要改這個檔案 =====
window.APP_CONFIG = {
  // Apps Script「網頁應用程式」網址（/exec 結尾）。
  // 留空 = 預覽模式：使用瀏覽器內的假資料，不會連到 Google。
  API_URL: 'https://script.google.com/macros/s/AKfycbyerc8sLfvI3b6iK824JXyKJxDflqq0AfCV7c7x-D8lCtU3D4YqkAKxqN1_0JulPPOm/exec',

  // Google Cloud 建立的 OAuth 用戶端 ID（和「設定」工作表的 GOOGLE_CLIENT_ID 相同）
  GOOGLE_CLIENT_ID: '695712783165-daqbcv9mvvto15s839hbvipuika5in1b.apps.googleusercontent.com',

  // 網頁標題（伺服器的「系統名稱」會覆蓋這個）
  TITLE: '團購訂單查詢',

  // 隱私權政策頁（privacy.html）會顯示這些內容
  PRIVACY: {
    CONTACT: '',          // 個資相關的聯絡方式，例：LINE 官方帳號 @xxxx 或 Email
    POLICY_DATE: '2026-12-15',    // 生效日期，例：2026-12-20
    RETENTION: '6 個月',  // 出貨完後多久刪除資料
  },
};
