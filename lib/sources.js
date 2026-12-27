// 證交所資料來源：盤後日資料（www）、基本面開放資料（openapi）、盤中即時報價（mis）
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36';
const RT_BATCH = 25;
const WWW_GAP_MS = 2200; // www.twse.com.tw 請求太密會被暫時封鎖，所以排隊慢慢抓

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function num(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/,/g, '').trim();
  if (s === '' || s === '--' || s === '-' || s === 'N/A') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

async function getJson(url, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return JSON.parse(await res.text());
    } catch (e) {
      lastErr = e;
      if (i < tries - 1) await sleep(3000 * (i + 1));
    }
  }
  throw new Error(`抓取失敗 ${url}: ${lastErr.message}`);
}

let queue = Promise.resolve();
let lastWww = 0;
function wwwJson(path) {
  const run = async () => {
    const wait = lastWww + WWW_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    try {
      return await getJson(`https://www.twse.com.tw/rwd/zh/${path}`);
    } finally {
      lastWww = Date.now();
    }
  };
  queue = queue.then(run, run);
  return queue;
}

// 櫃買中心（上櫃）也有流量限制，用另一條排隊
const TPEX_GAP_MS = 1500;
let tpexQueue = Promise.resolve();
let lastTpex = 0;
function tpexJson(pathAndQuery) {
  const run = async () => {
    const wait = lastTpex + TPEX_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    try {
      return await getJson(`https://www.tpex.org.tw/www/zh-tw/${pathAndQuery}`);
    } finally {
      lastTpex = Date.now();
    }
  };
  tpexQueue = tpexQueue.then(run, run);
  return tpexQueue;
}
const slashDate = (ymd) => encodeURIComponent(`${ymd.slice(0, 4)}/${ymd.slice(4, 6)}/${ymd.slice(6, 8)}`);
const keepOtc = (code) => /^[1-9]\d{3}$/.test(code) || /^00/.test(code); // 上櫃股票與 ETF，略過權證等

const col = (fields, name) => fields.findIndex((f) => f === name);

// 每日收盤行情 -> { stocks: { code: [開, 高, 低, 收, 成交股數] }, names, index }，非交易日回傳 null
async function fetchDailyPrices(date) {
  const j = await wwwJson(`afterTrading/MI_INDEX?date=${date}&type=ALLBUT0999&response=json`);
  if (j.stat !== 'OK' || !Array.isArray(j.tables)) return null;
  const t = j.tables.find((x) => x.fields && x.fields.includes('證券代號') && x.fields.includes('收盤價'));
  if (!t || !t.data || !t.data.length) return null;
  const f = t.fields;
  const [iC, iN, iV, iO, iH, iL, iCl] = ['證券代號', '證券名稱', '成交股數', '開盤價', '最高價', '最低價', '收盤價'].map((n) => col(f, n));
  const stocks = {};
  const names = {};
  for (const r of t.data) {
    const code = r[iC].trim();
    names[code] = r[iN].trim();
    const close = num(r[iCl]);
    if (close === null) continue; // 當日無成交
    stocks[code] = [num(r[iO]), num(r[iH]), num(r[iL]), close, num(r[iV]) || 0];
  }
  let index = null;
  const it = j.tables.find((x) => x.data && x.data.some((r) => r[0] === '發行量加權股價指數'));
  if (it) {
    const r = it.data.find((x) => x[0] === '發行量加權股價指數');
    const sign = /green|-/.test(r[2]) ? -1 : 1;
    index = { close: num(r[1]), change: sign * (num(r[3]) || 0), pct: num(r[4]) };
  }
  return { stocks, names, index };
}

// 三大法人買賣超（股） -> { code: [外資, 投信, 自營商] }
async function fetchInstitutional(date) {
  const j = await wwwJson(`fund/T86?date=${date}&selectType=ALLBUT0999&response=json`);
  if (j.stat !== 'OK' || !j.data || !j.data.length) return null;
  const f = j.fields;
  const iF1 = col(f, '外陸資買賣超股數(不含外資自營商)');
  const iF2 = col(f, '外資自營商買賣超股數');
  const iT = col(f, '投信買賣超股數');
  const iD = col(f, '自營商買賣超股數');
  const out = {};
  for (const r of j.data) {
    out[r[0].trim()] = [(num(r[iF1]) || 0) + (num(r[iF2]) || 0), num(r[iT]) || 0, num(r[iD]) || 0];
  }
  return out;
}

