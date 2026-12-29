const grid = document.querySelector('#grid');
const empty = document.querySelector('#empty');
const search = document.querySelector('#search');
const heroSearch = document.querySelector('#hero-search');
const category = document.querySelector('#category');
const brand = document.querySelector('#brand');
const storeSelect = document.querySelector('#store');
const verdictSelect = document.querySelector('#verdict-filter');
const priceRange = document.querySelector('#price-range');
const sortSelect = document.querySelector('#sort');
const verifiedOnly = document.querySelector('#verified-only');
const watchlistOnly = document.querySelector('#watchlist-only');
const dropsOnly = document.querySelector('#drops-only');
const filtersToggle = document.querySelector('#filters-toggle');
const filtersPanel = document.querySelector('#filters-panel');
const filtersBadge = document.querySelector('#filters-badge');
const resultCount = document.querySelector('#result-count');
const loadMore = document.querySelector('#load-more');
const dialog = document.querySelector('#detail');
const detailBody = document.querySelector('#detail-body');
const compareDialog = document.querySelector('#compare-dialog');
const compareBody = document.querySelector('#compare-body');
const PAGE_SIZE = 24;

let products = [];
let visibleLimit = PAGE_SIZE;
// Watchlist v2: Map<productId, {price, store, savedAt}> where price is the
// best in-stock price when the product was starred (null if none was in
// stock, or for entries migrated from the old id-only format). Alerts are
// checked on this device on each visit — there is no email/push alert.
function loadWatchlist() {
  try {
    const raw = JSON.parse(localStorage.getItem('tvi-watchlist') || '[]');
    if (Array.isArray(raw)) {
      // Old format: array of ids. Migrate; baseline price is filled in
      // from current data on load so no fake "drop" is invented.
      return new Map(raw.filter((id) => typeof id === 'string')
        .map((id) => [id, { price: null, store: null, savedAt: null }]));
    }
    if (raw && raw.v === 2 && raw.items && typeof raw.items === 'object') {
      return new Map(Object.entries(raw.items).map(([id, entry]) => [id, {
        price: Number.isFinite(entry?.price) ? entry.price : null,
        store: typeof entry?.store === 'string' ? entry.store : null,
        savedAt: typeof entry?.savedAt === 'string' ? entry.savedAt : null,
      }]));
    }
  } catch { /* corrupted/blocked storage: start empty, never crash */ }
  return new Map();
}
let watchlist = loadWatchlist();
let compareSet = new Set();

const money = (value) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
const imgSrc = (product) => (window.__IMAGES__ && window.__IMAGES__[product.id]) || product.image;
const inStock = (offer) => !/out of stock|sold out/i.test(offer.stock);
// Best = cheapest confirmed in-stock offer first; "check pincode" and
// out-of-stock offers rank below it (same order the verdict engine uses,
// so the card, detail view and verdict reasons always name the same store).
const bestOffer = (product) => product.offers.length
  ? [...product.offers].sort((a, b) =>
      ({ in: 0, check: 1, out: 2 }[stockState(a)] - { in: 0, check: 1, out: 2 }[stockState(b)])
      || (a.listed_price - b.listed_price))[0]
  : null;
const discountPct = (offer) => (offer && offer.mrp > offer.listed_price)
  ? Math.round((1 - offer.listed_price / offer.mrp) * 100)
  : 0;
const fmtDate = (iso) => {
  if (!iso) return '';
  const date = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date) ? String(iso)
    : date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
const todayIso = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};
const sortedHistory = (product) => [...(product.history || [])]
  .filter((point) => point && point.date && Number.isFinite(point.price))
  .sort((a, b) => String(a.date).localeCompare(String(b.date)));
// A "recent drop" is strictly the latest verified record priced below the
// previous verified record for the same product. Records can come from
// different stores, so callers must name both stores/dates and must not
// present a different-store record as a price cut at the first store.
function recentDrop(product) {
  const points = sortedHistory(product);
  if (points.length < 2) return null;
  const prev = points[points.length - 2];
  const latest = points[points.length - 1];
  if (latest.price >= prev.price) return null;
  const amount = prev.price - latest.price;
  return { prev, latest, amount, pct: (amount / prev.price) * 100, sameStore: prev.store === latest.store };
}
// Best price that can actually be bought: in stock only. Out-of-stock and
// "check pincode" offers never count as the best price for alerts.
function bestInStockOffer(product) {
  const offers = product.offers.filter((offer) => stockState(offer) === 'in');
  return offers.length ? offers.sort((a, b) => a.listed_price - b.listed_price)[0] : null;
}


// Verdict engine v1 (2026-12-27). Rules are deliberately strict:
// BUY needs an in-stock best price that beats the next store by a real margin
// at a trusted store (or a known marketplace seller with a bigger margin),
// stated warranty, and a fresh verification. MRP discount never counts.
// History rules activate once multi-date history exists.
const BIG_STORES = new Set(['Reliance Digital', 'Vijay Sales', 'Croma', 'Tata Neu']);
const KNOWN_SELLERS = new Set(['RetailNet', 'SVPeripherals', 'Truenet Commerce', 'Truenet', 'SuperComNet', 'MPDSLERetail', 'BTPLD']);
const stockState = (offer) => /out of stock|sold out/i.test(offer.stock) ? 'out'
  : /check pincode/i.test(offer.stock) ? 'check' : 'in';
const trustTier = (offer) => (BIG_STORES.has(offer.store) || /Official Store/.test(offer.store)) ? 'trusted'
  : KNOWN_SELLERS.has(offer.seller) ? 'known-marketplace' : 'marketplace';

