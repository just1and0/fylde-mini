# Fylde Clinic developer take-home

A small in-memory TypeScript API for the supplied assessment. The original code is preserved in the first Git commit. Subsequent commits separate the pricing, API, scheduling and dependency changes.

## Run locally

Requires Node.js 22.13+ (or 24+) and pnpm.

```sh
pnpm install
pnpm test          # 64 tests across 3 files
pnpm check-types   # TypeScript
pnpm dev           # optional: http://localhost:3002
```

### Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3002` | Port the API server listens on |
| `WEBHOOK_SECRET` | `test-secret` | Shared secret for payment webhook authentication |

This is a mock API with synthetic data and fake auth — not for production or real patients.

## What changed

| Area | Fix |
| --- | --- |
| Order privacy | Filter the order by both ID and authenticated customer ID; return the same 404 for missing and inaccessible orders; use private, no-store cache headers. |
| Input validation | Require positive, safe integer quantities/IDs and nonblank, unpadded payment identifiers. |
| VAT and delivery | Use integer pence internally; extract 20% VAT from inclusive prices (gross / 6), round invoice VAT once, add delivery once, and serialise all monetary amounts with two decimal places; reject malformed internal money strings instead of silently mispricing. |
| Price-lock window | Compare elapsed milliseconds against 25 × 24 hours, excluding the exact expiry and future dispatches; choose the latest qualifying dispatch rather than the first array match. |
| Price-lock eligibility | Count the total single-pen units across the basket, allow non-pen add-ons, and allow only the next single-pen order after a qualifying dispatch to use the lock. |
| Referrals | Pay the £5 credit only when the referred customer's first order transitions to paid. |
| Payment webhook | Make retries idempotent, preserve dispatched orders, reject conflicting payment IDs and prevent paid events from reviving cancelled orders. A failed attempt leaves a pending order payable on retry. |
| Dispatch date | Use the built-in London timezone formatter and walk calendar dates, skipping weekends and supplied closures. No new direct npm dependencies were introduced. |

## Business-rule assumptions

- "Single pen" means exactly one unit of a product marked `singlePen` across the entire basket. Accessories/supplements may accompany it. A multi-pen basket does not start or consume a lock.
- "Next single pen" means a qualifying order consumes the lock when placed (even while pending); a cancelled order does not. A new qualifying dispatch starts another lock. When order and dispatch timestamps tie, sequential order IDs distinguish orders created before the dispatching order. In a production workflow I would confirm the handling of abandoned pending orders and expiry with the product team.
- "First order" means the customer's first order by sequential order ID, not whichever payment webhook happens to arrive first. If that order is never paid, no referral is earned. I would confirm whether the business instead means first successful payment.
- VAT is the VAT contained in merchandise subtotal, rounded once to the nearest penny. Delivery is the fixed inclusive £4.99 without a separate VAT breakdown, as specified by the exercise's totals contract. The actual delivery tax treatment should be confirmed before production.
- The mock has no failed order status, so failed payment attempts leave pending orders unchanged. Late or conflicting successful payments need reconciliation.

## Tests

The starter suite had 5 passing and 9 failing tests. The completed suite has 64 passing tests across all three test files. New cases cover exact millisecond boundaries, out-of-order dispatch history, mixed and multi-pen baskets, rounding, invalid quantities, cross-customer access, first-order payment ordering, sequential and concurrent webhook retries, late failures and payment conflicts, and clock changes, midnight, noon, weekends, leap days and closures.

I also ran the dispatch tests with `TZ=UTC`, `TZ=America/Los_Angeles` and `TZ=Asia/Tokyo` to make sure the server timezone doesn't affect results.

## Dependencies

The original dependency ranges had published advisories, so I upgraded Hono, Zod and Vitest in a separate commit. `pnpm audit` reports zero known vulnerabilities on main.

## Production notes

The mock user header and shared webhook secret are intentionally not production auth. In production: use real session/token authentication, verify provider-signed webhooks, reconcile payment amounts, and use Postgres transactions with unique constraints for payment state and referral credit. The in-memory arrays don't survive restarts or handle concurrent workers.
