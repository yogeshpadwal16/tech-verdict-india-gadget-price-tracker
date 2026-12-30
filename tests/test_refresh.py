#!/usr/bin/env python3
"""Unit tests for scripts/refresh_prices.py and scripts/stale_report.py.

No network: fetchers are fakes returning fixture HTML.
Run: python3 -m unittest tests.test_refresh -v
 or: python3 tests/test_refresh.py
"""

import copy
import importlib.util
import json
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


refresh = load_module("refresh_prices", ROOT / "scripts" / "refresh_prices.py")
stale = load_module("stale_report", ROOT / "scripts" / "stale_report.py")

TODAY = "2026-12-28"
NOW_ISO = "2026-12-28T11:15:00+05:30"


def jsonld_page(price, currency="INR", extra_head=""):
    return f"""<html><head>{extra_head}
<script type="application/ld+json">
{{"@context":"https://schema.org","@type":"Product","name":"Widget A 8GB 128GB",
 "offers":{{"@type":"Offer","price":{price},"priceCurrency":"{currency}",
 "availability":"https://schema.org/InStock"}}}}
</script></head><body>Widget A</body></html>"""


def meta_page(amount, currency="INR"):
    currency_tag = (
        f'<meta property="og:price:currency" content="{currency}">'
        if currency else ""
    )
    return f"""<html><head>
<meta property="og:title" content="Widget">
<meta property="og:price:amount" content="{amount}">
{currency_tag}
</head><body>Widget</body></html>"""


def sample_data():
    return {
        "generated_at": "2026-12-27T11:00:00+05:30",
        "status_note": "fixture",
        "products": [
            {
                "id": "widget-a", "name": "Widget A", "brand": "Acme",
                "category": "Phones", "variant": "8GB/128GB",
                "status": "Verified", "verdict": "WAIT",
                "offers": [
                    {"store": "Reliance Digital", "seller": "Reliance Retail Ltd.",
                     "url": "https://www.reliancedigital.in/product/widget-a",
                     "listed_price": 10000, "mrp": 12000, "stock": "In stock",
                     "warranty": "Brand warranty",
                     "verified_at": "2026-12-27T10:00:00+05:30",
                     "offer_notes": ""},
                    {"store": "Croma", "seller": "Croma",
                     "url": "https://www.croma.com/widget-a",
                     "listed_price": 10500, "mrp": 12000, "stock": "In stock",
                     "warranty": "Brand warranty",
                     "verified_at": "2026-12-27T10:00:00+05:30",
                     "offer_notes": ""},
                ],
                "history": [{"date": "2026-12-27", "price": 10000,
                             "store": "Reliance Digital"}],
                "notes": [],
            }
        ],
    }


def fetcher_returning(page_html):
    def fetch(url):
        return 200, url, page_html
    return fetch


