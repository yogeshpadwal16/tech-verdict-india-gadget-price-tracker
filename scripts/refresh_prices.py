#!/usr/bin/env python3
"""Daily price refresh for Tech Verdict India Gadget Price Tracker.

Trust rules (absolute):
  * A price is updated ONLY when it is confidently parseable from the store
    page's structured data (JSON-LD ``offers`` price, or a clear meta price)
    with currency INR, AND it sits within a sane band (0.5x-1.5x) of the
    recorded price.
  * A price alone never refreshes ``verified_at``: structured stock
    (availability) AND exact-variant identity (product name/model/capacity
    in JSON-LD name/SKU) must also match. Price-only pages are reported
    and left untouched, so stock freshness is never faked.
  * Redirects must stay on the same registrable host domain; a cross-host
    redirect is rejected even if it carries a plausible price.
  * On ANY doubt -- bot block, timeout, ambiguous/multiple prices, missing
    or non-INR currency, out-of-band price, redirect to a homepage -- the
    offer is left completely untouched. Its old ``verified_at`` stays, so
    the stale date remains honest. A price is never carried forward and
    presented as freshly verified.
  * Offers are never deleted. History rows are never duplicated for the
    same date + store + price (same-day reruns are idempotent).

Default mode is --dry-run: products.json is not modified (the JSON report
is still written so the outcome can be inspected). Use --apply to write.

Stdlib only. Sequential fetching with a polite delay between requests.
"""

from __future__ import annotations

import argparse
import copy
import html as html_lib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATA = ROOT / "data" / "products.json"
DEFAULT_REPORT = ROOT / "scripts" / "last-refresh-report.json"

IST = timezone(timedelta(hours=5, minutes=30), name="IST")

USER_AGENT = (
    "Mozilla/5.0 (compatible; TechVerdictIndiaGadgetPriceTracker/1.0; "
    "daily price verification for a public price tracker)"
)

BAND_LOW = 0.5
BAND_HIGH = 1.5
MAX_PAGE_BYTES = 3_000_000

# Markers that mean "this is not the product page" even on HTTP 200.
BLOCK_MARKERS = (
    "captcha",
    "are you a robot",
    "verify you are human",
    "access denied",
    "unusual traffic",
    "cf-challenge",
    "challenge-platform",
    "please enable javascript and cookies",
)


class FetchError(Exception):
    """A fetch that produced no usable product page. ``reason`` is stable
    and machine-readable; it lands in the report for manual follow-up."""

    def __init__(self, reason: str, detail: str = ""):
        super().__init__(detail or reason)
        self.reason = reason
        self.detail = detail


# --------------------------------------------------------------------------
# Price parsing / extraction
# --------------------------------------------------------------------------

_PRICE_CLEAN_RE = re.compile(r"[^0-9.\-]")


def parse_price_value(raw) -> float | None:
    """Parse a structured-data price value. Returns None if not a clean,
    positive number. Accepts 13900, "13900", "13,900.00", "₹13,900"."""
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        value = float(raw)
    elif isinstance(raw, str):
        text = raw.strip()
        # Reject ranges / "from" prices / anything with two numbers in it.
        if re.search(r"\d\s*[-–—]\s*\d", text):
            return None
        cleaned = _PRICE_CLEAN_RE.sub("", text.replace(",", ""))
        if not cleaned or cleaned.count(".") > 1:
            return None
        try:
            value = float(cleaned)
        except ValueError:
            return None
    else:
        return None
    if value <= 0:
        return None
    return value


def normalise_price(value: float):
    """13900.0 -> 13900 (int, matching existing data); 999.50 stays float."""
    if float(value).is_integer():
        return int(value)
    return round(float(value), 2)


def within_band(extracted: float, recorded: float) -> bool:
    if not recorded or recorded <= 0:
        return False
    return BAND_LOW * recorded <= extracted <= BAND_HIGH * recorded


_LD_JSON_RE = re.compile(
    r"<script[^>]+type\s*=\s*[\"']application/ld\+json[\"'][^>]*>(.*?)</script>",
    re.IGNORECASE | re.DOTALL,
)
_META_RE = re.compile(r"<meta\s+[^>]*>", re.IGNORECASE)
_ATTR_RE = re.compile(r"([\w:.-]+)\s*=\s*[\"']([^\"']*)[\"']")


def _walk(node):
    """Yield every dict in a parsed JSON-LD structure."""
    if isinstance(node, dict):
        yield node
        for value in node.values():
            yield from _walk(value)
    elif isinstance(node, list):
        for item in node:
            yield from _walk(item)


