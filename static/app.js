/* Climbing Shoe Price Tracker UI */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const eur = (v) => (v == null ? "–" : "€" + Number(v).toFixed(2));
const sizeLabel = (s) => (s == null ? "?" : String(s).replace(/\.5$/, "½").replace(/\.0$/, ""));
const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "#");

// Geizhals "go to shop" links expire after a while (then they land on Geizhals, not the shop).
// Once one is probably stale, open the shop another way: its own search, or the top search
// result for the shoe on its website. Decided at render time, so the online copy stays right too.
function shopLink(o) {
  const name = o.merchant;
  const maxAge = (state.overview?.link_fresh_hours ?? 12) * 3600e3;
  const fresh = o.link_at && Date.now() - Date.parse(o.link_at) < maxAge;
  if (o.source !== "geizhals" || !o.fallback || (fresh && o.url)) {
    if (!o.url) return null;
    return { href: o.url, title: o.source === "geizhals" ? `Opens this offer at ${name} (via Geizhals)` : `Opens this offer at ${name}` };
  }
  const f = o.fallback;
  return {
    href: f.url,
    title: f.kind === "search" ? `Opens ${name}'s search for this shoe`
      : f.kind === "jump" ? `Opens the top search result for this shoe on ${f.site}`
        : `Opens the top search result for ${name} and this shoe`,
  };
}
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

const SERIES = [
  { key: "geizhals", label: "Geizhals lowest (AT)", color: "--series-1", dots: false },
  { key: "lowest", label: "Lowest across shops", color: "--series-2", dots: true },
  { key: "average", label: "Average across shops", color: "--series-3", dots: true },
  { key: "lowest_pref", label: "Lowest in size 42 / 42½", color: "--series-4", dots: true },
];

// Status badges: a coloured dot (CSS) plus a label, so colour is never the only cue.
const DELIVERY = {
  confirmed: ["b-good", "Ships to AT"],
  unconfirmed_eu: ["b-warn", "EU shop · AT delivery not specified"],
  non_eu: ["b-bad", "Non-EU · customs/import VAT possible"],
  unknown: ["b-neutral", "Delivery unknown"],
};
const SIZE_STATUS = {
  in_stock: ["b-good", "In stock"],
  soon: ["b-warn", "Soon"],
  out_of_stock: ["b-bad", "Sold out"],
  unknown: ["b-neutral", "Not shown"],
  not_listed: ["b-neutral", "Not listed"],
};
const BRANDS = ["La Sportiva", "Scarpa", "Five Ten", "Evolv", "Tenaya", "Unparallel", "Mad Rock", "Ocun", "Red Chili"];
function splitName(name) {
  const b = BRANDS.find((x) => name.toLowerCase().startsWith(x.toLowerCase() + " "));
  return b ? [b, name.slice(b.length + 1)] : ["", name];
}
const ASSET_BASE = document.documentElement.dataset.mode === "static" ? "static/" : "/static/";
const SIZE_RANK = { in_stock: 0, soon: 1, unknown: 2, not_listed: 3, out_of_stock: 4 };
const DELIVERY_RANK = { confirmed: 0, unconfirmed_eu: 1, unknown: 2, non_eu: 3 };

const state = {
  overview: null, product: null, days: 183, history: null, listings: null,
  sort: "total", polling: null,
};

// The published online copy (GitHub Pages) has no server: it reads JSON snapshots
// and hides everything that would change something.
const STATIC = document.documentElement.dataset.mode === "static";