function verdictFor(product) {
  const reasons = [];
  if (!product.offers.length) return { verdict: 'WAIT', score: 0, reasons: ['Price verification pending — no unverified price shown.'] };
  const offers = [...product.offers].sort((a, b) =>
    ({ in: 0, check: 1, out: 2 }[stockState(a)] - { in: 0, check: 1, out: 2 }[stockState(b)])
    || (a.listed_price - b.listed_price));
  const best = offers[0];
  const ageDays = Math.floor((Date.now() - new Date(best.verified_at)) / 86400000);
  if (stockState(best) === 'out') {
    return { verdict: 'SKIP', score: 5, reasons: ['No in-stock offer at any tracked store right now.'] };
  }
  if (stockState(best) === 'check') {
    return { verdict: 'WAIT', score: 35, reasons: [`Best price ${money(best.listed_price)} at ${best.store}, but stock is not confirmed for your pincode.`] };
  }
  if (ageDays > 7) {
    return { verdict: 'WAIT', score: 30, reasons: [`Best price was verified ${ageDays} days ago — recheck before buying.`] };
  }
  // Multi-date history (activates when daily refresh builds it)
  const dates = [...new Set(product.history.map((h) => h.date))];
  let historyNote = 'Price history is still building — verdict uses store comparison only.';
  if (dates.length >= 3) {
    const low = Math.min(...product.history.map((h) => h.price));
    if (best.listed_price <= low) historyNote = `At its lowest tracked price (${money(low)}).`;
    else if (best.listed_price > low * 1.1) {
      return { verdict: 'WAIT', score: 40, reasons: [`${money(best.listed_price)} is over 10% above its tracked low of ${money(low)}.`] };
    } else historyNote = `Tracked low is ${money(low)} across ${dates.length} dates.`;
  }
  if (offers.length < 2) {
    return { verdict: 'WAIT', score: 45, reasons: [`Only one trusted store tracked so far (${best.store}).`, historyNote] };
  }
  const next = Math.min(...offers.slice(1).map((o) => o.listed_price));
  const save = next - best.listed_price;
  const pct = next ? (save / next) * 100 : 0;
  const warrantyKnown = !/confirm/i.test(best.warranty);
  const tier = trustTier(best);
  if (pct >= 5 && save >= 500) reasons.push(`${pct.toFixed(1)}% (${money(save)}) below the next store.`);
  else if (save > 0) reasons.push(`Only ${money(save)} below the next store — no real advantage yet.`);
  else if (save < 0) reasons.push(`A cheaper ${money(next)} price exists but is out of stock or unconfirmed.`);
  else reasons.push('Tracked stores agree on price — no advantage yet.');
  reasons.push(tier === 'trusted' ? `Seller: ${best.seller} (${best.store}).`
    : tier === 'known-marketplace' ? `Known marketplace seller: ${best.seller} — verify GST invoice before paying.`
    : `Marketplace seller ${best.seller} is not yet trust-checked — verify seller, warranty and GST invoice first.`);
  reasons.push(warrantyKnown ? `Warranty: ${best.warranty}.` : 'Warranty duration not confirmed on the store page.');
  reasons.push(historyNote);
  let score = 50 + Math.min(30, Math.max(-20, pct * 1.5)) + (tier === 'trusted' ? 10 : tier === 'known-marketplace' ? 0 : -15) + (warrantyKnown ? 5 : -10);
  score = Math.max(0, Math.min(100, Math.round(score)));
  const buy = warrantyKnown && ((tier === 'trusted' && pct >= 5 && save >= 500)
    || (tier === 'known-marketplace' && pct >= 10 && save >= 1000));
  return { verdict: buy ? 'BUY' : 'WAIT', score, reasons };
}

function calendarDaysAgo(iso) {
  const then = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today - then) / 86400000);
}
function freshness(offer) {
  if (!offer) return { label: '', cls: '' };
  const verified = new Date(`${String(offer.verified_at).slice(0, 10)}T00:00:00`);
  const days = calendarDaysAgo(offer.verified_at);
  const dateLabel = verified.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  if (days <= 0) return { label: `Verified today • ${dateLabel}`, cls: 'today' };
  if (days === 1) return { label: `Verified yesterday • ${dateLabel}`, cls: '' };
  if (days <= 7) return { label: `Verified ${days} days ago • ${dateLabel}`, cls: '' };
  return { label: `Stale: verified ${days} days ago • ${dateLabel}`, cls: 'stale' };
}

function fillSelect(select, values) {
  [...new Set(values)].sort().forEach((value) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    select.append(option);
  });
}

function saveWatchlist() {
  try {
    localStorage.setItem('tvi-watchlist', JSON.stringify({
      v: 2, items: Object.fromEntries(watchlist),
    }));
  } catch { /* storage full/blocked: watchlist still works for this visit */ }
  document.querySelector('#watchlist-count').textContent = watchlist.size;
}

function filteredProducts() {
  const query = search.value.trim().toLowerCase();
  const [minPrice, maxPrice] = priceRange.value === 'All' ? [0, Infinity] : priceRange.value.split('-').map(Number);
  const list = products.filter((product) => {
    const offer = bestOffer(product);
    if (verifiedOnly.getAttribute('aria-pressed') === 'true' && !offer) return false;
    if (watchlistOnly.getAttribute('aria-pressed') === 'true' && !watchlist.has(product.id)) return false;
    if (dropsOnly && dropsOnly.getAttribute('aria-pressed') === 'true' && !recentDrop(product)) return false;
    if (category.value !== 'All' && product.category !== category.value) return false;
    if (brand.value !== 'All' && product.brand !== brand.value) return false;
    if (storeSelect.value !== 'All' && !product.offers.some((item) => item.store === storeSelect.value)) return false;
    if (verdictSelect && verdictSelect.value !== 'All' && verdictFor(product).verdict !== verdictSelect.value) return false;
    if (priceRange.value !== 'All' && (!offer || offer.listed_price < minPrice || offer.listed_price > maxPrice)) return false;
    if (query) {
      const haystack = `${product.name} ${product.brand} ${product.category} ${product.variant} ${product.offers.map((item) => item.store).join(' ')}`.toLowerCase();
      if (!query.split(/\s+/).every((token) => haystack.includes(token))) return false;
    }
    return true;
  });
  const by = {
    'price-asc': (a, b) => (bestOffer(a)?.listed_price ?? Infinity) - (bestOffer(b)?.listed_price ?? Infinity),
    'price-desc': (a, b) => (bestOffer(b)?.listed_price ?? -1) - (bestOffer(a)?.listed_price ?? -1),
    discount: (a, b) => discountPct(bestOffer(b)) - discountPct(bestOffer(a)),
    newest: (a, b) => new Date(bestOffer(b)?.verified_at || 0) - new Date(bestOffer(a)?.verified_at || 0),
    name: (a, b) => a.name.localeCompare(b.name),
    verdict: (a, b) => verdictFor(b).score - verdictFor(a).score,
    drop: (a, b) => (recentDrop(b)?.pct ?? -1) - (recentDrop(a)?.pct ?? -1),
    featured: (a, b) => {
      const aOffer = bestOffer(a); const bOffer = bestOffer(b);
      if (Boolean(aOffer) !== Boolean(bOffer)) return aOffer ? -1 : 1;
      const dateDiff = new Date(bOffer?.verified_at || 0) - new Date(aOffer?.verified_at || 0);
      if (dateDiff) return dateDiff;
      return discountPct(bOffer) - discountPct(aOffer);
    },
  };
  return list.sort(by[sortSelect.value] || by.featured);
}

// Card declutter (v9): cards carry essentials only. Secondary lines —
// other-store prices ("Also ₹X at Y" / "Only one trusted store tracked
// so far"), the latest-record drop line and the full detailed variant —
// live in the detail dialog (Store prices list, verdict reasons, Price
// history, full Variant line), so nothing is lost, just moved.
function shortVariant(variant) {
  const parts = String(variant || '').split(/\s*[•,]\s*/).filter(Boolean);
  let out = '';
  for (const part of parts) {
    if (/^model\b/i.test(part)) break; // model codes are detail-dialog material
    const next = out ? `${out} · ${part}` : part;
    if (out && next.length > 46) break;
    out = next;
  }
  return out || String(variant || '');
}
// Short stock label for the card; the full stock text stays in details.
function shortStock(offer) {
  const state = stockState(offer);
  if (state === 'out') return 'Out of stock';
  if (state === 'check' || /not available/i.test(offer.stock)) return 'Check pincode';
  if (/^in stock/i.test(offer.stock)) return 'In stock';
  if (/available to order/i.test(offer.stock)) return 'Available to order';
  return 'Listed';
}

