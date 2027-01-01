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
// Watchlist v2: Map<productId, {price, store, savedAt, target}> where price
// is the best in-stock price when the product was starred (null if none was
// in stock, or for entries migrated from the old id-only format) and target
// is the user's optional target price (null = no target set). Alerts are
// checked on this device on each visit — there is no email/background push.
function loadWatchlist() {
  try {
    const raw = JSON.parse(localStorage.getItem('tvi-watchlist') || '[]');
    if (Array.isArray(raw)) {
      // Old format: array of ids. Migrate; baseline price is filled in
      // from current data on load so no fake "drop" is invented.
      return new Map(raw.filter((id) => typeof id === 'string')
        .map((id) => [id, { price: null, store: null, savedAt: null, target: null }]));
    }
    if (raw && raw.v === 2 && raw.items && typeof raw.items === 'object') {
      return new Map(Object.entries(raw.items).map(([id, entry]) => [id, {
        price: Number.isFinite(entry?.price) ? entry.price : null,
        store: typeof entry?.store === 'string' ? entry.store : null,
        savedAt: typeof entry?.savedAt === 'string' ? entry.savedAt : null,
        target: Number.isFinite(entry?.target) && entry.target > 0 ? entry.target : null,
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
// Runtime URL safety: data is contributor-editable, so never render an
// unsafe scheme (javascript:, data:text/html, http:, protocol-relative)
// as a clickable store link or image source.
const safeStoreUrl = (value) => {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' && url.hostname ? url.href : null;
  } catch { return null; }
};
const safeImageSrc = (value) => {
  const src = String(value || '');
  if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(src)) return src;
  if (/^assets\/[\w./-]+$/i.test(src) && !src.includes('..')) return src;
  return safeStoreUrl(src);
};
const imgSrc = (product) => safeImageSrc((window.__IMAGES__ && window.__IMAGES__[product.id]) || product.image);
// Stock is 'in' ONLY on explicit in-stock evidence. Unknown, merely
// 'Listed', check-pincode and delivery-not-available are 'check' (never
// counted as buyable); out/sold/unavailable are 'out'.
const stockState = (offer) => {
  const stock = String(offer?.stock || '');
  if (/out of stock|sold out|currently unavailable|notify me/i.test(stock)) return 'out';
  if (/check pincode|delivery not available|not available|unknown|not confirmed|confirm.*(?:pincode|delivery|stock)/i.test(stock)) return 'check';
  if (/\bin\s*stock\b|\binstock\b|available to order|standard delivery available/i.test(stock)) return 'in';
  return 'check';
};
// Best = cheapest confirmed in-stock offer first; "check pincode" and
// out-of-stock offers rank below it (same order the verdict engine uses,
// so the card, detail view and verdict reasons always name the same store).
const bestOffer = (product) => product.offers.length
  ? [...product.offers].sort((a, b) =>
      ({ in: 0, check: 1, out: 2 }[stockState(a)] - { in: 0, check: 1, out: 2 }[stockState(b)])
      || (a.listed_price - b.listed_price))[0]
  : null;
const discountPct = (offer) => (offer && Number.isFinite(offer.mrp) && offer.mrp > offer.listed_price)
  ? Math.round((1 - offer.listed_price / offer.mrp) * 100)
  : 0;
// Discount ranking uses the buyable price only: an unavailable offer's
// "% off MRP" must not float a product up the discount sort.
const headlineDiscountPct = (product) => discountPct(bestInStockOffer(product));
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
// The latest record must also be buyable: history carries no stock field,
// so it is matched back to the current offer (same store + price) and
// only a confirmed in-stock offer counts. An unavailable / check-pincode
// headline price (e.g. Nothing Phone 3a Pro at Tata Neu, 2027-01-01:
// Rs 14,344 listed but not available at the checked pincode, Add to cart
// disabled, vs Rs 29,999 in stock at Flipkart) is real data for the
// detail view, but it must never become a price-drop card, ticker item,
// poster entry or drops-filter hit.
function recentDrop(product) {
  const points = sortedHistory(product);
  if (points.length < 2) return null;
  const prev = points[points.length - 2];
  const latest = points[points.length - 1];
  // Same-date records have no known time order in the data: a cheaper
  // second-store record found the same day is not a chronological drop.
  if (latest.date <= prev.date || latest.price >= prev.price) return null;
  const latestOffer = product.offers.find((offer) => offer.store === latest.store
    && offer.listed_price === latest.price);
  if (!latestOffer || stockState(latestOffer) !== 'in') return null;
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
// and a fresh verification. Seller name is not required on Amazon/Flipkart
// (owner decision 2026-12-30): the visitor sees the seller on the store
// product page after redirect and checks warranty/GST there. The verdict is
// about price level (higher/lower) and price history. MRP discount never counts.
// History rules activate once multi-date history exists.
const BIG_STORES = new Set(['Reliance Digital', 'Vijay Sales', 'Croma', 'Tata Neu']);
const KNOWN_SELLERS = new Set(['RetailNet', 'SVPeripherals', 'Truenet Commerce', 'Truenet', 'SuperComNet', 'MPDSLERetail', 'BTPLD']);
const trustTier = (offer) => (BIG_STORES.has(offer.store) || /Official Store/.test(offer.store)) ? 'trusted'
  : KNOWN_SELLERS.has(offer.seller) ? 'known-marketplace' : 'marketplace';

function verdictFor(product) {
  const reasons = [];
  if (!product.offers.length) return { verdict: 'WAIT', score: 0, reasons: ['Price verification pending — no unverified price shown.'] };
  const offers = [...product.offers].sort((a, b) =>
    ({ in: 0, check: 1, out: 2 }[stockState(a)] - { in: 0, check: 1, out: 2 }[stockState(b)])
    || (a.listed_price - b.listed_price));
  const inStockOffers = offers.filter((offer) => stockState(offer) === 'in');
  const best = inStockOffers[0] || offers[0];
  const ageDays = calendarDaysAgo(best.verified_at);
  if (!inStockOffers.length && stockState(best) === 'out') {
    return { verdict: 'SKIP', score: 5, reasons: ['No in-stock offer at any tracked store right now.'] };
  }
  if (!inStockOffers.length) {
    return { verdict: 'WAIT', score: 35, reasons: [`Listed at ${money(best.listed_price)} at ${best.store}, but no offer is confirmed in stock for your pincode, so there is no buyable best price yet.`] };
  }
  if (!Number.isFinite(ageDays) || ageDays < 0) {
    return { verdict: 'WAIT', score: 25, reasons: ['Best price has an invalid or future verification date — recheck before buying.'] };
  }
  if (ageDays > 7) {
    return { verdict: 'WAIT', score: 30, reasons: [`Best price was verified ${ageDays} days ago — recheck before buying.`] };
  }
  // Multi-date history (activates when daily refresh builds it)
  const history = sortedHistory(product);
  const dates = [...new Set(history.map((h) => h.date))];
  let historyNote = 'Price history is still building — verdict uses store comparison only.';
  if (dates.length >= 3) {
    const low = Math.min(...history.map((h) => h.price));
    if (best.listed_price <= low) historyNote = `At its lowest tracked price (${money(low)}).`;
    else if (best.listed_price > low * 1.1) {
      return { verdict: 'WAIT', score: 40, reasons: [`${money(best.listed_price)} is over 10% above its tracked low of ${money(low)}.`] };
    } else historyNote = `Tracked low is ${money(low)} across ${dates.length} dates.`;
  }
  if (inStockOffers.length < 2) {
    return { verdict: 'WAIT', score: 45, reasons: [`Only one in-stock trusted store tracked so far (${best.store}); out-of-stock or unconfirmed offers do not count in the comparison.`, historyNote] };
  }
  // Comparison is in-stock only: an out-of-stock or unconfirmed cheaper
  // price must never create (or destroy) a BUY margin.
  const next = inStockOffers[1].listed_price;
  const save = next - best.listed_price;
  const pct = next ? (save / next) * 100 : 0;
  const warrantyKnown = !/confirm/i.test(best.warranty);
  const tier = trustTier(best);
  if (pct >= 5 && save >= 500) reasons.push(`${pct.toFixed(1)}% (${money(save)}) below the next store.`);
  else if (save > 0) reasons.push(`Only ${money(save)} below the next store — no real advantage yet.`);
  else reasons.push('Tracked stores agree on price — no advantage yet.');
  reasons.push(best.seller ? (tier === 'trusted' ? `Seller: ${best.seller} (${best.store}).`
    : `Marketplace seller: ${best.seller} — verify warranty and GST invoice before paying.`)
    : `Seller is shown on the ${best.store} product page — check seller, warranty and GST invoice there before paying.`);
  reasons.push(warrantyKnown ? `Warranty: ${best.warranty}.` : 'Warranty duration not confirmed on the store page.');
  reasons.push(historyNote);
  let score = 50 + Math.min(30, Math.max(-20, pct * 1.5)) + (tier === 'trusted' ? 10 : best.seller ? 0 : -5) + (warrantyKnown ? 5 : -5);
  score = Math.max(0, Math.min(100, Math.round(score)));
  const buy = pct >= 5 && save >= 500;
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
  if (!Number.isFinite(days)) return { label: `Verification date invalid • ${esc(offer.verified_at)}`, cls: 'stale' };
  if (days < 0) return { label: `Future verification date • ${dateLabel}`, cls: 'stale' };
  if (days === 0) return { label: `Verified today • ${dateLabel}`, cls: 'today' };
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
    if (priceRange.value !== 'All' && (!offer || offer.listed_price < minPrice || offer.listed_price >= maxPrice)) return false;
    if (query) {
      const haystack = `${product.name} ${product.brand} ${product.category} ${product.variant} ${product.offers.map((item) => item.store).join(' ')}`.toLowerCase();
      if (!query.split(/\s+/).every((token) => haystack.includes(token))) return false;
    }
    return true;
  });
  const by = {
    'price-asc': (a, b) => (bestOffer(a)?.listed_price ?? Infinity) - (bestOffer(b)?.listed_price ?? Infinity),
    'price-desc': (a, b) => (bestOffer(b)?.listed_price ?? -1) - (bestOffer(a)?.listed_price ?? -1),
    discount: (a, b) => headlineDiscountPct(b) - headlineDiscountPct(a),
    newest: (a, b) => new Date(bestOffer(b)?.verified_at || 0) - new Date(bestOffer(a)?.verified_at || 0),
    name: (a, b) => a.name.localeCompare(b.name),
    verdict: (a, b) => verdictFor(b).score - verdictFor(a).score,
    drop: (a, b) => (recentDrop(b)?.pct ?? -1) - (recentDrop(a)?.pct ?? -1),
    featured: (a, b) => {
      const aOffer = bestOffer(a); const bOffer = bestOffer(b);
      if (Boolean(aOffer) !== Boolean(bOffer)) return aOffer ? -1 : 1;
      const dateDiff = new Date(bOffer?.verified_at || 0) - new Date(aOffer?.verified_at || 0);
      if (dateDiff) return dateDiff;
      return headlineDiscountPct(b) - headlineDiscountPct(a);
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
  // Only a confirmed in-stock offer may carry deal framing ("% off",
  // "Best at"). When no offer is in stock the cheapest listed price is
  // still shown for reference, labelled as listed/not available.
  const offerInStock = offer && stockState(offer) === 'in';
  const off = offerInStock ? discountPct(offer) : 0;
  const watched = watchlist.has(product.id);
  const target = watchlist.get(product.id)?.target;
  const targetHit = Number.isFinite(target) && bestInStockOffer(product)
    && bestInStockOffer(product).listed_price <= target;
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
            <span class="store-line"><span class="stock-dot ${stockCls}" aria-hidden="true"></span>${offerInStock ? 'Best at' : 'Listed at'} <b>${esc(offer.store)}</b> · ${esc(shortStock(offer))}${offerInStock ? '' : ' · no in-stock offer'}</span>
            <span class="fresh-pill ${fresh.cls}">${esc(fresh.label)}</span>
            ${targetHit ? `<span class="target-hit-pill">Target hit · your ${money(target)}</span>` : ''}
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

// --- Price history depth + best time to buy (steps 4 & 7, 2026-12-30) ---
// History is shallow (tracking began late Dec 2026), so every label states
// the real number of verified checks and calendar days behind it. Points are
// plotted at their actual dates; no point is invented or carried forward,
// and records may come from different stores (always named in the list).
const HISTORY_RANGES = [
  { key: 'all', label: 'All tracked' },
  { key: '30', label: '30 days' },
  { key: '14', label: '14 days' },
  { key: '7', label: '7 days' },
];

function historyStats(product) {
  const points = sortedHistory(product);
  const days = [...new Set(points.map((point) => point.date))];
  const prices = points.map((point) => point.price).sort((a, b) => a - b);
  const median = prices.length
    ? (prices.length % 2 ? prices[(prices.length - 1) / 2]
      : Math.round((prices[prices.length / 2 - 1] + prices[prices.length / 2]) / 2))
    : null;
  return { points, days, prices, median };
}

function bestTimeSection(product) {
  const { points, days, median } = historyStats(product);
  const verdict = verdictFor(product);
  if (points.length < 3 || days.length < 3) {
    return `<div class="best-time insufficient">
      <h4>Best time to buy</h4>
      <p><b>Not enough history yet.</b> This product has ${points.length} verified check${points.length === 1 ? '' : 's'} across ${days.length} day${days.length === 1 ? '' : 's'}; a timing call needs at least 3 checks across 3 different days. Until then the verdict above uses store comparison only — no timing claim is made.</p>
    </div>`;
  }
  const offer = bestInStockOffer(product);
  const min = Math.min(...points.map((point) => point.price));
  const max = Math.max(...points.map((point) => point.price));
  if (!offer) {
    return `<div class="best-time insufficient">
      <h4>Best time to buy</h4>
      <p>No in-stock offer right now, so there is no buyable price to time. Tracked range across ${points.length} checks / ${days.length} days: <b>${money(min)} – ${money(max)}</b> (median check ${money(median)}).</p>
    </div>`;
  }
  const current = offer.listed_price;
  // Percentile of the current price within past checks: share of checks at
  // or below it. Lower = cheaper than most of the tracked past.
  const atOrBelow = points.filter((point) => point.price <= current).length;
  const percentile = Math.round((atOrBelow / points.length) * 100);
  const vsMedian = median ? ((current - median) / median) * 100 : 0;
  let label; let cls;
  if (current <= min) { label = 'At its lowest tracked price'; cls = 'good'; }
  else if (percentile <= 25) { label = 'Near the low end of its tracked range'; cls = 'good'; }
  else if (percentile <= 60) { label = 'Mid-range for its tracked history'; cls = 'fair'; }
  else { label = 'Above most tracked checks — waiting may help'; cls = 'high'; }
  const consistency = verdict.verdict === 'BUY'
    ? 'This agrees with the BUY verdict above.'
    : cls === 'good'
      ? `History alone looks favourable, but the overall verdict stays ${verdict.verdict} for the reasons above (store comparison, stock and freshness still count).`
      : `This agrees with the ${verdict.verdict} verdict above.`;
  return `<div class="best-time ${cls}">
    <h4>Best time to buy <span class="best-time-label">${esc(label)}</span></h4>
    <p>Current best in-stock price <b>${money(current)}</b> at ${esc(offer.store)} sits at the <b>${percentile}th percentile</b> of ${points.length} verified checks across ${days.length} days (${esc(fmtDate(days[0]))} – ${esc(fmtDate(days[days.length - 1]))}) — ${atOrBelow} of ${points.length} checks were at or below it. Tracked range <b>${money(min)} – ${money(max)}</b>, median check <b>${money(median)}</b> (current is ${vsMedian === 0 ? 'exactly at' : `${Math.abs(vsMedian).toFixed(1)}% ${vsMedian < 0 ? 'below' : 'above'}`} the median). ${consistency}</p>
    <p class="history-note">Checks may come from different stores, and ${days.length} days is a short history — treat this as a guide, not a prediction. Prices exclude bank, coupon and exchange offers.</p>
  </div>`;
}

function historySection(product, rangeKey = 'all') {
  const allPoints = sortedHistory(product);
  if (!allPoints.length) {
    return '<p class="detail-meta">No verified price history yet. Tracking starts with the first verified price — no record is invented to fill this space.</p>'
      + bestTimeSection(product);
  }
  const latestAll = allPoints[allPoints.length - 1];
  let points = allPoints;
  if (rangeKey !== 'all') {
    const cutoff = new Date(`${latestAll.date}T00:00:00`);
    cutoff.setDate(cutoff.getDate() - (Number(rangeKey) - 1));
    const cutoffIso = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, '0')}-${String(cutoff.getDate()).padStart(2, '0')}`;
    points = allPoints.filter((point) => point.date >= cutoffIso);
  }
  const allDays = [...new Set(allPoints.map((point) => point.date))];
  const rangeDays = [...new Set(points.map((point) => point.date))];
  const low = points.reduce((best, point) => (point.price < best.price ? point : best), points[0]);
  const high = points.reduce((best, point) => (point.price > best.price ? point : best), points[0]);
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
  const rangeButtons = HISTORY_RANGES.map(({ key, label }) =>
    `<button type="button" class="history-range-btn" data-history-range="${key}" aria-pressed="${String(key === rangeKey)}">${label}</button>`).join('');
  const spanNote = rangeKey === 'all'
    ? `All ${allPoints.length} verified checks across ${allDays.length} calendar day${allDays.length === 1 ? '' : 's'} (${esc(fmtDate(allPoints[0].date))} – ${esc(fmtDate(latestAll.date))}). Tracking began ${esc(fmtDate(allPoints[0].date))} for this product, so there is no earlier history to show.`
    : `Last ${rangeKey} days up to the latest record (${esc(fmtDate(latestAll.date))}): ${points.length} of ${allPoints.length} verified checks, across ${rangeDays.length} day${rangeDays.length === 1 ? '' : 's'}. Full tracking covers ${allDays.length} day${allDays.length === 1 ? '' : 's'} since ${esc(fmtDate(allPoints[0].date))}.`;
  const statsRow = `<div class="history-stats">
      <span><small>Lowest</small><b>${money(low.price)}</b><small>${esc(fmtDate(low.date))} · ${esc(low.store)}</small></span>
      <span><small>Highest</small><b>${money(high.price)}</b><small>${esc(fmtDate(high.date))} · ${esc(high.store)}</small></span>
      <span><small>Latest</small><b>${money(latest.price)}</b><small>${esc(fmtDate(latest.date))} · ${esc(latest.store)}</small></span>
      <span><small>Checks / days</small><b>${points.length} / ${rangeDays.length}</b><small>in this view</small></span>
    </div>`;
  let chart = '';
  if (points.length >= 2) {
    const prices = points.map((point) => point.price);
    const min = Math.min(...prices); const max = Math.max(...prices);
    const span = max - min;
    const pad = span ? span * 0.12 : Math.max(1, min * 0.02);
    const yMin = min - pad; const yMax = max + pad;
    const t0 = new Date(`${points[0].date}T00:00:00`).getTime();
    const t1 = new Date(`${latest.date}T00:00:00`).getTime();
    // Left pad 124 leaves room for full ₹ axis labels at mobile font size.
    const xFor = (point) => {
      if (t1 === t0) return 327; // same calendar day: one x, no fake spread
      return 124 + ((new Date(`${point.date}T00:00:00`).getTime() - t0) / (t1 - t0)) * 406;
    };
    const yFor = (price) => 128 - ((price - yMin) / (yMax - yMin)) * 104;
    const coords = points.map((point) => [xFor(point), yFor(point.price)]);
    const line = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const area = `124,128 ${line} 530,128`;
    chart = `
    <div class="history-panel">
      <svg class="history-chart" viewBox="0 0 600 168" role="img" aria-label="Verified price records from ${esc(fmtDate(points[0].date))} to ${esc(fmtDate(latest.date))}, lowest ${money(min)}, highest ${money(max)}, ${points.length} checks across ${rangeDays.length} days. Full records are listed below.">
        <polygon points="${area}" fill="var(--gold)" opacity="0.12"/>
        <line x1="124" y1="${yFor(max).toFixed(1)}" x2="530" y2="${yFor(max).toFixed(1)}" stroke="var(--line)" stroke-width="1" stroke-dasharray="3 4"/>
        <line x1="124" y1="${yFor(min).toFixed(1)}" x2="530" y2="${yFor(min).toFixed(1)}" stroke="var(--line)" stroke-width="1" stroke-dasharray="3 4"/>
        <line x1="124" y1="128" x2="530" y2="128" stroke="var(--line)" stroke-width="1"/>
        <text x="118" y="${(yFor(max) + 4).toFixed(1)}" text-anchor="end" class="history-axis">${money(max)}</text>
        <text x="118" y="${(yFor(min) + 4).toFixed(1)}" text-anchor="end" class="history-axis">${money(min)}</text>
        <polyline points="${line}" fill="none" stroke="var(--gold)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
        ${points.map((point, index) => `<circle cx="${coords[index][0].toFixed(1)}" cy="${coords[index][1].toFixed(1)}" r="${index === points.length - 1 ? 6 : 4.5}" fill="${index === points.length - 1 ? 'var(--gold)' : 'var(--surface)'}" stroke="var(--gold)" stroke-width="2.5"><title>${esc(fmtDate(point.date))}: ${money(point.price)} at ${esc(point.store)}</title></circle>`).join('')}
        <text x="124" y="152" class="history-axis">${esc(fmtDate(points[0].date))}</text>
        <text x="530" y="152" text-anchor="end" class="history-axis">${esc(fmtDate(latest.date))}</text>
      </svg>
      <p class="history-note">Each point is one verified check at its real date; checks may come from different stores (named below). The line only joins real records — nothing is interpolated or carried forward.</p>
    </div>`;
  } else {
    chart = `<p class="detail-meta">Only one verified record in this view (${money(points[0].price)} at ${esc(points[0].store)}, ${esc(fmtDate(points[0].date))}) — a trend needs at least two, so no line is drawn.</p>`;
  }
  const rows = points.map((point, index) => {
    const before = index > 0 ? points[index - 1] : null;
    const diff = before ? point.price - before.price : null;
    const diffLabel = !before ? '<span class="history-diff">first record in view</span>'
      : diff === 0 ? '<span class="history-diff">no change</span>'
      : `<span class="history-diff ${diff < 0 ? 'down' : 'up'}">${diff < 0 ? '−' : '+'}${money(Math.abs(diff))} vs previous</span>`;
    return `<li class="history-row">
      <span class="history-date">${esc(fmtDate(point.date))}</span>
      <span class="history-price">${money(point.price)}${point.price === low.price && points.length > 1 ? ' <span class="history-low">lowest in view</span>' : ''}</span>
      <span class="history-store">${esc(point.store)}</span>
      ${diffLabel}
    </li>`;
  }).reverse().join('');
  return `<div class="history-ranges" role="group" aria-label="Price history range">${rangeButtons}</div>
    <p class="detail-meta">${spanNote}${changeLine ? `<br>${changeLine}` : ''}</p>
    ${statsRow}${chart}
    ${bestTimeSection(product)}
    <ul class="history-list">${rows}</ul>`;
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
      <div class="offer-card${index === 0 && stockState(item) === 'in' ? ' best' : ''}">
        <div class="price-row">
          <span class="price">${money(item.listed_price)}</span>${index === 0 && stockState(item) === 'in' ? '<span class="best-pill">Best in-stock price</span>' : stockState(item) !== 'in' ? `<span class="best-pill">${esc(shortStock(item))} — not a buyable best price</span>` : ''}
          ${discountPct(item) ? `<span class="mrp">${money(item.mrp)}</span><span class="off">${discountPct(item)}% off MRP</span>` : ''}
        </div>
        <div class="offer-grid">
          <span>Store: <b>${esc(item.store)}</b></span>
          <span>Seller: <b>${esc(item.seller || `Shown on ${item.store} product page`)}</b></span>
          <span>Stock: <b>${esc(item.stock)}</b></span>
          <span>Warranty: <b>${esc(item.warranty)}</b></span>
          <span class="fresh-pill ${freshness(item).cls}">${esc(freshness(item).label)}</span>
        </div>
        <p class="detail-meta">${esc(item.offer_notes)}</p>
        <div class="detail-actions">
          ${safeStoreUrl(item.url) ? `<a class="button primary small" href="${esc(safeStoreUrl(item.url))}" target="_blank" rel="noopener noreferrer">Open this product at ${esc(item.store)} ↗</a>` : '<span class="detail-meta">Store link unavailable (unsafe or missing URL rejected).</span>'}
        </div>
      </div>`).join('') : '<p class="detail-meta">No verified price yet. We do not show a price until the exact variant, store, stock, direct/redirect link and date are verified.</p>'}
    <div class="watch-note target-box">
      <p class="detail-meta">${watched
        ? `★ On your watchlist${watchlist.get(product.id)?.price ? ` — saved at ${money(watchlist.get(product.id).price)}${watchlist.get(product.id).savedAt ? ` on ${esc(fmtDate(watchlist.get(product.id).savedAt))}` : ''}` : ''}. Drops below the saved price${watchlist.get(product.id)?.target ? `, and hits at or below your ${money(watchlist.get(product.id).target)} target,` : ''} are flagged in Price drops when you visit this device again.`
        : '☆ Watch this product to save its best in-stock price on this device, and optionally set a target price. Drops and target hits are flagged in Price drops on your next visit.'}
        Alerts are checked on this device when you visit — there is no email or background push alert.</p>
      ${(() => {
        const target = watchlist.get(product.id)?.target;
        const inStockOffer = bestInStockOffer(product);
        const status = !Number.isFinite(target) ? ''
          : !inStockOffer ? `<p class="target-status">Target set: <b>${money(target)}</b> — no in-stock offer right now to compare.</p>`
          : inStockOffer.listed_price <= target
            ? `<p class="target-status hit">🎯 Target hit: best in-stock price <b>${money(inStockOffer.listed_price)}</b> at ${esc(inStockOffer.store)} is at or below your ${money(target)} target.</p>`
            : `<p class="target-status">Target: <b>${money(target)}</b> — best in-stock price ${money(inStockOffer.listed_price)} at ${esc(inStockOffer.store)} is ${money(inStockOffer.listed_price - target)} above it.</p>`;
        return `${status}
      <form id="target-form" class="target-form">
        <label>Target price (₹)<input name="target" type="number" min="1" step="1" inputmode="numeric" placeholder="${inStockOffer ? `e.g. ${Math.max(1, Math.round(inStockOffer.listed_price * 0.9))}` : 'e.g. 9999'}" value="${Number.isFinite(target) ? target : ''}"></label>
        <button type="submit" class="button small primary">${Number.isFinite(target) ? 'Update target' : 'Set target & watch'}</button>
        ${Number.isFinite(target) ? '<button type="button" class="button small" id="target-clear">Clear target</button>' : ''}
      </form>`;
      })()}
    </div>
    <h3>Price history</h3>
    <div id="history-wrap">${historySection(product)}</div>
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
      const bank = nonNegative(data.get('bank'));
      const coupon = nonNegative(data.get('coupon'));
      const exchange = nonNegative(data.get('exchange'));
      const delivery = nonNegative(data.get('delivery'));
      const emi = nonNegative(data.get('emi'));
      const effective = Math.max(0, listed - bank - coupon - exchange + delivery + emi);
      const withoutExchange = Math.max(0, listed - bank - coupon + delivery + emi);
      document.querySelector('#mini-calc-output').innerHTML =
        `<strong>${money(effective)}</strong>Effective price with exchange. Without exchange: <b>${money(withoutExchange)}</b>. Listed price: ${money(listed)}.${listed - bank - coupon - exchange + delivery + emi < 0 ? ' <b>Discounts exceed the listed price — check the amounts.</b>' : ''} Bank and coupon offers may not combine or may have expired — check store terms.`;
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
  const historyWrap = document.querySelector('#history-wrap');
  if (historyWrap) {
    historyWrap.addEventListener('click', (event) => {
      const button = event.target.closest('[data-history-range]');
      if (!button) return;
      historyWrap.innerHTML = historySection(product, button.dataset.historyRange);
    });
  }
  const targetForm = document.querySelector('#target-form');
  if (targetForm) {
    targetForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = Number(new FormData(targetForm).get('target'));
      if (!Number.isFinite(value) || value <= 0) return;
      const existing = watchlist.get(product.id);
      const inStockOffer = bestInStockOffer(product);
      watchlist.set(product.id, {
        price: existing?.price ?? (inStockOffer ? inStockOffer.listed_price : null),
        store: existing?.store ?? (inStockOffer ? inStockOffer.store : null),
        savedAt: existing?.savedAt || todayIso(),
        target: Math.round(value),
      });
      saveWatchlist();
      render();
      renderDrops();
      openDetail(product.id, false);
    });
    const clearTarget = document.querySelector('#target-clear');
    if (clearTarget) {
      clearTarget.addEventListener('click', () => {
        const existing = watchlist.get(product.id);
        if (existing) watchlist.set(product.id, { ...existing, target: null });
        saveWatchlist();
        render();
        renderDrops();
        openDetail(product.id, false);
      });
    }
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
  const prices = selected.map((p) => bestInStockOffer(p)?.listed_price).filter(Number.isFinite);
  const lowest = prices.length ? Math.min(...prices) : null;
  // Score bars (step 8): price bar is relative to the cheapest here (lower
  // price = fuller bar), discount bar is % off MRP, verdict bar is the
  // verdict score /100. Labels always carry the real number; MRP discount
  // alone never decides the verdict.
  const bar = (pct, label, cls = '') => `<span class="score-bar ${cls}" role="img" aria-label="${esc(label)}"><span style="width:${Math.max(0, Math.min(100, pct)).toFixed(1)}%"></span></span><span class="score-bar-label">${esc(label)}</span>`;
  compareBody.innerHTML = `
    <p class="eyebrow">Side by side · ${selected.length} products</p>
    <h2 id="compare-title">Compare products</h2>
    <div class="table-scroll"><table class="compare-table">
      <tr><th scope="row"><span class="sr-only">Product</span></th>${selected.map((product) => `<th scope="col" class="compare-head">${product.image ? `<img src="${esc(imgSrc(product))}" alt="${esc(product.name)}" onerror="this.remove()"><br>` : ''}<b>${esc(product.name)}</b><br><button type="button" class="compare-open-detail" data-product="${esc(product.id)}">Open details →</button></th>`).join('')}</tr>
      ${row('Verdict', (p) => { const v = verdictFor(p); return `<span class="badge ${v.verdict.toLowerCase()}">${v.verdict} · ${v.score}/100</span>`; })}
      ${row('Verdict score', (p) => { const v = verdictFor(p); return bar(v.score, `${v.score}/100`, `verdict-${v.verdict.toLowerCase()}`); })}
      ${row('Variant', (p) => esc(p.variant))}
      ${row('Category', (p) => esc(p.category))}
      ${row('Best in-stock price', (p) => { const o = bestInStockOffer(p); return o ? `<span class="compare-price">${money(o.listed_price)}</span>${o.listed_price === lowest && selected.length > 1 ? ' <span class="best-pill">Lowest in-stock here</span>' : ''}` : bestOffer(p) ? `— no in-stock offer <span class="best-pill">Listed ${money(bestOffer(p).listed_price)} at ${esc(bestOffer(p).store)}, ${esc(shortStock(bestOffer(p)).toLowerCase())}</span>` : 'Pending'; })}
      ${row('Price vs lowest here', (p) => {
        const offer = bestInStockOffer(p);
        if (!offer || !lowest) return '— (no in-stock offer)';
        const extra = offer.listed_price - lowest;
        return bar((lowest / offer.listed_price) * 100,
          extra === 0 ? 'Lowest in-stock price here' : `${money(extra)} more than the lowest in-stock here`, 'price-bar');
      })}
      ${row('MRP', (p) => bestOffer(p) && Number.isFinite(bestOffer(p).mrp) ? money(bestOffer(p).mrp) : 'MRP not shown')}
      ${row('Off MRP', (p) => {
        const offer = bestOffer(p);
        if (!offer) return '—';
        const pct = discountPct(offer);
        if (!Number.isFinite(offer.mrp)) return 'MRP not shown — no discount claimed';
        return pct ? bar(pct, `${pct}% off MRP`, 'discount-bar') : 'No MRP discount';
      })}
      ${row('Store', (p) => bestOffer(p) ? esc(bestOffer(p).store) : '—')}
      ${row('Seller', (p) => bestOffer(p) ? esc(bestOffer(p).seller || `Shown on ${bestOffer(p).store} page`) : '—')}
      ${row('Warranty', (p) => bestOffer(p) ? esc(bestOffer(p).warranty) : '—')}
      ${row('Verified', (p) => bestOffer(p) ? `<span class="fresh-pill ${freshness(bestOffer(p)).cls}">${esc(freshness(bestOffer(p)).label)}</span>` : '—')}
      ${row('Stores tracked', (p) => `${p.offers.length}`)}
    </table></div>
    <p class="detail-meta">Bars: price bar is fuller when the price is closer to the lowest here (lower is better); discount bar is % off MRP; verdict bar is the verdict score out of 100. MRP discount alone never decides the verdict. Compare the exact variant and effective price after offers; check marketplace seller and warranty on the store page.</p>`;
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
      target: null,
    });
  }
  saveWatchlist();
  render();
  renderDrops();
  if (dialog.open) openDetail(id, false);
}

