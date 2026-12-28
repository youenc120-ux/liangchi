import { deriveKey, loadKey, saveKey, dropKey } from './vault.js';
import { D, loadMain, loadLive, loadQuotes, loadAI, detail, marketOpen, needToday, exitLevel, mine } from './data.js';
import { Field } from './field.js';

const $ = (s, el = document) => el.querySelector(s);
const view = $('#view');
const tabs = $('#tabs');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const dir = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
const num = (v, d) => (v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const px = (v) => num(v, v >= 1000 ? 0 : v >= 100 ? 1 : 2);
const pct = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}%`);
const md = (d) => `${+d.slice(4, 6)} 月 ${+d.slice(6)} 日`;
const ymd = (d) => `${d.slice(0, 4)} 年 ${md(d)}`;
const icon = {
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  find: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/></svg>',
};
let field = null;
let leave = null;
let sort = 'rank';
let focused = null;

function toast(t) {
  const el = $('#toast');
  el.textContent = t;
  el.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('on'), 2600);
}

/* ---------- 解鎖 ---------- */

function lockScreen(message = '') {
  tabs.hidden = true;
  view.className = 'lock';
  view.innerHTML = `<form id="unlock">
      <h1>量尺</h1>
      <label for="pw">密碼</label>
      <input id="pw" type="password" autocomplete="current-password" required>
      <button class="act">打開</button>
      <p class="err" role="alert">${esc(message)}</p>
    </form>`;
  $('#unlock').onsubmit = async (e) => {
    e.preventDefault();
    const b = $('button', e.target);
    b.disabled = true;
    b.textContent = '解鎖中…';
    try {
      const key = await deriveKey($('#pw').value);
      await loadMain(key);
      await saveKey(key);
      start();
    } catch (err) {
      const why = err.status === 404 ? '還沒有資料，第一次更新完成後才能打開。' : err.name === 'OperationError' ? '密碼不對。' : '連不上網路，請稍後再試。';
      lockScreen(why);
      $('#pw').focus();
    }
  };
}

/* ---------- 全市場 ---------- */

const stamp = () => (D.isLive && marketOpen() ? `盤中 ${D.quoteTime}` : `${md(D.isLive ? D.liveDay : D.main.days.at(-1))}收盤`);

function indexLine() {
  const up = D.ranked.filter((x) => x.pct > 0).length;
  const down = D.ranked.filter((x) => x.pct < 0).length;
  return `<span>${stamp()}</span><span>加權 <b>${num(D.index.v, 0)}</b> <i class="${dir(D.index.pct)}">${pct(D.index.pct)}</i></span><span><i class="up">漲 ${up}</i> <i class="down">跌 ${down}</i></span>`;
}

function ordered() {
  const a = D.ranked.slice();
  if (sort === 'move') a.sort((x, y) => y.pct - x.pct || x.rank - y.rank);
  if (sort === 'group') {
    const g = {};
    for (const x of a) (g[x.industry] ||= []).push(x.pct);
    const m = Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.reduce((p, c) => p + c, 0) / v.length]));
    a.sort((x, y) => m[y.industry] - m[x.industry] || (x.industry < y.industry ? -1 : x.industry > y.industry ? 1 : y.pct - x.pct));
  }
  return a;
}

function showField() {
  view.className = 'field';
  view.innerHTML = `
    <header class="bar"><p class="line" id="ix">${indexLine()}</p><a class="ico" href="#/find" aria-label="搜尋股票">${icon.find}</a></header>
    <a class="focus" id="focus"></a>
    <canvas id="stage" tabindex="0" role="slider" aria-label="全市場股票，上下移動選擇，按 Enter 打開" aria-valuemin="1" aria-valuemax="${D.ranked.length}"></canvas>
    <div class="seg" role="group" aria-label="排序方式">
      ${[['rank', '相對強弱'], ['move', '今日漲跌'], ['group', '產業']].map(([k, t]) => `<button data-k="${k}" aria-pressed="${k === sort}">${t}</button>`).join('')}
    </div>`;
  const stage = $('#stage');
  field = new Field(stage, {
    onFocus(x, i) {
      focused = x.code;
      const f = $('#focus');
      f.href = `#/s/${x.code}`;
      f.innerHTML = `<span class="nm">${esc(x.name)}<small>${x.code}</small></span><span class="pr">${px(x.price)}</span><span class="ds"><b class="${dir(x.pct)}">${pct(x.pct)}</b>${esc(x.industry)}　強弱第 ${x.rank} 名</span>`;
      stage.setAttribute('aria-valuenow', i + 1);
      stage.setAttribute('aria-valuetext', `${x.name}，${pct(x.pct)}，強弱第 ${x.rank} 名`);
    },
    onOpen: (x) => { location.hash = `#/s/${x.code}`; },
  });
  field.grouped = sort === 'group';
  field.set(ordered(), focused);
  $('.seg').onclick = (e) => {
    const k = e.target.dataset.k;
    if (!k || k === sort) return;
    sort = k;
    for (const b of e.currentTarget.children) b.setAttribute('aria-pressed', b.dataset.k === k);
    field.grouped = sort === 'group';
    field.set(ordered(), focused);
  };
  leave = () => { field.destroy(); field = null; };
}