class TestExtractPrice(unittest.TestCase):
    def test_jsonld_inr_price(self):
        result = refresh.extract_price(jsonld_page(9499))
        self.assertEqual(result["price"], 9499)
        self.assertEqual(result["method"], "json-ld")

    def test_jsonld_graph_and_string_price(self):
        page = """<html><head><script type="application/ld+json">
        {"@graph":[{"@type":"WebPage"},
                    {"@type":"Product","offers":[{"@type":"Offer",
                     "price":"13,900.00","priceCurrency":"INR"}]}]}
        </script></head></html>"""
        self.assertEqual(refresh.extract_price(page)["price"], 13900)

    def test_meta_price_inr(self):
        result = refresh.extract_price(meta_page("9999.00"))
        self.assertEqual(result["price"], 9999)
        self.assertEqual(result["method"], "meta")

    def test_meta_without_currency_rejected(self):
        result = refresh.extract_price(meta_page("9999", currency=None))
        self.assertIsNone(result["price"])
        self.assertEqual(result["reason"], "no_confident_price")

    def test_non_inr_rejected(self):
        result = refresh.extract_price(jsonld_page(120, currency="USD"))
        self.assertIsNone(result["price"])
        self.assertEqual(result["reason"], "currency_not_inr")

    def test_ambiguous_two_jsonld_prices_rejected(self):
        page = jsonld_page(9499) + jsonld_page(8999)
        result = refresh.extract_price(page)
        self.assertIsNone(result["price"])
        self.assertTrue(result["reason"].startswith("ambiguous_price"))

    def test_jsonld_meta_disagreement_rejected(self):
        page = jsonld_page(
            9499,
            extra_head='<meta property="og:price:amount" content="8999">'
                       '<meta property="og:price:currency" content="INR">')
        result = refresh.extract_price(page)
        self.assertIsNone(result["price"])
        self.assertTrue(result["reason"].startswith("ambiguous_price"))

    def test_jsonld_meta_agreement_accepted(self):
        page = jsonld_page(
            9499,
            extra_head='<meta property="og:price:amount" content="9499.00">'
                       '<meta property="og:price:currency" content="INR">')
        result = refresh.extract_price(page)
        self.assertEqual(result["price"], 9499)
        self.assertEqual(result["method"], "json-ld+meta")

    def test_aggregate_offer_lowprice_ignored(self):
        page = """<html><head><script type="application/ld+json">
        {"@type":"Product","offers":{"@type":"AggregateOffer",
         "lowPrice":7999,"highPrice":12999,"priceCurrency":"INR"}}
        </script></head></html>"""
        result = refresh.extract_price(page)
        self.assertIsNone(result["price"])

    def test_plain_page_no_price_rejected(self):
        page = "<html><body>Only ₹9,499 today! EMI from ₹499/month</body></html>"
        self.assertIsNone(refresh.extract_price(page)["price"])

    def test_parse_price_value(self):
        self.assertEqual(refresh.parse_price_value("₹13,900"), 13900)
        self.assertEqual(refresh.parse_price_value(13900), 13900)
        self.assertIsNone(refresh.parse_price_value("9,999 - 12,999"))
        self.assertIsNone(refresh.parse_price_value(0))
        self.assertIsNone(refresh.parse_price_value("free"))
        self.assertIsNone(refresh.parse_price_value(None))


class TestBand(unittest.TestCase):
    def test_within_band(self):
        self.assertTrue(refresh.within_band(5000, 10000))
        self.assertTrue(refresh.within_band(15000, 10000))
        self.assertTrue(refresh.within_band(10000, 10000))

    def test_out_of_band(self):
        self.assertFalse(refresh.within_band(4999, 10000))
        self.assertFalse(refresh.within_band(15001, 10000))
        self.assertFalse(refresh.within_band(100, 10000))   # EMI/accessory
        self.assertFalse(refresh.within_band(10000, 0))


class TestHistory(unittest.TestCase):
    def test_append_new_date_same_price(self):
        product = sample_data()["products"][0]
        action = refresh.append_history(product, TODAY, 10000, "Reliance Digital")
        self.assertEqual(action, "appended")
        self.assertEqual(len(product["history"]), 2)

    def test_idempotent_same_day_rerun(self):
        product = sample_data()["products"][0]
        refresh.append_history(product, TODAY, 9499, "Reliance Digital")
        action = refresh.append_history(product, TODAY, 9499, "Reliance Digital")
        self.assertEqual(action, "duplicate")
        rows = [h for h in product["history"] if h["date"] == TODAY]
        self.assertEqual(len(rows), 1)

    def test_same_day_price_correction_updates_row(self):
        product = sample_data()["products"][0]
        refresh.append_history(product, TODAY, 9499, "Reliance Digital")
        action = refresh.append_history(product, TODAY, 9299, "Reliance Digital")
        self.assertEqual(action, "updated")
        rows = [h for h in product["history"] if h["date"] == TODAY]
        self.assertEqual(rows, [{"date": TODAY, "price": 9299,
                                 "store": "Reliance Digital"}])

    def test_same_date_different_store_both_kept(self):
        product = sample_data()["products"][0]
        refresh.append_history(product, TODAY, 9499, "Reliance Digital")
        refresh.append_history(product, TODAY, 9699, "Croma")
        rows = [h for h in product["history"] if h["date"] == TODAY]
        self.assertEqual(len(rows), 2)