def _jsonld_prices(page_html: str) -> tuple[list[float], bool]:
    """Return (INR offer prices found, saw_non_inr_price).

    Only ``offers`` entries with an explicit ``price`` and
    ``priceCurrency == "INR"`` count. AggregateOffer ``lowPrice`` is
    deliberately ignored: it is the cheapest variant, not necessarily
    this exact variant.
    """
    prices: list[float] = []
    saw_non_inr = False
    for block in _LD_JSON_RE.findall(page_html):
        text = html_lib.unescape(block).strip()
        if not text:
            continue
        try:
            parsed = json.loads(text)
        except (ValueError, RecursionError):
            continue
        for node in _walk(parsed):
            offers = node.get("offers")
            if offers is None:
                continue
            if isinstance(offers, dict):
                offers = [offers]
            if not isinstance(offers, list):
                continue
            for offer in offers:
                if not isinstance(offer, dict):
                    continue
                if "price" not in offer:
                    # AggregateOffer (lowPrice/highPrice) or price-less
                    # offer: not an exact-variant price. Ignore.
                    continue
                currency = str(offer.get("priceCurrency") or "").strip().upper()
                price = parse_price_value(offer.get("price"))
                if price is None:
                    continue
                if currency == "INR":
                    prices.append(price)
                elif currency:
                    saw_non_inr = True
                # No currency at all: not confident, ignore silently.
    return prices, saw_non_inr


def _meta_prices(page_html: str) -> tuple[list[float], bool]:
    """Return (INR meta prices found, saw_non_inr_price).

    Recognises og:price:amount / product:price:amount paired with the
    matching *:currency meta, and itemprop price/priceCurrency pairs.
    An amount without an explicit INR currency is not confident.
    """
    amounts: dict[str, float] = {}
    currencies: dict[str, str] = {}
    for tag in _META_RE.findall(page_html):
        attrs = {k.lower(): v for k, v in _ATTR_RE.findall(tag)}
        key = attrs.get("property") or attrs.get("name") or attrs.get("itemprop")
        content = attrs.get("content")
        if not key or content is None:
            continue
        key = key.strip().lower()
        if key in ("og:price:amount", "product:price:amount", "price"):
            price = parse_price_value(content)
            if price is not None:
                amounts[key] = price
        elif key in ("og:price:currency", "product:price:currency", "pricecurrency"):
            currencies[key] = content.strip().upper()

    pairs = [
        ("og:price:amount", "og:price:currency"),
        ("product:price:amount", "product:price:currency"),
        ("price", "pricecurrency"),
    ]
    prices: list[float] = []
    saw_non_inr = False
    for amount_key, currency_key in pairs:
        if amount_key not in amounts:
            continue
        currency = currencies.get(currency_key)
        if currency == "INR":
            prices.append(amounts[amount_key])
        elif currency:
            saw_non_inr = True
    return prices, saw_non_inr


def extract_price(page_html: str) -> dict:
    """Extract a confidently-parseable INR price from a product page.

    Returns {"price": float|None, "method": str|None, "reason": str}.
    ``price`` is set only when every confident source on the page agrees
    on a single value. Any disagreement is ambiguous and rejected.
    """
    ld_prices, ld_non_inr = _jsonld_prices(page_html)
    meta_prices, meta_non_inr = _meta_prices(page_html)

    distinct = sorted({normalise_price(p) for p in ld_prices + meta_prices})
    if len(distinct) == 1:
        methods = []
        if ld_prices:
            methods.append("json-ld")
        if meta_prices:
            methods.append("meta")
        return {"price": float(distinct[0]), "method": "+".join(methods),
                "reason": "ok"}
    if len(distinct) > 1:
        return {"price": None, "method": None,
                "reason": f"ambiguous_price:{distinct}"}
    if ld_non_inr or meta_non_inr:
        return {"price": None, "method": None, "reason": "currency_not_inr"}
    return {"price": None, "method": None, "reason": "no_confident_price"}



# --------------------------------------------------------------------------
# Stock + variant evidence (price alone is not verification)
# --------------------------------------------------------------------------

_AVAILABILITY_MAP = {
    "instock": "In stock",
    "limitedavailability": "In stock",
    "outofstock": "Out of stock",
    "soldout": "Out of stock",
    "preorder": "Check pincode availability",
    "presale": "Check pincode availability",
    "backorder": "Check pincode availability",
    "discontinued": "Out of stock",
}