function cardHtml(product) {
  const offer = bestOffer(product);
  const fresh = freshness(offer);
  const off = discountPct(offer);
  const watched = watchlist.has(product.id);
  const compared = compareSet.has(product.id);
  const verdict = verdictFor(product);
  const stockCls = offer ? stockState(offer) : '';
  return `
    <article class="card">
      <div class="card-media">
        ${product.image ? `<img src="${esc(imgSrc(product))}" alt="${esc(product.name)}" loading="lazy" onerror="this.remove()">` : `<div class="initials" aria-hidden="true">${esc(initials(product.brand))}</div>`}
        <span class="badge ${verdict.verdict.toLowerCase()}" title="Verdict ${verdict.verdict}, score ${verdict.score}/100 — ${esc(verdict.reasons[0])}">${verdict.verdict} · ${verdict.score}</span>
      </div>
      <p class="card-category">${esc(product.category)}</p>
      <h3>${esc(product.name)}</h3>
      <div class="meta" title="${esc(product.variant)}">${esc(shortVariant(product.variant))}</div>
      <div class="price-block">
        ${offer ? `
          <div class="price-row">
            <span class="price">${money(offer.listed_price)}</span>
            ${off ? `<span class="mrp">${money(offer.mrp)}</span><span class="off">${off}% off</span>` : ''}
          </div>
          <div class="price-sub">
            <span class="store-line"><span class="stock-dot ${stockCls}" aria-hidden="true"></span>Best at <b>${esc(offer.store)}</b> · ${esc(shortStock(offer))}</span>
            <span class="fresh-pill ${fresh.cls}">${esc(fresh.label)}</span>
          </div>
        ` : `
          <div class="pending-price">Price verification pending</div>
          <div class="price-sub">${esc(product.status)} • No unverified price shown</div>
        `}
      </div>
      <div class="card-actions">
        <button type="button" class="details-button" data-product="${esc(product.id)}" aria-label="Open details, all store prices and verdict reasons: ${esc(product.name)}"><span class="btn-label">View details</span><span class="btn-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15M13 6l6 6-6 6"/></svg></span></button>
        <button type="button" class="ghost-button" data-watch="${esc(product.id)}" aria-pressed="${watched}" aria-label="${watched ? 'Remove from' : 'Add to'} watchlist: ${esc(product.name)}"><span class="btn-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="${watched ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.6l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z"/></svg></span><span class="btn-label">${watched ? 'Watching' : 'Watch'}</span></button>
        <button type="button" class="ghost-button" data-compare="${esc(product.id)}" aria-pressed="${compared}" aria-label="${compared ? 'Remove from' : 'Add to'} comparison (up to 3 products): ${esc(product.name)}"><span class="btn-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${compared ? '<path d="M5 12.5l4.5 4.5L19 7.5"/>' : '<path d="M12 5v14M5 12h14"/>'}</svg></span><span class="btn-label">${compared ? 'Comparing' : 'Compare'}</span></button>
      </div>
    </article>`;
}

// Active filters = controls moved away from their defaults in a way that
// changes which products show. Sort is ordering, not filtering, so it is
// not counted. "Verified prices only" is on by default, so switching it
// off counts; the other two toggles count when switched on.
function activeFilterCount() {
  let count = 0;
  if (search.value.trim()) count += 1;
  [category, brand, storeSelect, priceRange, verdictSelect]
    .forEach((control) => { if (control && control.value !== 'All') count += 1; });
  if (verifiedOnly.getAttribute('aria-pressed') !== 'true') count += 1;
  if (watchlistOnly.getAttribute('aria-pressed') === 'true') count += 1;
  if (dropsOnly && dropsOnly.getAttribute('aria-pressed') === 'true') count += 1;
  return count;
}

let filtersOpen = true;
function updateFiltersBadge() {
  if (!filtersToggle || !filtersBadge) return;
  const count = activeFilterCount();
  filtersBadge.textContent = count;
  filtersBadge.hidden = count === 0;
  filtersToggle.setAttribute('aria-label',
    `${filtersOpen ? 'Hide' : 'Show'} filters${count ? `, ${count} active` : ''}`);
}

function render(resetLimit = false) {
  if (resetLimit) visibleLimit = PAGE_SIZE;
  updateFiltersBadge();
  const visible = filteredProducts();
  const shown = visible.slice(0, visibleLimit);
  grid.setAttribute('aria-busy', 'false');
  grid.innerHTML = shown.map(cardHtml).join('');
  observeCardReveals(grid.querySelectorAll('.card'));
  empty.hidden = visible.length !== 0;
  resultCount.textContent = visible.length
    ? `Showing ${shown.length} of ${visible.length} products${visible.length === products.length ? ' in the catalog' : ' matching your filters'}`
    : 'No products match your filters';
  loadMore.hidden = visible.length <= visibleLimit;
  if (!loadMore.hidden) {
    loadMore.textContent = `Load more products (${visible.length - shown.length} remaining)`;
  }
  document.querySelectorAll('#category-chips .chip').forEach((chip) => {
    chip.classList.toggle('active', chip.dataset.category === category.value);
  });
}