class TestRefreshEngine(unittest.TestCase):
    def run_refresh(self, data, fetcher, **kwargs):
        kwargs.setdefault("delay", 0)
        return refresh.refresh(data, fetcher, today=TODAY, now_iso=NOW_ISO,
                               **kwargs)

    def test_verified_change_updates_offer_and_history(self):
        data = sample_data()
        report = self.run_refresh(data, fetcher_returning(jsonld_page(9499)),
                                  limit=1)
        offer = data["products"][0]["offers"][0]
        self.assertEqual(offer["listed_price"], 9499)
        self.assertEqual(offer["verified_at"], NOW_ISO)
        self.assertIn({"date": TODAY, "price": 9499,
                       "store": "Reliance Digital"},
                      data["products"][0]["history"])
        self.assertEqual(report["summary"]["verified"], 1)
        self.assertEqual(report["summary"]["changed"], 1)
        self.assertEqual(data["generated_at"], NOW_ISO)

    def test_verified_unchanged_still_refreshes_date_and_history(self):
        data = sample_data()
        report = self.run_refresh(data, fetcher_returning(jsonld_page(10000)),
                                  limit=1)
        offer = data["products"][0]["offers"][0]
        self.assertEqual(offer["listed_price"], 10000)
        self.assertEqual(offer["verified_at"], NOW_ISO)
        self.assertEqual(report["summary"]["unchanged"], 1)
        self.assertIn({"date": TODAY, "price": 10000,
                       "store": "Reliance Digital"},
                      data["products"][0]["history"])

    def test_out_of_band_rejected_offer_untouched(self):
        data = sample_data()
        before = copy.deepcopy(data)
        report = self.run_refresh(data, fetcher_returning(jsonld_page(999)),
                                  limit=1)
        self.assertEqual(data, before)
        outcome = report["outcomes"][0]
        self.assertEqual(outcome["status"], "failed")
        self.assertTrue(outcome["reason"].startswith("out_of_band"))
        self.assertEqual(outcome["extracted_price"], 999)

    def test_blocked_fetch_leaves_offer_untouched(self):
        data = sample_data()
        before = copy.deepcopy(data)

        def blocked(url):
            raise refresh.FetchError("blocked_http_403", "403 Forbidden")

        report = self.run_refresh(data, blocked)
        self.assertEqual(data, before)
        self.assertEqual(report["summary"]["failed"], 2)
        self.assertEqual(report["failures_by_reason"],
                         {"blocked_http_403": 2})
        # Honest stale dates: verified_at never moved.
        for offer in data["products"][0]["offers"]:
            self.assertEqual(offer["verified_at"], "2026-12-27T10:00:00+05:30")

    def test_ambiguous_page_leaves_offer_untouched(self):
        data = sample_data()
        before = copy.deepcopy(data)
        page = jsonld_page(9499) + jsonld_page(8999)
        report = self.run_refresh(data, fetcher_returning(page), limit=1)
        self.assertEqual(data, before)
        self.assertTrue(report["outcomes"][0]["reason"]
                        .startswith("ambiguous_price"))

    def test_same_day_rerun_no_duplicate_history(self):
        data = sample_data()
        fetch = fetcher_returning(jsonld_page(9499))
        self.run_refresh(data, fetch, limit=1)
        self.run_refresh(data, fetch, limit=1)
        rows = [h for h in data["products"][0]["history"]
                if h["date"] == TODAY and h["store"] == "Reliance Digital"]
        self.assertEqual(len(rows), 1)

    def test_limit_and_only_store(self):
        data = sample_data()
        report = self.run_refresh(data, fetcher_returning(jsonld_page(10200)),
                                  only_store="Croma")
        self.assertEqual(report["summary"]["checked"], 1)
        self.assertEqual(report["outcomes"][0]["store"], "Croma")
        self.assertEqual(report["summary"]["skipped_by_filter"], 1)

        data = sample_data()
        report = self.run_refresh(data, fetcher_returning(jsonld_page(10200)),
                                  limit=1)
        self.assertEqual(report["summary"]["checked"], 1)
        self.assertEqual(report["summary"]["total_offers"], 2)