/* ---------- 共用的列 ---------- */

const row = (x, right, sub) => `<li><a href="#/s/${x.code}"><span class="r1">${esc(x.name)}<small>${sub ?? `${x.code}　${esc(x.industry)}`}</small></span><span class="r2">${right}</span></a></li>`;
const priceCell = (x) => `${px(x.price)}<small class="${dir(x.pct)}">${pct(x.pct)}</small>`;

/* ---------- 名單 ---------- */

function nextLock() {
  const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
  const done = D.main.picks.at(-1)?.day.slice(0, 6) === today.slice(0, 6) || +today.slice(6) > 14;
  return `${((+today.slice(4, 6) - (done ? 0 : 1)) % 12) + 1} 月 11 日起的第一個交易日`;
}

function showList() {
  view.className = 'page';
  const p = D.main.picks.at(-1);
  const old = D.main.picks.at(-2);
  if (!p) {
    const top = D.ranked.filter((x) => !x.otc).slice(0, 30);
    view.innerHTML = `<h1>名單</h1>
      <p class="lead">第一份正式名單會在 ${nextLock()}收盤後定案。以下是照目前排序、最前面的 30 檔上市股票，每天會變。</p>
      <ol class="rows">${top.map((x) => row(x, priceCell(x))).join('')}</ol>`;
    return;
  }
  const get = (c) => D.by.get(c) || { code: c, name: c, industry: '已無交易', price: null, pct: null };
  const fresh = p.codes.filter((c) => !old?.codes.includes(c));
  const kept = p.codes.filter((c) => old?.codes.includes(c));
  const out = old ? old.codes.filter((c) => !p.codes.includes(c)) : [];
  const part = (t, l) => (l.length ? `<h2>${t}<small>${l.length} 檔</small></h2><ol class="rows">${l.map((c) => row(get(c), priceCell(get(c)))).join('')}</ol>` : '');
  view.innerHTML = `<h1>${+p.day.slice(4, 6)} 月名單</h1>
    <p class="lead">${md(p.day)}收盤定案，之後不會更動。下一次換名單是 ${nextLock()}。${p.ret === null || p.ret === undefined ? '' : `到目前為止平均 <b class="${dir(p.ret)}">${pct(p.ret)}</b>，同期全體上市股票平均 <b class="${dir(p.base)}">${pct(p.base)}</b>。`}</p>
    ${old ? part('新進', fresh) + part('續留', kept) + part('移出', out) : part('全部', p.codes)}`;
}

/* ---------- 我的 ---------- */

// 一條價格尺：出場價、買進價、現價、買進後高點的相對位置
function scale(e, h, now) {
  const pts = [['出場', e.price, 'x'], ['買進', h.price, 'b'], ['現價', now, 'n']];
  const lo = Math.min(...pts.map((p) => p[1])) * 0.985;
  const hi = Math.max(e.peak, ...pts.map((p) => p[1])) * 1.01;
  const at = (v) => ((v - lo) / (hi - lo)) * 100;
  return `<div class="scale" role="img" aria-label="出場價 ${px(e.price)}，買進價 ${px(h.price)}，現價 ${px(now)}">
    <i class="to" style="left:${Math.min(at(e.price), at(now))}%;width:${Math.abs(at(now) - at(e.price))}%"></i>
    ${pts.map(([t, v, c]) => `<i class="${c}" style="left:${at(v)}%"></i>`).join('')}</div>`;
}