function historySection(product) {
  const points = sortedHistory(product);
  if (!points.length) {
    return '<p class="detail-meta">No verified price history yet. Tracking starts with the first verified price — no record is invented to fill this space.</p>';
  }
  const low = points.reduce((best, point) => (point.price < best.price ? point : best), points[0]);
  const latest = points[points.length - 1];
  const prev = points.length > 1 ? points[points.length - 2] : null;
  let changeLine = '';
  if (prev) {
    const diff = latest.price - prev.price;
    const pct = prev.price ? Math.abs((diff / prev.price) * 100).toFixed(1) : '0.0';
    changeLine = diff === 0
      ? `Latest record is unchanged from the previous record (${money(latest.price)}).`
      : `Latest record is <b>${money(Math.abs(diff))} (${pct}%) ${diff < 0 ? 'lower' : 'higher'}</b> than the previous record — ${money(prev.price)} at ${esc(prev.store)} (${esc(fmtDate(prev.date))}) → ${money(latest.price)} at ${esc(latest.store)} (${esc(fmtDate(latest.date))}).${prev.store !== latest.store ? ' Different stores, so this is not proof either store changed its own price.' : ''}`;
  }
  const summary = points.length === 1
    ? `<p class="detail-meta">Tracking started <b>${esc(fmtDate(points[0].date))}</b> with one verified record: <b>${money(points[0].price)}</b> at ${esc(points[0].store)}. A trend needs at least two verified records — we will not draw a fake one.</p>`
    : `<p class="detail-meta">Tracked lowest: <b>${money(low.price)}</b> at ${esc(low.store)} on ${esc(fmtDate(low.date))} • ${points.length} verified records since ${esc(fmtDate(points[0].date))}.<br>${changeLine}</p>`;
  let sparkline = '';
  if (points.length >= 2) {
    const prices = points.map((point) => point.price);
    const min = Math.min(...prices); const max = Math.max(...prices);
    const span = max - min;
    const coords = points.map((point, index) => {
      const x = 24 + (index / (points.length - 1)) * 552;
      const y = span ? 92 - ((point.price - min) / span) * 64 : 60;
      return [x, y];
    });
    const line = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    sparkline = `
    <div class="history-panel">
      <svg class="history-chart" viewBox="0 0 600 120" role="img" aria-label="Verified price records from ${esc(fmtDate(points[0].date))} to ${esc(fmtDate(latest.date))}, lowest ${money(min)}, highest ${money(max)}. Full records are listed below.">
        <line x1="24" y1="92" x2="576" y2="92" stroke="var(--line)" stroke-width="1"/>
        <polyline points="${line}" fill="none" stroke="var(--gold)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
        ${points.map((point, index) => `<circle cx="${coords[index][0].toFixed(1)}" cy="${coords[index][1].toFixed(1)}" r="4.5" fill="var(--surface)" stroke="var(--gold)" stroke-width="2.5"><title>${esc(fmtDate(point.date))}: ${money(point.price)} at ${esc(point.store)}</title></circle>`).join('')}
        <text x="24" y="114" class="history-axis">${esc(fmtDate(points[0].date))}</text>
        <text x="576" y="114" text-anchor="end" class="history-axis">${esc(fmtDate(latest.date))}</text>
      </svg>
      <p class="history-note">Each point is one verified record; records may come from different stores (named in the list below).</p>
    </div>`;
  }
  const rows = points.map((point, index) => {
    const before = index > 0 ? points[index - 1] : null;
    const diff = before ? point.price - before.price : null;
    const diffLabel = !before ? '<span class="history-diff">first record</span>'
      : diff === 0 ? '<span class="history-diff">no change</span>'
      : `<span class="history-diff ${diff < 0 ? 'down' : 'up'}">${diff < 0 ? '−' : '+'}${money(Math.abs(diff))} vs previous</span>`;
    return `<li class="history-row">
      <span class="history-date">${esc(fmtDate(point.date))}</span>
      <span class="history-price">${money(point.price)}${point.price === low.price && points.length > 1 ? ' <span class="history-low">tracked lowest</span>' : ''}</span>
      <span class="history-store">${esc(point.store)}</span>
      ${diffLabel}
    </li>`;
  }).reverse().join('');
  return `${summary}${sparkline}<ul class="history-list">${rows}</ul>`;
}

function openDetail(id, pushHash = true) {
  const product = products.find((item) => item.id === id);
  if (!product) return;
  const offer = bestOffer(product);
  const watched = watchlist.has(product.id);
  const verdict = verdictFor(product);
  const sortedOffers = [...product.offers].sort((a, b) =>
    ({ in: 0, check: 1, out: 2 }[stockState(a)] - { in: 0, check: 1, out: 2 }[stockState(b)])
    || (a.listed_price - b.listed_price));
  detailBody.innerHTML = `
    <p class="eyebrow">${esc(product.category)} • ${esc(product.brand)}</p>
    <h2 id="detail-title">${esc(product.name)}</h2>
    ${product.image ? `<div class="detail-media"><img src="${esc(imgSrc(product))}" alt="${esc(product.name)}" onerror="this.parentElement.remove()"></div>` : ''}
    <p class="detail-meta"><strong>Variant:</strong> ${esc(product.variant)}<br>
    <strong>Status:</strong> ${esc(product.status)}</p>
    <div class="verdict-banner ${verdict.verdict.toLowerCase()}">
      <span class="verdict-word">${verdict.verdict}</span>
      <span class="verdict-score">Score ${verdict.score}/100</span>
      <ul class="verdict-reasons">${verdict.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    </div>
    <div class="detail-actions detail-top-actions">
      <button type="button" class="button small" data-watch="${esc(product.id)}" aria-pressed="${watched}">${watched ? '★ Watching — tap to remove' : '☆ Watch this price'}</button>
      <button type="button" class="button small" id="copy-link">Copy link to this product</button>
    </div>
    <h3>Store prices (${product.offers.length})</h3>
    ${product.offers.length ? sortedOffers.map((item, index) => `
      <div class="offer-card${index === 0 ? ' best' : ''}">
        <div class="price-row">
          <span class="price">${money(item.listed_price)}</span>${index === 0 ? '<span class="best-pill">Best price</span>' : ''}
          ${discountPct(item) ? `<span class="mrp">${money(item.mrp)}</span><span class="off">${discountPct(item)}% off MRP</span>` : ''}
        </div>
        <div class="offer-grid">
          <span>Store: <b>${esc(item.store)}</b></span>
          <span>Seller: <b>${esc(item.seller)}</b></span>
          <span>Stock: <b>${esc(item.stock)}</b></span>
          <span>Warranty: <b>${esc(item.warranty)}</b></span>
          <span class="fresh-pill ${freshness(item).cls}">${esc(freshness(item).label)}</span>
        </div>
        <p class="detail-meta">${esc(item.offer_notes)}</p>
        <div class="detail-actions">
          <a class="button primary small" href="${esc(item.url)}" target="_blank" rel="noopener">Open this product at ${esc(item.store)} ↗</a>
        </div>
      </div>`).join('') : '<p class="detail-meta">No verified price yet. We do not show a price until the exact variant, store, seller, stock, direct link, offer terms and date are verified.</p>'}
    <p class="detail-meta watch-note">${watched
      ? `★ On your watchlist${watchlist.get(product.id)?.price ? ` — saved at ${money(watchlist.get(product.id).price)}${watchlist.get(product.id).savedAt ? ` on ${esc(fmtDate(watchlist.get(product.id).savedAt))}` : ''}` : ''}. If the best in-stock price drops below the saved price, it will be flagged in Price drops when you visit this device again. No email alert is sent.`
      : '☆ Star this product to save its best in-stock price on this device; a later drop below that price is flagged in Price drops on your next visit. No email alert is sent.'}</p>
    <h3>Price history</h3>
    ${historySection(product)}
    ${offer ? `
    <h3>Effective price for this product</h3>
    <form class="mini-calc" id="mini-calc" data-listed="${offer.listed_price}">
      <label>Bank discount (₹)<input name="bank" type="number" min="0" step="1" value="0"></label>
      <label>Coupon (₹)<input name="coupon" type="number" min="0" step="1" value="0"></label>
      <label>Exchange (₹)<input name="exchange" type="number" min="0" step="1" value="0"></label>
      <label>Delivery (₹)<input name="delivery" type="number" min="0" step="1" value="0"></label>
      <label>EMI extra (₹)<input name="emi" type="number" min="0" step="1" value="0"></label>
      <output id="mini-calc-output"></output>
    </form>` : ''}
    <h3>Verification checklist</h3>
    <ul>${product.notes.map((note) => `<li>${esc(note)}</li>`).join('')}</ul>
  `;
  if (pushHash) history.replaceState(null, '', `#${product.id}`);
  if (!dialog.open) dialog.showModal();
  const miniCalc = document.querySelector('#mini-calc');
  if (miniCalc) {
    const update = () => {
      const data = new FormData(miniCalc);
      const listed = Number(miniCalc.dataset.listed);
      const bank = Number(data.get('bank') || 0);
      const coupon = Number(data.get('coupon') || 0);
      const exchange = Number(data.get('exchange') || 0);
      const delivery = Number(data.get('delivery') || 0);
      const emi = Number(data.get('emi') || 0);
      const effective = Math.max(0, listed - bank - coupon - exchange + delivery + emi);
      const withoutExchange = Math.max(0, listed - bank - coupon + delivery + emi);
      document.querySelector('#mini-calc-output').innerHTML =
        `<strong>${money(effective)}</strong>Effective price with exchange. Without exchange: <b>${money(withoutExchange)}</b>. Listed price: ${money(listed)}.`;
    };
    miniCalc.addEventListener('input', update);
    update();
  }
  const copyButton = document.querySelector('#copy-link');
  if (copyButton) {
    copyButton.addEventListener('click', async () => {
      const link = `${location.origin}${location.pathname}#${product.id}`;
      try {
        await navigator.clipboard.writeText(link);
        copyButton.textContent = 'Link copied';
      } catch {
        copyButton.textContent = link;
      }
    });
  }
}