def _tokens(text) -> set[str]:
    return set(re.findall(r"[a-z0-9]+", str(text or "").lower()))


def _jsonld_products(page_html: str) -> list[dict]:
    products = []
    for block in _LD_JSON_RE.findall(page_html):
        text = html_lib.unescape(block).strip()
        if not text:
            continue
        try:
            parsed = json.loads(text)
        except (ValueError, RecursionError):
            continue
        for node in _walk(parsed):
            if node.get("offers") is None:
                continue
            products.append(node)
    return products


def extract_stock_variant_evidence(page_html: str, product: dict,
                                   offer: dict) -> dict:
    """Require structured availability + exact-variant identity.

    Returns {"ok": bool, "stock": str|None, "reason": str}. Meta-price-only
    pages carry neither, so they can never refresh verified_at.
    """
    nodes = _jsonld_products(page_html)
    if not nodes:
        return {"ok": False, "stock": None,
                "reason": "price_only_no_stock_variant:no_jsonld_product"}
    stocks = set()
    identity_texts = []
    for node in nodes:
        identity_texts.append(" ".join(str(node.get(k) or "") for k in
                                       ("name", "sku", "mpn", "gtin", "gtin13", "model")))
        offers = node.get("offers")
        if isinstance(offers, dict):
            offers = [offers]
        for item in offers or []:
            if not isinstance(item, dict):
                continue
            avail = str(item.get("availability") or "").rstrip("/").split("/")[-1]
            mapped = _AVAILABILITY_MAP.get(re.sub(r"[^a-z]", "", avail.lower()))
            if mapped:
                stocks.add(mapped)
            identity_texts.append(str(item.get("sku") or ""))
    if len(stocks) != 1:
        return {"ok": False, "stock": None,
                "reason": f"price_only_no_stock_variant:availability_{sorted(stocks) or 'missing'}"}
    identity = _tokens(" ".join(identity_texts))
    url_tokens = _tokens(urlparse(str(offer.get("url") or "")).path)
    haystack = identity | url_tokens
    name_tokens = {t for t in _tokens(product.get("name")) if len(t) >= 2}
    model_tokens = {t for t in name_tokens if any(c.isdigit() for c in t)}
    if not name_tokens or not model_tokens.issubset(haystack):
        return {"ok": False, "stock": None,
                "reason": "price_only_no_stock_variant:model_mismatch"}
    if len(name_tokens & haystack) / len(name_tokens) < 0.7:
        return {"ok": False, "stock": None,
                "reason": "price_only_no_stock_variant:name_mismatch"}
    # Capacity tokens in the recorded variant (8GB/256GB/1TB) must appear
    # in structured identity or the recorded product URL slug.
    variant_caps = set(re.findall(r"(\d+)\s*(gb|tb)\b",
                                  str(product.get("variant") or "").lower()))
    for amount, unit in variant_caps:
        if f"{amount}{unit}" not in haystack and amount not in identity:
            return {"ok": False, "stock": None,
                    "reason": f"price_only_no_stock_variant:capacity_{amount}{unit}_unconfirmed"}
    return {"ok": True, "stock": stocks.pop(), "reason": "ok"}


def _registrable_domain(host: str) -> str:
    labels = [x for x in str(host or "").lower().strip(".").split(".") if x]
    if len(labels) <= 2:
        return ".".join(labels)
    if labels[-2] in {"co", "com", "net", "org", "ac", "gov"} and len(labels[-1]) == 2:
        return ".".join(labels[-3:])
    return ".".join(labels[-2:])


def redirect_host_allowed(original_url: str, final_url: str) -> bool:
    original, final = urlparse(str(original_url or "")), urlparse(str(final_url or ""))
    if final.scheme != "https" or not final.hostname or not original.hostname:
        return False
    return _registrable_domain(original.hostname) == _registrable_domain(final.hostname)


# --------------------------------------------------------------------------
# Fetching
# --------------------------------------------------------------------------

