"""Regression checks for the 2026-12-30 detailed Muse review fixes."""
import json
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
APP = (ROOT / "app.js").read_text(encoding="utf-8")
SRC = (ROOT / "index.src.html").read_text(encoding="utf-8")


class MuseReviewFixes(unittest.TestCase):
    def test_same_date_records_are_not_a_drop(self):
        self.assertIn("latest.date <= prev.date", APP)

    def test_price_filter_max_is_exclusive(self):
        self.assertIn("offer.listed_price >= maxPrice", APP)
        self.assertIn("₹60,000 &amp; above", SRC)

    def test_compare_headers_are_column_headers(self):
        self.assertIn('<th scope="col" class="compare-head">', APP)

    def test_no_artificial_skeleton_wait(self):
        self.assertNotIn("SKELETON_MIN_MS", APP)

    def test_submenu_aria_follows_focus(self):
        self.assertIn("item.addEventListener('focusin'", APP)
        self.assertIn("item.addEventListener('focusout'", APP)

    def test_calculator_combination_and_expiry(self):
        self.assertIn("combinable", APP)
        self.assertIn('name="expiry"', SRC)
        self.assertIn('name="combinable"', SRC)

    def test_every_offer_carries_exact_variant(self):
        data = json.loads((ROOT / "data/products.json").read_text(encoding="utf-8"))
        for product in data["products"]:
            for offer in product["offers"]:
                self.assertEqual(offer.get("variant"), product["variant"], product["id"])


if __name__ == "__main__":
    unittest.main()