async function showMine(quiet) {
  const before = quiet && $('#hold')?.innerHTML; // 盤中更新時先留著舊內容，算好再換，避免閃動
  view.className = 'page';
  const hs = mine.holdings;
  const ws = mine.watch.map((c) => D.by.get(c)).filter(Boolean);
  view.innerHTML = `<h1>我的</h1>
    <div id="hold">${before || (hs.length ? '<p class="lead">計算中…</p>' : '<p class="lead">記下你買的股票，每天會幫你算出跌破哪個價位該考慮出場。資料只存在這支手機。</p>')}</div>
    <p><a class="act" href="#/add">記一筆持股</a></p>
    <h2>觀察<small>${ws.length ? `${ws.length} 檔` : ''}</small></h2>
    ${ws.length ? `<ol class="rows">${ws.map((x) => row(x, priceCell(x))).join('')}</ol>` : '<p class="note">打開任何一檔股票，按「加入觀察」就會出現在這裡。</p>'}
    <h2>備份</h2>
    <p class="note">換手機或清除瀏覽器資料前，先把內容複製出來保存。</p>
    <p><button class="act plain" id="copy">複製備份</button> <button class="act plain" id="paste">貼上還原</button> <button class="act plain" id="lock">鎖上這支手機</button></p>`;
  $('#copy').onclick = async () => {
    const t = JSON.stringify({ holdings: mine.holdings, watch: mine.watch });
    try { await navigator.clipboard.writeText(t); toast('已複製，找個安全的地方貼上'); } catch { prompt('請手動複製', t); }
  };
  $('#paste').onclick = () => {
    const t = prompt('貼上之前的備份內容');
    if (!t) return;
    try {
      const v = JSON.parse(t);
      if (!Array.isArray(v.holdings) || !Array.isArray(v.watch)) throw 0;
      const good = v.holdings.filter((h) => /^\w{4,7}$/.test(h.code) && h.price > 0 && h.shares > 0 && /^\d{8}$/.test(h.day));
      mine.holdings = good.map(({ id, code, day, price, shares }) => ({ id: String(id), code, day, price, shares }));
      mine.watch = v.watch.filter((c) => D.by.has(c));
      showMine();
      toast('已還原');
    } catch { toast('內容不完整，沒有更動'); }
  };
  $('#lock').onclick = async () => { await dropKey(); location.reload(); };
  if (!hs.length) return;
  const items = await Promise.all(hs.map(async (h) => ({ h, x: D.by.get(h.code), d: await detail(h.code).catch(() => null) })));
  if (!$('#hold')) return;
  let cost = 0;
  let value = 0;
  const cards = items.map(({ h, x, d }) => {
    if (!x) return `<article class="own"><a class="own-h" href="#/add/${h.id}"><b>${esc(h.code)}</b><span>查無資料</span></a></article>`;
    cost += h.price * h.shares;
    value += x.price * h.shares;
    const g = (x.price / h.price - 1) * 100;
    const e = exitLevel(d, D.main.days, h.day, h.price);
    const gap = e && (x.close / e.price - 1) * 100;
    const say = !e ? '上市時間太短，還算不出出場價。' : gap < 0 ? `收盤已跌破出場價 ${px(e.price)}（${e.by}）。` : `收盤跌破 ${px(e.price)} 就考慮出場，還有 ${gap.toFixed(1)}%。`;
    return `<article class="own${e && gap < 0 ? ' broke' : e && gap < 3 ? ' near' : ''}">
      <a class="own-h" href="#/s/${x.code}"><b>${esc(x.name)}</b><span class="${dir(g)}">${pct(g, 1)}</span></a>
      ${e ? scale(e, h, x.price) : ''}
      <p>${say}</p>
      <p class="note">${num(h.shares, 0)} 股，${md(h.day)}買進 ${px(h.price)}，現價 ${px(x.price)}　<a href="#/add/${h.id}">修改</a></p>
    </article>`;
  });
  const t = (value / cost - 1) * 100;
  $('#hold').innerHTML = `${cost ? `<p class="lead">市值 <b>${num(value, 0)}</b> 元，${value >= cost ? '賺' : '賠'} <b class="${dir(t)}">${num(Math.abs(value - cost), 0)}</b> 元（${pct(t, 1)}），未扣手續費與稅。</p>` : ''}${cards.join('')}<p class="note">價格尺上，最長的線是現價，綠線是出場價，細線是買進價。</p>`;
}

