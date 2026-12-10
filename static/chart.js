/* Small dependency-free SVG line chart with crosshair tooltip. */
(function () {
  const DAY = 86400000;
  const GAP_DAYS = 4; // break the line when no data for longer than this
  const NS = "http://www.w3.org/2000/svg";

  const toTs = (d) => Date.parse(d + "T00:00:00Z");
  const fmtDate = (ts, opts) => new Date(ts).toLocaleDateString("en-GB", { timeZone: "UTC", ...opts });
  const eur = (v) => "€" + v.toFixed(2);

  function el(name, attrs, parent) {
    const e = document.createElementNS(NS, name);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  function niceTicks(min, max, count) {
    const span = max - min || 1;
    const raw = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) || 10 * mag;
    const start = Math.floor(min / step) * step;
    const ticks = [];
    for (let v = start; v <= max + step * 0.5; v += step) ticks.push(+v.toFixed(2));
    return ticks;
  }

  function timeTicks(t0, t1, width, minGap) {
    const days = (t1 - t0) / DAY;
    const max = Math.max(2, Math.floor(width / minGap));
    const out = [];
    if (days <= 45) {
      const step = Math.max(1, Math.ceil(days / max));
      for (let t = t0; t <= t1; t += step * DAY) out.push([t, fmtDate(t, { day: "numeric", month: "short" })]);
      return out;
    }
    // month ticks
    // a little slack so a 6-month range on a phone still gets 3 labels, not 1
    const stepMonths = [1, 2, 3, 6, 12, 24, 36].find((m) => days / 30.4 / m <= max + 0.5) || 60;
    const d = new Date(t0);
    let y = d.getUTCFullYear(), m = d.getUTCMonth() + 1;
    while (true) {
      if (m > 11) { y += Math.floor(m / 12); m %= 12; }
      const t = Date.UTC(y, m, 1);
      if (t > t1) break;
      if (m % stepMonths === 0 || stepMonths === 1) {
        const label = m === 0 || stepMonths >= 12
          ? String(y)
          : fmtDate(t, { month: "short" }) + (days > 400 ? " " + String(y).slice(2) : "");
        out.push([t, label]);
      }
      m += 1;
    }
    return out;
  }

  /**
   * series: [{key, label, color, points: [[YYYY-MM-DD, value], ...], dots}]
   * opts: {days (0 = all), target, tooltipEl, onEmpty}
   */
  function render(container, series, opts) {
    container.innerHTML = "";
    const width = container.clientWidth || 800;
    const height = container.clientHeight || 340;
    const compact = width < 520; // phones: tighter margins, more date labels
    const M = compact ? { top: 12, right: 60, bottom: 24, left: 38 } : { top: 14, right: 78, bottom: 28, left: 54 };
    const W = width - M.left - M.right, H = height - M.top - M.bottom;

    const now = Date.now();
    const todayTs = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
    const cutoff = opts.days ? todayTs - opts.days * DAY : -Infinity;
    const vis = series.map((s) => ({
      ...s,
      pts: s.points.map(([d, v]) => [toTs(d), v]).filter(([t, v]) => v != null && t >= cutoff),
    }));
    const all = vis.flatMap((s) => s.pts);
    if (!all.length) {
      const div = document.createElement("div");
      div.className = "chart-empty";
      div.textContent = opts.emptyText || "No price data in this range yet.";
      container.appendChild(div);
      return;
    }
    let t0 = opts.days ? cutoff : Math.min(...all.map((p) => p[0]));
    let t1 = Math.max(todayTs, ...all.map((p) => p[0]));
    if (t1 - t0 < 2 * DAY) t0 = t1 - 2 * DAY;
    const vals = all.map((p) => p[1]);
    if (opts.target != null) vals.push(opts.target);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = Math.max((hi - lo) * 0.12, 3);
    lo -= pad; hi += pad;
    const yt = niceTicks(lo, hi, 5);
    lo = Math.min(lo, yt[0]); hi = Math.max(hi, yt[yt.length - 1]);

    const x = (t) => M.left + ((t - t0) / (t1 - t0)) * W;
    const y = (v) => M.top + (1 - (v - lo) / (hi - lo)) * H;

    const svg = el("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", class: compact ? "compact" : "",
      "aria-label": opts.ariaLabel || "Price history chart" }, container);

    const grid = el("g", { class: "grid" }, svg);
    const axis = el("g", { class: "axis" }, svg);
    for (const v of yt) {
      if (v < lo || v > hi) continue;
      el("line", { x1: M.left, x2: M.left + W, y1: y(v), y2: y(v) }, grid);
      const t = el("text", { x: M.left - (compact ? 5 : 8), y: y(v) + 4, "text-anchor": "end" }, axis);
      t.textContent = "€" + (Number.isInteger(v) ? v : v.toFixed(1));
    }
    for (const [t, label] of timeTicks(t0, t1, W, compact ? 56 : 90)) {
      if (t < t0) continue;
      const tx = el("text", { x: x(t), y: M.top + H + 18, "text-anchor": "middle" }, axis);
      tx.textContent = label;
    }

    if (opts.target != null) {
      el("line", { x1: M.left, x2: M.left + W, y1: y(opts.target), y2: y(opts.target),
        stroke: "var(--text-secondary)", "stroke-width": 1.5, "stroke-dasharray": "5 4" }, svg);
      const tl = el("text", { x: M.left + 6, y: y(opts.target) - 6, class: "end-label halo" }, svg);
      tl.textContent = (compact ? "" : "Target ") + eur(opts.target);
    }

    // lines
    for (const s of vis) {
      if (!s.pts.length) continue;
      let d = "";
      s.pts.forEach(([t, v], i) => {
        const gap = i > 0 && t - s.pts[i - 1][0] > GAP_DAYS * DAY;
        d += (i === 0 || gap ? "M" : "L") + x(t).toFixed(1) + "," + y(v).toFixed(1);
      });
      el("path", { d, fill: "none", stroke: s.color, "stroke-width": 2,
        "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
      const isolated = (i) => {
        const prev = i > 0 ? s.pts[i][0] - s.pts[i - 1][0] : Infinity;
        const next = i < s.pts.length - 1 ? s.pts[i + 1][0] - s.pts[i][0] : Infinity;
        return prev > GAP_DAYS * DAY && next > GAP_DAYS * DAY;
      };
      s.pts.forEach(([t, v], i) => {
        if (s.dots && s.pts.length <= 90 || isolated(i)) {
          el("circle", { cx: x(t), cy: y(v), r: 4, fill: s.color, stroke: "var(--surface-1)", "stroke-width": 2 }, svg);
        }
      });
    }

    // direct end labels, de-collided
    const ends = vis.filter((s) => s.pts.length).map((s) => {
      const [t, v] = s.pts[s.pts.length - 1];
      return { s, v, yy: y(v) };
    }).sort((a, b) => a.yy - b.yy);
    for (let i = 1; i < ends.length; i++) {
      if (ends[i].yy - ends[i - 1].yy < 14) ends[i].yy = ends[i - 1].yy + 14;
    }
    for (const e of ends) {
      el("rect", { x: M.left + W + 5, y: e.yy - 4, width: 8, height: 8, rx: 2, fill: e.s.color }, svg);
      const t = el("text", { x: M.left + W + (compact ? 16 : 18), y: e.yy + 4, class: "end-label halo" }, svg);
      t.textContent = eur(e.v);
    }

    // hover layer
    const cross = el("line", { y1: M.top, y2: M.top + H, stroke: "var(--text-secondary)",
      "stroke-width": 1, visibility: "hidden" }, svg);
    const hoverDots = vis.map((s) => el("circle", { r: 5, fill: s.color, stroke: "var(--surface-1)",
      "stroke-width": 2, visibility: "hidden" }, svg));
    // A little wider than the plot so the first and last days are easy to reach with a finger.
    const hit = el("rect", { x: M.left - 6, y: M.top, width: W + 12, height: H, fill: "transparent", class: "hit" }, svg);
    const tip = opts.tooltipEl;

    function valueAt(s, t) {
      let best = null;
      for (const p of s.pts) {
        if (p[0] <= t + DAY / 2) best = p; else break;
      }
      if (!best || t - best[0] > GAP_DAYS * DAY) return null;
      return best;
    }
    function move(ev) {
      const r = svg.getBoundingClientRect();
      const px = ((ev.clientX - r.left) / r.width) * width;
      let t = t0 + ((Math.min(Math.max(px, M.left), M.left + W) - M.left) / W) * (t1 - t0);
      t = Math.round(t / DAY) * DAY;
      cross.setAttribute("x1", x(t)); cross.setAttribute("x2", x(t));
      cross.setAttribute("visibility", "visible");
      let rows = "";
      vis.forEach((s, i) => {
        const p = valueAt(s, t);
        const dot = hoverDots[i];
        if (p) {
          dot.setAttribute("cx", x(p[0])); dot.setAttribute("cy", y(p[1]));
          dot.setAttribute("visibility", "visible");
          rows += `<div class="t-row"><span><i style="background:${s.color}"></i>${s.label}</span><b>${eur(p[1])}</b></div>`;
        } else dot.setAttribute("visibility", "hidden");
      });
      if (opts.target != null) rows += `<div class="t-row"><span>Your target</span><b>${eur(opts.target)}</b></div>`;
      tip.innerHTML = `<div class="t-date">${fmtDate(t, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</div>${rows}`;
      tip.hidden = false;
      const tw = tip.offsetWidth, th = tip.offsetHeight;
      if (ev.pointerType === "touch" || ev.pointerType === "pen") {
        // keep the box clear of the finger: centred on the day, above the chart (or at its top edge)
        const left = Math.min(Math.max(8, ev.clientX - tw / 2), window.innerWidth - tw - 8);
        tip.style.left = left + "px";
        tip.style.top = Math.max(8, r.top - th - 8) + "px";
      } else {
        let left = ev.clientX + 14;
        if (left + tw > window.innerWidth - 8) left = ev.clientX - tw - 14;
        tip.style.left = left + "px";
        tip.style.top = Math.max(8, ev.clientY - th / 2) + "px";
      }
    }
    function leave() {
      cross.setAttribute("visibility", "hidden");
      hoverDots.forEach((d) => d.setAttribute("visibility", "hidden"));
      tip.hidden = true;
    }
    hit.addEventListener("pointerdown", move);
    hit.addEventListener("pointermove", move);
    // Mouse: hide when leaving. Touch: keep the values up after the finger lifts,
    // hide on the next tap elsewhere or when the page scrolls.
    hit.addEventListener("pointerleave", (ev) => { if (ev.pointerType === "mouse") leave(); });
    const outside = (ev) => { if (!svg.isConnected) return cleanup(); if (!svg.contains(ev.target)) leave(); };
    const onScroll = () => { if (!svg.isConnected) return cleanup(); if (!tip.hidden) leave(); };
    function cleanup() {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("scroll", onScroll);
    }
    document.addEventListener("pointerdown", outside);
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  window.PriceChart = { render };
})();
