# Daily refresh & history — how it works

The tracker stays trustworthy only if every price carries an honest
"checked on" date. This folder is the mechanism that keeps those dates
fresh **without ever faking freshness**.

## The daily flow

1. **Script first** — `.github/workflows/daily-refresh.yml` runs every day
   at ~11:15 IST (05:45 UTC; GitHub cron may start late) and can also be
   started manually from the Actions tab (`workflow_dispatch`, with
   optional `--limit` / `--only-store` inputs).
2. `scripts/refresh_prices.py --apply` visits each offer URL in
   `data/products.json`, sequentially, with a polite identifying
   User-Agent, a 1.5s gap between requests, a 15s timeout, and **one
   attempt only** — a blocked store is reported, never hammered.
3. `tests/validate_data.py` must pass, then the workflow commits
   `data/products.json` **only if it changed**, with an honest message
   (e.g. `Daily price refresh 2026-12-28: 210 verified, 6 price
   change(s), 108 could not be verified (stale dates kept)`).
4. The full per-offer report is uploaded as a workflow artifact
   (`refresh-report-<run id>`, kept 30 days) and also written locally to
   `scripts/last-refresh-report.json` (generated file; the workflow does
   not commit it).
5. **Manual second** — whatever the script could not verify is verified
   by a human the same day (see below), or its stale date stays visible.

`.github/workflows/validate.yml` runs data validation + unit tests +
the staleness report on every push and pull request.

## When the script updates a price (all must hold)

- The page's **structured data** contains a price: JSON-LD `offers`
  `price`, or a meta price (`og:price:amount` / `product:price:amount` /
  `itemprop="price"`).
- The currency is explicitly **INR**. No currency, or a non-INR currency,
  is rejected.
- **Every** confident source on the page agrees on one value. Two
  different prices (e.g. JSON-LD vs meta, or two JSON-LD offers) =
  ambiguous = rejected. `AggregateOffer` `lowPrice` is ignored — it is
  the cheapest variant, not necessarily this exact variant.
- The price is within **0.5×–1.5× of the recorded price**. Outside that
  band it is far more likely an EMI figure, an accessory, a wrong
  variant, or a parse error than a real move — rejected and flagged for
  manual checking. (A genuine >50% drop therefore needs manual
  verification before it appears; that is deliberate.)

On a confident match the script updates `listed_price` and
`verified_at` (IST), and appends a `history` row
`{date, price, store}` — including when the price is unchanged but the
date is new, so price history builds up daily. Same-day reruns are
idempotent: no duplicate `date + store + price` rows, and a same-day
price correction updates that day's row instead of adding a second one.

## When it does not update (the honest-stale rule)

On **any** doubt the offer is left completely untouched — old price,
old `verified_at`. A price is never carried forward and presented as
freshly verified. Failure reasons recorded in the report include:

| Reason | Meaning |
|---|---|
| `blocked_http_401/403/429/503` | Store bot-blocked the request |
| `blocked_challenge_page` | CAPTCHA / "verify you are human" page |
| `timeout`, `network_error`, `http_error_*` | Fetch failed |
| `redirected_to_homepage` | Product URL no longer resolves to a product |
| `no_confident_price` | No INR structured-data price on the page (JS-rendered price, login wall, …) |
| `ambiguous_price:[...]` | Sources disagree — which variant is it? |
| `currency_not_inr` | Structured price is not in INR |
| `out_of_band:...` | Price outside 0.5×–1.5× of recorded — manual check |

## What it cannot verify

- **Bot-blocked stores.** Marketplaces and some big stores (historically
  Amazon.in; Flipkart/Croma/Tata Neu vary) block or challenge automated
  requests. Those offers will fail most days and need the manual step.
- **JS-rendered prices** with no JSON-LD/meta price in the HTML.
- **Variant certainty beyond the URL.** The script trusts that the
  exact-variant URL's structured data describes that variant (the band
  check catches gross mismatches). It cannot see colour/storage
  selectors, seller changes, or stock flips — stock and seller are
  **not** auto-updated, and out-of-stock handling stays a manual/UI
  concern. Spot-check changed prices manually.
- **Bank/coupon/exchange offers.** Listed price only, as everywhere in
  this tracker.

## Manual verification step (for failures)

1. Open the day's report (`scripts/last-refresh-report.json` or the
   Actions artifact). `failures_by_store` / `failures_by_reason` show
   where to look; each failed outcome has the product, store, URL, and
   reason. `python3 scripts/stale_report.py` lists everything stale
   >3d / >7d.
2. Open the store page yourself. Confirm **exact variant** (storage,
   colour, size), seller, stock, and listed price excluding
   bank/coupon/exchange discounts.
3. If confirmed: update that offer's `listed_price` and set
   `verified_at` to now (IST, `+05:30`), append a `history` row for
   today if the price changed or today has no row for that store.
4. If the product is gone or the variant changed: do **not** invent a
   replacement price. Leave the stale date (or remove/replace the offer
   only with a newly verified exact-variant big/official-store listing).
5. Run `python3 tests/validate_data.py` before committing.

## Commands

```bash
# Check only — products.json is NOT modified; report is written.
python3 scripts/refresh_prices.py --dry-run
python3 scripts/refresh_prices.py --dry-run --limit 5
python3 scripts/refresh_prices.py --dry-run --only-store "Croma"

# Apply verified updates.
python3 scripts/refresh_prices.py --apply

# Freshness / stale lists / single-store / verdict counts.
python3 scripts/stale_report.py
python3 scripts/stale_report.py --json

# Tests (no network).
python3 -m unittest discover -s tests -p "test_*.py" -v
python3 tests/validate_data.py
```

Dry-run is the default; `--apply` must be explicit. `--delay` and
`--timeout` exist but keep them polite. Exit code is 0 even when some
offers fail (partial verification is the normal case); it is non-zero
only when the data file cannot be read.

## Trust rules (non-negotiable)

- Never fabricate a price; never carry one forward as freshly verified.
- Stale dates stay honest and visible until a real check replaces them.
- Exact variant only; big/official stores only (allowlist enforced by
  `tests/validate_data.py`).
- Offers are never deleted by the script.
- Out-of-stock never wins "best price" (UI rule; the script does not
  change stock).
