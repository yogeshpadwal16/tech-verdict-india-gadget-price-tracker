<div align="center">

## 🌐 Live site — open it now

### 👉 [yogeshpadwal16.github.io/tech-verdict-india-gadget-price-tracker](https://yogeshpadwal16.github.io/tech-verdict-india-gadget-price-tracker/)

[![Open the live Gadget Price Tracker](https://img.shields.io/badge/▶%20OPEN%20THE%20LIVE%20TRACKER-427%20products%20·%20694%20offers-b07d2b?style=for-the-badge)](https://yogeshpadwal16.github.io/tech-verdict-india-gadget-price-tracker/)

<img src="assets/logo-round.png" width="120" alt="Tech Verdict India logo"/>

# Tech Verdict India — Gadget Price Tracker

### Not the cheapest price. The real effective price.

Trusted India prices for smartphones, TVs, tablets, audio, smartwatches,
speakers, chargers/power banks and gadgets — exact variant, stock
and verification date on every price, and one clear
**BUY / WAIT / SKIP** verdict. No affiliate links. No paid placements.

[![Live site](https://img.shields.io/badge/Live%20site-Open%20tracker-b07d2b?style=flat-square)](https://yogeshpadwal16.github.io/tech-verdict-india-gadget-price-tracker/)
[![License: MIT](https://img.shields.io/badge/License-MIT-green?style=flat-square)](LICENSE)
[![No build step](https://img.shields.io/badge/No%20build%20step-Static%20HTML-blue?style=flat-square)](#run-locally)
[![X](https://img.shields.io/badge/X-@TechVerdictIN-000000?style=flat-square&logo=x&logoColor=white)](https://x.com/TechVerdictIN)
[![Instagram](https://img.shields.io/badge/Instagram-@techverdict.india-E4405F?style=flat-square&logo=instagram&logoColor=white)](https://www.instagram.com/techverdict.india)
[![Threads](https://img.shields.io/badge/Threads-@techverdict.india-000000?style=flat-square&logo=threads&logoColor=white)](https://www.threads.net/@techverdict.india)

**[Open the live tracker →](https://yogeshpadwal16.github.io/tech-verdict-india-gadget-price-tracker/)**

<img src="docs/screenshot.png" width="960" alt="Tech Verdict India Gadget Price Tracker — ultra-premium editorial design, live drops ticker, BUY WAIT SKIP verdicts"/>

</div>

<details>
<summary><strong>📸 Screenshot tour</strong> (click to expand)</summary>

### Home
![Home](docs/screenshots/home.png)
### Verified prices
![Products](docs/screenshots/products.png)
### Price drops
![Price drops](docs/screenshots/drops.png)
### Product detail — every store, verdict reasons, history
![Detail](docs/screenshots/detail.png)
### Compare side by side
![Compare](docs/screenshots/compare.png)
### Dark mode
![Dark mode](docs/screenshots/dark.png)
### Mobile
![Mobile](docs/screenshots/mobile-home.png)

</details>

---

## Design (30 Dec 2026)

Ultra-premium editorial redesign: Fraunces display serif + Inter UI type
system, espresso/cream/gold colour grading, pill menubar with submenus,
dark hero with product stage and a real-data **latest-drops running ticker**,
compact cards (price, verdict, history signal — details in the detail view),
editorial multi-column footer, and premium light + dark modes. Alignment,
geometry and typography were screenshot-verified on desktop and mobile.

## Honest counts (30 Dec 2026)

- **427 verified products · 694 verified price offers · 23 trusted stores**
- Smartphones 100 · Earbuds & Headphones 50 · Smartwatches 32 ·
  Chargers & Power Banks 32 · TVs 14 · Tablets 10 · Speakers 9 ·
  Gadgets & Accessories 6
- **217 products have a second-store price; 36 remain honestly
  single-store** where no exact-variant second-store price could be
  page-verified (some colours/variants are single-store only; prices that
  could not be read on the store product page were dropped, not guessed)
- 365 offers verified on 29 Dec 2026 and 26 on 30 Dec 2026; anything not
  re-verified keeps its honest older date and is flagged — never dressed
  up as today's
- Every product has an exact-variant image; every price has store, direct/redirect link, stock and verification date (marketplace seller is shown on the store product page after redirect)

## Features

| Feature | What it does |
|---|---|
| **BUY / WAIT / SKIP verdict** | Computed live from current price vs other stores, price history, stock and freshness, with score + plain reasons. MRP discount never decides |
| **Exact-variant comparison** | Model, RAM/storage, size and colour must match before any comparison — colour mismatches are rejected, not mixed |
| **Effective-price calculator** | Bank, coupon, exchange, EMI and delivery shown separately — no single "after offers" number |
| **Price history + drops** | Range graph (7/14/30 days/all tracked) with real check/day counts, lowest/highest/latest and a best-time-to-buy percentile once ≥3 checks across ≥3 days exist; only real verified records, and a lower price at another store is labelled as such, never claimed as a store price cut |
| **Watchlist + target alerts** | On-device: star a product and/or set a target price; drops and target hits are flagged on your next visit, with optional browser notification while visiting and WhatsApp share (no email/background push) |
| **Daily deals poster** | 1080×1350 PNG poster auto-built from real verified drop records (both stores/dates named), with download + WhatsApp share |
| **Compare up to 3** | Side by side with verdict badges, lowest-price highlight and score bars (price vs lowest, % off MRP, verdict score) with sticky row labels on mobile |
| **Filters + sort** | Search, category, brand, store, price range, verdict; sort by price, discount, freshness, score, drop |
| **Light + dark mode** | Saved preference, mobile menu, keyboard accessible |

## How prices are verified

1. **Exact variant first** — model, RAM/storage, size and colour must match.
2. **Big stores and official brand stores only:** Amazon.in, Flipkart,
   Reliance Digital, Croma, Vijay Sales, Tata Neu and official brand
   stores. On Amazon/Flipkart the seller name is not required here — it is shown on the store product page after redirect; check seller, warranty and GST invoice there before paying.
3. Price and stock are checked on the **store's own product page** where possible. Amazon.in prices that cannot be page-read are taken via CheapestInIndia and labelled "Amazon.in via CheapestInIndia" — never presented as direct page verification.
4. Listed price **excludes** bank, coupon, exchange and multi-buy discounts;
   the effective-price calculator shows those separately.
5. **No fake or carried-forward prices.** A price that cannot be
   re-verified keeps its honest old date and is flagged stale.
6. **Out-of-stock offers never win "best price".**

Daily refresh: `scripts/refresh_prices.py` runs in GitHub Actions at
11:15 IST, re-verifying what it confidently can from structured page data
(JSON-LD/meta, INR, sanity band); a local daily agent re-verifies the
oldest offers on store pages. Anything blocked or ambiguous keeps its
stale date and lands in the run report for manual verification the same
day. See `scripts/README.md` and `METHODOLOGY.md`.

## Trust rules

1. No fake or carried-forward prices.
2. Exact variant before comparison.
3. Listed price and effective price are always separate.
4. Bank, coupon, exchange, EMI and delivery terms shown separately.
5. Marketplace seller, India warranty and GST invoice are checked by the visitor on the store product page before paying; the tracker verdict is about price level and history.
6. Stale prices keep their honest verification date.
7. No affiliate links currently. If ever added, they will be labelled and
   must never decide the verdict.

## Run locally

```bash
python3 -m http.server 4173
# open http://localhost:4173 (source: index.src.html + app.js + styles.css + data/)
python3 tests/validate_data.py
python3 -m unittest tests.test_refresh
python3 scripts/build_standalone.py   # self-contained dist/index.html
```

The published root `index.html` is the standalone build (CSS/JS/data/images
inlined); source files remain the source of truth and the daily workflow
rebuilds it.

## Roadmap

- [x] 427 verified products, exact-variant images, second-store prices for 267
- [x] Verdict engine, price history, drops, watchlist, compare, dark mode
- [x] Daily refresh (Actions + manual verification), data + functional tests
- [ ] Second-store coverage for the remaining 36 single-store products
- [~] Multi-date history depth: tracking since 26 Dec 2026 (4–5 days); range graph + best-time percentile live, depth builds daily
- [ ] Email/background-push price-drop alerts (needs a backend; on-device target alerts + browser notification on visit live)
- [x] Amazon.in offers: 6 live (4 via CheapestInIndia, labelled; direct Amazon automation returns 503, so exact-variant gate stays strict)
- [ ] Broader Amazon.in coverage for phones/tablets/audio where exact variant can be proven

## Sister project

🖥️ **[Tech Verdict India — PC Price Tracker →](https://yogeshpadwal16.github.io/tech-verdict-india-pc-price-tracker/)**
— 1,380 PC parts, 40 audited Indian stores, free Open Price API.

## Contributing

Contributions welcome — especially price-verification help,
store-genuineness evidence and exact-variant second-store prices.
One rule above all: **never invent a number.**

## License

[MIT](LICENSE) © Yogesh Padwal / Tech Verdict India