async function api(path, opts) {
  if (STATIC) {
    if (opts?.method && opts.method !== "GET") throw new Error("read-only copy");
    path = path.replace(/^\/api\//, "data/") + ".json";
  }
  const r = await fetch(path, opts);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

function relTime(iso) {
  if (!iso) return "never";
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`;
  return d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
}

/* ---------------- overview & cards ---------------- */
async function loadOverview() {
  const ov = await api("/api/overview");
  state.overview = ov;
  if (!state.product) state.product = ov.products[0]?.key;
  const last = ov.last_scan;
  const next = ov.next_scan ? new Date(ov.next_scan).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "–";
  $("#scan-meta").textContent = STATIC
    ? `Read-only copy · updated ${relTime(ov.published_at)} · shops last checked ${relTime(last?.finished_at)}`
    : ov.scan_running
    ? "Scanning shops…"
    : `Last scan ${relTime(last?.finished_at)} · next automatic scan ${next}`;
  const on = ov.online;
  if (!STATIC && on?.url) {
    const a = document.createElement("a");
    a.href = on.url; a.target = "_blank"; a.rel = "noopener";
    a.className = "online-link" + (on.last_error ? " err" : "");
    a.textContent = on.last_error ? " · online copy: update failed" : " · online copy ↗";
    a.title = on.last_error ? `Last update failed: ${on.last_error}` : on.last_ok ? `Updated ${relTime(on.last_ok)}` : "Updating…";
    $("#scan-meta").append(a);
  }
  setScanButton(ov.scan_running);
  renderCards();
  renderChannels();
  renderImportPanel();
  if (ov.scan_running && !STATIC) startPolling();
}

function delta(v) {
  if (v == null) return `<span class="muted">–</span>`;
  if (Math.abs(v) < 0.005) return "±€0";
  const cls = v < 0 ? "delta-down" : "delta-up";
  return `<span class="${cls}">${v < 0 ? "▼" : "▲"} €${Math.abs(v).toFixed(2)}</span>`;
}

function renderCards() {
  const wrap = $("#cards");
  const keepScroll = wrap.scrollLeft; // phones show the cards as a swipeable row
  wrap.innerHTML = "";
  for (const p of state.overview.products) {
    const best = p.best_pref;
    const price = best ? (best.total ?? best.price) : null;
    // A div acting as a button: a real <button> can't hold the shop link, the price input or Save.
    const card = document.createElement("div");
    card.setAttribute("role", "button");
    card.tabIndex = 0;
    card.dataset.key = p.key;
    card.className = "card" + (p.key === state.product ? " active" : "");
    card.setAttribute("aria-pressed", p.key === state.product);
    const under = best && p.target != null && price <= p.target;
    const link = best && shopLink(best);
    const [brand, model] = splitName(p.name);
    card.innerHTML = `
      <div class="card-head">
        <div class="shot"><img src="${ASSET_BASE}img/${encodeURIComponent(p.key)}.jpg" alt="" loading="lazy" onerror="this.parentNode.remove()"></div>
        <div class="title">
          ${brand ? `<div class="brand-name">${esc(brand)}</div>` : ""}
          <h3>${esc(model)}</h3>
          ${under ? `<span class="badge b-good">Below target</span>` : ""}
        </div>
      </div>
      <div>
        <div class="sub">Best price in size ${state.overview.preferred_sizes.map(sizeLabel).join(" / ")}${best && best.total != null ? " incl. shipping" : ""}</div>
        <div class="hero">
          <span class="price">${price != null ? eur(price) : "—"}</span>
          <span class="where">${best ? `at ${link
            ? `<a class="shop-link" href="${esc(safeUrl(link.href))}" target="_blank" rel="noopener noreferrer" title="${esc(link.title)}">${esc(best.merchant)}<span aria-hidden="true"> ↗</span></a>`
            : `<b>${esc(best.merchant)}</b>`} · size ${sizeLabel(best.size)}` : "no offer in your size yet"}</span>
        </div>
      </div>
      <div class="kpis">
        <div class="kpi"><div class="label">Any size from</div><div class="value">${eur(p.best_any?.price)}</div></div>
        <div class="kpi"><div class="label" title="Average of the cheapest offer per shop">Avg. of ${p.n_shops} shop${p.n_shops === 1 ? "" : "s"}</div><div class="value">${eur(p.average)}</div></div>
        <div class="kpi"><div class="label" title="Change of the Geizhals lowest price over 7 and 30 days">7d / 30d change</div><div class="value">${delta(p.change_7)} / ${delta(p.change_30)}</div></div>
      </div>
      ${STATIC ? `<div class="target-row sub">Alert target: ${p.target != null ? eur(p.target) : "none"}</div>` : `<div class="target-row">
        <label for="t-${p.key}">Alert me at or below</label>
        <input id="t-${p.key}" type="number" min="1" step="1" value="${p.target ?? ""}" placeholder="€">
        <button class="btn" type="button" data-save="${p.key}">Save</button>
        <span class="saved" aria-live="polite"></span>
      </div>`}`;
    card.addEventListener("click", (ev) => {
      if (ev.target.closest(".target-row, .shop-link")) return;
      selectProduct(p.key);
    });
    card.addEventListener("keydown", (ev) => {
      if (ev.target !== card || (ev.key !== "Enter" && ev.key !== " ")) return;
      ev.preventDefault();
      selectProduct(p.key);
    });
    card.querySelector("[data-save]")?.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const v = card.querySelector("input").value;
      const target = v === "" ? null : Number(v);
      const msg = card.querySelector(".saved");
      try {
        await api(`/api/products/${p.key}/target`, {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target }),
        });
      } catch {
        msg.textContent = "Enter a price between €1 and €9,999";
        return;
      }
      p.target = target;
      msg.textContent = "Saved";
      if (p.key === state.product) loadHistory();
    });
    wrap.appendChild(card);
  }
  wrap.scrollLeft = keepScroll;
  $("#card-dots").innerHTML = state.overview.products.map((p) =>
    `<button type="button" data-key="${esc(p.key)}" aria-label="${esc(p.name)}"></button>`).join("");
  markActive();
}

function markActive() {
  document.querySelectorAll("#cards .card, #card-dots button").forEach((el) => {
    const on = el.dataset.key === state.product;
    el.classList.toggle("active", on);
    el.setAttribute("aria-pressed", String(on));
  });
}

function selectProduct(key, { scroll = true } = {}) {
  if (key !== state.product) {
    state.product = key;
    markActive();
    loadProduct();
  }
  if (scroll && isCarousel()) {
    document.querySelector(`#cards .card[data-key="${CSS.escape(key)}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
  }
}

// Phones: swiping the card row selects the shoe that ends up in the middle.
const isCarousel = () => getComputedStyle($("#cards")).overflowX === "auto";
let swipeTimer;
$("#cards").addEventListener("scroll", () => {
  if (!isCarousel()) return;
  clearTimeout(swipeTimer);
  swipeTimer = setTimeout(() => {
    const wrap = $("#cards");
    const r0 = wrap.getBoundingClientRect(), mid = r0.left + r0.width / 2;
    let best = null, dist = Infinity;
    wrap.querySelectorAll(".card").forEach((c) => {
      const r = c.getBoundingClientRect();
      const d = Math.abs(r.left + r.width / 2 - mid);
      if (d < dist) { dist = d; best = c; }
    });
    if (best) selectProduct(best.dataset.key, { scroll: false });
  }, 120);
}, { passive: true });
$("#card-dots").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-key]");
  if (b) selectProduct(b.dataset.key);
});

