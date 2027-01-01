import json
import re
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "products.json"

required = {"id", "name", "brand", "category", "variant", "status", "verdict", "offers", "history", "notes"}
allowed_verdicts = {"BUY", "WAIT", "SKIP"}
allowed_stores = {
    "Amazon.in", "Flipkart", "Reliance Digital", "Croma", "Vijay Sales",
    "Tata Neu", "boAt Official Store", "Stuffcool Official Store",
    "Apple Official Store", "Bose Official Store", "Noise Official Store",
    "Amazfit Official Store", "Realme Official Store",
    "Motorola Official Store", "OnePlus Official Store", "Xiaomi Official Store",
    "Ambrane Official Store", "Portronics Official Store",
    "Fastrack Official Store", "Titan Official Store", "URBN Official Store", "JBL Official Store",
    "UGREEN India Official Store",
}
allowed_hosts = {
    "amazon.in", "flipkart.com", "reliancedigital.in", "croma.com",
    "vijaysales.com", "tataneu.com", "boat-lifestyle.com", "stuffcool.com",
    "mi.com", "samsung.com", "apple.com", "oneplus.in", "nothing.tech",
    "realme.com", "store.google.com", "apple.com", "bose.in", "boseindia.com", "gonoise.com",
    "amazfit.com", "in.amazfit.com", "buy.realme.com", "motorola.in",
    "ambraneindia.com", "portronics.com", "fastrack.in", "titan.co.in", "in.jbl.com",
    "urbnworld.com", "cheapestinindia.com", "mcp.cheapestinindia.com", "ugreenindia.com",
}

def stock_state(offer):
    """Mirror app.js stockState: 'in' only on explicit in-stock evidence."""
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


# Non-fatal plausibility warnings (printed at the end). A very low price
# on a not-in-stock offer is NOT automatically bad data: inflated-MRP
# accessories (boAt/Noise/Fire-Boltt) routinely sit under 40% of MRP, and
# the 2027-01-01 Nothing Phone 3a Pro Tata Neu Rs 14,344 headline price
# (MRP Rs 33,999, Flipkart in-stock Rs 29,999) was live-verified as the
# plain listed price -- but not available at the checked pincode, Add to
# cart disabled. So the record stays, labelled unavailable; the bug class
# is presentation. app.js must never make such an offer the headline best
# price or a price-drop card (recentDrop/bestOffer stock guards, covered
# by tests/test_unavailable_offers.py). These warnings exist so a refresh
# operator re-checks the stock label whenever the pattern appears.
plausibility_warnings = []

payload = json.loads(DATA.read_text(encoding="utf-8"))
products = payload["products"]
ids = [product["id"] for product in products]
assert len(ids) == len(set(ids)), "Duplicate product IDs found"
assert len(products) >= 20, "Prototype should contain at least 20 seed products"

