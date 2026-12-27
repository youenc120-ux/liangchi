// 盤中報價：抓成交量足夠的股票，輸出 out/live.bin
//   node scripts/live.js <main.bin 所在資料夾>
const fs = require('fs');
const path = require('path');
const vault = require('../lib/vault');
const { fetchRealtime } = require('../lib/sources');
const { taipei } = require('../lib/state');

const MIN_LOTS = 300;
const GROUP = 100;

async function main() {
  const now = taipei();
  if (!process.env.FORCE && (now.hour < 9 || now.hour > 14.2)) return console.log('非盤中，略過');
  const key = vault.keyFrom(process.env.SITE_PASSWORD);
  const page = vault.open(key, fs.readFileSync(path.join(process.argv[2] || 'prev', 'main.bin')));
  const market = new Map(page.stocks.map((s) => [s[0], s[2] ? 'otc' : 'tse']));
  const codes = ['t00', ...page.stocks.filter((s) => s[7] >= MIN_LOTS).map((s) => s[0])];
  const q = {};
  let day = '';
  let time = '';
  for (let i = 0; i < codes.length; i += GROUP) {
    const part = await fetchRealtime(codes.slice(i, i + GROUP), (c) => market.get(c) || 'tse');
    for (const [c, r] of Object.entries(part)) {
      if (r.price === null || r.pct === null) continue;
      q[c] = [r.price, Number(r.pct.toFixed(2))];
      if (r.date > day) day = r.date;
      if (r.time > time) time = r.time;
    }
  }
  if (Object.keys(q).length < codes.length / 2) throw new Error(`只抓到 ${Object.keys(q).length} / ${codes.length} 檔`);
  fs.mkdirSync('out', { recursive: true });
  fs.writeFileSync('out/live.bin', vault.seal(key, { at: Date.now(), day, time, q }));
  console.log(`盤中報價 ${day} ${time}，${Object.keys(q).length} 檔`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
