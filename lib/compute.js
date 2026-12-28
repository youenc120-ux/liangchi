// 由狀態算出網頁要的資料：全市場排名、個股細節、每月名單與追蹤成績
const F = require('./factors');
const model = require('../model.json');

const MIN_LOTS = 300; // 20 日均量（張）
const LIST_SIZE = 30;
const BUCKETS = 24;
const ATR_STOP = 3.5;
const COST = 0.00585;
const NAMES = F.FACTORS.map((x) => x[0]);
const ALL_NAMES = [...NAMES, ...F.EXTRA.map((x) => x[0])];
for (const n of Object.keys(model.weights)) if (!ALL_NAMES.includes(n)) throw new Error(`model.json 有未知的因子 ${n}`);

const round = (v, d = 2) => (Number.isFinite(v) ? Number(v.toFixed(d)) : null);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const bucketOf = (code) => [...code].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % BUCKETS;

function kindOf(code, name) {
  if (/^[1-9]\d{3}$/.test(code)) return 'stock';
  if (!/^00/.test(code)) return null;
  const t = code.slice(-1);
  if (t === 'L') return '槓桿 ETF';
  if (t === 'R') return '反向 ETF';
  if (t === 'B') return '債券 ETF';
  if (t === 'A' || /主動/.test(name)) return '主動式 ETF';
  return /高息|股息|優息|股利|收益|月配/.test(name) ? '高股息 ETF' : 'ETF';
}

