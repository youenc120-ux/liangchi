// 全市場視圖：每檔股票一條細線，依序排滿整個畫面，手指附近展開成可讀的列
const LENS = 54; // 焦點列高度（px）
const SPREAD = 2.7;
const css = (el, n) => getComputedStyle(el).getPropertyValue(n).trim();

export class Field {
  constructor(canvas, { onFocus, onOpen }) {
    Object.assign(this, { canvas, onFocus, onOpen, items: [], focus: 0, target: 0, shuffle: null, raf: 0 });
    this.ctx = canvas.getContext('2d');
    this.calm = matchMedia('(prefers-reduced-motion: reduce)');
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.scheme = matchMedia('(prefers-color-scheme: dark)');
    this.onScheme = () => { this.colors = null; this.draw(); };
    this.scheme.addEventListener('change', this.onScheme);
    this.bind();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.scheme.removeEventListener('change', this.onScheme);
  }

  // 換排序：同一檔股票的線從舊位置移到新位置
  set(items, keepCode) {
    const old = new Map(this.items.map((x, i) => [x.code, i]));
    const first = !this.items.length;
    this.items = items;
    const k = Math.max(0, items.findIndex((x) => x.code === keepCode));
    this.target = k;
    if (first || this.calm.matches) this.focus = k;
    this.shuffle = first || this.calm.matches ? null : { from: items.map((x, i) => old.get(x.code) ?? i), t0: performance.now() };
    this.emit(true);
    this.wake();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(3, devicePixelRatio || 1);
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  bind() {
    const c = this.canvas;
    let start = null;
    const y = (e) => e.clientY - c.getBoundingClientRect().top;
    c.addEventListener('pointerdown', (e) => {
      if (!this.items.length) return;
      c.setPointerCapture(e.pointerId);
      this.held = true;
      const p = y(e);
      start = { y: p, last: p, moved: 0, hit: this.rowAt(p), t: e.timeStamp };
    });
    c.addEventListener('pointermove', (e) => {
      if (!start) return;
      const p = y(e);
      const dy = p - start.last;
      start.moved += Math.abs(dy);
      if (start.moved < 5) return;
      if (!start.drag) {
        start.drag = true;
        if (start.hit === null) this.aim((start.y / this.h) * this.items.length);
      }
      // 慢慢移動時一次只走一兩檔，快速滑動時跨過整個市場
      const speed = Math.abs(dy) / Math.max(1, e.timeStamp - start.t);
      const wide = this.items.length / this.h;
      const gain = Math.min(wide, 0.05 + wide * Math.max(0, speed - 0.08) * 1.6);
      this.aim(this.target + dy * gain);
      start.last = p;
      start.t = e.timeStamp;
    });
    const end = (e) => {
      if (start && !start.drag && e.type === 'pointerup') {
        const now = Math.round(this.target);
        if (start.hit === null) this.aim((start.y / this.h) * this.items.length);
        else if (start.hit === now) this.onOpen(this.items[now]);
        else this.aim(start.hit);
      }
      start = null;
      this.held = false;
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.aim(this.target + Math.sign(e.deltaY) * Math.max(1, Math.abs(e.deltaY) / 40)); }, { passive: false });
    c.addEventListener('keydown', (e) => {
      const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 25, PageUp: -25, Home: -1e9, End: 1e9 }[e.key];
      if (step) { e.preventDefault(); this.aim(Math.round(this.target) + step); }
      if (e.key === 'Enter') this.onOpen(this.items[Math.round(this.target)]);
    });
  }

  aim(i) {
    this.target = Math.max(0, Math.min(this.items.length - 1, i));
    if (this.calm.matches) this.focus = this.target;
    this.emit();
    this.wake();
  }

  emit(force) {
    const x = this.items[Math.round(this.target)];
    if (x && (force || x !== this.shown)) { this.shown = x; this.onFocus(x, Math.round(this.target)); }
  }

  rowAt(y) {
    if (!this.pos) return null;
    let best = null;
    for (const [i, p] of this.rows || []) if (Math.abs(p - y) < 22 && (best === null || Math.abs(p - y) < Math.abs(this.pos[best] - y))) best = i;
    return best;
  }

  wake() { if (!this.raf) this.raf = requestAnimationFrame((t) => this.tick(t)); }

  tick(t) {
    this.raf = 0;
    const d = this.target - this.focus;
    const dt = Math.min(50, t - (this.last || t));
    this.last = t;
    this.focus += d * (1 - Math.exp(-(dt || 16) / 70));
    if (Math.abs(this.target - this.focus) < 0.004) this.focus = this.target;
    this.draw(t);
    if (this.focus !== this.target || this.shuffle) this.wake();
    else this.last = 0;
  }

  layout() {
    const n = this.items.length;
    const lens = new Float64Array(n);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const u = (i - this.focus) / SPREAD;
      lens[i] = LENS / (1 + u * u * u * u * 0.35 + u * u * 0.55);
      if (Math.abs(u) > 9) lens[i] = 0;
      sum += lens[i];
    }
    const base = Math.max(0, this.h - 28 - sum) / n;
    this.pos = new Float64Array(n);
    this.size = lens;
    let y = 14;
    for (let i = 0; i < n; i++) {
      const s = lens[i] + base;
      this.pos[i] = y + s / 2;
      y += s;
    }
  }

  draw(now = performance.now()) {
    const { ctx, w, h, items } = this;
    if (!w || !items.length) return;
    const C = (this.colors ||= Object.fromEntries(['ink', 'soft', 'line', 'up', 'down'].map((k) => [k, css(this.canvas, `--${k}`)])));
    const font = getComputedStyle(this.canvas).fontFamily;
    this.layout();
    ctx.clearRect(0, 0, w, h);
    let k = 1;
    if (this.shuffle) {
      const u = Math.min(1, (now - this.shuffle.t0) / 900);
      k = 1 - (1 - u) ** 4;
      if (u >= 1) this.shuffle = null;
    }
    const at = (f) => { const a = Math.floor(f); const b = Math.min(items.length - 1, a + 1); return this.pos[a] + (this.pos[b] - this.pos[a]) * (f - a); };
    const mid = w * 0.5;
    const unit = (w * 0.235) / 10; // 漲跌停 10% 的長度
    ctx.lineWidth = 1;
    ctx.strokeStyle = C.line;
    ctx.beginPath();
    ctx.moveTo(mid + 0.5, 0);
    ctx.lineTo(mid + 0.5, h);
    ctx.stroke();
    this.rows = [];
    items.forEach((x, i) => {
      const y = this.shuffle ? at(this.shuffle.from[i] + (i - this.shuffle.from[i]) * k) : this.pos[i];
      const s = this.size[i];
      const near = Math.min(1, s / 24);
      const p = Math.max(-10, Math.min(10, x.pct || 0));
      ctx.globalAlpha = 0.34 + near * 0.66;
      ctx.fillStyle = p > 0 ? C.up : p < 0 ? C.down : C.soft;
      const len = Math.max(1, Math.abs(p) * unit);
      const t = 0.7 + near * 1.3;
      ctx.fillRect(p < 0 ? mid - len : mid, y - t / 2, len, t);
      if (s > 15 && !this.shuffle) {
        this.rows.push([i, y]);
        if (this.grouped && i && items[i - 1].industry !== x.industry) {
          ctx.globalAlpha = 1;
          ctx.fillStyle = C.line;
          ctx.fillRect(20, y - s / 2, w - 40, 1); // 產業分界
        }
        const a = Math.min(1, (s - 15) / 14);
        const big = Math.min(1, s / LENS);
        ctx.globalAlpha = a * (0.45 + 0.55 * big);
        ctx.fillStyle = C.ink;
        ctx.textBaseline = 'middle';
        ctx.font = `${big > 0.93 ? 600 : 400} ${12 + 5 * big}px ${font}`;
        ctx.textAlign = 'left';
        ctx.fillText(x.name.length > 5 ? x.name.slice(0, 5) : x.name, 20, y);
        ctx.textAlign = 'right';
        ctx.fillText(`${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(x.pct || 0).toFixed(2)}`, w - 20, y);
      }
    });
    ctx.globalAlpha = 1;
  }
}