function showAdd(id) {
  view.className = 'page';
  const h = mine.holdings.find((x) => x.id === id);
  const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
  view.innerHTML = `<header class="bar"><a class="ico" href="#/mine" aria-label="返回">${icon.back}</a></header>
    <h1>${h ? '修改持股' : '記一筆持股'}</h1>
    <form id="f">
      <label>股票代號<input name="code" inputmode="numeric" required maxlength="7" value="${esc(h?.code || '')}" placeholder="例如 2330"></label>
      <label>買進日期<input name="day" type="date" required max="${today}" value="${h ? iso(h.day) : today}"></label>
      <label>買進價格<input name="price" type="number" inputmode="decimal" step="0.01" min="0.01" required value="${h?.price ?? ''}"></label>
      <label>股數（1 張是 1000 股）<input name="shares" type="number" inputmode="numeric" step="1" min="1" required value="${h?.shares ?? 1000}"></label>
      <p class="err" role="alert"></p>
      <button class="act">${h ? '儲存' : '記下'}</button>
      ${h ? '<button type="button" class="act plain" id="del">刪除這筆</button>' : ''}
    </form>`;
  $('#f').onsubmit = (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    const code = v.code.trim().toUpperCase();
    if (!D.by.has(code)) return ($('.err').textContent = '找不到這個代號。目前有上市與上櫃，沒有興櫃。');
    const n = { id: h?.id || String(Date.now()), code, day: v.day.replace(/-/g, ''), price: +v.price, shares: +v.shares };
    mine.holdings = h ? mine.holdings.map((x) => (x.id === h.id ? n : x)) : [...mine.holdings, n];
    location.hash = '#/mine';
  };
  if (h) $('#del').onclick = (e) => {
    if (e.target.dataset.sure) { mine.holdings = mine.holdings.filter((x) => x.id !== h.id); location.hash = '#/mine'; return; }
    e.target.dataset.sure = 1;
    e.target.textContent = '再按一次就刪除';
  };
}

/* ---------- 搜尋 ---------- */

function showFind() {
  view.className = 'page';
  view.innerHTML = `<header class="bar"><a class="ico" href="#/" aria-label="返回">${icon.back}</a><input id="q" type="search" placeholder="代號或名稱" aria-label="代號或名稱" autocomplete="off" enterkeyhint="search"></header><ol class="rows" id="hits"></ol>`;
  const all = [...D.by.values()];
  const show = () => {
    const q = $('#q').value.trim().toUpperCase();
    const hit = q ? all.filter((x) => x.code.startsWith(q) || x.name.toUpperCase().includes(q)).sort((a, b) => b.lots - a.lots).slice(0, 40) : [];
    $('#hits').innerHTML = hit.map((x) => row(x, priceCell(x), `${x.code}　${x.otc ? '上櫃' : '上市'}　${esc(x.industry)}`)).join('') || (q ? '<li class="note">找不到。目前有上市、上櫃與 ETF，沒有興櫃。</li>' : '');
  };
  $('#q').oninput = show;
  $('#q').focus();
}

/* ---------- 個股 ---------- */

const RAW = {
  revYoY: (v) => pct(v * 100, 1), revAccel: (v) => `${v > 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)} 個百分點`, revHigh: (v) => (v >= 1 ? '創一年新高' : `高點的 ${(v * 100).toFixed(0)}%`),
  high52: (v) => `高點的 ${(v * 100).toFixed(0)}%`, mom12: (v) => pct(v * 100, 0), lowVol: (v) => `每天約 ${(-v * 100).toFixed(1)}%`, ep: (v) => (v > 0 ? `${(1 / v).toFixed(1)} 倍` : '近四季虧損'), dy: (v) => `${v.toFixed(1)}%`,
};