/* ---------------- chart ---------------- */
async function loadHistory() {
  const key = state.product;
  const h = await api(`/api/products/${key}/history`);
  if (key !== state.product) return; // user switched product meanwhile
  state.history = h;
  renderChart();
}

function renderChart() {
  const h = state.history;
  if (!h) return;
  const p = state.overview.products.find((x) => x.key === state.product);
  $("#chart-title").textContent = `${p.name}: price history`;
  const series = SERIES.map((s) => ({ ...s, color: cssVar(s.color), points: h[s.key] || [] }));
  $("#legend").innerHTML = series.map((s) =>
    `<span><i style="background:${s.color}"></i>${esc(s.label)}${s.points.length ? "" : " <em>(no data yet)</em>"}</span>`).join("")
    + (h.target != null ? `<span><i class="dash"></i>Your target</span>` : "");
  const own = h.lowest.length;
  $("#chart-sub").textContent = h.geizhals.length
    ? `Geizhals history since ${h.geizhals[0][0]}. The app's own lines grow with every daily scan (${own} day${own === 1 ? "" : "s"} so far).`
    : `The app's own history grows with every daily scan (${own} day${own === 1 ? "" : "s"} so far). Geizhals history could not be loaded.`;
  PriceChart.render($("#chart"), series, {
    days: state.days, target: h.target, tooltipEl: $("#tooltip"),
    ariaLabel: `${p.name} price history`,
    emptyText: "No price data in this range yet. History builds up with each daily scan.",
  });
  renderChartTable(series);
}

