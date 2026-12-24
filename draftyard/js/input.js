// Fingers, pencil, mouse and wheel. Moving the view is dealt with here;
// everything else goes to the current tool.
const SLOP = { mouse: 4, pen: 6, touch: 9 };

export class Input {
  constructor(app) {
    this.app = app;
    this.fingers = new Map(); // touches on screen, by pointer id
    this.mode = null; // null, 'tool', 'pan', 'orbit' or 'pinch'
    const el = this.el = app.els.ink, on = (n, f, o) => el.addEventListener(n, f, o);
    on('pointerdown', e => this.down(e)); on('pointermove', e => this.move(e)); on('pointerup', e => this.up(e)); on('pointercancel', e => this.gone(e));
    on('pointerleave', e => { if (!this.mode && e.pointerType !== 'touch') this.app.tool?.leave?.(); });
    on('wheel', e => this.wheel(e), { passive: false });
    on('contextmenu', e => e.preventDefault());
    // iPad Safari would otherwise scroll or zoom the page itself.
    for (const n of ['touchstart', 'touchmove']) on(n, e => e.preventDefault(), { passive: false });
    for (const n of ['gesturestart', 'gesturechange']) document.addEventListener(n, e => e.preventDefault(), { passive: false });
  }

  event(e, pane) {
    const r = this.el.getBoundingClientRect(), X = e.clientX - r.left, Y = e.clientY - r.top, type = e.pointerType === 'pen' ? 'pen' : e.pointerType === 'touch' ? 'touch' : 'mouse';
    return { pane, X, Y, x: X - pane.rect.x, y: Y - pane.rect.y, type, touch: type === 'touch', slop: SLOP[type], shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, cx: e.clientX, cy: e.clientY, nav: () => this.handOver(e) };
  }