// Watchlist alerts (step 6): two honest on-device checks on each visit —
// (a) best in-stock price below the price saved when starred, and
// (b) best in-stock price at or below the user's target price.
// No background push exists; a browser Notification is shown only while
// visiting, only if the user already granted permission.
function watchlistAlerts() {
  const alerts = [];
  watchlist.forEach((entry, id) => {
    if (!entry) return;
    const product = products.find((item) => item.id === id);
    if (!product) return;
    const offer = bestInStockOffer(product);
    if (!offer) return;
    const dropped = Number.isFinite(entry.price) && offer.listed_price < entry.price;
    const targetHit = Number.isFinite(entry.target) && offer.listed_price <= entry.target;
    if (dropped || targetHit) {
      alerts.push({
        product, entry, offer, dropped, targetHit,
        amount: dropped ? entry.price - offer.listed_price : 0,
      });
    }
  });
  return alerts.sort((a, b) => Number(b.targetHit) - Number(a.targetHit) || b.amount - a.amount);
}

const notifiedAlerts = new Set();
function notifyWatchlistAlerts(alerts) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  alerts.forEach(({ product, offer, targetHit, entry }) => {
    const key = `${product.id}:${offer.listed_price}:${targetHit ? entry.target : 'drop'}`;
    if (notifiedAlerts.has(key)) return;
    notifiedAlerts.add(key);
    try {
      new Notification(targetHit ? `Target hit: ${product.name}` : `Price drop: ${product.name}`, {
        body: `Now ${money(offer.listed_price)} at ${offer.store}${targetHit ? ` — at or below your ${money(entry.target)} target` : ''}. Checked on this device when you visited.`,
        tag: `tvi-watch-${product.id}`,
      });
    } catch { /* notification blocked by the browser: panel still shows it */ }
  });
}