function series(s, code) {
  const o = { g: [], open: [], high: [], low: [], close: [], vol: [] };
  s.days.forEach((d, g) => {
    const r = s.px[d][code];
    if (!r) return;
    o.g.push(g);
    o.open.push(r[0] ?? r[3]);
    o.high.push(r[1] ?? r[3]);
    o.low.push(r[2] ?? r[3]);
    o.close.push(r[3]);
    o.vol.push(r[4] / 1000);
  });
  const ev = (s.events[code] || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
  let k = 1;
  let cap = 1;
  let e = 0;
  for (let i = o.g.length - 1; i >= 0; i--) {
    while (e < ev.length && ev[e].date > s.days[o.g[i]]) {
      k *= ev[e].factor;
      if (ev[e].cap) cap *= ev[e].factor;
      e++;
    }
    for (const f of ['open', 'high', 'low', 'close']) o[f][i] *= k;
    o.vol[i] /= cap;
  }
  return o;
}

function atr(o, n = 14) {
  let a = null;
  for (let i = 1; i < o.close.length; i++) {
    const tr = Math.max(o.high[i] - o.low[i], Math.abs(o.high[i] - o.close[i - 1]), Math.abs(o.low[i] - o.close[i - 1]));
    a = a === null ? tr : (a * (n - 1) + tr) / n;
  }
  return a;
}

function score(z) {
  let a = 0;
  let w = 0;
  for (const [n, k] of Object.entries(model.weights)) {
    a += k * ((z[n] ?? 0.5) - 0.5);
    w += Math.abs(k);
  }
  return a / w;
}

// 本月名單：營收公布截止（10 日）後第一個交易日收盤定案，之後不再更動
function updatePicks(s, ranked) {
  const at = s.days.findLastIndex((d, i) => i > 0 && d.slice(6) > '10' && (s.days[i - 1].slice(6) <= '10' || s.days[i - 1].slice(0, 6) !== d.slice(0, 6)));
  const day = s.days[s.days.length - 1];
  // 評分日當天定案；雲端漏跑時最多順延兩個交易日，一律用當下的資料，不回頭補
  if (s.days.length - 1 - at > 2 || s.picks.some((p) => p.day >= s.days[at])) return null;
  const pick = { day, codes: ranked.filter((r) => r.market === 0 && r.kind === 'stock').slice(0, LIST_SIZE).map((r) => r.code) };
  s.picks.push(pick);
  return pick;
}

// 已定案名單的實際成績：隔日開盤買進，到下一次換股（或現在）
function track(s, all) {
  const ix = Object.fromEntries(s.days.map((d, i) => [d, i]));
  return s.picks.map((p, n) => {
    if (p.done) return p;
    const from = ix[p.day] + 1;
    const next = s.picks[n + 1];
    const to = next ? ix[next.day] + 1 : s.days.length - 1;
    if (!(from < s.days.length) || to < from || !(to < s.days.length)) return { day: p.day, codes: p.codes, ret: null };
    const ret = (o) => {
      const a = o.g.findIndex((g) => g >= from);
      if (a < 0) return null;
      let b = a;
      while (b + 1 < o.g.length && o.g[b] < to) b++;
      return (next ? o.open[b] : o.close[b]) / o.open[a] - 1;
    };
    const list = p.codes.map((c) => (all[c] ? ret(all[c].o) : null)).filter((x) => x !== null);
    const base = Object.values(all).filter((x) => x.kind === 'stock' && x.market === 0 && x.lots >= MIN_LOTS).map((x) => ret(x.o)).filter((x) => x !== null);
    const r = { day: p.day, codes: p.codes, ret: round((mean(list) - COST) * 100), base: round(mean(base) * 100), beat: round(mean(list.map((x) => +(x > mean(base)))) * 100, 0) };
    if (next) Object.assign(p, r, { done: true });
    return r;
  });
}

function build(s) {
  const last = s.days.length - 1;
  const today = s.px[s.days[last]];
  const otc = new Set(s.otc);
  const all = {};
  for (const code of Object.keys(today)) {
    const name = (s.names[code] || code).replace(/\*$/, '');
    const kind = kindOf(code, name);
    if (!kind) continue;
    const o = series(s, code);
    const n = o.close.length;
    const lots = mean(o.vol.slice(-20));
    all[code] = { code, name, kind, market: otc.has(code) ? 1 : 0, o, n, lots, fund: s.fund[code] || {} };
  }

  const rows = Object.values(all).filter((x) => x.kind === 'stock' && x.lots >= MIN_LOTS && x.n > 130);
  const inst5 = Object.keys(s.inst).sort().slice(-5);
  for (const r of rows) {
    const f = r.fund;
    const v5 = r.o.vol.slice(-5).reduce((a, b) => a + b, 0) || 1;
    const net = (k) => inst5.reduce((a, d) => a + ((s.inst[d][r.code] || [])[k] || 0), 0) / 1000 / v5;
    r.x = {
      ...F.priceFactors(r.o, r.n - 1),
      ...F.revenueFactors(Array.from({ length: 13 }, (_, i) => (s.rev[s.months[i]] || {})[r.code])),
      ep: f.pe === undefined ? null : f.pe ? 1 / f.pe : 0,
      dy: f.yield === undefined ? null : f.yield || 0,
      bp: f.pb ? 1 / f.pb : null,
      foreign: net(0),
      trust: net(1),
      value: Math.log(r.lots * r.o.close[r.n - 1] + 1),
    };
  }
  F.toRanks(rows, ALL_NAMES);
  for (const r of rows) r.score = score(r.z);
  const ranked = rows.sort((a, b) => b.score - a.score || (a.code < b.code ? -1 : 1));
  ranked.forEach((r, i) => (r.rank = i + 1));
  const locked = updatePicks(s, ranked);

  const industries = [...new Set(Object.values(all).map((x) => (x.kind === 'stock' ? x.fund.industry || '其他' : x.kind)))].sort();
  const stocks = Object.values(all).map((x) => {
    const c = x.o.close;
    return [x.code, x.name, x.market, industries.indexOf(x.kind === 'stock' ? x.fund.industry || '其他' : x.kind), round(c[x.n - 1]), round(x.n > 1 ? (c[x.n - 1] / c[x.n - 2] - 1) * 100 : 0), x.rank || 0, Math.round(x.lots)];
  });

  const buckets = Array.from({ length: BUCKETS }, () => ({}));
  const instDays = Object.keys(s.inst).sort();
  for (const x of Object.values(all)) {
    const { o, n, fund: f } = x;
    const a = atr(o);
    const ma60 = n >= 60 ? mean(o.close.slice(-60)) : null;
    buckets[bucketOf(x.code)][x.code] = {
      g: o.g[0], // 第一筆在日期表的位置；中間缺的日子補前一天
      c: fill(o, s.days.length, 'close'),
      h: fill(o, s.days.length, 'high'),
      atr: round(a),
      ma60: round(ma60),
      z: x.z && Object.fromEntries(NAMES.map((k) => [k, Math.round(x.z[k] * 100)])),
      x: x.x && Object.fromEntries(NAMES.map((k) => [k, round(x.x[k], 4)])),
      rev: s.months.map((m) => ((s.rev[m] || {})[x.code] || [null])[0]).reverse(),
      inst: instDays.map((d) => { const r = s.inst[d][x.code]; return r ? [Math.round(r[0] / 1000), Math.round(r[1] / 1000)] : [0, 0]; }),
      pe: f.pe ?? null, dy: f.yield ?? null, pb: f.pb ?? null, eps: f.eps ?? null, epsQ: f.epsPeriod || null, gm: f.grossMargin ?? null,
    };
  }

  const closes = s.days.map((d) => s.index[d] && s.index[d].close);
  const ok = closes.filter(Boolean);
  const main = {
    v: 1,
    at: Date.now(),
    days: s.days,
    closed: s.closed.slice(-30),
    instDay: instDays[instDays.length - 1] || null,
    instDays,
    months: s.months.slice().reverse(),
    index: { c: closes, ma20: round(mean(ok.slice(-20))), ma60: round(mean(ok.slice(-60))) },
    industries,
    stocks,
    buckets: BUCKETS,
    stop: ATR_STOP,
    weights: model.weights,
    factors: F.FACTORS,
    picks: track(s, all).slice(-24),
    validation: loadValidation(),
  };
  return { main, buckets, locked };
}

function fill(o, total, key) {
  const out = [];
  let k = 0;
  let v = null;
  for (let g = o.g[0]; g < total; g++) {
    if (o.g[k] === g) v = o[key][k++];
    out.push(round(v));
  }
  return out;
}

function loadValidation() {
  try {
    return require('../validation.json');
  } catch {
    return null;
  }
}

module.exports = { build, series, bucketOf, kindOf, BUCKETS, MIN_LOTS };
