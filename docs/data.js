import { open } from './vault.js';

// 正式版的資料放在同一個儲存庫的 data 與 live 分支；本機開發時讀 dev/
const m = /^([\w-]+)\.github\.io$/.exec(location.hostname);
const repo = location.pathname.split('/')[1];
const root = m ? `https://raw.githubusercontent.com/${m[1]}/${repo}` : null;
const url = (branch, file) => (root ? `${root}/${branch}/${file}` : `dev/${file}`);

export const D = { key: null, main: null, live: null, now: { day: '', time: '', q: {} }, ai: null, by: new Map(), ranked: [] };
const buckets = new Map();

async function get(branch, file) {
  const r = await fetch(url(branch, file), { cache: 'no-cache' });
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
  return r.arrayBuffer();
}

export async function loadMain(key) {
  const main = await open(key, await get('data', 'main.bin'));
  D.key = key;
  D.main = main;
  aiWait = null;
  D.by.clear();
  buckets.clear();
  for (const s of main.stocks) {
    const o = { code: s[0], name: s[1], otc: !!s[2], industry: main.industries[s[3]], close: s[4], dayPct: s[5], rank: s[6], lots: s[7], etf: /^00/.test(s[0]) };
    D.by.set(o.code, o);
  }
  D.ranked = [...D.by.values()].filter((x) => x.rank).sort((a, b) => a.rank - b.rank);
  applyLive();
  return main;
}

// 報價有兩個來源：轉接的即時報價，以及 GitHub 的盤中檔。取比較新的那個，都沒有就用收盤價
function applyLive() {
  const last = D.main.days.at(-1);
  const live = D.live && D.live.day > last ? D.live : null;
  const now = D.now.day > last ? D.now : null;
  D.isLive = !!(live || now);
  D.liveDay = now?.day || live?.day || last;
  D.quoteTime = now?.time || live?.time || '';
  for (const o of D.by.values()) {
    const q = now?.q[o.code] || live?.q[o.code];
    o.price = q ? q[0] : o.close;
    o.pct = q ? q[1] : o.dayPct;
  }
  const c = D.main.index.c.filter(Boolean);
  const q = now?.q.t00 || live?.q.t00;
  D.index = q ? { v: q[0], pct: q[1] } : { v: c.at(-1), pct: (c.at(-1) / c.at(-2) - 1) * 100 };
}

export async function loadLive() {
  if (!D.key) return false;
  try {
    const v = await open(D.key, await get('live', 'live.bin'));
    if (D.live && v.at === D.live.at) return false;
    D.live = v;
    applyLive();
    return D.isLive;
  } catch {
    return false; // 沒有盤中資料就用收盤
  }
}

// 即時報價，經 Cloudflare 轉接（relay-worker.js）
const RELAY = 'https://quotes.youenc120.workers.dev';
const PER_CALL = 60;
const LANES = 3;

async function ask(codes) {
  const q = codes.map((c) => `${D.by.get(c)?.otc ? 'otc' : 'tse'}_${c}`);
  const r = await fetch(`${RELAY}/?c=${q.join(',')}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  let n = 0;
  for (const m of (await r.json()).msgArray || []) {
    const prev = +m.y;
    const bid = +(m.b || '').split('_')[0];
    const deal = +m.z || +m.pz;
    // 還沒有成交就不顯示，免得把委託價當成股價；漲跌停鎖死時只剩單邊委託，仍以成交價為準
    const price = deal || (D.now.q[m.c] ? 0 : bid && +m.v ? bid : 0);
    if (!price || !prev || !/^\d{8}$/.test(m.d)) continue;
    if (m.d > D.now.day) D.now = { day: m.d, time: '', q: {} };
    if (m.d < D.now.day) continue;
    D.now.q[m.c] = [price, (price / prev - 1) * 100];
    if (m.c === 't00') D.now.time = m.t;
    n++;
  }
  return n;
}

// 不給代號就更新整個市場
export async function loadQuotes(codes) {
  if (!D.main) return false;
  const list = ['t00', ...(codes || [...D.by.values()].filter((x) => x.rank || x.lots >= 300).map((x) => x.code))];
  const parts = [];
  for (let i = 0; i < list.length; i += PER_CALL) parts.push(list.slice(i, i + PER_CALL));
  let n = 0;
  await Promise.all(Array.from({ length: Math.min(LANES, parts.length) }, async () => {
    while (parts.length) n += await ask(parts.shift()).catch(() => 0);
  }));
  if (n) applyLive();
  return n > 0 && D.isLive;
}

// AI 判讀是另外排程產生的，沒有也不影響其他功能
let aiWait = null;
export function loadAI() {
  return (aiWait ||= get('ai', 'ai.bin').then((x) => open(D.key, x)).then((v) => (D.ai = v)).catch(() => { aiWait = null; return null; }));
}

const bucketOf = (code) => [...code].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % D.main.buckets;
export async function detail(code) {
  const b = bucketOf(code);
  if (!buckets.has(b)) {
    const p = get('data', `s${b}.bin`).then((x) => open(D.key, x));
    buckets.set(b, p);
    p.catch(() => buckets.delete(b));
  }
  return (await buckets.get(b))[code];
}

export function marketOpen() {
  const t = new Date(Date.now() + 8 * 3600e3);
  const h = t.getUTCHours() + t.getUTCMinutes() / 60;
  return t.getUTCDay() % 6 > 0 && h >= 9 && h < 13.6;
}

// 今天的收盤更新可能晚到，所以收盤後仍要拿得到今天的收盤價
export function needToday() {
  const t = new Date(Date.now() + 8 * 3600e3);
  const ymd = t.toISOString().slice(0, 10).replace(/-/g, '');
  return t.getUTCDay() % 6 > 0 && t.getUTCHours() >= 9 && D.main.days.at(-1) < ymd;
}

// 出場參考價：跌破季線，或從買進後高點回落超過 3.5 倍日均波動，取較高者
export function exitLevel(d, days, buyDay, buyPrice) {
  if (!d || !d.ma60 || !d.atr) return null;
  const from = Math.max(0, days.findIndex((x) => x >= buyDay) - d.g);
  const seen = days.some((x) => x >= buyDay) ? d.h.slice(from) : [];
  const peak = Math.max(buyPrice, ...seen.filter(Number.isFinite));
  const trail = peak - D.main.stop * d.atr;
  return { price: Math.max(d.ma60, trail), peak, by: d.ma60 >= trail ? '季線' : '高點回落' };
}

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
export const mine = {
  get holdings() { return read('holdings', []); },
  set holdings(v) { localStorage.setItem('holdings', JSON.stringify(v)); },
  get watch() { return read('watch', []); },
  set watch(v) { localStorage.setItem('watch', JSON.stringify(v)); },
};