function chart(el, d, days) {
  const c = el.getContext('2d');
  const label = $('#at');
  const st = getComputedStyle(el);
  const n = d.c.length;
  let on = null;
  const draw = () => {
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (!w) return;
    const r = Math.min(3, devicePixelRatio || 1);
    el.width = w * r;
    el.height = h * r;
    c.setTransform(r, 0, 0, r, 0, 0);
    const v = d.c.filter(Number.isFinite);
    const lo = Math.min(...v);
    const hi = Math.max(...v);
    const X = (i) => (i / Math.max(1, n - 1)) * w;
    const Y = (p) => 12 + (1 - (p - lo) / (hi - lo || 1)) * (h - 34);
    c.fillStyle = st.getPropertyValue('--soft');
    c.strokeStyle = st.getPropertyValue('--line');
    c.font = `11px ${st.fontFamily}`;
    c.textAlign = 'center';
    let last = '';
    for (let i = 0; i < n; i++) {
      const m = days[d.g + i].slice(4, 6);
      if (m !== last && last) {
        c.beginPath(); c.moveTo(X(i), h - 22); c.lineTo(X(i), h - 17); c.stroke();
        if (+m % 2 === 1 && X(i) > 14 && X(i) < w - 14) c.fillText(`${+m}月`, X(i), h - 4);
      }
      last = m;
    }
    c.strokeStyle = st.getPropertyValue('--ink');
    c.lineWidth = 1.4;
    c.lineJoin = 'round';
    c.beginPath();
    d.c.forEach((p, i) => { if (Number.isFinite(p)) c.lineTo(X(i), Y(p)); });
    c.stroke();
    if (on !== null) {
      c.lineWidth = 1;
      c.beginPath(); c.moveTo(X(on), 0); c.lineTo(X(on), h - 24); c.stroke();
      c.fillStyle = st.getPropertyValue('--ink');
      c.beginPath(); c.arc(X(on), Y(d.c[on]), 3.5, 0, 7); c.fill();
    }
    label.textContent = on === null ? '過去一年，已還原除權息與分割' : `${ymd(days[d.g + on])}　${px(d.c[on])}　到現在 ${pct((d.c[n - 1] / d.c[on] - 1) * 100, 1)}`;
  };
  const move = (e) => {
    const b = el.getBoundingClientRect();
    on = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - b.left) / b.width) * (n - 1))));
    draw();
  };
  el.onpointerdown = (e) => { el.setPointerCapture(e.pointerId); move(e); };
  el.onpointermove = (e) => { if (on !== null) move(e); };
  el.onpointerup = el.onpointercancel = () => { on = null; draw(); };
  const ro = new ResizeObserver(draw);
  ro.observe(el);
  return () => ro.disconnect();
}

function bars(vals, cap) {
  const m = Math.max(1, ...vals.map((v) => Math.abs(v || 0)));
  return `<div class="bars" role="img" aria-label="${esc(cap)}">${vals.map((v) => `<i class="${dir(v)}" style="--v:${((Math.abs(v || 0) / m) * 100).toFixed(1)}%"></i>`).join('')}</div>`;
}