verified = 0
offer_urls = []
for product in products:
    missing = required - product.keys()
    assert not missing, f"{product.get('id')} missing fields: {sorted(missing)}"
    assert product["verdict"] in allowed_verdicts, f"Invalid verdict for {product['id']}"
    assert isinstance(product["offers"], list), f"Offers must be a list for {product['id']}"
    assert isinstance(product["history"], list), f"History must be a list for {product['id']}"
    if product["offers"]:
        verified += 1
        assert product["status"] == "Verified", f"{product['id']} has offers but is not Verified"
    for offer in product["offers"]:
        # Every offer must carry the full schema. "mrp" is required as a
        # key: an honestly unknown MRP is explicit null (documented in
        # offer_notes), never a missing key and never the listed price
        # substituted in its place.
        for field in ("store", "url", "listed_price", "mrp", "stock",
                      "verified_at", "warranty", "variant", "offer_notes"):
            assert field in offer, f"Offer for {product['id']} missing {field}"
        for field in ("store", "url", "stock", "verified_at", "warranty",
                      "variant", "offer_notes"):
            assert isinstance(offer[field], str) and offer[field].strip(), \
                f"Offer for {product['id']} has empty/non-string {field}"
        # Seller name is optional only on marketplaces (owner decision
        # 2026-12-30): the visitor sees the seller on the store product
        # page after redirect. Every other store must name its seller.
        if offer["store"] not in ("Amazon.in", "Flipkart"):
            assert offer.get("seller"), f"Offer for {product['id']} missing seller"
        if offer.get("source") == "CheapestInIndia":
            assert "via CheapestInIndia" in offer.get("offer_notes", ""), \
                f"CheapestInIndia-sourced offer for {product['id']} must be labelled as such"
        assert offer["store"] in allowed_stores, f"Store not allowlisted for {product['id']}: {offer['store']}"
        host = urlparse(offer["url"]).netloc.lower().removeprefix("www.")
        assert host in allowed_hosts, f"URL host not allowlisted for {product['id']}: {host}"
        assert offer["url"].startswith("https://"), f"Offer URL must be https for {product['id']}"
        assert offer.get("variant") == product["variant"], \
            f"Offer variant does not match exact product variant for {product['id']}: {offer.get('variant')!r} != {product['variant']!r}"
        assert isinstance(offer["listed_price"], (int, float)) and not isinstance(offer["listed_price"], bool) and offer["listed_price"] > 0
        # MRP may be honestly unknown (explicit null) when the store page
        # does not show it, provided the notes say so; a numeric MRP must
        # be a real shown MRP, never the listed price substituted when
        # the notes say the MRP was not shown/stated/unknown.
        mrp_unknown_note = re.search(
            r"\bMRP\b[^.;]{0,60}\b(not shown|not stated|unknown)\b"
            r"|\brecorded as (?:unknown|null)\b"
            r"|\bno discount claimed\b",
            offer["offer_notes"], re.I)
        if offer["mrp"] is None:
            assert mrp_unknown_note, \
                f"mrp null for {product['id']} without an unknown-MRP note"
        else:
            assert isinstance(offer["mrp"], (int, float)) and not isinstance(offer["mrp"], bool) and offer["mrp"] > 0, \
                f"Invalid MRP for {product['id']}: {offer['mrp']!r}"
            assert offer["mrp"] >= offer["listed_price"], f"MRP below listed price for {product['id']}"
            assert not mrp_unknown_note, \
                f"Substituted MRP for {product['id']}: notes say MRP unknown/not shown but mrp={offer['mrp']}"
        verified_at = datetime.fromisoformat(offer["verified_at"])
        # One day of timezone slack; a genuinely future verification is fake freshness.
        assert verified_at.date() <= date.today() + timedelta(days=1), \
            f"Future verified_at for {product['id']}: {offer['verified_at']}"
        offer_urls.append(offer["url"])
    history_keys = []
    history_dates = []
    for point in product["history"]:
        assert point.get("date") and point.get("price") and point.get("store"), \
            f"History point incomplete for {product['id']}"
        point_date = date.fromisoformat(str(point["date"])[:10])
        assert point_date <= date.today() + timedelta(days=1), \
            f"Future history date for {product['id']}: {point['date']}"
        assert isinstance(point["price"], (int, float)) and not isinstance(point["price"], bool) and point["price"] > 0, \
            f"Invalid history price for {product['id']}: {point['price']}"
        assert point["store"] in allowed_stores, \
            f"History store not allowlisted for {product['id']}: {point['store']}"
        history_keys.append((point["date"], point["store"], point["price"]))
        history_dates.append(point["date"])
    assert len(history_keys) == len(set(history_keys)), f"Duplicate history record for {product['id']}"
    assert history_dates == sorted(history_dates), f"History not chronological for {product['id']}"
    # Unavailable-price warnings (2027-01-01 audit): flag every pattern
    # where a not-in-stock offer could be mistaken for a buyable deal.
    # The data may be perfectly real (see plausibility_warnings note);
    # what must hold is that app.js suppresses it from headline/drop
    # surfaces -- asserted in tests/test_unavailable_offers.py.
    in_stock_prices = [o["listed_price"] for o in product["offers"] if stock_state(o) == "in"]
    for offer in product["offers"]:
        if stock_state(offer) == "in":
            continue
        if isinstance(offer.get("mrp"), (int, float)) and offer["listed_price"] < 0.4 * offer["mrp"]:
            plausibility_warnings.append(
                f"{product['id']} @{offer['store']}: Rs {offer['listed_price']} is "
                f"{offer['listed_price'] / offer['mrp'] * 100:.0f}% of MRP Rs {offer['mrp']} "
                f"and stock is not confirmed ({offer['stock']!r}) -- re-check stock label")
        if in_stock_prices and offer["listed_price"] < 0.6 * min(in_stock_prices):
            plausibility_warnings.append(
                f"{product['id']} @{offer['store']}: unavailable Rs {offer['listed_price']} "
                f"({offer['stock']!r}) is over 40% below cheapest in-stock "
                f"Rs {min(in_stock_prices)} -- must stay out of headline/drop surfaces")
    if len(product["history"]) >= 2:
        prev_point, latest_point = product["history"][-2], product["history"][-1]
        if (latest_point["date"] > prev_point["date"]
                and latest_point["price"] < prev_point["price"]):
            matching = [o for o in product["offers"]
                        if o["store"] == latest_point["store"]
                        and o["listed_price"] == latest_point["price"]]
            if not matching or stock_state(matching[0]) != "in":
                drop_pct = (prev_point["price"] - latest_point["price"]) / prev_point["price"] * 100
                plausibility_warnings.append(
                    f"{product['id']}: latest record Rs {latest_point['price']} "
                    f"({latest_point['store']} {latest_point['date']}) is {drop_pct:.1f}% below "
                    f"previous Rs {prev_point['price']} but is not confirmed in stock -- "
                    f"must not appear as a price drop")
    if product["history"] and product["offers"]:
        latest_date = max(history_dates)
        latest_points = [point for point in product["history"] if point["date"] == latest_date]
        assert any(
            offer["store"] == point["store"] and offer["listed_price"] == point["price"]
            for point in latest_points for offer in product["offers"]
        ), f"Latest history record matches no current offer for {product['id']}"