function updateCompareTray() {
  const tray = document.querySelector('#compare-tray');
  tray.hidden = compareSet.size === 0;
  document.querySelector('#compare-label').textContent =
    `${compareSet.size} selected for comparison${compareSet.size < 2 ? ' — pick one more' : ''}`;
  document.querySelector('#compare-open').disabled = compareSet.size < 2;
}

function openCompare() {
  const selected = [...compareSet].map((id) => products.find((item) => item.id === id)).filter(Boolean);
  if (selected.length < 2) return;
  const row = (label, value) => `<tr><th scope="row">${esc(label)}</th>${selected.map((product) => `<td>${value(product)}</td>`).join('')}</tr>`;
  const prices = selected.map((p) => bestOffer(p)?.listed_price).filter(Number.isFinite);
  const lowest = prices.length ? Math.min(...prices) : null;
  compareBody.innerHTML = `
    <p class="eyebrow">Side by side · ${selected.length} products</p>
    <h2 id="compare-title">Compare products</h2>
    <div class="table-scroll"><table class="compare-table">
      <tr><th scope="row"><span class="sr-only">Product</span></th>${selected.map((product) => `<td class="compare-head">${product.image ? `<img src="${esc(imgSrc(product))}" alt="${esc(product.name)}" onerror="this.remove()"><br>` : ''}<b>${esc(product.name)}</b><br><button type="button" class="compare-open-detail" data-product="${esc(product.id)}">Open details →</button></td>`).join('')}</tr>
      ${row('Verdict', (p) => { const v = verdictFor(p); return `<span class="badge ${v.verdict.toLowerCase()}">${v.verdict} · ${v.score}/100</span>`; })}
      ${row('Variant', (p) => esc(p.variant))}
      ${row('Category', (p) => esc(p.category))}
      ${row('Best price', (p) => bestOffer(p) ? `<span class="compare-price">${money(bestOffer(p).listed_price)}</span>${bestOffer(p).listed_price === lowest && selected.length > 1 ? ' <span class="best-pill">Lowest here</span>' : ''}` : 'Pending')}
      ${row('MRP', (p) => bestOffer(p) ? money(bestOffer(p).mrp) : '—')}
      ${row('Off MRP', (p) => bestOffer(p) && discountPct(bestOffer(p)) ? `${discountPct(bestOffer(p))}%` : '—')}
      ${row('Store', (p) => bestOffer(p) ? esc(bestOffer(p).store) : '—')}
      ${row('Seller', (p) => bestOffer(p) ? esc(bestOffer(p).seller) : '—')}
      ${row('Warranty', (p) => bestOffer(p) ? esc(bestOffer(p).warranty) : '—')}
      ${row('Verified', (p) => bestOffer(p) ? `<span class="fresh-pill ${freshness(bestOffer(p)).cls}">${esc(freshness(bestOffer(p)).label)}</span>` : '—')}
      ${row('Stores tracked', (p) => `${p.offers.length}`)}
    </table></div>
    <p class="detail-meta">MRP discount alone never decides the verdict. Compare the exact variant, seller, warranty and effective price after offers.</p>`;
  if (!compareDialog.open) compareDialog.showModal();
}

function toggleWatch(id) {
  if (watchlist.has(id)) {
    watchlist.delete(id);
  } else {
    const product = products.find((item) => item.id === id);
    const offer = product ? bestInStockOffer(product) : null;
    watchlist.set(id, {
      price: offer ? offer.listed_price : null,
      store: offer ? offer.store : null,
      savedAt: todayIso(),
    });
  }
  saveWatchlist();
  render();
  renderDrops();
  if (dialog.open) openDetail(id, false);
}

function watchlistDrops() {
  const drops = [];
  watchlist.forEach((entry, id) => {
    if (!entry || !Number.isFinite(entry.price)) return;
    const product = products.find((item) => item.id === id);
    if (!product) return;
    const offer = bestInStockOffer(product);
    if (offer && offer.listed_price < entry.price) {
      drops.push({ product, entry, offer, amount: entry.price - offer.listed_price });
    }
  });
  return drops.sort((a, b) => b.amount - a.amount);
}

function renderDrops() {
  const watchBox = document.querySelector('#watchlist-drops');
  const recentBox = document.querySelector('#recent-drops');
  const viewAll = document.querySelector('#drops-view-all');
  if (!watchBox || !recentBox) return;
  const drops = watchlistDrops();
  if (drops.length) {
    watchBox.innerHTML = `
      <div class="watch-alert" role="status">
        <h3>Price drop${drops.length > 1 ? 's' : ''} on your watchlist (${drops.length})</h3>
        <ul class="drops-rows">
          ${drops.map(({ product, entry, offer, amount }) => `
            <li class="drop-row watch">
              ${product.image ? `<img class="drop-thumb" src="${esc(imgSrc(product))}" alt="" loading="lazy" onerror="this.remove()">` : ''}
              <div class="drop-main">
                <button type="button" class="drop-name" data-product="${esc(product.id)}" aria-label="Open details: ${esc(product.name)}">${esc(product.name)} <span class="drop-open" aria-hidden="true">Details →</span></button>
                <span class="drop-meta">Saved ${money(entry.price)}${entry.savedAt ? ` on ${esc(fmtDate(entry.savedAt))}` : ''} → now <b>${money(offer.listed_price)}</b> at ${esc(offer.store)} (${esc(offer.stock)})</span>
              </div>
              <span class="drop-saving">−${money(amount)}</span>
              <button type="button" class="button small" data-ack-drop="${esc(product.id)}">Update saved price</button>
            </li>`).join('')}
        </ul>
      </div>`;
  } else if (watchlist.size) {
    watchBox.innerHTML = '<p class="drops-empty">No drops below your saved watchlist prices yet. This is checked on this device each time you visit.</p>';
  } else {
    watchBox.innerHTML = '<p class="drops-empty">☆ Your watchlist is empty. Tap <b>Watch</b> on any product below and its price is saved on this device; a later drop shows up here.</p>';
  }
  const recent = products
    .map((product) => ({ product, drop: recentDrop(product) }))
    .filter((item) => item.drop)
    .sort((a, b) => b.drop.pct - a.drop.pct);
  if (!recent.length) {
    recentBox.innerHTML = '<p class="drops-empty">No product has a latest verified record below its previous record yet. As daily verification builds history, real drops will appear here.</p>';
    if (viewAll) viewAll.hidden = true;
    observeReveals(document.querySelectorAll('#watchlist-drops .drop-row'));
    return;
  }
  recentBox.innerHTML = `<ul class="drops-rows">${recent.slice(0, 6).map(({ product, drop }) => `
    <li class="drop-row">
      ${product.image ? `<img class="drop-thumb" src="${esc(imgSrc(product))}" alt="" loading="lazy" onerror="this.remove()">` : ''}
      <div class="drop-main">
        <button type="button" class="drop-name" data-product="${esc(product.id)}" aria-label="Open details: ${esc(product.name)}">${esc(product.name)} <span class="drop-open" aria-hidden="true">Details →</span></button>
        <span class="drop-meta">${money(drop.prev.price)} at ${esc(drop.prev.store)} (${esc(fmtDate(drop.prev.date))}) → <b>${money(drop.latest.price)}</b> at ${esc(drop.latest.store)} (${esc(fmtDate(drop.latest.date))})${drop.sameStore ? '' : ' • lower price found at another store'}</span>
      </div>
      <span class="drop-saving">−${money(drop.amount)} (${drop.pct.toFixed(1)}%)</span>
    </li>`).join('')}</ul>`;
  if (viewAll) {
    viewAll.hidden = recent.length <= 6;
    viewAll.textContent = `View all ${recent.length} recent drops`;
  }
  observeReveals(document.querySelectorAll('#recent-drops .drop-row, #watchlist-drops .drop-row'));
}