// 融資融券餘額（張） -> { code: [融資餘額, 融券餘額] }
async function fetchMargin(date) {
  const j = await wwwJson(`marginTrading/MI_MARGN?date=${date}&selectType=ALL&response=json`);
  if (j.stat !== 'OK' || !Array.isArray(j.tables)) return null;
  const t = j.tables.find((x) => x.fields && x.fields.includes('代號'));
  if (!t || !t.data || !t.data.length) return null;
  const out = {};
  // 欄位名稱重複（融資、融券各一組），所以用固定位置：6 = 融資今日餘額、12 = 融券今日餘額
  for (const r of t.data) out[r[0].trim()] = [num(r[6]) || 0, num(r[12]) || 0];
  return out;
}

// ---------- 上櫃（櫃買中心） ----------

async function fetchOtcDailyPrices(date) {
  const j = await tpexJson(`afterTrading/dailyQuotes?date=${slashDate(date)}&response=json`);
  const t = j.tables && j.tables.find((x) => x.fields && x.fields.includes('代號') && x.fields.includes('收盤'));
  if (!t || !t.data || !t.data.length) return null;
  const f = t.fields;
  const [iC, iN, iCl, iO, iH, iL, iV] = ['代號', '名稱', '收盤', '開盤', '最高', '最低', '成交股數'].map((n) => col(f, n));
  const stocks = {};
  const names = {};
  for (const r of t.data) {
    const code = String(r[iC]).trim();
    if (!keepOtc(code)) continue;
    names[code] = String(r[iN]).trim();
    const close = num(r[iCl]);
    if (close === null) continue;
    stocks[code] = [num(r[iO]), num(r[iH]), num(r[iL]), close, num(r[iV]) || 0];
  }
  return Object.keys(stocks).length ? { stocks, names } : null;
}

// 欄位依序為：外資(不含自營) 買/賣/超、外資自營 買/賣/超、外資合計 買/賣/超、投信 買/賣/超、
// 自營商(自行) 買/賣/超、自營商(避險) 買/賣/超、自營商合計 買/賣/超、三大法人合計
async function fetchOtcInstitutional(date) {
  const j = await tpexJson(`insti/dailyTrade?type=Daily&sect=EW&date=${slashDate(date)}&response=json`);
  const t = j.tables && j.tables[0];
  if (!t || !t.data || !t.data.length) return null;
  const out = {};
  for (const r of t.data) {
    const code = String(r[0]).trim();
    if (keepOtc(code)) out[code] = [num(r[10]) || 0, num(r[13]) || 0, num(r[22]) || 0];
  }
  return out;
}

async function fetchOtcMargin(date) {
  const j = await tpexJson(`margin/balance?date=${slashDate(date)}&response=json`);
  const t = j.tables && j.tables[0];
  if (!t || !t.data || !t.data.length) return null;
  const iL = col(t.fields, '資餘額');
  const iS = col(t.fields, '券餘額');
  const out = {};
  for (const r of t.data) {
    const code = String(r[0]).trim();
    if (keepOtc(code)) out[code] = [num(r[iL]) || 0, num(r[iS]) || 0];
  }
  return out;
}

async function fetchOtcExRights(startDate, endDate) {
  const j = await tpexJson(`bulletin/exDailyQ?startDate=${slashDate(startDate)}&endDate=${slashDate(endDate)}&response=json`);
  const t = j.tables && j.tables[0];
  const out = {};
  if (!t || !t.data) return out;
  for (const r of t.data) {
    const m = /(\d+)\/(\d+)\/(\d+)/.exec(r[0]);
    const prev = num(r[3]);
    const ref = num(r[4]);
    if (!m || !prev || !ref || ref >= prev) continue;
    const code = String(r[1]).trim();
    (out[code] = out[code] || []).push({ date: `${Number(m[1]) + 1911}${m[2]}${m[3]}`, factor: ref / prev });
  }
  return out;
}

// 上櫃的產業名稱與上市不一致的，統一成上市的叫法
const OTC_INDUSTRY = { 金融業: '金融保險業' };

