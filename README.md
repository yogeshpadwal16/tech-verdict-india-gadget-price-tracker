# Tech Verdict India Gadget Price Tracker

Trusted India price tracker for smartphones, TVs, tablets, audio, smartwatches,
speakers, chargers/power banks and gadgets — by Tech Verdict India.

**Live:** https://yogeshpadwal16.github.io/tech-verdict-india-gadget-price-tracker/

## Honest counts (27 Dec 2026)

- **253 verified products, 406 verified price offers, 20 trusted stores**
- Smartphones 100 · Earbuds & Headphones 50 · Smartwatches 32 ·
  Chargers & Power Banks 32 · TVs 14 · Tablets 10 · Speakers 9 ·
  Gadgets & Accessories 6
- 153 products have a second trusted-store price; 100 remain honestly
  single-store where no exact-variant second-store price could be
  page-verified (some colours/variants are single-store only; prices that
  could not be read on the store product page were dropped, not guessed)
- Every product has an exact-variant image; every price has store, seller,
  direct link, stock and verification date
- Verdict engine v1: BUY/WAIT/SKIP computed live from store comparison,
  seller trust, warranty, stock and freshness, with score + plain reasons.
  MRP discount never decides a verdict.

## How prices are verified

1. Exact variant first — model, RAM/storage, size and colour must match
   before any comparison.
2. Big stores and official brand stores only: Amazon.in, Flipkart,
   Reliance Digital, Croma, Vijay Sales, Tata Neu and official brand
   stores. On marketplaces the actual seller is named and trust-checked.
3. Price and stock are checked on the store's own product page, never
   copied from aggregators or search snippets.
4. Listed price excludes bank, coupon, exchange and multi-buy discounts;
   the effective-price calculator shows those separately.
5. No fake or carried-forward prices. A price that cannot be re-verified
   keeps its honest old date and is flagged stale.
6. Out-of-stock offers never win "best price".

Daily refresh: `scripts/refresh_prices.py` runs in GitHub Actions at
11:15 IST; a local daily agent refresh also re-verifies the oldest offers
on store pages and appends real history records. re-verifying what it confidently can from structured page data
(JSON-LD/meta, INR, sanity band). Anything blocked or ambiguous keeps its
stale date and lands in the run report for manual verification the same
day. See `scripts/README.md` and `METHODOLOGY.md`.

## Price history and alerts

History contains only real verified records with real dates. Where the
latest record is at a different store than the previous one, the site says
"lower price found at another store" — it does not claim a store cut its
price. Watchlist price-drop alerts work on your device when you visit
(saved price vs current best in-stock price); there are no email alerts.

## Run locally

```bash
python3 -m http.server 4173
# open http://localhost:4173 (source: index.src.html + app.js + styles.css + data/)
python3 tests/validate_data.py
python3 -m unittest tests.test_refresh
python3 scripts/build_standalone.py   # self-contained dist/index.html
```

The published root `index.html` is the standalone build (CSS/JS/data/images
inlined) because the publish route is text-only; source files remain the
source of truth and the daily workflow rebuilds it.

## Trust rules

1. No fake or carried-forward prices.
2. Exact variant before comparison.
3. Listed price and effective price are always separate.
4. Bank, coupon, exchange, EMI and delivery terms shown separately.
5. Authorised seller, India warranty and GST invoice checks for BUY.
6. Stale prices keep their honest verification date.
7. No affiliate links currently. If ever added, they will be labelled and
   must never decide the verdict.