function toggleCompare(id) {
  if (compareSet.has(id)) compareSet.delete(id);
  else if (compareSet.size >= 3) {
    resultCount.textContent = 'Comparison holds up to 3 products. Remove one to add another.';
    return;
  } else compareSet.add(id);
  updateCompareTray();
  render();
}

document.addEventListener('click', (event) => {
  const ackButton = event.target.closest('[data-ack-drop]');
  if (ackButton) {
    const id = ackButton.dataset.ackDrop;
    const product = products.find((item) => item.id === id);
    const offer = product ? bestInStockOffer(product) : null;
    if (offer && watchlist.has(id)) {
      watchlist.set(id, { price: offer.listed_price, store: offer.store, savedAt: todayIso() });
      saveWatchlist();
      renderDrops();
    }
    return;
  }
  const detailButton = event.target.closest('[data-product]');
  if (detailButton) { openDetail(detailButton.dataset.product); return; }
  const watchButton = event.target.closest('[data-watch]');
  if (watchButton) { toggleWatch(watchButton.dataset.watch); return; }
  const compareButton = event.target.closest('[data-compare]');
  if (compareButton) toggleCompare(compareButton.dataset.compare);
});
document.querySelector('#close-detail').addEventListener('click', () => dialog.close());
document.querySelector('#close-compare').addEventListener('click', () => compareDialog.close());
document.querySelector('#compare-open').addEventListener('click', openCompare);
document.querySelector('#compare-clear').addEventListener('click', () => {
  compareSet.clear(); updateCompareTray(); render();
});
dialog.addEventListener('close', () => history.replaceState(null, '', location.pathname));

[search, category, brand, storeSelect, priceRange, sortSelect, verdictSelect].filter(Boolean).forEach((control) => {
  control.addEventListener('input', () => render(true));
});
heroSearch.addEventListener('input', () => {
  search.value = heroSearch.value;
  render(true);
});
search.addEventListener('input', () => { heroSearch.value = search.value; });
loadMore.addEventListener('click', () => { visibleLimit += PAGE_SIZE; render(); });

function bindToggle(button) {
  button.addEventListener('click', () => {
    button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
    render(true);
  });
}
bindToggle(verifiedOnly);
bindToggle(watchlistOnly);
if (dropsOnly) bindToggle(dropsOnly);
const dropsViewAll = document.querySelector('#drops-view-all');
if (dropsViewAll) {
  dropsViewAll.addEventListener('click', () => {
    if (dropsOnly) dropsOnly.setAttribute('aria-pressed', 'true');
    sortSelect.value = 'drop';
    render(true);
    document.querySelector('#products').scrollIntoView({ behavior: 'smooth' });
  });
}
document.querySelector('#watchlist-top').addEventListener('click', () => {
  watchlistOnly.setAttribute('aria-pressed', 'true');
  render(true);
  document.querySelector('#products').scrollIntoView({ behavior: 'smooth' });
});
function clearFilters() {
  search.value = ''; heroSearch.value = '';
  category.value = 'All'; brand.value = 'All'; storeSelect.value = 'All';
  priceRange.value = 'All'; sortSelect.value = 'featured'; if (verdictSelect) verdictSelect.value = 'All';
  verifiedOnly.setAttribute('aria-pressed', 'true');
  watchlistOnly.setAttribute('aria-pressed', 'false');
  if (dropsOnly) dropsOnly.setAttribute('aria-pressed', 'false');
  render(true);
}
document.querySelector('#clear-filters').addEventListener('click', clearFilters);
const emptyClear = document.querySelector('#empty-clear');
if (emptyClear) emptyClear.addEventListener('click', clearFilters);

const themeToggle = document.querySelector('#theme-toggle');
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  themeToggle.innerHTML = theme === 'dark'
    ? '☀ <span class="btn-word">Light</span>'
    : '☾ <span class="btn-word">Dark</span>';
  themeToggle.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  themeToggle.setAttribute('aria-pressed', String(theme === 'dark'));
  localStorage.setItem('tvi-theme', theme);
}
applyTheme(localStorage.getItem('tvi-theme') ||
  (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
themeToggle.addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
});

// Mobile menu: nav links live in a dropdown panel under the topbar.
const menuToggle = document.querySelector('#menu-toggle');
const primaryNav = document.querySelector('#primary-nav');
if (menuToggle && primaryNav) {
  const setMenu = (open) => {
    primaryNav.classList.toggle('open', open);
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    menuToggle.innerHTML = open
      ? '× <span class="btn-word">Close</span>'
      : '☰ <span class="btn-word">Menu</span>';
  };
  menuToggle.addEventListener('click', () => setMenu(!primaryNav.classList.contains('open')));
  primaryNav.querySelectorAll('a').forEach((link) => link.addEventListener('click', () => setMenu(false)));
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') setMenu(false); });
}

// Mobile filters: collapsed by default at <=760px so products are visible
// without scrolling past the whole toolbar; desktop always shows the panel
// (the toggle button itself is hidden there). Crossing the breakpoint
// resets to that layout's default. The badge stays visible while collapsed
// so an active filter is never hidden silently.
if (filtersToggle && filtersPanel) {
  const filtersMq = window.matchMedia('(max-width: 760px)');
  const syncFiltersPanel = () => {
    filtersPanel.classList.toggle('filters-open', filtersOpen);
    filtersToggle.setAttribute('aria-expanded', String(filtersOpen));
    updateFiltersBadge();
  };
  filtersOpen = !filtersMq.matches;
  syncFiltersPanel();
  filtersToggle.addEventListener('click', () => {
    filtersOpen = !filtersOpen;
    syncFiltersPanel();
  });
  filtersMq.addEventListener('change', (event) => {
    filtersOpen = !event.matches;
    syncFiltersPanel();
  });
}