async function showStock(code) {
  view.className = 'page stock';
  const x = D.by.get(code);
  if (!x) return (view.innerHTML = `<header class="bar"><a class="ico" href="#/" aria-label="返回">${icon.back}</a></header><p class="lead">找不到 ${esc(code)}。</p>`);
  const watching = () => mine.watch.includes(code);
  view.innerHTML = `<header class="bar"><button class="ico" id="bk" aria-label="返回">${icon.back}</button><button class="act plain" id="w" aria-pressed="${watching()}">${watching() ? '觀察中' : '加入觀察'}</button></header>
    <h1>${esc(x.name)}<small>${x.code}　${x.otc ? '上櫃' : '上市'}　${esc(x.industry)}</small></h1>
    <p class="price" id="pr"></p>
    <canvas id="ch" class="chart"></canvas><p class="note" id="at">載入中…</p><div id="more"></div>`;
  priceOf(x);
  $('#bk').onclick = () => (history.length > 1 ? history.back() : (location.hash = '#/'));
  $('#w').onclick = (e) => {
    mine.watch = watching() ? mine.watch.filter((c) => c !== code) : [...mine.watch, code];
    e.target.textContent = watching() ? '觀察中' : '加入觀察';
    e.target.setAttribute('aria-pressed', watching());
  };
  let d;
  try { d = await detail(code); } catch { d = null; }
  if (location.hash !== `#/s/${code}`) return;
  if (!d) return ($('#at').textContent = '這檔的細節暫時抓不到，請稍後再試。');
  leave = chart($('#ch'), d, D.main.days);
  const names = Object.fromEntries(D.main.factors);
  const z = d.z && Object.entries(d.z).sort((a, b) => b[1] - a[1]);
  const total = D.ranked.length;
  const good = z?.filter(([, v]) => v >= 75).map(([k]) => names[k]);
  const bad = z?.filter(([, v]) => v <= 25).map(([k]) => names[k]);
  const say = z ? `和 ${total} 檔成交量足夠的股票相比，排第 <b>${x.rank}</b> 名。${good.length ? `強在${good.slice(0, 3).join('、')}。` : ''}${bad.length ? `弱在不符合「${bad.slice(-3).join('、')}」。` : ''}` : x.etf ? 'ETF 是一籃子股票，不和個股放在一起排名。' : '成交量太小或上市不到半年，沒有放進排名。';
  const rev = d.rev || [];
  const yo = rev.map((v, i) => (i >= 12 && v && rev[i - 12] ? (v / rev[i - 12] - 1) * 100 : null)).slice(-13);
  const e = exitLevel(d, D.main.days, '99999999', x.close);
  const f = d.inst.reduce((a, r) => a + r[0], 0);
  const t = d.inst.reduce((a, r) => a + r[1], 0);
  $('#more').innerHTML = `
    <p class="lead">${say}</p>
    <div id="ai"></div>
    ${z ? `<h2>和全市場比</h2><p class="note">越靠右代表贏過越多股票。</p><dl class="pos">${z.map(([k, v]) => `<div><dt>${names[k]}</dt><dd><span class="tr"><i style="left:${v}%"></i></span><b>${d.x[k] === null ? '無資料' : RAW[k](d.x[k])}</b></dd></div>`).join('')}</dl>` : ''}
    ${yo.some((v) => v !== null) ? `<h2>月營收，和去年同月比</h2>${bars(yo, `近 ${yo.length} 個月營收年增率`)}<p class="note">${+D.main.months.at(-1).slice(4)} 月 ${pct(yo.at(-1), 1)}。左邊最早，右邊最新；紅色是成長，綠色是衰退。</p>` : ''}
    ${d.inst.some((r) => r[0] || r[1]) ? `<h2>法人買賣超，近 20 個交易日</h2>${bars(d.inst.map((r) => r[0]), '外資每日買賣超')}<p class="note">外資合計 ${num(f, 0)} 張</p>${bars(d.inst.map((r) => r[1]), '投信每日買賣超')}<p class="note">投信合計 ${num(t, 0)} 張</p>` : ''}
    <h2>其他數字</h2>
    <dl class="kv">${[['本益比', d.pe === null ? '—' : num(d.pe, 1)], ['殖利率', d.dy === null ? '—' : `${num(d.dy, 1)}%`], ['股價淨值比', num(d.pb, 2)], [d.epsQ ? `EPS（${d.epsQ}累計）` : 'EPS', num(d.eps, 2)], ['20 日均量', `${num(x.lots, 0)} 張`], ['一天平均波動', d.atr ? pct((d.atr / x.close) * 100, 1).replace('+', '±') : '—'], ['如果今天買，出場價', e ? px(e.price) : '—']].map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>
    <p><a class="act" href="https://news.google.com/search?q=${encodeURIComponent(`${x.name} ${x.code}`)}&hl=zh-TW&gl=TW" target="_blank" rel="noopener noreferrer">看最近的新聞</a></p>`;
  const a = (await loadAI())?.items[code];
  const box = $('#ai');
  if (!a || !box || location.hash !== `#/s/${code}`) return;
  const tone = { 正面: 'up', 負面: 'down' }[a.view] || '';
  box.innerHTML = `<h2>AI 讀最近的新聞</h2>
    <p><b class="${tone}">${a.view === '中性' ? '中性' : `偏${a.view}`}</b>　${esc(a.point)}</p>
    ${a.risk ? `<p>留意：${esc(a.risk)}</p>` : ''}
    ${a.news.length ? `<ul class="src">${a.news.map((n) => `<li><a href="${esc(n.l)}" target="_blank" rel="noopener noreferrer">${esc(n.t)}</a> <small>${esc(n.s)}</small></li>`).join('')}</ul>` : ''}
    <p class="note">${md(a.day)}依 ${a.n} 則標題與公告判讀，只看標題、可能看錯，不影響排名。</p>`;
}
const priceOf = (x) => { const p = $('#pr'); if (p) p.innerHTML = `${px(x.price)}<b class="${dir(x.pct)}">${pct(x.pct)}</b><small>${stamp()}</small>`; };

