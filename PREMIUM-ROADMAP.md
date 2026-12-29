# Premium bar — Gadget Price Tracker

Yogesh direction (2026-12-27): keep developing until premium level is achieved.
Premium is not claimed until every item below is checked in the rendered product.

## Done in v2 (2026-12-27)
- [x] English-only interface, light + dark mode (saved preference)
- [x] Hero search + category chips with verified counts, category bars, last-verified date
- [x] Filters: search, category, brand, store, price range; sort: featured/price/discount/newest/name
- [x] Verified-only and watchlist toggles, result count, load-more pagination (24 per page)
- [x] Cards: price, MRP strike-through, % off MRP, store, stock, freshness (today/yesterday/stale)
- [x] Watchlist (saved on device), compare up to 3 products side by side
- [x] Product detail: offer card, seller/warranty/stock, honest price-history state,
      per-product effective-price calculator, copy product link, deep link by #product-id
- [x] Store coverage with real counts, trust rules, honest pending count
- [x] Accessibility: skip link, focus rings, 44px targets, aria labels/live counts, reduced motion
- [x] Data tests: unique IDs/URLs, allowlisted stores/hosts, MRP >= price, valid dates
- [x] Functional tests (jsdom): render, search, filters, sort, watchlist, compare,
      detail, calculators, pagination, theme — all passing 2026-12-27

## Still required before calling it premium
- [x] Product images for all 170 verified products (2026-12-27): 164 from the exact verified listing, 4 exact-variant from another big store, 2 official brand store; contact-sheet inspected, uncropped contain-fit, WebP web copies + JPEG masters, source recorded per product
- [~] Second trusted-store price (2026-12-27): 148 of 170 verified products now have a
      second-store price page-verified (318 total offers, 17 stores); 22 remain single-store
      because no exact-variant second-store price could be page-verified (Amazon.in blocked
      during checks, some colours/variants single-store only). Cards show best price + other
      store; detail lists all offers sorted with Best price badge; out-of-stock never wins best.
- [~] Price history + daily refresh (2026-12-27/28): history UI with sparkline, tracked
      lowest and different-store labelling; 406 real records across 26-27 Dec; refresh script
      + GitHub Actions workflow (11:15 IST, runs once repo is published) + stale report + tests;
      local daily agent refresh at 12:30 IST until publish. History depth builds daily.
- [~] Verdict engine v1 (2026-12-27): BUY/WAIT/SKIP computed live from store comparison,
      seller trust tier, warranty, stock and freshness, with score + plain reasons per product,
      verdict filter and score sort. BUY needs in-stock best price >=5% and >=Rs500 below next
      store at a trusted store (known marketplace seller: >=10% and >=Rs1,000, GST check noted);
      MRP discount never counts; stale (>7 days) or pincode-unconfirmed stock cannot BUY;
      all-out-of-stock is SKIP. Result on current data: 6 BUY / 164 WAIT / 0 SKIP of 170 verified.
      History rules (tracked low) activate once multi-date history exists.
- [ ] Price-drop alerts (needs a backend/notification route, zero-cost first)
- [x] Visual QA (2026-12-28): live desktop check + rendered 390/1440 screenshots; image cropping fixed (explicit heights, verified live), sticky dialog close, compare-tray spacing, dark-mode photo backdrop; keyboard pass clean
- [ ] Publish decision by Yogesh, then SEO/OG/share cards, analytics, affiliate disclosure
- [ ] Remaining 11 pending catalog entries verified or removed

## Update 2026-12-27 (publish day, Yogesh: UI/UX + all products first, then live)
- [x] Catalog expanded: 253 verified products / 406 offers / 20 stores
      (Smartphones 100, Audio 50, Watches 32, Chargers/Power Banks 32,
      TVs 14, Tablets 10, Speakers 9, Gadgets 6); 153 with second store,
      100 honestly single-store
- [x] 11 pending entries dispositioned: 6 verified (2 merged into Tablets),
      5 removed unverified; 9 snippet-only expansion products dropped
- [x] Price history UI (real dated records, sparkline, tracked lowest,
      different-store labelling), on-device watchlist drop alerts,
      recent-drops view
- [x] Daily refresh script + GitHub Actions 11:15 IST + stale report + tests
- [x] Premium UI pass with before/after screenshots 390/1440 light/dark
- [x] SEO/OG/canonical/JSON-LD, affiliate disclosure (none currently)
- [ ] History depth beyond 26-27 Dec builds daily from publish
- [ ] Second-store coverage for remaining 100 single-store products
- [ ] Email/push alerts (needs backend; on-device alerts live)

## Update 2026-12-29 (Yogesh: keep pushing upgrades until satisfactory, premium UI/UX)
- [x] Premium UI cycle: Fraunces/Inter brand type, warm cream/charcoal/bronze both themes,
      clear menu labels + real mobile menu, freshness pill, card/drop/detail/compare polish,
      footer social logos; rendered audit + final screenshots 390/1440 light/dark, zero JS errors
- [x] Data cycle: 417 offers (was 406), second-store 164/253 (single-store 100 -> 89),
      177 offers verified 29 Dec with dated history rows even when price unchanged;
      12 genuine price changes; wrong-variant/seller-trust catches reverted to honest stale
- [x] Premium README: logo, badges, carousel GIF, expandable screenshot tour, honest counts
- [ ] Remaining: 89 single-store, Amazon.in offers (still 0, blocked), history depth,
      email/push alerts, collapsible mobile filters, compare sticky column
