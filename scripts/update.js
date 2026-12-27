// 收盤後更新：補抓資料、重算、輸出加密檔到 out/
//   node scripts/update.js [狀態檔所在資料夾]
const fs = require('fs');
const path = require('path');
const vault = require('../lib/vault');
const store = require('../lib/state');
const { build } = require('../lib/compute');

const PREV = process.argv[2] || 'prev';
const OUT = path.join(__dirname, '..', 'out');

async function main() {
  const key = vault.keyFrom(process.env.SITE_PASSWORD);
  const file = path.join(PREV, 'state.bin');
  let state = store.empty();
  if (fs.existsSync(file)) state = vault.open(key, fs.readFileSync(file));
  fs.mkdirSync(OUT, { recursive: true });
  const save = () => fs.writeFileSync(path.join(OUT, 'state.bin'), vault.seal(key, state));

  await store.refresh(state, { checkpoint: save });
  const { main: page, buckets, locked } = build(state);
  save();
  fs.writeFileSync(path.join(OUT, 'main.bin'), vault.seal(key, page));
  buckets.forEach((b, i) => fs.writeFileSync(path.join(OUT, `s${i}.bin`), vault.seal(key, b)));
  if (locked) {
    // 名單定案當天就提交到主分支，之後無法假裝早就選中
    const dir = path.join(__dirname, '..', 'record');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${locked.day}.bin`), vault.seal(key, locked));
  }
  console.log(`完成：${page.days[page.days.length - 1]}，${page.stocks.length} 檔，法人 ${page.instDay}，營收 ${page.months[page.months.length - 1]}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