/* ---------- 成績 ---------- */

async function showProof() {
  view.className = 'page';
  const v = D.main.validation;
  const done = D.main.picks.filter((p) => p.ret !== null && p.ret !== undefined);
  const table = (head, rows) => `<div class="wide"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => (i ? `<td class="${/^[+−]/.test(c) ? (c[0] === '+' ? 'up' : 'down') : ''}">${c}</td>` : `<th scope="row">${c}</th>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
  view.innerHTML = `<h1>成績</h1>
    <p class="lead">排名準不準，用結果說話。上半部是正式名單公布後的真實紀錄，下半部是用歷史資料的回測。</p>
    <h2>正式名單</h2>
    ${done.length ? table(['名單', '平均', '全體平均', '贏過平均的檔數'], done.slice().reverse().map((p) => [`${p.day.slice(0, 4)}/${p.day.slice(4, 6)}`, pct(p.ret), pct(p.base), `${p.beat}%`])) : `<p class="note">還沒有正式名單。第一份會在 ${nextLock()}定案，之後每個月累積一筆，不能事後修改。</p>`}
    ${v ? `<h2>歷史回測</h2><p>${esc(v.summary)}</p>${table(['期間', '名單', '全體平均', '大盤'], v.segments.map((s) => [s.k, pct(s.net, 1), pct(s.base, 1), pct(s.idx, 1)]))}
    ${table(['', '新排名', '舊評分'], v.compare)}
    ${v.limits ? `<p><b>它的限制</b>　${esc(v.limits)}</p>` : ''}
    <p class="note">${esc(v.method)}</p>` : ''}
    <div id="aip"></div>
    <h2>排名怎麼來</h2>
    <p>每檔股票在下面每一項都和全市場比，換算成贏過多少股票，再合起來排序：${D.main.factors.map((f) => f[1]).join('、')}。</p>
    <p class="note">只用公開資料，僅供個人研究。排名靠前代表「目前條件比別人好」，不代表一定會漲，也不是買賣建議。</p>
    <p class="note">資料到 ${ymd(D.main.days.at(-1))}，法人到 ${D.main.instDay ? md(D.main.instDay) : '—'}，營收到 ${D.main.months.at(-1).slice(0, 4)} 年 ${+D.main.months.at(-1).slice(4)} 月。網頁更新於 ${new Date(D.main.at).toLocaleString('zh-TW', { dateStyle: 'medium', timeStyle: 'short' })}。</p>`;
  const ai = await loadAI();
  const box = $('#aip');
  if (!ai || !box) return;
  const ready = ai.score.filter((s) => s.rows.some((r) => r.n));
  box.innerHTML = `<h2>AI 判讀</h2><p>雲端的開源模型（${esc(ai.model)}）每天讀名單與熱門股的新聞標題。已記錄 ${ai.log.length} 天，之後對照實際漲跌。</p>${ready.map((s) => table([`之後 ${s.h} 個交易日`, '筆數', '比全體平均', '贏過平均'], s.rows.map((r) => [r.v, num(r.n, 0), pct(r.ex), r.win === null ? '—' : `${r.win}%`]))).join('') || '<p class="note">要再過 5 個交易日才有第一批結果。在那之前，不知道它準不準。</p>'}`;
}

