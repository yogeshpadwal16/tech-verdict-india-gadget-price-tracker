"""Regression checks for the 2027-01-01 unavailable-offer audit.

Nothing Phone 3a Pro at Tata Neu listed Rs 14,344 (live-verified plain
headline price, MRP Rs 33,999) but was not available at pincode 400001
with Add to cart disabled, while Flipkart had it in stock at Rs 29,999.
The price record is real and stays; presentation must never make an
unavailable / check-pincode offer the headline best price or a
price-drop card. bestOffer already ranked in-stock first, but
recentDrop read history only and ignored stock -- that was the bug.
"""
import json
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
APP = (ROOT / "app.js").read_text(encoding="utf-8")
DATA = json.loads((ROOT / "data/products.json").read_text(encoding="utf-8"))


def stock_state(offer):
    stock = str(offer.get("stock") or "")
    if re.search(r"out of stock|sold out|currently unavailable|notify me", stock, re.I):
        return "out"
    if re.search(r"check pincode|delivery not available|not available|unknown|not confirmed"
                 r"|confirm.*(?:pincode|delivery|stock)", stock, re.I):
        return "check"
    if re.search(r"\bin\s*stock\b|\binstock\b|available to order|standard delivery available",
                 stock, re.I):
        return "in"
    return "check"


def best_offer(product):
    if not product["offers"]:
        return None
    rank = {"in": 0, "check": 1, "out": 2}
    return sorted(product["offers"],
                  key=lambda o: (rank[stock_state(o)], o["listed_price"]))[0]


def recent_drop(product):
    points = sorted(product["history"], key=lambda p: p["date"])
    if len(points) < 2:
        return None
    prev, latest = points[-2], points[-1]
    if latest["date"] <= prev["date"] or latest["price"] >= prev["price"]:
        return None
    match = [o for o in product["offers"]
             if o["store"] == latest["store"] and o["listed_price"] == latest["price"]]
    if not match or stock_state(match[0]) != "in":
        return None
    return prev, latest


class UnavailableOfferPresentation(unittest.TestCase):
    def test_recent_drop_requires_in_stock_in_app_js(self):
        self.assertIn("stockState(latestOffer) !== 'in'", APP)

    def test_card_never_calls_unavailable_offer_best(self):
        self.assertIn("offerInStock ? 'Best at' : 'Listed at'", APP)
        self.assertIn("const off = offerInStock ? discountPct(offer) : 0;", APP)

    def test_detail_best_pill_requires_in_stock(self):
        self.assertIn("index === 0 && stockState(item) === 'in'", APP)
        self.assertIn("not a buyable best price", APP)

    def test_nothing_phone_3a_pro_headline_is_in_stock_flipkart(self):
        product = next(p for p in DATA["products"] if p["id"] == "nothing-phone-3a-pro-5g")
        best = best_offer(product)
        self.assertEqual((best["store"], best["listed_price"]), ("Flipkart", 29999))
        tata = next(o for o in product["offers"] if o["store"] == "Tata Neu")
        self.assertEqual(tata["listed_price"], 14344)  # real record, kept
        self.assertNotEqual(stock_state(tata), "in")
        self.assertIsNone(recent_drop(product))  # but never a drop card

    def test_no_drop_card_is_unavailable_anywhere(self):
        for product in DATA["products"]:
            drop = recent_drop(product)
            if drop:
                _, latest = drop
                match = [o for o in product["offers"]
                         if o["store"] == latest["store"]
                         and o["listed_price"] == latest["price"]]
                self.assertTrue(match and stock_state(match[0]) == "in",
                                f"{product['id']} drop latest is not in stock")

    def test_headline_best_is_in_stock_whenever_one_exists(self):
        for product in DATA["products"]:
            if any(stock_state(o) == "in" for o in product["offers"]):
                self.assertEqual(stock_state(best_offer(product)), "in", product["id"])


if __name__ == "__main__":
    unittest.main()
