// 時鐘：GitHub 的排程常常晚到或漏掉，所以排很多次，每次醒來看現在該補什麼
//   node scripts/tick.js <main.bin 所在資料夾>   印出 mode=update|live|both|none
const fs = require('fs');
const path = require('path');
const vault = require('../lib/vault');
const { fetchRealtime } = require('../lib/sources');
const { taipei } = require('../lib/state');

const OPEN = 8.9; // 開盤前幾分鐘就可以開始等
const CLOSE = 13.6;
const PRICE_READY = 14.7; // 收盤行情已公布
const INST_READY = 16.7; // 法人買賣超已公布

const prevWeekday = (d) => {
  const t = new Date(d.getTime() - 86400000);
  while (t.getUTCDay() % 6 === 0) t.setTime(t.getTime() - 86400000);
  return t.toISOString().slice(0, 10).replace(/-/g, '');
};

// closed：狀態檔記錄的休市日。today 是否開市以即時報價的日期判斷
function decide({ now, lastDay, instDay, closed, trading }) {
  const weekday = now.date.getUTCDay() % 6 > 0;
  let prev = prevWeekday(now.date);
  while (closed.includes(prev)) prev = prevWeekday(new Date(Date.UTC(+prev.slice(0, 4), +prev.slice(4, 6) - 1, +prev.slice(6))));
  const behind = lastDay < prev || instDay < lastDay && lastDay < now.ymd; // 前一個交易日還沒補齊
  const today = weekday && trading;
  const due = today && ((now.hour >= PRICE_READY && lastDay < now.ymd) || (now.hour >= INST_READY && instDay < now.ymd));
  const live = today && now.hour >= OPEN && now.hour < CLOSE;
  const update = behind || due;
  return live && update ? 'both' : live ? 'live' : update ? 'update' : 'none';
}

async function main() {
  const dir = process.argv[2] || 'prev';
  const file = path.join(dir, 'main.bin');
  const say = (m) => console.log(`mode=${m}`);
  if (process.env.FORCE_UPDATE || !fs.existsSync(file)) return say('update');
  const key = vault.keyFrom(process.env.SITE_PASSWORD);
  const page = vault.open(key, fs.readFileSync(file));
  const now = taipei();
  let trading = true;
  if (now.hour >= 9.1) {
    const q = await fetchRealtime(['t00']).catch(() => ({}));
    if (q.t00 && q.t00.date) trading = q.t00.date === now.ymd; // 抓不到就當作有開市
  }
  say(decide({ now, lastDay: page.days.at(-1), instDay: page.instDay || '', closed: page.closed || [], trading }));
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { decide };