assert len(offer_urls) == len(set(offer_urls)), "Duplicate offer URLs found"
# Binary images are not in the public repo (text-only publish): locally the
# image file must exist; in CI the image must be inlined in index.html.
embedded = set()
published = ROOT / "index.html"
if published.exists():
    m = re.search(r"window\.__IMAGES__=(\{.*?\});</script>", published.read_text(encoding="utf-8"), re.S)
    if m:
        try: embedded = set(json.loads(m.group(1)))
        except Exception: embedded = set()
imaged = 0
for product in products:
    if product["offers"]:
        assert product.get("image"), f"Verified product missing image: {product['id']}"
        assert (ROOT / product["image"]).exists() or product["id"] in embedded, \
            f"Image missing (no file, not inlined) for {product['id']}"
        assert product.get("image_source", {}).get("source_page_url"), f"Image source missing for {product['id']}"
        imaged += 1
# Generated-output drift gate: the published standalone must carry the
# current data and source, not a stale build. (Daily refresh rebuilds it
# after data changes; validate runs before rebuild there, so only enforce
# when the embedded payload is present and parseable.)
if published.exists():
    text = published.read_text(encoding="utf-8")
    m = re.search(r"window\.__PRODUCTS__=(\{.*?\});window\.__IMAGES__=", text, re.S)
    if m:
        embedded_data = json.loads(m.group(1))
        assert embedded_data == payload, "Standalone index.html data drift: rebuild with scripts/build_standalone.py"
    for source_name in ("app.js", "styles.css"):
        source = (ROOT / source_name).read_text(encoding="utf-8")
        probe = source.strip().splitlines()[-1].strip()
        assert probe and probe in text, f"Standalone index.html drift: {source_name} tail not embedded; rebuild"
for warning in plausibility_warnings:
    print(f"WARNING (plausibility, not fatal): {warning}")
print(f"OK: {len(products)} products, {verified} verified, {imaged} with exact-variant images, unique IDs/URLs, allowlisted stores, valid verdicts and offer schema")