function alertShareText(alerts) {
  const lines = alerts.map(({ product, offer, targetHit, entry, dropped }) =>
    `• ${product.name} — now ${money(offer.listed_price)} at ${offer.store}${targetHit ? ` (target ${money(entry.target)} hit)` : ''}${dropped ? ` (saved at ${money(entry.price)})` : ''}`);
  return `Tech Verdict India Gadget Price Tracker — my watchlist alerts:\n${lines.join('\n')}\nPrices exclude bank/coupon/exchange offers. ${location.origin}${location.pathname}#drops`;
}

function renderDrops() {
  const watchBox = document.querySelector('#watchlist-drops');
  const recentBox = document.querySelector('#recent-drops');
  const viewAll = document.querySelector('#drops-view-all');
  if (!watchBox || !recentBox) return;
  const alerts = watchlistAlerts();
  notifyWatchlistAlerts(alerts);
  const notifyButton = ('Notification' in window && Notification.permission === 'default')
    ? '<button type="button" class="button small" id="enable-notifications">Enable browser notifications on this device</button>'
    : '';
  if (alerts.length) {
    watchBox.innerHTML = `
      <div class="watch-alert" role="status">
        <h3>🔔 Watchlist alert${alerts.length > 1 ? 's' : ''} (${alerts.length})</h3>
        <p class="alert-panel-note">Checked on this device just now against the latest verified prices. This is not a background push — alerts appear when you visit.</p>
        <ul class="drops-rows">
          ${alerts.map(({ product, entry, offer, amount, dropped, targetHit }) => `
            <li class="drop-row watch">
              ${product.image ? `<img class="drop-thumb" src="${esc(imgSrc(product))}" alt="" loading="lazy" onerror="this.remove()">` : ''}
              <div class="drop-main">
                <button type="button" class="drop-name" data-product="${esc(product.id)}" aria-label="Open details: ${esc(product.name)}">${esc(product.name)} <span class="drop-open" aria-hidden="true">Details →</span></button>
                <span class="drop-meta">${targetHit ? `<span class="alert-chip target">🎯 Target hit · your ${money(entry.target)}</span> ` : ''}${dropped ? `<span class="alert-chip">Below saved ${money(entry.price)}${entry.savedAt ? ` (${esc(fmtDate(entry.savedAt))})` : ''}</span> ` : ''}Now <b>${money(offer.listed_price)}</b> at ${esc(offer.store)} (${esc(shortStock(offer))})</span>
              </div>
              ${dropped ? `<span class="drop-saving">−${money(amount)}</span>` : ''}
              <span class="alert-actions">
                <a class="button small" href="https://wa.me/?text=${encodeURIComponent(alertShareText([{ product, entry, offer, dropped, targetHit }]))}" target="_blank" rel="noopener">WhatsApp</a>
                ${dropped ? `<button type="button" class="button small" data-ack-drop="${esc(product.id)}">Update saved price</button>` : ''}
              </span>
            </li>`).join('')}
        </ul>
        <div class="alert-panel-actions">
          <a class="button small primary" href="https://wa.me/?text=${encodeURIComponent(alertShareText(alerts))}" target="_blank" rel="noopener">Share all alerts on WhatsApp</a>
          ${notifyButton}
        </div>
      </div>`;
  } else if (watchlist.size) {
    const targets = [...watchlist.values()].filter((entry) => Number.isFinite(entry?.target)).length;
    watchBox.innerHTML = `<p class="drops-empty">No watchlist alerts yet — no watched product is below its saved price${targets ? ` or at/below its target (${targets} target${targets === 1 ? '' : 's'} set)` : ''}. This is checked on this device each time you visit; open any watched product to set a target price.</p>${notifyButton ? `<p>${notifyButton}</p>` : ''}`;
  } else {
    watchBox.innerHTML = '<p class="drops-empty">☆ Your watchlist is empty. Tap <b>Watch</b> on any product below and its price is saved on this device; open its details to set a target price. Drops and target hits show up here on your next visit.</p>';
  }
  const enableButton = document.querySelector('#enable-notifications');
  if (enableButton) {
    enableButton.addEventListener('click', async () => {
      try { await Notification.requestPermission(); } catch { /* denied/blocked */ }
      renderDrops();
    });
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
  recentBox.innerHTML = `<ul class="drops-grid">${recent.slice(0, 6).map(({ product, drop }) => `
    <li class="drop-card">
      <div class="drop-card-media">
        ${product.image ? `<img src="${esc(imgSrc(product))}" alt="" loading="lazy" onerror="this.remove()">` : `<div class="initials" aria-hidden="true">${esc(initials(product.brand))}</div>`}
        <span class="drop-card-pill"><span aria-hidden="true">−</span>${drop.pct.toFixed(1)}%<span class="sr-only"> lower than the previous record</span></span>
      </div>
      <div class="drop-card-body">
        <h3 class="drop-card-name">${esc(product.name)}</h3>
        <p class="drop-card-prices"><s>${money(drop.prev.price)}</s><span class="drop-card-arrow" aria-hidden="true">→</span><strong>${money(drop.latest.price)}</strong></p>
        <div class="drop-card-meta">
          <p><span class="drop-card-label">Was</span><span><b>${esc(drop.prev.store)}</b> <span class="drop-card-date">· ${esc(fmtDate(drop.prev.date))}</span></span></p>
          <p><span class="drop-card-label">Now</span><span><b>${esc(drop.latest.store)}</b> <span class="drop-card-date">· ${esc(fmtDate(drop.latest.date))}</span></span></p>
        </div>
        <p class="drop-card-note">${drop.sameStore ? 'Same store as previous record' : 'Lower price found at another store'}</p>
        <div class="drop-card-foot">
          <span class="drop-card-save">Save ${money(drop.amount)}</span>
          <button type="button" class="details-button drop-card-details" data-product="${esc(product.id)}" aria-label="Open details: ${esc(product.name)}"><span>Details</span><span class="btn-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15M13 6l6 6-6 6"/></svg></span></button>
        </div>
      </div>
    </li>`).join('')}</ul>`;
  if (viewAll) {
    viewAll.hidden = recent.length <= 6;
    viewAll.textContent = `View all ${recent.length} recent drops`;
  }
  observeReveals(document.querySelectorAll('#recent-drops .drop-card, #watchlist-drops .drop-row'));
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
      watchlist.set(id, { ...watchlist.get(id), price: offer.listed_price, store: offer.store, savedAt: todayIso() });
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
  try { localStorage.setItem('tvi-theme', theme); } catch { /* storage blocked: theme still applies this visit */ }
}
let storedTheme = null;
try { storedTheme = localStorage.getItem('tvi-theme'); } catch { /* storage blocked */ }
applyTheme(storedTheme === 'dark' || storedTheme === 'light' ? storedTheme
  : (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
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
const nonNegative = (value) => {
  const number = Number(value || 0);
  return Number.isFinite(number) && number > 0 ? number : 0;
};
function calculate() {
  const data = new FormData(calcForm);
  const listed = nonNegative(data.get('listed'));
  if (!listed) {
    calcOutput.textContent = 'Enter the listed price and the effective price will appear here.';
    return;
  }
  let bank = nonNegative(data.get('bank'));
  let coupon = nonNegative(data.get('coupon'));
  const exchange = nonNegative(data.get('exchange'));
  const delivery = nonNegative(data.get('delivery'));
  const emi = nonNegative(data.get('emi'));
  const expiry = String(data.get('expiry') || '');
  const expired = expiry && expiry < todayIso();
  const combinable = data.get('combinable') === 'on';
  const warnings = [];
  if (expired && (bank || coupon)) {
    warnings.push('Bank/coupon offer expiry date has passed, so those discounts are excluded.');
    bank = 0; coupon = 0;
  }
  // Many stores do not let a bank offer and a coupon stack. Unless the
  // visitor confirms they combine, count only the larger of the two.
  const offerDiscount = combinable ? bank + coupon : Math.max(bank, coupon);
  if (!combinable && bank && coupon) {
    warnings.push(`Bank and coupon are not assumed to combine — only the larger (${money(offerDiscount)}) is counted. Tick the box only if the store terms allow both.`);
  }
  const rawEffective = listed - offerDiscount - exchange + delivery + emi;
  const effective = Math.max(0, rawEffective);
  const withoutExchange = Math.max(0, listed - offerDiscount + delivery + emi);
  const warningHtml = warnings.length ? `<br><b>Check:</b> ${warnings.map(esc).join(' ')}` : '';
  calcOutput.innerHTML = rawEffective < 0
    ? `<strong>${money(0)}</strong>Your discounts add up to more than the listed price — check the bank, coupon and exchange amounts. Without exchange: <b>${money(withoutExchange)}</b>.${warningHtml}`
    : `<strong>${money(effective)}</strong>Effective price with exchange. Without exchange: <b>${money(withoutExchange)}</b>. This price is real only if every offer condition is met.${warningHtml}`;
}
calcForm.addEventListener('input', calculate);

// --- Daily deals poster (step 10, 2026-12-30) ---
// 1080x1350 canvas poster built only from real verified drop records:
// latest record below the previous one, both stores/dates named, and a
// different-store lower price labelled as such (never a fake "price cut").
// Date and counts on the poster come from the data, not the clock alone.
let posterMeta = null;

function posterDrops() {
  const drops = products
    .map((product) => ({ product, drop: recentDrop(product) }))
    .filter((item) => item.drop);
  if (!drops.length) return { drops: [], top: [], latestDate: null };
  const latestDate = drops.map((item) => item.drop.latest.date).sort().at(-1);
  const cutoff = new Date(`${latestDate}T00:00:00`);
  cutoff.setDate(cutoff.getDate() - 2); // latest record day + previous 2 days
  const cutoffIso = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, '0')}-${String(cutoff.getDate()).padStart(2, '0')}`;
  const recent = drops.filter((item) => item.drop.latest.date >= cutoffIso)
    .sort((a, b) => b.drop.pct - a.drop.pct);
  return { drops, top: recent.slice(0, 5), latestDate };
}

function loadPosterImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrapCanvasText(ctx, text, maxWidth, maxLines) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth || !line) line = next;
    else { lines.push(line); line = word; if (lines.length === maxLines) break; }
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines) {
    let last = lines[maxLines - 1];
    while (last && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1).trimEnd();
    // Only add an ellipsis if words were actually left over.
    if (lines.join(' ').length < String(text).length) lines[maxLines - 1] = `${last}…`;
  }
  return lines;
}

async function renderPoster() {
  const canvas = document.querySelector('#deals-poster');
  if (!canvas || !products.length) return;
  const { drops, top, latestDate } = posterDrops();
  const note = document.querySelector('#poster-note');
  if (!top.length) {
    if (note) note.textContent = 'No verified price drops in the current data, so no poster is generated — we never fill it with invented deals.';
    canvas.hidden = true;
    return;
  }
  const verified = products.filter((product) => product.offers.length);
  const offerCount = verified.reduce((sum, product) => sum + product.offers.length, 0);
  const storeCount = new Set(verified.flatMap((product) => product.offers.map((offer) => offer.store))).size;
  posterMeta = { drops, top, latestDate, verified: verified.length, offerCount, storeCount };
  try { await document.fonts.ready; } catch { /* fall back to system fonts */ }
  const ctx = canvas.getContext('2d');
  const W = 1080; const H = 1350;
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#1d1610'); bg.addColorStop(0.55, '#171310'); bg.addColorStop(1, '#2a1e10');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#c9a24b'; ctx.lineWidth = 3;
  ctx.strokeRect(28, 28, W - 56, H - 56);
  ctx.strokeStyle = 'rgba(201,162,75,.35)'; ctx.lineWidth = 1;
  ctx.strokeRect(42, 42, W - 84, H - 84);

  const logoSrc = document.querySelector('.brand img')?.src;
  const logo = logoSrc ? await loadPosterImage(logoSrc) : null;
  if (logo) {
    ctx.save();
    ctx.beginPath(); ctx.arc(118, 118, 54, 0, Math.PI * 2); ctx.clip();
    ctx.drawImage(logo, 64, 64, 108, 108);
    ctx.restore();
    ctx.beginPath(); ctx.arc(118, 118, 54, 0, Math.PI * 2);
    ctx.strokeStyle = '#c9a24b'; ctx.lineWidth = 3; ctx.stroke();
  }
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#d9ae55';
  ctx.font = '800 30px Inter, sans-serif';
  ctx.fillText('T E C H   V E R D I C T   I N D I A', 200, 108);
  ctx.fillStyle = '#f6f1e7';
  ctx.font = '700 46px Fraunces, Georgia, serif';
  ctx.fillText('Gadget Price Tracker', 200, 160);

  ctx.font = '700 60px Fraunces, Georgia, serif';
  ctx.fillStyle = '#f6f1e7';
  ctx.fillText('Recent verified', 64, 248);
  ctx.fillStyle = '#d9ae55';
  ctx.fillText('price drops', 64, 314);
  ctx.font = '600 26px Inter, sans-serif';
  ctx.fillStyle = '#cfc2a6';
  ctx.fillText(`${drops.length} products below their previous record · top ${top.length} by % shown`, 64, 356);
  ctx.fillText(`Records verified up to ${fmtDate(latestDate)} · poster generated ${fmtDate(todayIso())}`, 64, 392);

  let y = 420;
  for (const { product, drop } of top) {
    const cardH = 136;
    ctx.fillStyle = '#f6f1e7';
    ctx.beginPath(); ctx.roundRect(64, y, W - 128, cardH, 24); ctx.fill();
    // Thumbnail on white, contain-fit, never cropped.
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.roundRect(84, y + 14, 170, cardH - 28, 16); ctx.fill();
    const thumb = product.image ? await loadPosterImage(imgSrc(product)) : null;
    if (thumb) {
      const scale = Math.min(150 / thumb.width, (cardH - 44) / thumb.height);
      const tw = thumb.width * scale; const th = thumb.height * scale;
      ctx.drawImage(thumb, 84 + (170 - tw) / 2, y + (cardH - th) / 2, tw, th);
    }
    const tx = 282;
    ctx.fillStyle = '#221d15';
    ctx.font = '800 33px Inter, sans-serif';
    const nameLines = wrapCanvasText(ctx, product.name, 470, 2);
    nameLines.forEach((line, index) => ctx.fillText(line, tx, y + 48 + index * 38));
    ctx.font = '600 23px Inter, sans-serif';
    ctx.fillStyle = '#655c4c';
    const variantLines = wrapCanvasText(ctx, shortVariant(product.variant), 470, 1);
    ctx.fillText(variantLines[0] || '', tx, y + 48 + nameLines.length * 38 + 4);
    ctx.fillStyle = '#86600f';
    const shortDate = (iso) => fmtDate(iso).replace(/ \d{4}$/, '');
    const storeText = `${drop.prev.store} ${shortDate(drop.prev.date)} → ${drop.latest.store} ${shortDate(drop.latest.date)}${drop.sameStore ? '' : ' · other store'}`;
    // Shrink to fit so both store names stay readable (never ellipsised away).
    let storeFont = 20;
    ctx.font = `600 ${storeFont}px Inter, sans-serif`;
    while (ctx.measureText(storeText).width > 455 && storeFont > 14) {
      storeFont -= 1;
      ctx.font = `600 ${storeFont}px Inter, sans-serif`;
    }
    ctx.fillText(storeText, tx, y + cardH - 16);
    // Price block, right aligned.
    ctx.textAlign = 'right';
    ctx.font = '700 27px Inter, sans-serif';
    ctx.fillStyle = '#8a7d63';
    const oldText = money(drop.prev.price);
    ctx.fillText(oldText, W - 96, y + 52);
    const oldWidth = ctx.measureText(oldText).width;
    ctx.strokeStyle = '#8a7d63'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(W - 96 - oldWidth, y + 43); ctx.lineTo(W - 96, y + 43); ctx.stroke();
    ctx.font = '800 46px Inter, sans-serif';
    ctx.fillStyle = '#137547';
    ctx.fillText(money(drop.latest.price), W - 96, y + 104);
    ctx.font = '800 25px Inter, sans-serif';
    ctx.fillStyle = '#86600f';
    ctx.fillText(`−${money(drop.amount)} (${drop.pct.toFixed(1)}%)`, W - 96, y + cardH - 8);
    ctx.textAlign = 'left';
    y += cardH + 12;
  }

  const footY = H - 150;
  ctx.strokeStyle = 'rgba(201,162,75,.5)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(64, footY - 34); ctx.lineTo(W - 64, footY - 34); ctx.stroke();
  ctx.font = '700 25px Inter, sans-serif';
  ctx.fillStyle = '#f6f1e7';
  ctx.fillText(`${verified.length} verified products · ${offerCount} offers · ${storeCount} trusted stores`, 64, footY);
  ctx.font = '500 22px Inter, sans-serif';
  ctx.fillStyle = '#cfc2a6';
  ctx.fillText('Exact variant, verification date, price history. Prices exclude bank, coupon & exchange offers.', 64, footY + 32);
  ctx.fillText('“Other store” = a lower price found elsewhere — not proof the first store cut its price.', 64, footY + 62);
  ctx.fillText('yogeshpadwal16.github.io/tech-verdict-india-gadget-price-tracker', 64, footY + 92);
  canvas.dataset.ready = 'true';
  canvas.dataset.drops = String(drops.length);
  canvas.dataset.latestDate = latestDate;
  if (note) {
    note.textContent = `Built from real records: ${drops.length} products have a latest verified record below the previous one; the top ${top.length} by % from the last 3 record days (up to ${fmtDate(latestDate)}) are shown, with both stores and dates. A different store means a lower price found elsewhere — not proof the first store cut its price.`;
  }
}

function posterShareText() {
  if (!posterMeta) return '';
  const lines = posterMeta.top.map(({ product, drop }) =>
    `• ${product.name}: ${money(drop.prev.price)} (${drop.prev.store}, ${fmtDate(drop.prev.date)}) → ${money(drop.latest.price)} (${drop.latest.store}, ${fmtDate(drop.latest.date)}) −${drop.pct.toFixed(1)}%${drop.sameStore ? '' : ' (lower price at another store)'}`);
  return `Tech Verdict India Gadget Price Tracker — recent verified price drops (records up to ${fmtDate(posterMeta.latestDate)}):\n${lines.join('\n')}\n${posterMeta.verified} verified products · ${posterMeta.offerCount} offers · ${posterMeta.storeCount} trusted stores. Prices exclude bank/coupon/exchange offers.\nhttps://yogeshpadwal16.github.io/tech-verdict-india-gadget-price-tracker/#drops`;
}

function initPosterButtons() {
  const canvas = document.querySelector('#deals-poster');
  const download = document.querySelector('#poster-download');
  const share = document.querySelector('#poster-share');
  if (!canvas || !download || !share) return;
  download.addEventListener('click', () => {
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `tech-verdict-price-drops-${posterMeta?.latestDate || todayIso()}.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }, 'image/png');
  });
  share.addEventListener('click', async () => {
    const text = posterShareText();
    // Prefer the native share sheet with the PNG attached (WhatsApp can be
    // picked there); otherwise hand off to WhatsApp with the text and let
    // the user attach the downloaded poster.
    try {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (blob && navigator.canShare) {
        const file = new File([blob], `tech-verdict-price-drops-${posterMeta?.latestDate || todayIso()}.png`, { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], text, title: 'Tech Verdict India — price drops' });
          return;
        }
      }
    } catch { /* share cancelled/unavailable: fall through to WhatsApp link */ }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  });
}

function renderHeroTicker() {
  const track = document.querySelector('#hero-ticker-track');
  if (!track) return;
  const drops = products
    .map((product) => ({ product, drop: recentDrop(product) }))
    .filter((item) => item.drop)
    .sort((a, b) => b.drop.pct - a.drop.pct)
    .slice(0, 10);
  if (!drops.length) { track.closest('.hero-ticker').hidden = true; return; }
  const item = ({ product, drop }) => `<span class="ticker-item"><b>${esc(product.name)}</b> ${money(drop.prev.price)} → <strong>${money(drop.latest.price)}</strong> <em>−${drop.pct.toFixed(1)}%</em> · ${esc(drop.latest.store)} · ${esc(fmtDate(drop.latest.date))}</span>`;
  const html = drops.map(item).join('<span class="ticker-dot" aria-hidden="true">◆</span>');
  track.innerHTML = `<div class="ticker-set">${html}</div><div class="ticker-set" aria-hidden="true">${html}</div>`;
}
function renderSummary(data) {
  const verified = products.filter((product) => product.offers.length);
  const allOffers = verified.flatMap((product) => product.offers);
  const stores = [...new Set(allOffers.map((offer) => offer.store))];
  // Keep the latest verification as its original local-date string:
  // converting through toISOString() (UTC) would shift an early-morning IST
  // verification to the previous calendar day in the freshness pill.
  const latestIso = allOffers.map((offer) => offer.verified_at).filter(Boolean).sort().at(-1);
  const latest = latestIso ? new Date(latestIso) : null;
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
    const days = calendarDaysAgo(latestIso);
    // Calendar-day label from the verification date itself (IST date in the
    // data). A negative value only happens for a visitor whose local date
    // is still behind IST — then show the plain date, never "today".
    const when = days < 0 ? '' : days === 0 ? 'today · ' : days === 1 ? 'yesterday · ' : `${days} days ago · `;
    const pill = document.querySelector('#last-updated');
    pill.innerHTML = `<span class="fresh-dot" aria-hidden="true"></span>Prices last verified ${when}${fmtDate(latestIso)}`;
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

// Skeleton cards are only the real loading state: render as soon as data
// is available, never hold verified prices back for an artificial delay.
(window.__PRODUCTS__ ? Promise.resolve(window.__PRODUCTS__) : fetch('data/products.json').then((response) => {
    if (!response.ok) throw new Error('Product data load failed');
    return response.json();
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
            target: entry?.target ?? null,
          });
          watchlistChanged = true;
        }
      }
    });
    saveWatchlist();
    renderSummary(data);
    renderHeroTicker();
    render(true);
    renderDrops();
    initPosterButtons();
    renderPoster();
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
      if (!item.classList.contains('open') && !item.contains(document.activeElement)) {
        arrow.setAttribute('aria-expanded', 'false');
      }
    });
    // CSS :focus-within also opens the submenu, so aria-expanded must
    // follow keyboard focus too, not only hover/click.
    item.addEventListener('focusin', () => arrow.setAttribute('aria-expanded', 'true'));
    item.addEventListener('focusout', () => {
      setTimeout(() => {
        if (!item.classList.contains('open') && !item.contains(document.activeElement)
            && !item.matches(':hover')) arrow.setAttribute('aria-expanded', 'false');
      }, 0);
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