def fetch_url(url: str, timeout: float = 15.0) -> tuple[int, str, str]:
    """Fetch one URL. Returns (status, final_url, html).

    Raises FetchError with a stable reason on block/failure. One attempt
    only -- a blocked store is reported for manual verification, never
    hammered with retries.
    """
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.netloc:
        raise FetchError("invalid_url", url)
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml",
            "Accept-Language": "en-IN,en;q=0.9",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            status = response.status
            final_url = response.geturl()
            content_type = (response.headers.get("Content-Type") or "").lower()
            if content_type and "html" not in content_type:
                raise FetchError("non_html_response", content_type)
            raw = response.read(MAX_PAGE_BYTES + 1)
            charset = response.headers.get_content_charset() or "utf-8"
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403, 429, 503):
            raise FetchError(f"blocked_http_{exc.code}", str(exc)) from exc
        raise FetchError(f"http_error_{exc.code}", str(exc)) from exc
    except (TimeoutError, urllib.error.URLError) as exc:
        reason = "timeout" if isinstance(exc, TimeoutError) or (
            isinstance(exc, urllib.error.URLError)
            and isinstance(exc.reason, TimeoutError)
        ) else "network_error"
        raise FetchError(reason, str(exc)) from exc

    if not redirect_host_allowed(url, final_url):
        raise FetchError("redirect_cross_host", final_url)
    if urlparse(final_url).path in ("", "/"):
        raise FetchError("redirected_to_homepage", final_url)
    page_html = raw[:MAX_PAGE_BYTES].decode(charset, errors="ignore")
    lowered = page_html.lower()
    if len(page_html) < 20000 and any(m in lowered for m in BLOCK_MARKERS):
        raise FetchError("blocked_challenge_page", final_url)
    return status, final_url, page_html


# --------------------------------------------------------------------------
# History
# --------------------------------------------------------------------------

def append_history(product: dict, date_str: str, price, store: str) -> str:
    """Record a verified price point. Idempotent for same-day reruns.

    Returns "appended", "updated" (same date+store, price corrected to the
    latest verified value that day), or "duplicate" (row already exists).
    """
    history = product.setdefault("history", [])
    for row in history:
        if row.get("date") == date_str and row.get("store") == store:
            if normalise_price(float(row.get("price"))) == normalise_price(float(price)):
                return "duplicate"
            row["price"] = normalise_price(float(price))
            return "updated"
    history.append({"date": date_str, "price": normalise_price(float(price)),
                    "store": store})
    history.sort(key=lambda r: (str(r.get("date")), str(r.get("store"))))
    return "appended"


# --------------------------------------------------------------------------
# Refresh engine
# --------------------------------------------------------------------------

def refresh(data: dict, fetcher, *, today: str, now_iso: str,
            limit: int | None = None, only_store: str | None = None,
            delay: float = 1.5, sleep_fn=time.sleep) -> dict:
    """Run the refresh over ``data`` (mutated in place) and return a report.

    Callers pass a deep copy for dry-runs, so dry-run and apply share the
    exact same logic. ``fetcher(url) -> (status, final_url, html)`` and
    raises FetchError on failure.
    """
    products = data.get("products", [])
    total_offers = sum(len(p.get("offers", [])) for p in products)
    outcomes: list[dict] = []
    checked = 0
    data_changed = False

    for product in products:
        for offer in product.get("offers", []):
            if only_store and offer.get("store") != only_store:
                continue
            if limit is not None and checked >= limit:
                break
            if checked > 0 and delay > 0:
                sleep_fn(delay)
            checked += 1
            outcome = {
                "product_id": product.get("id"),
                "product_name": product.get("name"),
                "store": offer.get("store"),
                "url": offer.get("url"),
                "recorded_price": offer.get("listed_price"),
                "extracted_price": None,
                "method": None,
                "status": "failed",
                "reason": None,
                "old_verified_at": offer.get("verified_at"),
                "new_verified_at": None,
                "history_action": None,
            }
            outcomes.append(outcome)
            try:
                _status, final_url, page_html = fetcher(offer.get("url") or "")
            except FetchError as exc:
                outcome["reason"] = exc.reason
                continue
            except Exception as exc:  # never let one offer kill the run
                outcome["reason"] = f"fetch_exception:{type(exc).__name__}"
                continue

            if not redirect_host_allowed(offer.get("url") or "", final_url):
                outcome["reason"] = "redirect_cross_host"
                continue
            extracted = extract_price(page_html)
            outcome["method"] = extracted["method"]
            if extracted["price"] is None:
                outcome["reason"] = extracted["reason"]
                continue
            price = normalise_price(extracted["price"])
            outcome["extracted_price"] = price
            recorded = offer.get("listed_price")
            if not within_band(float(price), float(recorded or 0)):
                outcome["reason"] = (
                    f"out_of_band:recorded={recorded},extracted={price},"
                    f"band={BAND_LOW}x-{BAND_HIGH}x"
                )
                continue

            evidence = extract_stock_variant_evidence(page_html, product, offer)
            if not evidence["ok"]:
                # Price seen, but stock/variant not verified: do not touch
                # price, stock, verified_at or history.
                outcome["reason"] = evidence["reason"]
                continue
            # Confident match: this is the only path that mutates an offer.
            changed = float(price) != float(recorded)
            offer["listed_price"] = price
            offer["stock"] = evidence["stock"]
            offer["verified_at"] = now_iso
            outcome["new_verified_at"] = now_iso
            outcome["history_action"] = append_history(
                product, today, price, offer.get("store"))
            outcome["status"] = "verified_changed" if changed else "verified_unchanged"
            outcome["reason"] = "ok"
            data_changed = True
        if limit is not None and checked >= limit:
            break

    verified = sum(1 for o in outcomes if o["status"].startswith("verified"))
    changed_count = sum(1 for o in outcomes if o["status"] == "verified_changed")
    failed = [o for o in outcomes if o["status"] == "failed"]
    if data_changed:
        data["generated_at"] = now_iso
    return {
        "generated_at": now_iso,
        "today_ist": today,
        "summary": {
            "total_products": len(products),
            "total_offers": total_offers,
            "checked": checked,
            "skipped_by_filter": total_offers - checked,
            "verified": verified,
            "changed": changed_count,
            "unchanged": verified - changed_count,
            "failed": len(failed),
            "data_changed": data_changed,
        },
        "failures_by_reason": dict(Counter(
            str(o["reason"]).split(":")[0] for o in failed)),
        "failures_by_store": dict(Counter(o["store"] for o in failed)),
        "outcomes": outcomes,
    }