const calcForm = document.querySelector('#calc-form');
const calcOutput = document.querySelector('#calc-output');
function calculate() {
  const data = new FormData(calcForm);
  const listed = Number(data.get('listed') || 0);
  if (!listed) {
    calcOutput.textContent = 'Enter the listed price and the effective price will appear here.';
    return;
  }
  const bank = Number(data.get('bank') || 0);
  const coupon = Number(data.get('coupon') || 0);
  const exchange = Number(data.get('exchange') || 0);
  const delivery = Number(data.get('delivery') || 0);
  const emi = Number(data.get('emi') || 0);
  const rawEffective = listed - bank - coupon - exchange + delivery + emi;
  const effective = Math.max(0, rawEffective);
  const withoutExchange = Math.max(0, listed - bank - coupon + delivery + emi);
  calcOutput.innerHTML = rawEffective < 0
    ? `<strong>${money(0)}</strong>Your discounts add up to more than the listed price — check the bank, coupon and exchange amounts. Without exchange: <b>${money(withoutExchange)}</b>.`
    : `<strong>${money(effective)}</strong>Effective price with exchange. Without exchange: <b>${money(withoutExchange)}</b>. This price is real only if every offer condition is met.`;
}
calcForm.addEventListener('input', calculate);

function renderSummary(data) {
  const verified = products.filter((product) => product.offers.length);
  const allOffers = verified.flatMap((product) => product.offers);
  const stores = [...new Set(allOffers.map((offer) => offer.store))];
  const latest = verified.map((product) => new Date(bestOffer(product).verified_at)).sort((a, b) => b - a)[0];
  document.querySelector('#verified-count').textContent = verified.length;
  document.querySelector('#catalog-line').textContent = verified.length === products.length
    ? `of ${products.length} catalog products — every one priced`
    : `of ${products.length} catalog products`;
  document.querySelector('#stat-verified').textContent = allOffers.length;
  document.querySelector('#stat-stores').textContent = stores.length;
  document.querySelector('#stat-brands').textContent = new Set(products.map((product) => product.brand)).size;
  document.querySelector('#stat-multi').textContent =
    verified.filter((product) => new Set(product.offers.map((offer) => offer.store)).size >= 2).length;
  if (latest) {
    const days = calendarDaysAgo(latest.toISOString());
    const when = days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
    const pill = document.querySelector('#last-updated');
    pill.innerHTML = `<span class="fresh-dot" aria-hidden="true"></span>Prices last verified ${when} · ${latest.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`;
    pill.classList.toggle('stale', days > 7);
  }
  // Categories biggest-first so bars and chips read in a meaningful order.
  const categoryCounts = [...new Set(products.map((product) => product.category))]
    .map((name) => ({ name, count: verified.filter((product) => product.category === name).length }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const maxCount = Math.max(...categoryCounts.map((item) => item.count));
  document.querySelector('#category-bars').innerHTML = categoryCounts.map(({ name, count }) =>
    `<div class="category-bar"><span>${esc(name)}</span><b>${count}</b>
      <span class="bar-track"><span class="bar-fill" style="display:block;width:${Math.round(count / maxCount * 100)}%"></span></span></div>`).join('');
  document.querySelector('#category-chips').innerHTML =
    [`<button type="button" class="chip active" data-category="All">All products <span class="chip-count">${verified.length}</span></button>`]
      .concat(categoryCounts.map(({ name, count }) =>
        `<button type="button" class="chip" data-category="${esc(name)}">${esc(name)} <span class="chip-count">${count}</span></button>`)).join('');
  document.querySelectorAll('#category-chips .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      category.value = chip.dataset.category;
      render(true);
      document.querySelector('#products').scrollIntoView({ behavior: 'smooth' });
    });
  });
  const storeCounts = stores.map((name) => ({
    name,
    count: allOffers.filter((offer) => offer.store === name).length,
  })).sort((a, b) => b.count - a.count);
  document.querySelector('#store-list').innerHTML = storeCounts
    .map((item) => `<span class="store-pill">${esc(item.name)} <span>${item.count} prices</span></span>`).join('');
  // Trust summary counts are computed from the data itself so they can
  // never go stale against the stats above (status_note is only a fallback).
  const multiCount = verified.filter((product) => new Set(product.offers.map((offer) => offer.store)).size >= 2).length;
  const singleCount = verified.length - multiCount;
  const todayCount = allOffers.filter((offer) => offer.verified_at && offer.verified_at.slice(0, 10) === todayIso()).length;
  document.querySelector('#trust-summary').textContent =
    `${verified.length} verified products, ${allOffers.length} verified price offers across ${stores.length} stores; ` +
    `${multiCount} products have a second trusted-store price; ${singleCount} remain honestly single-store ` +
    `where no exact-variant second-store price could be page-verified. ` +
    `${todayCount} offers verified today; older offers keep honest stale dates until re-verified. ` +
    `Listed prices exclude bank, coupon, exchange and multi-buy discounts.`;
}

// The skeleton cards in the initial HTML are the loading state. In the
// standalone build the data is inlined and would replace them before the
// first paint, so hold the first render just long enough for the skeleton
// to actually be seen (and for the swap to feel sequenced, not a flash).
// A slow fetch simply shows the skeleton for as long as it really takes.
const loadStartedAt = performance.now();
const SKELETON_MIN_MS = 420;
(window.__PRODUCTS__ ? Promise.resolve(window.__PRODUCTS__) : fetch('data/products.json').then((response) => {
    if (!response.ok) throw new Error('Product data load failed');
    return response.json();
  }))
  .then((data) => new Promise((resolve) => {
    const wait = SKELETON_MIN_MS - (performance.now() - loadStartedAt);
    if (wait > 0) setTimeout(() => resolve(data), wait);
    else resolve(data);
  }))
  .then((data) => {
    products = data.products;
    fillSelect(category, products.map((product) => product.category));
    fillSelect(brand, products.map((product) => product.brand));
    fillSelect(storeSelect, products.flatMap((product) => product.offers.map((offer) => offer.store)));
    // Prune watchlist ids no longer in the catalog, and give migrated /
    // previously out-of-stock entries a baseline from today's best
    // in-stock price so future drops can be detected honestly.
    let watchlistChanged = false;
    [...watchlist.keys()].forEach((id) => {
      const product = products.find((item) => item.id === id);
      if (!product) { watchlist.delete(id); watchlistChanged = true; return; }
      const entry = watchlist.get(id);
      if (!entry || !Number.isFinite(entry.price)) {
        const offer = bestInStockOffer(product);
        if (offer) {
          watchlist.set(id, {
            price: offer.listed_price,
            store: offer.store,
            savedAt: entry?.savedAt || todayIso(),
          });
          watchlistChanged = true;
        }
      }
    });
    saveWatchlist();
    renderSummary(data);
    render(true);
    renderDrops();
    // ItemList structured data from the real catalog (names/links only —
    // no prices or ratings are claimed here).
    const itemList = document.createElement('script');
    itemList.type = 'application/ld+json';
    itemList.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: 'Tech Verdict India Gadget Price Tracker — verified products',
      numberOfItems: products.filter((product) => product.offers.length).length,
      itemListElement: products.filter((product) => product.offers.length)
        .map((product, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: product.name,
          url: `https://yogeshpadwal16.github.io/tech-verdict-india-gadget-price-tracker/#${product.id}`,
        })),
    });
    document.head.append(itemList);
    const hashId = decodeURIComponent(location.hash.replace('#', ''));
    if (hashId && products.some((product) => product.id === hashId)) openDetail(hashId, false);
  })
  .catch(() => {
    grid.setAttribute('aria-busy', 'false');
    grid.innerHTML = `<div class="empty load-error">
      <strong>Product data could not be loaded.</strong>
      <span>Check your connection and try again. No prices are shown until the verified data loads — we never fill this space with guessed prices.</span>
      <button type="button" class="button small" id="retry-load">Try again</button>
    </div>`;
    resultCount.textContent = 'Data load failed';
    const retry = document.querySelector('#retry-load');
    if (retry) retry.addEventListener('click', () => location.reload());
  });