class TestMainDryRunApply(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.data_path = Path(self.tmp.name) / "products.json"
        self.report_path = Path(self.tmp.name) / "report.json"
        self.data_path.write_text(
            json.dumps(sample_data(), indent=2) + "\n", encoding="utf-8")
        self.original_fetch = refresh.fetch_url
        refresh.fetch_url = lambda url, timeout=15.0: (
            200, url, jsonld_page(9499))
        self.addCleanup(setattr, refresh, "fetch_url", self.original_fetch)

    def run_main(self, *extra):
        return refresh.main([
            "--data", str(self.data_path),
            "--report", str(self.report_path),
            "--delay", "0", "--limit", "1", *extra,
        ])

    def test_dry_run_writes_nothing_to_data(self):
        before = self.data_path.read_bytes()
        self.assertEqual(self.run_main(), 0)  # dry-run is the default
        self.assertEqual(self.data_path.read_bytes(), before)
        report = json.loads(self.report_path.read_text(encoding="utf-8"))
        self.assertEqual(report["mode"], "dry-run")
        self.assertEqual(report["summary"]["verified"], 1)
        self.assertEqual(report["summary"]["changed"], 1)

    def test_apply_writes_verified_update(self):
        self.assertEqual(self.run_main("--apply"), 0)
        data = json.loads(self.data_path.read_text(encoding="utf-8"))
        offer = data["products"][0]["offers"][0]
        self.assertEqual(offer["listed_price"], 9499)
        # Second offer was beyond --limit: untouched, honest stale date.
        self.assertEqual(data["products"][0]["offers"][1]["verified_at"],
                         "2026-12-27T10:00:00+05:30")


class TestStaleReport(unittest.TestCase):
    def test_counts_and_stale_lists(self):
        data = sample_data()
        report = stale.build_report(data, date(2026, 12, 27))
        self.assertEqual(report["total_offers"], 2)
        self.assertEqual(report["offers_by_verified_date"],
                         {"2026-12-27": 2})
        self.assertEqual(report["stale_over_3d_count"], 0)
        self.assertEqual(report["single_store_count"], 0)
        self.assertEqual(report["verdict_counts_stored_field"], {"WAIT": 1})

        report = stale.build_report(data, date(2027, 1, 10))
        self.assertEqual(report["stale_over_3d_count"], 2)
        self.assertEqual(report["stale_over_7d_count"], 2)
        self.assertEqual(report["freshness_buckets"][">7d"], 2)




class TestStockVariantAndRedirect(unittest.TestCase):
    def run_refresh(self, data, fetcher, **kwargs):
        kwargs.setdefault("delay", 0)
        return refresh.refresh(data, fetcher, today=TODAY, now_iso=NOW_ISO, **kwargs)

    def test_meta_price_only_does_not_refresh_verified_at(self):
        data = sample_data(); before = copy.deepcopy(data)
        report = self.run_refresh(data, fetcher_returning(meta_page("9499")), limit=1)
        self.assertEqual(data, before)
        self.assertTrue(report["outcomes"][0]["reason"].startswith("price_only_no_stock_variant"))

    def test_missing_availability_does_not_refresh(self):
        page = jsonld_page(9499).replace('"availability":"https://schema.org/InStock"', '"availability":"https://schema.org/Unknown"')
        data = sample_data(); before = copy.deepcopy(data)
        report = self.run_refresh(data, fetcher_returning(page), limit=1)
        self.assertEqual(data, before)
        self.assertIn("availability", report["outcomes"][0]["reason"])

    def test_wrong_variant_capacity_rejected(self):
        page = jsonld_page(9499).replace("Widget A 8GB 128GB", "Widget A 8GB 256GB")
        data = sample_data()
        # URL slug has no capacity, structured name says 256GB not 128GB:
        # 128 token absent from identity -> rejected via capacity check only
        # if amount missing; amount 128 is absent, so must reject.
        before = copy.deepcopy(data)
        report = self.run_refresh(data, fetcher_returning(page), limit=1)
        self.assertEqual(data, before)
        self.assertTrue(report["outcomes"][0]["reason"].startswith("price_only_no_stock_variant"))

    def test_out_of_stock_availability_updates_stock(self):
        page = jsonld_page(9499).replace("InStock", "OutOfStock")
        data = sample_data()
        self.run_refresh(data, fetcher_returning(page), limit=1)
        self.assertEqual(data["products"][0]["offers"][0]["stock"], "Out of stock")
        self.assertEqual(data["products"][0]["offers"][0]["verified_at"], NOW_ISO)

    def test_cross_host_redirect_rejected(self):
        data = sample_data(); before = copy.deepcopy(data)
        def fetch(url):
            return 200, "https://evil.example/widget-a", jsonld_page(9499)
        report = self.run_refresh(data, fetch, limit=1)
        self.assertEqual(data, before)
        self.assertEqual(report["outcomes"][0]["reason"], "redirect_cross_host")
        self.assertTrue(refresh.redirect_host_allowed(
            "https://www.croma.com/p/1", "https://croma.com/p/1"))
        self.assertFalse(refresh.redirect_host_allowed(
            "https://www.croma.com/p/1", "https://croma.com.evil.example/p/1"))

if __name__ == "__main__":
    unittest.main(verbosity=2)