def write_json_atomic(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
                   encoding="utf-8")
    os.replace(tmp, path)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Refresh gadget prices from store structured data. "
                    "Dry-run by default; failures keep honest stale dates.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true",
                      help="check only; do not modify products.json (default)")
    mode.add_argument("--apply", action="store_true",
                      help="write verified updates to products.json")
    parser.add_argument("--limit", type=int, default=None,
                        help="check at most N offers")
    parser.add_argument("--only-store", default=None,
                        help="check only offers from this store (exact name)")
    parser.add_argument("--data", type=Path, default=DEFAULT_DATA)
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    parser.add_argument("--no-report", action="store_true",
                        help="do not write the JSON report")
    parser.add_argument("--delay", type=float, default=1.5,
                        help="seconds between requests (default 1.5)")
    parser.add_argument("--timeout", type=float, default=15.0,
                        help="per-request timeout seconds (default 15)")
    args = parser.parse_args(argv)

    try:
        data = json.loads(args.data.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        print(f"FATAL: cannot read {args.data}: {exc}", file=sys.stderr)
        return 2

    now = datetime.now(IST)
    working = copy.deepcopy(data)
    report = refresh(
        working,
        lambda url: fetch_url(url, timeout=args.timeout),
        today=now.date().isoformat(),
        now_iso=now.isoformat(timespec="seconds"),
        limit=args.limit,
        only_store=args.only_store,
        delay=args.delay,
    )
    report["mode"] = "apply" if args.apply else "dry-run"
    # summary.data_changed describes the working copy; in dry-run it means
    # "would change". data_written is the ground truth for the file.
    report["data_written"] = bool(args.apply and report["summary"]["data_changed"])

    if report["data_written"]:
        write_json_atomic(args.data, working)
    if not args.no_report:
        write_json_atomic(args.report, report)

    s = report["summary"]
    print(f"mode={report['mode']} today_ist={report['today_ist']} "
          f"checked={s['checked']}/{s['total_offers']} "
          f"verified={s['verified']} changed={s['changed']} "
          f"unchanged={s['unchanged']} failed={s['failed']} "
          f"skipped_by_filter={s['skipped_by_filter']}")
    if report["failures_by_reason"]:
        print("failures_by_reason:", json.dumps(report["failures_by_reason"],
                                                sort_keys=True))
        print("failures_by_store:", json.dumps(report["failures_by_store"],
                                               sort_keys=True))
    for outcome in report["outcomes"]:
        if outcome["status"] == "verified_changed":
            print(f"CHANGED {outcome['product_id']} @ {outcome['store']}: "
                  f"{outcome['recorded_price']} -> {outcome['extracted_price']}")
    if not args.apply:
        print("dry-run: products.json not modified"
              + ("" if args.no_report else f"; report written to {args.report}"))
    elif not s["data_changed"]:
        print("apply: nothing verified, products.json left untouched "
              "(stale dates stay honest)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
