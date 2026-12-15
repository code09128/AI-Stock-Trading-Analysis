// 備份檔的內容與解析（設定頁「下載備份／從備份還原」用）。
// 依前綴收集，不靠清單：新功能存的資料會自動包含在備份裡，不會因為忘了登記而漏掉。
// tw_us_*＝使用者資料（同步到 data/userdata.json）；ta_*＝圖表偏好，只存在瀏覽器，搬家只能靠備份檔
const BACKUP_KEY = /^(tw_us|ta)_[a-z0-9_]{1,58}$/;

const collectBackup = (storage: Storage) => {
  const data: Record<string, string> = {};
  for (let i = 0; i < storage.length; i += 1) {
    const k = storage.key(i);
    if (k && BACKUP_KEY.test(k)) data[k] = storage.getItem(k) as string;
  }
  return { app: 'stock-dashboard', savedAt: new Date().toISOString(), data };
};

// 接受兩種檔案：「下載備份」的檔案（data），以及程式的 data/userdata.json 與 data/backups/ 每日備份（values）
const parseBackup = (text: string) => {
  const j = JSON.parse(text.replace(/^﻿/, ''));
  const src = j?.data || j?.values;
  const entries: [string, string][] =
    src && typeof src === 'object'
      ? Object.entries(src)
          .filter(([k, v]) => BACKUP_KEY.test(k) && v !== null && v !== undefined)
          .map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])
      : [];
  if (!entries.length) throw new Error('檔案裡沒有可還原的資料（請選「我的資料備份_日期.json」或 userdata.json）');
  const at = new Date(j.savedAt || j.saved_at || '');
  return {
    entries,
    savedAt: Number.isNaN(at.getTime()) ? '' : at.toLocaleString('zh-TW', { hour12: false }),
  };
};

export { collectBackup, parseBackup };
