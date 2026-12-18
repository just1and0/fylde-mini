# Fylde Clinic developer take-home

A small in-memory TypeScript API for the supplied assessment. The original code is preserved in the first Git commit. Subsequent commits separate the pricing, API, scheduling and dependency changes.

## Run locally

Use Node.js 22.12+ (22.x) or 24+ and pnpm 11. Tested with Node 24.24.0 and pnpm 11.25.0.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm audit
pnpm test
pnpm check-types
pnpm dev # optional; http://127.0.0.1:3002
```

The optional dev watcher could not start its IPC pipe in the restricted test environment; a direct launch using `node --import tsx src/server.ts` was smoke-tested over HTTP and returned all four products. The mock API listens only on loopback. It contains synthetic data and deliberately mocked user authentication and webhook authentication; it is **not** suitable for a public server or real patients.

## What changed

| Area | Fix |
| --- | --- |
| Order privacy | Filter the order by both ID and authenticated customer ID; return the same 404 for missing and inaccessible orders. |
| Input validation | Require positive, safe integer quantities and product IDs. |
| VAT and delivery | Use integer pence internally; extract 20% VAT from inclusive prices (gross / 6), round invoice VAT once, add delivery once, and serialise all monetary amounts with two decimal places. |
| Price-lock window | Compare elapsed milliseconds against 25 × 24 hours, excluding the exact expiry and future dispatches; choose the latest qualifying dispatch rather than the first array match. |
| Price-lock eligibility | Count the total single-pen units across the basket, allow non-pen add-ons, and allow only the next single-pen order after a qualifying dispatch to use the lock. |
| Referrals | Pay the £5 credit only when the referred customer's first order transitions to paid. |
| Payment webhook | Make retries idempotent, preserve dispatched orders, reject conflicting payment IDs and prevent paid events from reviving cancelled orders. A failed attempt leaves a pending order payable on retry. |
| Dispatch date | Use the built-in London timezone formatter and walk calendar dates, skipping weekends and supplied closures. No new direct npm dependencies were introduced. |

## Business-rule assumptions

- "Single pen" means exactly one unit of a product marked `singlePen` across the entire basket. Accessories/supplements may accompany it. A multi-pen basket does not start or consume a lock.
- "Next single pen" means a qualifying order consumes the lock when placed (even while pending); a cancelled order does not. A new qualifying dispatch starts another lock. In a production workflow I would confirm the handling of abandoned pending orders and expiry with the product team.
- "First order" means the customer's first order by sequential order ID, not whichever payment webhook happens to arrive first. If that order is never paid, no referral is earned. I would confirm whether the business instead means first successful payment.
- VAT is the VAT contained in merchandise subtotal, rounded once to the nearest penny. Delivery is the fixed inclusive £4.99 without a separate VAT breakdown, as specified by the exercise's totals contract. The actual delivery tax treatment should be confirmed before production.
- The mock has no failed order status, so failed payment attempts leave pending orders unchanged. Late or conflicting successful payments need reconciliation.

## Tests

The starter suite had 5 passing and 9 failing tests. The completed suite has 51 passing tests across all three test files. New cases include exact millisecond boundaries; out-of-order dispatch history; mixed and multi-pen baskets; rounding; invalid quantities; cross-customer access; first-order payment ordering; sequential and concurrent webhook retries; late failures and payment conflicts; and clock changes, midnight, noon, weekends, leap days and closures.

The dispatch tests were also run with process timezone settings for UTC, America/Los_Angeles and Asia/Tokyo.

## Dependency audit

The original dependency ranges resolved to packages with published advisories, including critical development-tooling advisories. A separate dependency-only commit upgrades the existing Hono Node adapter, Zod and Vitest to patched versions, records a lockfile and raises the Node runtime requirement. The final `pnpm audit` reported zero known vulnerabilities (18 December 2026); this is not a guarantee that dependencies are risk-free. The `assessment-original-dependencies` branch preserves the complete application changes with the original dependency ranges and lockfile for reviewer comparison. Its tests were run with Node 24, not Node 18, and its audit is **not clean**; prefer the main branch.

## Production follow-up

Use real identity verification and server-side authorization instead of a client-chosen mock user ID. Verify provider-specific signed webhooks against the original request bytes, reconcile payment amount/currency with the order, deduplicate durable event IDs and use a Postgres transaction with uniqueness constraints for payment, referral and price-lock redemption. Add appropriate request-size/rate limits, structured privacy-preserving audit logs, reconciliation/alerts and integration tests against Postgres. The synchronous in-memory implementation is deliberately not a substitute for database isolation across workers.
