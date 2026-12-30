# Methodology

## Price record requirements

Every published offer must record:

- Product ID and exact variant
- Store (seller name optional on Amazon/Flipkart — shown on the store product page after redirect)
- Direct product URL
- Listed price
- Bank/card discount and its conditions
- Coupon discount and its conditions
- Exchange value and its conditions
- Delivery charge
- EMI extra cost, if any
- Stock status
- India warranty status
- GST invoice availability, when verified
- Verification date and time in IST
- Official product image source

## Effective price

```text
effective price =
  listed price
  - eligible bank discount
  - eligible coupon discount
  - actual exchange value
  + delivery charge
  + EMI extra cost
```

The price without exchange must also be shown because exchange value depends on the buyer's old device.

## Verdict rules

- **BUY:** current price is genuinely lower than other tracked stores / tracked history, in stock and fresh. Marketplace seller/warranty/GST are checked by the visitor on the store page before paying.
- **WAIT:** price is unverified, offer terms are unclear, a launch/sale is expected to change value, or the current price is not compelling.
- **SKIP:** poor value, misleading offer, obsolete product at an unjustified price, or a clearly better alternative exists.

No verdict may be decided by affiliate commission.

## Store allowlist

Big stores only: Amazon.in, Flipkart, Reliance Digital, Croma, Vijay Sales, Tata Neu and official brand stores. Small or unknown stores are excluded. On Amazon/Flipkart the seller name is not required in the tracker (owner decision 2026-12-30): the visitor sees the seller on the product page after redirect. Exact variant/colour/storage, stock, date and a direct/redirect link are still required; out-of-stock never wins best price. Amazon prices sourced via CheapestInIndia are labelled as such.