/* ---------- 路由與更新 ---------- */

function route() {
  if (!D.main) return;
  leave?.();
  leave = null;
  const [, page = '', arg] = location.hash.split('/');
  const go = { '': showField, list: showList, mine: () => showMine(), proof: showProof, find: showFind, add: () => showAdd(arg), s: () => showStock(arg) }[page] || showField;
  const tab = { '': 'field', find: 'field', s: null, add: 'mine' }[page] ?? page;
  for (const a of tabs.children) a.toggleAttribute('aria-current', a.dataset.tab === tab);
  document.documentElement.classList.toggle('fixed', go === showField);
  scrollTo(0, 0);
  go();
}

// 盤中只更新數字，不重畫整頁，免得手指正在滑的時候跳掉
function repaint(all) {
  const [, page = '', arg] = location.hash.split('/');
  if (page === '' && field) {
    $('#ix').innerHTML = indexLine();
    // 整個市場都更新時，依漲跌或產業排列的順序也會變；手指正在滑就先不動
    if (all && sort !== 'rank' && !field.held) field.set(ordered(), focused);
    else field.draw();
    field.emit(true);
  } else if (page === 's') priceOf(D.by.get(arg));
  else if (page === 'list') { const y = scrollY; showList(); scrollTo(0, y); }
  else if (page === 'mine' && !arg) { const y = scrollY; showMine(true).then(() => scrollTo(0, y)); }
}

function onScreen() {
  const [, page = '', arg] = location.hash.split('/');
  if (page === '' && field) return (field.rows || []).map(([i]) => field.items[i].code);
  if (page === 's') return [arg];
  if (page === 'list') return D.main.picks.at(-1)?.codes || [];
  if (page === 'mine') return [...mine.holdings.map((h) => h.code), ...mine.watch];
  return [];
}

// 盤中：畫面上的股票每 5 秒、整個市場每 30 秒更新。收盤後只在今天的資料還沒到時補一次收盤價
const SCREEN_MS = 5000;
const MARKET_MS = 30000;
let sweepAt = 0;
let liveAt = 0;
async function beat() {
  if (!document.hidden && D.main) {
    const open = marketOpen();
    const gap = Date.now() - sweepAt;
    let ok = false;
    if (open ? gap > MARKET_MS : needToday() && gap > 600000) {
      sweepAt = Date.now();
      ok = await loadQuotes();
      if (ok) repaint(true);
    } else if (open) {
      ok = await loadQuotes(onScreen());
      if (ok) repaint();
    }
    // 轉接失效時退回 GitHub 的盤中檔
    if (open && !ok && Date.now() - liveAt > 60000) {
      liveAt = Date.now();
      if (await loadLive()) repaint(true);
    }
  }
  setTimeout(beat, SCREEN_MS);
}

async function refreshMain() {
  if (document.hidden || !D.key || Date.now() - D.main.at < 3 * 3600e3) return;
  const at = D.main.at;
  sweepAt = 0;
  try { if ((await loadMain(D.key)).at !== at) route(); } catch { /* 離線時沿用手上的資料 */ }
}

function start() {
  tabs.hidden = false;
  route();
  beat();
}

addEventListener('hashchange', route);
document.addEventListener('visibilitychange', refreshMain);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {}); // 不支援離線時照常使用

const key = await loadKey();
if (!key) lockScreen();
else {
  view.className = 'lock';
  view.innerHTML = '<p class="note">載入中…</p>';
  try { await loadMain(key); start(); } catch (e) {
    lockScreen(e.name === 'OperationError' ? '密碼已更換，請重新輸入。' : e.status === 404 ? '還沒有資料，第一次更新完成後才能打開。' : '連不上網路，請稍後再試。');
  }
}
