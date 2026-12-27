// 雲端每次執行都是全新的機器，所以把抓過的資料存成一個加密檔（data 分支的 state.bin），下次接著用
const src = require('./sources');
const revenue = require('./revenue');

const KEEP_DAYS = 255; // 約一年交易日
const INST_DAYS = 20;
const REV_MONTHS = 26;
const REV_OPEN_UNTIL = 16; // 每月 16 日前，上個月營收可能還在陸續公布或更正，每次重抓

const empty = () => ({ v: 1, px: {}, inst: {}, rev: {}, index: {}, closed: [], picks: [] });

function taipei() {
  const d = new Date(Date.now() + 8 * 3600e3);
  return { ymd: d.toISOString().slice(0, 10).replace(/-/g, ''), hour: d.getUTCHours() + d.getUTCMinutes() / 60, date: d };
}

function* weekdaysBack(from) {
  for (let t = from.getTime(); ; t -= 86400000) {
    const d = new Date(t);
    if (d.getUTCDay() % 6) yield d.toISOString().slice(0, 10).replace(/-/g, '');
  }
}

async function refresh(s, { checkpoint = () => {}, log = console.log } = {}) {
  const now = taipei();
  const days = [];
  let fetched = 0;
  for (const d of weekdaysBack(now.date)) {
    if (days.length >= KEEP_DAYS) break;
    if (d === now.ymd && now.hour < 14) continue;
    if (s.closed.includes(d)) continue;
    if (!s.px[d]) {
      const tse = await src.fetchDailyPrices(d);
      if (!tse) {
        if (d < now.ymd) s.closed.push(d);
        continue;
      }
      const otc = await src.fetchOtcDailyPrices(d);
      if (!otc) {
        if (d === now.ymd) continue; // 上櫃還沒公布，下一輪再抓
        throw new Error(`上櫃缺 ${d} 的行情`);
      }
      s.px[d] = { ...otc.stocks, ...tse.stocks };
      s.index[d] = tse.index;
      if (!s.namesDay || d > s.namesDay) {
        s.namesDay = d;
        s.names = { ...otc.names, ...tse.names };
        s.otc = Object.keys(otc.stocks).filter((c) => !tse.stocks[c]);
      }
      if (++fetched % 25 === 0) {
        log(`股價 ${days.length} / ${KEEP_DAYS}`);
        checkpoint();
      }
    }
    days.push(d);
  }
  days.reverse();
  for (const k of ['px', 'index']) for (const d of Object.keys(s[k])) if (d < days[0]) delete s[k][d];
  s.closed = s.closed.filter((d) => d >= days[0]);
  s.days = days;

  for (const d of days.slice(-INST_DAYS)) {
    if (s.inst[d]) continue;
    const [a, b] = await Promise.all([src.fetchInstitutional(d), src.fetchOtcInstitutional(d)]);
    if (a && b) s.inst[d] = { ...b, ...a };
  }
  for (const d of Object.keys(s.inst)) if (d < days[days.length - INST_DAYS]) delete s.inst[d];

  const months = [];
  for (let i = 1; i <= REV_MONTHS; i++) {
    const d = new Date(Date.UTC(now.date.getUTCFullYear(), now.date.getUTCMonth() - i, 1));
    months.push(d.toISOString().slice(0, 7).replace('-', ''));
  }
  for (const [i, m] of months.entries()) {
    if (s.rev[m] && !(i === 0 && now.date.getUTCDate() <= REV_OPEN_UNTIL)) continue;
    const r = await revenue.fetchMonth(+m.slice(0, 4), +m.slice(4)).catch((e) => {
      if (i > 0) throw e;
      return null; // 月初還沒有任何公司公布
    });
    if (r) s.rev[m] = r;
  }
  for (const m of Object.keys(s.rev)) if (!months.includes(m)) delete s.rev[m];
  s.months = months.filter((m) => s.rev[m]);

  const range = [days[0], now.ymd];
  const parts = await Promise.all([src.fetchExRights, src.fetchCapitalChanges, src.fetchOtcExRights, src.fetchOtcCapitalChanges].map((f) => f(...range)));
  s.events = {};
  for (const p of parts) for (const [c, l] of Object.entries(p)) (s.events[c] = s.events[c] || []).push(...l);

  const fund = await Promise.all([src.fetchFundamentals(), src.fetchOtcFundamentals()]).catch((e) => {
    if (!s.fund) throw e;
    log(`基本面沿用上次資料：${e.message}`);
  });
  if (fund) s.fund = { ...fund[1], ...fund[0] };
  return s;
}

module.exports = { empty, refresh, taipei };