function renderChartTable(series) {
  const cutoff = state.days ? new Date(Date.now() - state.days * 86400000).toISOString().slice(0, 10) : "";
  const days = new Map();
  series.forEach((s, i) => s.points.forEach(([d, v]) => {
    if (d < cutoff || v == null) return;
    if (!days.has(d)) days.set(d, Array(series.length).fill(null));
    days.get(d)[i] = v;
  }));
  const rows = [...days.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 400);
  $("#chart-table").innerHTML = rows.length
    ? `<table><thead><tr><th>Date</th>${series.map((s) => `<th>${esc(s.label)}</th>`).join("")}</tr></thead><tbody>${
      rows.map(([d, vs]) => `<tr><td>${d}</td>${vs.map((v) => `<td>${v == null ? "" : eur(v)}</td>`).join("")}</tr>`).join("")
    }</tbody></table>`
    : `<p class="muted">No data in this range.</p>`;
}

$("#ranges").addEventListener("click", (ev) => {
  const b = ev.target.closest("button");
  if (!b) return;
  state.days = Number(b.dataset.days);
  document.querySelectorAll("#ranges button").forEach((x) => x.classList.toggle("on", x === b));
  renderChart();
});
let resizeTimer, lastWidth = innerWidth;
window.addEventListener("resize", () => {
  // phones fire resize when the address bar slides away; only redraw when the width changes
  if (innerWidth === lastWidth) return;
  lastWidth = innerWidth;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(renderChart, 120);
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", renderChart);

/* ---------------- offers table ---------------- */
async function loadListings() {
  const key = state.product;
  const L = await api(`/api/products/${key}/listings`);
  if (key !== state.product) return;
  state.listings = L;
  renderListings();
  renderSources();
  renderManual();
}

function effective(l) { return l.total ?? l.price; }

function sortListings(rows) {
  const by = {
    total: (a, b) => effective(a) - effective(b),
    "total-desc": (a, b) => effective(b) - effective(a),
    price: (a, b) => a.price - b.price,
    merchant: (a, b) => a.merchant.localeCompare(b.merchant) || effective(a) - effective(b),
    "merchant-desc": (a, b) => b.merchant.localeCompare(a.merchant),
    size: (a, b) => (SIZE_RANK[a.pref_status] - SIZE_RANK[b.pref_status]) || effective(a) - effective(b),
    delivery: (a, b) => (DELIVERY_RANK[a.delivery] - DELIVERY_RANK[b.delivery]) || effective(a) - effective(b),
  };
  return rows.slice().sort(by[state.sort] || by.total);
}

function renderListings() {
  const L = state.listings;
  const q = $("#f-text").value.trim().toLowerCase();
  const fSize = $("#f-size").checked, fAt = $("#f-at").checked, fV = $("#f-vienna").checked, fNonEu = $("#f-noneu").checked;
  let rows = L.listings.filter((l) =>
    (!q || `${l.merchant} ${l.variant}`.toLowerCase().includes(q)) &&
    (!fSize || l.pref_status === "in_stock") &&
    (!fAt || l.delivery === "confirmed") &&
    (!fV || l.vienna_store) &&
    (fNonEu || l.delivery !== "non_eu"));
  rows = sortListings(rows);
  const cheapest = rows.filter((r) => r.pref_status === "in_stock").reduce((m, r) => (m && effective(m) <= effective(r) ? m : r), null);
  $("#offers-sub").textContent = `${rows.length} of ${L.listings.length} listings · scanned ${relTime(L.scanned_at)} · prices in EUR`;
  document.querySelectorAll("table.offers th[data-sort]").forEach((th) => {
    const base = state.sort.replace("-desc", "");
    th.classList.toggle("sorted", th.dataset.sort === base);
    th.classList.toggle("desc", state.sort.endsWith("-desc"));
  });
  const pref = state.overview.preferred_sizes;
  $("#offers-body").innerHTML = rows.length ? rows.map((l) => {
    const [dc, dl] = DELIVERY[l.delivery] || DELIVERY.unknown;
    const [sc, sl] = SIZE_STATUS[l.pref_status] || SIZE_STATUS.unknown;
    const sizes = l.sizes.map((s) => {
      const isPref = pref.some((p) => Math.abs(p - s.size) < 0.01);
      const cls = (s.availability === "in_stock" ? "in" : s.availability === "out_of_stock" ? "out" : "") + (isPref ? " pref" : "");
      return `<span class="${cls}" title="${esc(s.availability.replace("_", " "))}">${sizeLabel(s.size)}</span>`;
    }).join("");
    const priceNote = l.price_is_pref_size ? `<div class="sub">size ${sizeLabel(l.pref_size)}</div>` : (l.sizes.length ? `<div class="sub">cheapest size</div>` : "");
    const link = shopLink(l);
    return `<tr class="${l === cheapest ? "best" : ""}">
      <td class="c-shop"><div class="shop">${esc(l.merchant)}</div>
        <div class="sub">${esc(l.country || "?")} · via ${esc(l.source)}</div>
        ${l.vienna_store ? `<div class="badges"><span class="badge b-info" title="${esc(l.vienna_store)}">Vienna store</span></div>` : ""}</td>
      <td class="variant c-variant">${esc(l.variant)}${sizes ? `<div class="sizes">${sizes}</div>` : ""}
        ${l.vienna_store ? `<div class="sub">Store: ${esc(l.vienna_store)} · in-store stock not checked</div>` : ""}</td>
      <td class="c-status"><span class="badge ${sc}">${sl}</span>${l.pref_size != null ? `<div class="sub">size ${sizeLabel(l.pref_size)}</div>` : ""}</td>
      <td class="num price-cell c-price">${eur(l.price)}<span class="m-only">${l.shipping == null ? " + shipping ?" : l.shipping === 0 ? " · free shipping" : " + " + eur(l.shipping) + " shipping"}</span>${priceNote}</td>
      <td class="num c-ship">${l.shipping == null ? `<span class="sub">unknown</span>` : l.shipping === 0 ? "free" : eur(l.shipping)}</td>
      <td class="num total-cell c-total">${l.total == null ? `<span class="sub">–</span>` : eur(l.total)}</td>
      <td class="c-delivery"><span class="badge ${dc}">${dl}</span>${l.delivery !== "confirmed" && l.info_url
        ? `<div class="sub"><a href="${esc(safeUrl(l.info_url))}" target="_blank" rel="noopener">Check on Geizhals ↗</a> then click the bookmark</div>` : ""}${l.note ? `<div class="sub" title="${esc(l.note)}">${esc(l.note.slice(0, 70))}${l.note.length > 70 ? "…" : ""}</div>` : ""}</td>
      <td class="c-go">${link ? `<a class="go" href="${esc(safeUrl(link.href))}" target="_blank" rel="noopener noreferrer" title="${esc(link.title)}">Open shop ↗</a>` : ""}</td>
    </tr>`;
  }).join("") : `<tr class="empty-row"><td colspan="8">No listings match. ${L.listings.length ? "Try loosening the filters." : "Run a scan with “Refresh now”."}</td></tr>`;
}

function renderSources() {
  const S = state.listings.sources;
  $("#sources").innerHTML = S.length ? "<span class='muted'>Sources in last scan:</span> " + S.map((s) =>
    s.ok ? `<span class="badge b-good" title="${s.count} offers">${esc(s.source)} (${s.count})</span>`
      : `<span class="badge b-bad" title="${esc(s.message)}">${esc(s.source)}: ${esc(s.message.slice(0, 80))}</span>`).join(" ") : "";
  const blocked = S.filter((s) => !s.ok);
  const banner = $("#banner");
  const maxAge = state.overview.import_max_age_days * 86400000;
  const recentImport = (state.listings.imports || []).some((i) => Date.now() - new Date(i.imported_at) < maxAge);
  if (!STATIC && blocked.some((s) => s.source === "geizhals") && !recentImport) {
    banner.hidden = false;
    banner.innerHTML = `<b>No Geizhals data for this shoe yet.</b> Geizhals refuses automated requests, so its shops and price history come from your browser instead: click the <b>?</b> button at the top for how (about 10 seconds per page).`;
  } else banner.hidden = true;
}

function renderManual() {
  $("#manual").innerHTML = state.listings.manual.map((m) => {
    const [dc, dl] = DELIVERY[m.delivery] || DELIVERY.unknown;
    return `<a href="${esc(safeUrl(m.url))}" target="_blank" rel="noopener noreferrer">
      <div class="name"><span>${esc(m.name)}</span><span class="sub">${esc(m.country)} ↗</span></div>
      <div class="badges"><span class="badge ${dc}">${dl}</span>${m.vienna ? `<span class="badge b-info">${esc(/vienna/i.test(m.vienna) ? m.vienna : "Vienna: " + m.vienna)}</span>` : ""}</div>
      ${m.hint ? `<div class="sub" style="margin-top:4px">${esc(m.hint)}</div>` : ""}
    </a>`;
  }).join("");
}

["#f-text", "#f-size", "#f-at", "#f-vienna", "#f-noneu"].forEach((s) => $(s).addEventListener("input", renderListings));
$("#f-sort").addEventListener("change", (e) => { state.sort = e.target.value; renderListings(); });
document.querySelectorAll("table.offers th[data-sort]").forEach((th) => th.addEventListener("click", () => {
  const k = th.dataset.sort;
  state.sort = state.sort === k && ["total", "merchant"].includes(k) ? k + "-desc" : k;
  const sel = $("#f-sort");
  if ([...sel.options].some((o) => o.value === state.sort)) sel.value = state.sort;
  renderListings();
}));

/* ---------------- scan ---------------- */
function setScanButton(running) {
  const b = $("#btn-scan");
  b.disabled = running;
  b.textContent = running ? "Scanning…" : "Refresh now";
}

$("#btn-scan").addEventListener("click", async () => {
  await api("/api/scan", { method: "POST" });
  setScanButton(true);
  $("#scan-meta").textContent = "Scanning shops…";
  startPolling();
});

function startPolling() {
  if (state.polling) return;
  state.polling = setInterval(async () => {
    const st = await api("/api/scan/status");
    $("#log").textContent = st.messages.join("\n");
    if (!st.running) {
      clearInterval(state.polling);
      state.polling = null;
      await loadOverview();
      await loadProduct();
    }
  }, 2000);
}

$("#btn-log").addEventListener("click", async () => {
  const panel = $("#log-panel");
  panel.hidden = !panel.hidden;
  $("#btn-log").setAttribute("aria-expanded", String(!panel.hidden));
  if (!panel.hidden) {
    const st = await api("/api/scan/status");
    $("#log").textContent = st.messages.join("\n") || "No scan has run since the app started.";
  }
});

/* ---------------- alerts ---------------- */
const CHANNEL_NAMES = { windows: "Windows notification", ntfy: "Phone push (ntfy)", email: "Email" };
function renderChannels(results) {
  if (STATIC) return;
  const a = state.overview.alerts;
  $("#channels").innerHTML = Object.keys(CHANNEL_NAMES).map((k) => {
    const r = results?.[k];
    let cls = a[k] ? "b-good" : "b-neutral", txt = a[k] ? "enabled" : "off";
    if (r && r !== "disabled") { cls = r === "ok" ? "b-good" : "b-bad"; txt = r === "ok" ? "test sent" : r; }
    return `<span class="badge ${cls}" title="${esc(txt)}">${CHANNEL_NAMES[k]}: ${esc(txt.slice(0, 90))}</span>`;
  }).join("");
}
$("#btn-test").addEventListener("click", async () => {
  const b = $("#btn-test");
  b.disabled = true;
  try { renderChannels(await api("/api/alerts/test", { method: "POST" })); }
  finally { b.disabled = false; }
});

/* ---------------- Geizhals import ---------------- */
// Runs on geizhals.at in your own tab when you click the bookmark: opens the tracker's
// import window, reads the current page and its price history, and hands both over.
function bookmarkletCode(appOrigin) {
  const src = `(()=>{const A=${JSON.stringify(appOrigin)};
if(!/(^|\\.)geizhals\\.(at|de|eu)$/.test(location.hostname)){alert("Price Tracker: open a Geizhals product page or shop info page first.");return}
const w=window.open(A+"/import","pt_import","width=520,height=480");
if(!w){alert("Price Tracker: please allow pop-ups for this site.");return}
const m=location.pathname.match(/-a(\\d+)\\.html/);
const hp=m?fetch("/api/gh0/price_history",{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({id:+m[1],params:{days:9999,loc:"at"}})}).then(r=>r.ok?r.json():null).catch(()=>null):Promise.resolve(null);
let sent=false;
addEventListener("message",async e=>{if(e.origin!==A||!e.data||e.data.type!=="pt-ready"||sent)return;sent=true;
const history=await hp;w.postMessage({type:"pt-geizhals",url:location.href,html:document.documentElement.outerHTML,history},A)});
})();`;
  return "javascript:" + encodeURIComponent(src.replace(/\n/g, ""));
}

function renderImportPanel() {
  if (STATIC) return;
  const ov = state.overview;
  const bm = $("#bookmarklet");
  bm.href = bookmarkletCode(location.origin);
  bm.onclick = (e) => { e.preventDefault(); alert("Drag this button to your bookmarks bar, then click it while a Geizhals page is open."); };
  $("#gh-links").innerHTML = ov.products.map((p) => p.geizhals_urls.map((u, i) =>
    `<a class="gh-link" href="${esc(safeUrl(u))}" target="_blank" rel="noopener">${esc(p.name.replace("La Sportiva ", ""))}${p.geizhals_urls.length > 1 ? ` (${i + 1})` : ""} ↗</a>`).join("")).join("");
  const maxAge = ov.import_max_age_days;
  const chips = ov.products.flatMap((p) => p.imports.map((imp) => {
    const ageDays = (Date.now() - new Date(imp.imported_at)) / 86400000;
    const stale = ageDays > maxAge;
    const fresh = ageDays < 2;
    const cls = stale ? "b-bad" : fresh ? "b-good" : "b-warn";
    const tip = `${imp.n_offers} offers, ${imp.n_history} history days${stale ? ` - older than ${maxAge} days, no longer used for current prices` : ""}`;
    const view = /hloc=(de|eu)/.test(imp.url || "") ? " (+DE/EU shops)" : "";
    return `<span class="badge ${cls}" title="${esc(tip)}">${stale ? "Expired: " : ""}${esc(imp.variant)}${view} · ${relTime(imp.imported_at)}</span>`;
  }));
  $("#import-status").innerHTML = chips.length
    ? `<span class="muted small">Last imports:</span> ${chips.join(" ")}`
    : `<span class="muted small">No imports yet.</span>`;
  // A dot on the ? button when a page was never imported or its import has expired.
  const tracked = ov.products.flatMap((p) => p.imports);
  const needsUpdate = !tracked.length || tracked.some((imp) => (Date.now() - new Date(imp.imported_at)) / 86400000 > maxAge);
  $("#help-dot").hidden = !needsUpdate;
  $("#btn-help").title = needsUpdate ? "Geizhals prices need updating - click for how" : "How to update Geizhals prices";
}

function toggleHelp(open) {
  const pop = $("#help-pop"), btn = $("#btn-help");
  open = open ?? pop.hidden;
  pop.hidden = !open;
  btn.setAttribute("aria-expanded", String(open));
}
$("#btn-help").addEventListener("click", (e) => { e.stopPropagation(); toggleHelp(); });
document.addEventListener("click", (e) => {
  if (!$("#help-pop").hidden && !e.target.closest("#help-pop")) toggleHelp(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("#help-pop").hidden) { toggleHelp(false); $("#btn-help").focus(); }
});

// The import window tells every open tracker tab when it's done.
if ("BroadcastChannel" in window) {
  new BroadcastChannel("price-tracker").onmessage = async (e) => {
    if (e.data?.type !== "imported") return;
    await loadOverview();
    await loadProduct();
    const btn = $("#btn-help");
    btn.classList.remove("flash"); void btn.offsetWidth; btn.classList.add("flash");
  };
}

/* ---------------- boot ---------------- */
async function loadProduct() {
  await Promise.all([loadHistory(), loadListings()]);
}
(async () => {
  try {
    await loadOverview();
    await loadProduct();
  } catch (e) {
    $("#scan-meta").textContent = (STATIC ? "Could not load the price data: " : "Could not reach the app server: ") + e.message;
  }
  // Notice scans started by the scheduler while this page is open.
  if (!STATIC) setInterval(async () => {
    if (state.polling) return;
    try {
      const st = await api("/api/scan/status");
      if (st.running) {
        setScanButton(true);
        $("#scan-meta").textContent = "Scanning shops…";
        startPolling();
      }
    } catch { /* server restarting */ }
  }, 15000);
})();