// --- Premium redesign v3 (2026-12-29): motion + navigation polish only.
// No data, verdict, filter or watchlist logic above is changed by this block.

// Sequenced fade-up reveal: elements start hidden (.reveal), the observer
// adds .in with a per-element stagger delay (--d), and the classes are
// removed once the transition ends so hover transforms work normally.
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const revealObserver = 'IntersectionObserver' in window && !reducedMotion.matches
  ? new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        revealObserver.unobserve(entry.target);
        entry.target.classList.add('in');
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -6% 0px' })
  : null;

function observeReveals(elements) {
  if (!revealObserver) return; // reduced motion / no IO: content just shows
  [...elements].forEach((element, index) => {
    if (element.classList.contains('reveal')) return;
    element.style.setProperty('--d', `${Math.min(index % 8, 7) * 0.07}s`);
    element.classList.add('reveal');
    element.addEventListener('transitionend', function cleanup(event) {
      if (event.propertyName !== 'transform') return;
      element.classList.remove('reveal', 'in');
      element.style.removeProperty('--d');
      element.removeEventListener('transitionend', cleanup);
    });
    revealObserver.observe(element);
  });
}

// Card grid: only cards the visitor has not seen yet fade up in sequence
// (first load, a filter bringing in new products, load-more). Cards that
// were already on screen re-render instantly, so typing in search or
// tapping Watch/Compare never blinks the whole grid. Unseen cards below
// the fold still reveal on scroll via the same observer.
const seenCardIds = new Set();
function observeCardReveals(cards) {
  const fresh = [];
  cards.forEach((card) => {
    const id = card.querySelector('[data-product]')?.dataset.product;
    if (id && seenCardIds.has(id)) return; // already seen: show instantly
    if (id) seenCardIds.add(id);
    fresh.push(card);
  });
  observeReveals(fresh);
}

// Static blocks reveal in sequence too (stats, section heads, rules, ...).
observeReveals(document.querySelectorAll('.stats article'));
observeReveals(document.querySelectorAll('.section-head, .calculator, .store-coverage, .category-strip, .freshness-line'));
observeReveals(document.querySelectorAll('.rules article'));

// Hero Search button / Enter: typing already filters live; this takes the
// visitor to the (filtered) catalog.
const heroSearchBtn = document.querySelector('#hero-search-btn');
function goToProducts() {
  document.querySelector('#products').scrollIntoView({
    behavior: reducedMotion.matches ? 'auto' : 'smooth',
  });
}
if (heroSearchBtn) heroSearchBtn.addEventListener('click', goToProducts);
heroSearch.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') { event.preventDefault(); goToProducts(); }
});

// Scrollspy: active underline in the top nav, active pill in the mobile
// bottom nav — same data-nav key drives both.
const navLinks = document.querySelectorAll('[data-nav]');
function setActiveNav(key) {
  navLinks.forEach((link) => link.classList.toggle('active', link.dataset.nav === key));
}
navLinks.forEach((link) => link.addEventListener('click', () => setActiveNav(link.dataset.nav)));
if ('IntersectionObserver' in window) {
  const spy = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) setActiveNav(entry.target.id);
    });
  }, { rootMargin: '-38% 0px -55% 0px' });
  ['products', 'drops', 'calculator', 'trust', 'about'].forEach((id) => {
    const section = document.getElementById(id);
    if (section) spy.observe(section);
  });
}

// --- v5 pill menubar submenus (2026-12-29) ---
// Hover/focus opens on desktop (CSS); the down-arrow toggles for touch and
// keyboard. aria-expanded mirrors state; outside click / Escape closes.
(function initSubmenus() {
  const items = document.querySelectorAll('.nav-item.has-sub');
  if (!items.length) return;
  const closeAll = (except) => items.forEach((item) => {
    if (item === except) return;
    item.classList.remove('open');
    item.querySelector('.nav-arrow')?.setAttribute('aria-expanded', 'false');
  });
  items.forEach((item) => {
    const arrow = item.querySelector('.nav-arrow');
    if (!arrow) return;
    arrow.addEventListener('click', (event) => {
      event.stopPropagation();
      const open = item.classList.toggle('open');
      arrow.setAttribute('aria-expanded', String(open));
      if (open) closeAll(item);
    });
    item.addEventListener('mouseenter', () => arrow.setAttribute('aria-expanded', 'true'));
    item.addEventListener('mouseleave', () => {
      if (!item.classList.contains('open')) arrow.setAttribute('aria-expanded', 'false');
    });
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.nav-item.has-sub')) closeAll(null);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const openItem = document.querySelector('.nav-item.has-sub.open');
    closeAll(null);
    openItem?.querySelector('.nav-arrow')?.focus();
  });

  // Submenu actions reuse the existing filters/sort/calculator — no new logic.
  const scrollTo = (selector) => document.querySelector(selector)?.scrollIntoView({
    behavior: reducedMotion.matches ? 'auto' : 'smooth',
  });
  document.querySelectorAll('.submenu a[data-action]').forEach((link) => {
    link.addEventListener('click', (event) => {
      const { action, value } = link.dataset;
      closeAll(null);
      link.blur();
      if (action === 'category' || action === 'drops-category') {
        event.preventDefault();
        if (category) category.value = value;
        if (dropsOnly) dropsOnly.setAttribute('aria-pressed', action === 'drops-category' ? 'true' : 'false');
        if (action === 'drops-category' && sortSelect) sortSelect.value = 'drop';
        render(true);
        scrollTo('#products');
      } else if (action === 'drops-biggest') {
        event.preventDefault();
        if (dropsOnly) dropsOnly.setAttribute('aria-pressed', 'true');
        if (sortSelect) sortSelect.value = 'drop';
        render(true);
        scrollTo('#products');
      } else if (action === 'drops-all') {
        document.querySelector('#drops-view-all')?.click();
      } else if (action === 'calc') {
        const field = document.querySelector(`#calc-form [name="${value}"]`);
        if (field) setTimeout(() => field.focus({ preventScroll: true }), reducedMotion.matches ? 0 : 650);
      }
    });
  });
})();
