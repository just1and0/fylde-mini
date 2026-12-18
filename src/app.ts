import { Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import { DELIVERY_FEE, db } from "./db";
import {
  computeTotals,
  isPriceLockAvailable,
  isSinglePenOrder,
  unitPriceFor,
} from "./lib/pricing";
import type { Order, OrderLine } from "./types";
import { fromPence, toPence } from "./lib/money";

type Env = { Variables: { userId: string } };

export const app = new Hono<Env>();

/** Referrer reward: GBP 5 credit when the friend's FIRST order is paid. */
const REFERRAL_REWARD_PENCE = 500n;
/** Shared secret the payment provider sends with every webhook (mock). */
export const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || "test-secret";

// Auth (mock): the logged-in user's id arrives in the x-user-id header.
// Patient order responses must not be stored by browser/shared caches.
const authenticateOrder: MiddlewareHandler<Env> = async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  const userId = c.req.header("x-user-id");
  if (!userId || !db.users.some((u) => u.id === userId)) {
    return c.json({ error: "Unauthorised" }, 401);
  }
  c.set("userId", userId);
  await next();
};

app.use("/orders", authenticateOrder);
app.use("/orders/*", authenticateOrder);

// Products
app.get("/products", (c) => c.json({ data: db.products }));

// Place an order
const createOrderSchema = z.object({
  lines: z
    .array(
      z.object({
        productId: z.number().int().positive().safe(),
        quantity: z.number().int().positive().safe(),
      }),
    )
    .min(1),
});

app.post("/orders", async (c) => {
  const userId = c.get("userId");
  const parsed = createOrderSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Invalid body" }, 400);

  const history = db.orders.filter((o) => o.userId === userId);
  const now = new Date();
  const lockActive = isSinglePenOrder(parsed.data.lines, db.products) &&
    isPriceLockAvailable(history, db.products, now);

  const lines: OrderLine[] = [];
  for (const l of parsed.data.lines) {
    const product = db.products.find((p) => p.id === l.productId);
    if (!product) return c.json({ error: `Unknown product ${l.productId}` }, 400);
    lines.push({
      productId: product.id,
      quantity: l.quantity,
      unitPrice: unitPriceFor(product, lockActive),
    });
  }

  const totals = computeTotals(lines, db.products, DELIVERY_FEE);
  const order: Order = {
    id: db.nextOrderId++,
    userId,
    status: "pending",
    lines,
    ...totals,
    createdAt: now,
    dispatchedAt: null,
    paymentId: null,
  };
  db.orders.push(order);
  return c.json({ data: order }, 201);
});

// View one order
app.get("/orders/:id", (c) => {
  const id = Number(c.req.param("id"));
  const order = db.orders.find((o) => o.id === id && o.userId === c.get("userId"));
  if (!order) return c.json({ error: "Not found" }, 404);
  return c.json({ data: order });
});

// Payment provider webhook
// Providers retry webhooks (timeouts, network errors), so the same event can
// arrive more than once.
const webhookSchema = z.object({
  orderId: z.number().int().positive().safe(),
  paymentId: z.string().min(1).refine((id) => id === id.trim()),
  status: z.enum(["paid", "failed"]),
});

app.post("/webhooks/payment", async (c) => {
  if (c.req.header("x-webhook-secret") !== WEBHOOK_SECRET) {
    return c.json({ error: "Unauthorised" }, 401);
  }
  const parsed = webhookSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Invalid body" }, 400);

  const order = db.orders.find((o) => o.id === parsed.data.orderId);
  if (!order) return c.json({ error: "Not found" }, 404);

  // Failed attempts leave the order payable again; delayed failures must not
  // undo an earlier successful payment.
  if (parsed.data.status === "failed") return c.json({ ok: true });

  const { paymentId } = parsed.data;
  // The same successful result may be retried, even after dispatch.
  if (order.paymentId === paymentId &&
      (order.status === "paid" || order.status === "dispatched")) {
    return c.json({ ok: true });
  }

  // Conflicting payments need reconciliation, not another state transition.
  if (order.status !== "pending" || order.paymentId !== null ||
      db.orders.some((other) => other.id !== order.id && other.paymentId === paymentId)) {
    return c.json({ error: "Payment conflict" }, 409);
  }

  // IDs are allocated sequentially, so a lower ID for this user is an
  // earlier order. Only the actual first order can earn the referral reward.
  const isFirstOrder = !db.orders.some(
    (other) => other.userId === order.userId && other.id < order.id,
  );
  const customer = db.users.find((u) => u.id === order.userId);
  const referrer = isFirstOrder && customer?.referredBy
    ? db.users.find((u) => u.id === customer.referredBy)
    : undefined;
  const newCredit = referrer
    ? fromPence(toPence(referrer.credit) + REFERRAL_REWARD_PENCE)
    : undefined;

  // The in-memory transaction boundary is synchronous (no await here).
  // In production, use a database transaction and uniqueness constraints.
  order.status = "paid";
  order.paymentId = paymentId;
  if (referrer && newCredit !== undefined) referrer.credit = newCredit;

  return c.json({ ok: true });
});
