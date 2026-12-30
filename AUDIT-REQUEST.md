# CodeRabbit audit request — 2026-12-30

This pull request exists only to request a CodeRabbit audit. Please review the main code and data files on `main` beyond this diff where possible, not just this file.

## Priority files

- `app.js`, `index.src.html`, `styles.css`, `index.html`, `manifest.webmanifest`
- `data/` (products, offers and price history)
- `scripts/` including the price-refresh scripts, `.github/workflows/`
- `tests/`, `.coderabbit.yaml`, `METHODOLOGY.md`

## Audit scope

- **Data integrity:** exact-variant matching (model, RAM/storage, size, colour); every price needs a store, verification date, stock state and direct/redirect URL; flag stale, duplicated, inconsistent or unverifiable records. No fake, invented or carried-forward prices.
- **Verdict logic:** BUY/WAIT/SKIP, effective-price calculations (bank/coupon/exchange/EMI/delivery kept separate), best-price and price-drop logic — check edge cases and misleading outputs.
- **Security / XSS:** escaping of data-derived strings, unsafe HTML injection, URL handling, secrets and workflow permissions.
- **Accessibility:** keyboard use, focus, labels, contrast, headings/tables and screen-reader behaviour.
- **Alignment / layout:** responsive layout, overflow, alignment and mobile presentation.
- **Performance:** page weight (including the inlined standalone build), rendering, data loading and caching.
- **Tests:** coverage gaps, weak assertions and missing regression tests for the above.

Please report findings by severity with file/line references and concrete fixes. Do not suggest inventing prices, specs or other data.