  down(e) {
    const { app } = this;
    if (!app.doc) return;
    document.activeElement?.blur?.();
    if (e.pointerType === 'touch') {
      if (this.pen) return; // a palm
      this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
      this.capture(e);
      if (this.fingers.size === 2) { this.stopTool(); this.startPinch(); return; }
      if (this.fingers.size > 2) { this.stopTool(); this.mode = 'orbit'; this.last = this.middle(); return; }
    } else { this.capture(e); if (this.mode) return; }
    const r = this.el.getBoundingClientRect(), pane = app.paneAt(e.clientX - r.left, e.clientY - r.top);
    if (!pane || pane.table) return;
    this.pane = pane; this.id = e.pointerId; this.start = this.last = [e.clientX, e.clientY]; this.moved = false; this.button = e.button;
    app.activate(pane);
    const ev = this.event(e, pane);
    if (e.pointerType === 'mouse' && e.button > 0) { this.startNav(e.button === 1 ? (e.shiftKey && !pane.flat ? 'orbit' : 'pan') : pane.flat ? 'pan' : 'orbit', ev); return; }
    if (e.pointerType === 'pen') { this.pen = true; app.emit('pen'); }
    if (e.pointerType === 'touch' && !app.prefs.fingers && !app.tool?.select) { this.startNav(pane.flat ? 'pan' : 'orbit', ev); return; }
    this.mode = 'tool';
    if (ev.touch) this.timer = setTimeout(() => { if (this.mode === 'tool' && !this.moved && app.tool?.hold?.(ev)) { app.tool.abort(); this.mode = 'held'; } }, 480);
    app.tool?.down(ev);
  }
  move(e) {
    const { app } = this;
    if (!app.doc) return;
    if (e.pointerType === 'touch' && this.fingers.has(e.pointerId)) {
      this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.mode === 'pinch') { this.pinch(); return; }
      if (this.mode === 'orbit' && this.fingers.size > 2) { const m = this.middle(); this.nav(m[0] - this.last[0], m[1] - this.last[1]); this.last = m; return; }
    }
    if (this.mode === null) {
      if (e.pointerType === 'touch') return;
      const r = this.el.getBoundingClientRect(), pane = app.paneAt(e.clientX - r.left, e.clientY - r.top);
      if (pane && !pane.table) app.tool?.move(this.event(e, pane));
      return;
    }
    if (e.pointerId !== this.id) return;
    const dx = e.clientX - this.last[0], dy = e.clientY - this.last[1], slop = SLOP[e.pointerType] || 4;
    if (!this.moved && Math.hypot(e.clientX - this.start[0], e.clientY - this.start[1]) > slop) { this.moved = true; clearTimeout(this.timer); }
    if (this.mode === 'pan' || this.mode === 'orbit') { this.last = [e.clientX, e.clientY]; if (this.moved) this.nav(dx, dy); return; }
    this.last = [e.clientX, e.clientY];
    if (this.mode === 'tool' && (this.moved || e.pointerType !== 'touch')) app.tool?.move(this.event(e, this.pane));
  }
  up(e) {
    const { app } = this;
    clearTimeout(this.timer);
    if (e.pointerType === 'pen') this.pen = false;
    if (e.pointerType === 'touch') {
      if (!this.fingers.delete(e.pointerId)) return;
      if (this.mode === 'pinch' || (this.mode === 'orbit' && this.fingers.size)) {
        if (this.fingers.size === 1) { this.mode = 'pan'; this.id = [...this.fingers.keys()][0]; this.last = [...this.fingers.values()][0]; this.moved = true; } else if (!this.fingers.size) this.mode = null;
        return;
      }
    }
    if (e.pointerId !== this.id || this.mode === null) return;
    const mode = this.mode, ev = this.event(e, this.pane);
    this.mode = null;
    if ((mode === 'pan' || mode === 'orbit') && !this.moved && e.pointerType === 'mouse' && this.button === 2) { app.tool?.menu?.(ev); return; }
    if (mode !== 'tool' || !app.tool) return;
    const now = performance.now(), l = this.tap, twice = l && !this.moved && now - l.t < 380 && Math.hypot(l.x - e.clientX, l.y - e.clientY) < SLOP[ev.type] * 2.4;
    ev.moved = this.moved;
    this.tap = this.moved || twice ? null : { t: now, x: e.clientX, y: e.clientY };
    if (twice) app.tool.double(ev); else app.tool.up(ev);
  }
  gone(e) { clearTimeout(this.timer); this.fingers.delete(e.pointerId); if (e.pointerType === 'pen') this.pen = false; if (e.pointerId === this.id || !this.fingers.size) { this.stopTool(); this.mode = null; } }
  capture(e) { try { this.el.setPointerCapture(e.pointerId); } catch { /* already released */ } }
  stopTool() { clearTimeout(this.timer); if (this.mode === 'tool') this.app.tool?.abort(); this.app.loupe = null; }

  // ---- Moving the view ----

  startNav(mode, ev) {
    const { pane } = this;
    this.mode = mode;
    if (pane.flat) return;
    this.about = pane.hitPoint(ev.x, ev.y);
    if (mode === 'orbit' && !pane.memo?.id) { const b = this.app.main; if (b) this.about = [0, 1, 2].map(i => (b[i] + b[i + 3]) / 2); }
  }
  /** A tool has no use for this drag: move the view with it instead. */
  handOver(e) { this.startNav(this.pane.flat ? 'pan' : 'orbit', this.event({ clientX: this.start[0], clientY: this.start[1], pointerType: e.pointerType }, this.pane)); }
  nav(dx, dy) {
    const { cam } = this.pane;
    if (this.mode === 'orbit' && cam.wide) cam.look(dx, dy); else if (this.mode === 'orbit' && !this.pane.flat) cam.orbit(dx * 0.0062, dy * 0.0062, this.about); else cam.pan(dx, dy, this.about);
    this.pane.toFit = false;
    this.app.invalidate();
  }
  middle() { const f = [...this.fingers.values()]; return [0, 1].map(i => f.reduce((s, p) => s + p[i], 0) / f.length); }
  startPinch() {
    const r = this.el.getBoundingClientRect(), m = this.middle(), pane = this.app.paneAt(m[0] - r.left, m[1] - r.top) || this.app.active;
    if (!pane || pane.table) { this.mode = null; return; }
    this.pane = pane; this.app.activate(pane); this.mode = 'pinch'; this.grip = null; this.turned = 0;
    this.about = pane.flat ? null : pane.hitPoint(m[0] - r.left - pane.rect.x, m[1] - r.top - pane.rect.y);
  }
  pinch() {
    const [a, b] = [...this.fingers.values()], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d = Math.hypot(a[0] - b[0], a[1] - b[1]), t = Math.atan2(b[1] - a[1], b[0] - a[0]), g = this.grip;
    this.grip = { m, d, t };
    if (!g) return;
    const { cam, rect } = this.pane, r = this.el.getBoundingClientRect(), x = m[0] - r.left - rect.x, y = m[1] - r.top - rect.y;
    cam.pan(m[0] - g.m[0], m[1] - g.m[1], this.about);
    if (g.d > 10) cam.zoom(d / g.d, x, y, this.about);
    if (!this.pane.flat && !cam.wide) {
      let k = t - g.t; k = Math.atan2(Math.sin(k), Math.cos(k)); this.turned += k;
      if (Math.abs(this.turned) > 0.12) cam.orbit(-k, 0, this.about); // a deliberate twist
    }
    this.pane.toFit = false;
    this.app.invalidate();
  }
  wheel(e) {
    e.preventDefault();
    const { app } = this;
    if (!app.doc) return;
    const r = this.el.getBoundingClientRect(), X = e.clientX - r.left, Y = e.clientY - r.top, pane = app.paneAt(X, Y);
    if (!pane || pane.table) return;
    const d = e.deltaY * (e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? 240 : 1), x = X - pane.rect.x, y = Y - pane.rect.y;
    if (e.shiftKey && !e.ctrlKey) pane.cam.pan(-(e.deltaX || d), 0);
    else pane.cam.zoom(Math.exp(-Math.max(-160, Math.min(160, d)) * (e.ctrlKey ? 0.009 : 0.0019)), x, y, pane.flat ? null : pane.hitPoint(x, y));
    pane.toFit = false;
    app.invalidate();
  }
}