async function fetchOtcFundamentals() {
  const base = 'https://www.tpex.org.tw/openapi/v1';
  const [val, rev, eps] = await Promise.all([
    getJson(`${base}/tpex_mainboard_peratio_analysis`),
    getJson(`${base}/mopsfin_t187ap05_O`),
    getJson(`${base}/mopsfin_t187ap14_O`),
  ]);
  const out = {};
  const get = (code) => (out[code] = out[code] || {});
  for (const r of val) {
    Object.assign(get(r.SecuritiesCompanyCode), { pe: num(r.PriceEarningRatio), yield: num(r.YieldRatio), pb: num(r.PriceBookRatio) });
  }
  for (const r of rev) {
    Object.assign(get(r['公司代號']), {
      industry: OTC_INDUSTRY[r['產業別']] || r['產業別'],
      revMonth: r['資料年月'],
      rev: num(r['營業收入-當月營收']),
      revMoM: num(r['營業收入-上月比較增減(%)']),
      revYoY: num(r['營業收入-去年同月增減(%)']),
      revCumYoY: num(r['累計營業收入-前期比較增減(%)']),
    });
  }
  for (const r of eps) {
    Object.assign(get(r.SecuritiesCompanyCode), { industry: OTC_INDUSTRY[r['產業別']] || r['產業別'], epsPeriod: `${r.Year}Q${r['季別']}`, eps: num(r['基本每股盈餘']) });
  }
  return out;
}

// 除權息紀錄 -> { code: [{ date, factor }] }，factor = 除權息參考價 ÷ 前一日收盤價，用來還原歷史股價
async function fetchExRights(startDate, endDate) {
  const j = await wwwJson(`exRight/TWT49U?startDate=${startDate}&endDate=${endDate}&response=json`);
  const out = {};
  if (j.stat !== 'OK' || !j.data) return out;
  for (const r of j.data) {
    const m = /(\d+)年(\d+)月(\d+)日/.exec(r[0]);
    const prev = num(r[3]);
    const ref = num(r[4]);
    if (!m || !prev || !ref || ref >= prev) continue;
    const date = `${Number(m[1]) + 1911}${m[2]}${m[3]}`;
    (out[r[1].trim()] = out[r[1].trim()] || []).push({ date, factor: ref / prev });
  }
  return out;
}

// 減資、面額變更、ETF 分割 -> { code: [{ date, factor }] }，factor 可能大於 1
async function fetchCapitalChanges(startDate, endDate) {
  const out = {};
  for (const p of ['reducation/TWTAUU', 'change/TWTB8U', 'split/TWTCAU']) {
    const j = await wwwJson(`${p}?startDate=${startDate}&endDate=${endDate}&response=json`);
    if (j.stat !== 'OK' || !j.data) continue;
    const iPrev = col(j.fields, '停止買賣前收盤價格');
    const iRef = col(j.fields, '恢復買賣參考價');
    for (const r of j.data) {
      const m = /(\d+)\/(\d+)\/(\d+)/.exec(r[0]);
      const prev = num(r[iPrev]);
      const ref = num(r[iRef]);
      if (!m || !prev || !ref) continue;
      const code = r[1].trim();
      (out[code] = out[code] || []).push({ date: `${Number(m[1]) + 1911}${m[2]}${m[3]}`, factor: ref / prev, cap: true });
    }
  }
  return out;
}

async function fetchOtcCapitalChanges(startDate, endDate) {
  const out = {};
  for (const p of ['bulletin/revivt', 'bulletin/pvChgRslt', 'bulletin/etfSplitRslt']) {
    const j = await tpexJson(`${p}?startDate=${slashDate(startDate)}&endDate=${slashDate(endDate)}&response=json`);
    for (const r of (j.tables && j.tables[0] && j.tables[0].data) || []) {
      const prev = num(r[3]);
      const ref = num(r[4]);
      const day = String(r[0]).trim();
      if (!/^\d{7}$/.test(day) || !prev || !ref) continue;
      const code = String(r[1]).trim();
      (out[code] = out[code] || []).push({ date: `${Number(day.slice(0, 3)) + 1911}${day.slice(3)}`, factor: ref / prev, cap: true });
    }
  }
  return out;
}

