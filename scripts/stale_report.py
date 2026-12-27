#!/usr/bin/env python3
"""Staleness / coverage report for the Gadget Price Tracker.

Prints how fresh every offer's verified date is, which offers are stale
(>3d / >7d) and need manual verification, single-store products, and
verdict counts from the stored data field. Read-only; always exits 0
unless the data file cannot be read.

Note on verdicts: the stored ``verdict`` field is counted as-is. The
website also computes a live BUY/WAIT/SKIP verdict in app.js from
comparison margin, seller trust, stock and freshness; that computation
is not duplicated here.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATA = ROOT / "data" / "products.json"
IST = timezone(timedelta(hours=5, minutes=30), name="IST")


def offer_date(offer: dict) -> date | None:
    raw = str(offer.get("verified_at") or "")[:10]
    try:
        return date.fromisoformat(raw)
    except ValueError:
        return None


def build_report(data: dict, today: date) -> dict:
    products = data.get("products", [])
    by_date: Counter = Counter()
    by_store: Counter = Counter()
    buckets: Counter = Counter()
    stale_3: list[dict] = []
    stale_7: list[dict] = []
    single_store: list[str] = []
    total_offers = 0
    multi_date_history = 0
    history_dates: set[str] = set()

    for product in products:
        offers = product.get("offers", [])
        total_offers += len(offers)
        if len(offers) == 1:
            single_store.append(product.get("id"))
        dates = {str(h.get("date")) for h in product.get("history", [])}
        history_dates.update(dates)
        if len(dates) >= 2:
            multi_date_history += 1
        for offer in offers:
            by_store[offer.get("store")] += 1
            verified = offer_date(offer)
            if verified is None:
                by_date["unparseable"] += 1
                buckets["unparseable"] += 1
                continue
            by_date[verified.isoformat()] += 1
            age = (today - verified).days
            if age <= 0:
                buckets["today"] += 1
            elif age == 1:
                buckets["1d"] += 1
            elif age <= 3:
                buckets["2-3d"] += 1
            elif age <= 7:
                buckets["4-7d"] += 1
            else:
                buckets[">7d"] += 1
            if age > 3:
                entry = {
                    "product_id": product.get("id"),
                    "product_name": product.get("name"),
                    "store": offer.get("store"),
                    "listed_price": offer.get("listed_price"),
                    "verified_at": offer.get("verified_at"),
                    "age_days": age,
                    "url": offer.get("url"),
                }
                stale_3.append(entry)
                if age > 7:
                    stale_7.append(entry)

    stale_3.sort(key=lambda e: (-e["age_days"], str(e["product_id"])))
    stale_7.sort(key=lambda e: (-e["age_days"], str(e["product_id"])))
    return {
        "today_ist": today.isoformat(),
        "generated_at": data.get("generated_at"),
        "total_products": len(products),
        "total_offers": total_offers,
        "status_counts": dict(Counter(p.get("status") for p in products)),
        "verdict_counts_stored_field": dict(
            Counter(p.get("verdict") for p in products)),
        "offers_by_store": dict(by_store.most_common()),
        "offers_by_verified_date": dict(sorted(by_date.items())),
        "freshness_buckets": {
            key: buckets.get(key, 0)
            for key in ("today", "1d", "2-3d", "4-7d", ">7d", "unparseable")
        },
        "stale_over_3d_count": len(stale_3),
        "stale_over_7d_count": len(stale_7),
        "stale_over_3d": stale_3,
        "stale_over_7d": stale_7,
        "single_store_count": len(single_store),
        "single_store_product_ids": single_store,
        "products_with_multi_date_history": multi_date_history,
        "history_date_range": (
            [min(history_dates), max(history_dates)] if history_dates else None
        ),
    }


def print_report(report: dict) -> None:
    print(f"Gadget Price Tracker staleness report — today (IST): "
          f"{report['today_ist']}")
    print(f"data generated_at: {report['generated_at']}")
    print(f"products: {report['total_products']}  offers: "
          f"{report['total_offers']}  status: {report['status_counts']}")
    print(f"verdict counts (stored field; site computes live verdict): "
          f"{report['verdict_counts_stored_field']}")
    print("\noffers by verified date:")
    for day, count in report["offers_by_verified_date"].items():
        print(f"  {day}: {count}")
    print(f"freshness buckets: {report['freshness_buckets']}")
    print(f"\noffers by store: {report['offers_by_store']}")
    print(f"\nsingle-store products: {report['single_store_count']}")
    for pid in report["single_store_product_ids"]:
        print(f"  {pid}")
    print(f"\nproducts with multi-date history: "
          f"{report['products_with_multi_date_history']}  "
          f"history range: {report['history_date_range']}")
    for label, key in (("stale >3d", "stale_over_3d"),
                       ("stale >7d", "stale_over_7d")):
        entries = report[key]
        print(f"\n{label}: {len(entries)} offer(s) need manual verification")
        for e in entries:
            print(f"  [{e['age_days']}d] {e['product_id']} @ {e['store']} "
                  f"₹{e['listed_price']} verified {e['verified_at']}")
            print(f"      {e['url']}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=DEFAULT_DATA)
    parser.add_argument("--today", default=None,
                        help="override today (YYYY-MM-DD, IST) for testing")
    parser.add_argument("--json", action="store_true",
                        help="print machine-readable JSON instead of text")
    args = parser.parse_args(argv)
    try:
        data = json.loads(args.data.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        print(f"FATAL: cannot read {args.data}: {exc}", file=sys.stderr)
        return 2
    today = (date.fromisoformat(args.today) if args.today
             else datetime.now(IST).date())
    report = build_report(data, today)
    if args.json:
        print(json.dumps(report, indent=2, ensure_ascii=False))
    else:
        print_report(report)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