// 某一天的本益比、殖利率、股價淨值比 -> { code: [pe, yield, pb] }
async function fetchValuation(date) {
  const j = await wwwJson(`afterTrading/BWIBBU_d?date=${date}&selectType=ALL&response=json`);
  if (j.stat !== 'OK' || !j.data || !j.data.length) return null;
  const [iE, iY, iB] = ['本益比', '殖利率(%)', '股價淨值比'].map((n) => col(j.fields, n));
  const out = {};
  for (const r of j.data) out[r[0].trim()] = [num(r[iE]), num(r[iY]), num(r[iB])];
  return out;
}

// 基本面：本益比/殖利率/淨值比、月營收、季 EPS、獲利率
async function fetchFundamentals() {
  const base = 'https://openapi.twse.com.tw/v1';
  const [val, rev, eps, margin] = await Promise.all([
    getJson(`${base}/exchangeReport/BWIBBU_ALL`),
    getJson(`${base}/opendata/t187ap05_L`),
    getJson(`${base}/opendata/t187ap14_L`),
    getJson(`${base}/opendata/t187ap17_L`),
  ]);
  const out = {};
  const get = (code) => (out[code] = out[code] || {});
  for (const r of val) {
    Object.assign(get(r.Code), { pe: num(r.PEratio), yield: num(r.DividendYield), pb: num(r.PBratio) });
  }
  for (const r of rev) {
    Object.assign(get(r['公司代號']), {
      industry: r['產業別'],
      revMonth: r['資料年月'],
      rev: num(r['營業收入-當月營收']),
      revMoM: num(r['營業收入-上月比較增減(%)']),
      revYoY: num(r['營業收入-去年同月增減(%)']),
      revCumYoY: num(r['累計營業收入-前期比較增減(%)']),
    });
  }
  for (const r of eps) {
    Object.assign(get(r['公司代號']), {
      industry: r['產業別'],
      epsPeriod: `${r['年度']}Q${r['季別']}`,
      eps: num(r['基本每股盈餘(元)']),
    });
  }
  for (const r of margin) {
    Object.assign(get(r['公司代號']), {
      grossMargin: num(r['毛利率(%)(營業毛利)/(營業收入)']),
      opMargin: num(r['營業利益率(%)(營業利益)/(營業收入)']),
      netMargin: num(r['稅後純益率(%)(稅後純益)/(營業收入)']),
    });
  }
  return out;
}

// 盤中即時報價。codes 可含 't00'（加權指數）；marketOf(code) 回傳 'tse'（上市）或 'otc'（上櫃）
async function fetchRealtime(codes, marketOf = () => 'tse') {
  const out = {};
  // 一次問太多檔證交所會回空白，所以分批；某一批失敗不影響其他批
  for (let i = 0; i < codes.length; i += RT_BATCH) {
    const chunk = codes.slice(i, i + RT_BATCH);
    const q = chunk.map((c) => `${marketOf(c)}_${c}.tw`).join('|');
    const url = `https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${encodeURIComponent(q)}&json=1&delay=0&_=${Date.now()}`;
    let j;
    try {
      j = await getJson(url, 1);
    } catch {
      continue;
    }
    for (const m of j.msgArray || []) {
      const prev = num(m.y);
      const first = (s) => (s ? num(s.split('_')[0]) : null);
      // z = 最新成交價；剛開盤或暫無成交時用上一筆成交價、買賣一檔中間價代替
      let price = num(m.z) ?? num(m.pz);
      if (price === null) {
        const b = first(m.b);
        const a = first(m.a);
        price = b && a ? (a + b) / 2 : b || a || prev;
      }
      out[m.c] = {
        code: m.c,
        name: m.n,
        price,
        prev,
        open: num(m.o),
        high: num(m.h),
        low: num(m.l),
        volume: num(m.v), // 累計成交量（張）；指數為成交金額（百萬）
        time: m.t || m['%'] || '',
        date: m.d,
        change: price !== null && prev ? price - prev : null,
        pct: price !== null && prev ? ((price - prev) / prev) * 100 : null,
      };
    }
  }
  return out;
}

module.exports = { fetchOtcCapitalChanges, fetchCapitalChanges, fetchValuation, fetchOtcDailyPrices, fetchOtcInstitutional, fetchOtcMargin, fetchOtcExRights, fetchOtcFundamentals, fetchExRights, fetchDailyPrices, fetchInstitutional, fetchMargin, fetchFundamentals, fetchRealtime, num };
