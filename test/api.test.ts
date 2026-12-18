import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app, WEBHOOK_SECRET } from "../src/app";
import { db, resetDb } from "../src/db";

import type { Order, OrderLine } from "../src/types";

beforeEach(() => resetDb());
afterEach(() => vi.useRealTimers());

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

describe("API", () => {
  it("lists products", async () => {
    const res = await app.request("/products");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: unknown[] };
    expect(json.data.length).toBe(4);
  });

  it("refuses to place an order without a user", async () => {
    const res = await post("/orders", { lines: [{ productId: 1, quantity: 1 }] });
    expect(res.status).toBe(401);
  });

  it("places an order at the standard price for a first-time customer", async () => {
    const res = await post(
      "/orders",
      { lines: [{ productId: 1, quantity: 1 }] },
      { "x-user-id": "u_alice" },
    );
    expect(res.status).toBe(201);
    const json = (await res.json()) as { data: { total: string; status: string } };
    expect(json.data.status).toBe("pending");
    expect(json.data.total).toBe("153.99");
  });

  it("rejects an unknown product", async () => {
    const res = await post(
      "/orders",
      { lines: [{ productId: 999, quantity: 1 }] },
      { "x-user-id": "u_alice" },
    );
    expect(res.status).toBe(400);
  });
});

type OrderResponse = Omit<Order, "createdAt" | "dispatchedAt"> & {
  createdAt: string;
  dispatchedAt: string | null;
};

async function placeOrder(userId: string, lines = [{ productId: 1, quantity: 1 }]) {
  const res = await post("/orders", { lines }, { "x-user-id": userId });
  expect(res.status).toBe(201);
  return ((await res.json()) as { data: OrderResponse }).data;
}

const getOrder = (id: number, userId?: string) =>
  app.request(`/orders/${id}`, { headers: userId ? { "x-user-id": userId } : {} });

const webhook = (orderId: number, paymentId: string, status = "paid", secret = WEBHOOK_SECRET) =>
  post("/webhooks/payment", { orderId, paymentId, status }, { "x-webhook-secret": secret });

const aliceCredit = () => db.users.find((u) => u.id === "u_alice")?.credit;

describe("order privacy and validation", () => {
  it("rejects an unknown user, malformed body and partially invalid basket without state changes", async () => {
    const body = { lines: [{ productId: 1, quantity: 1 }] };
    expect((await post("/orders", body, { "x-user-id": "unknown" })).status).toBe(401);
    const invalid = await app.request("/orders", {
      method: "POST",
      headers: { "x-user-id": "u_alice", "content-type": "application/json" },
      body: "{not-json",
    });
    expect(invalid.status).toBe(400);
    expect((await post("/orders", { lines: [] }, { "x-user-id": "u_alice" })).status).toBe(400);
    expect((await post("/orders", {
      lines: [...body.lines, { productId: 999, quantity: 1 }],
    }, { "x-user-id": "u_alice" })).status).toBe(400);
    expect(db.orders).toHaveLength(0);
    expect(db.nextOrderId).toBe(1);
  });

  it("only returns an order to its authenticated owner", async () => {
    const order = await placeOrder("u_alice");
    const own = await getOrder(order.id, "u_alice");
    expect(own.status).toBe(200);
    expect(own.headers.get("cache-control")).toBe("private, no-store");
    expect(await own.json()).toEqual({ data: order });
    const other = await getOrder(order.id, "u_bob");
    expect(other.status).toBe(404);
    expect(other.headers.get("cache-control")).toBe("private, no-store");
    expect(await other.json()).toEqual({ error: "Not found" });
    expect((await getOrder(999, "u_bob")).status).toBe(404);
    const anonymous = await getOrder(order.id);
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("cache-control")).toBe("private, no-store");
    const head = await app.request(`/orders/${order.id}`, { method: "HEAD", headers: { "x-user-id": "u_bob" } });
    expect(head.status).toBe(404);
    expect(await head.text()).toBe("");
  });

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid quantity %s without creating an order",
    async (quantity) => {
      const res = await post("/orders", { lines: [{ productId: 1, quantity }] }, { "x-user-id": "u_alice" });
      expect(res.status).toBe(400);
      expect(db.orders).toHaveLength(0);
    },
  );
});

describe("price lock when placing orders", () => {
  const approvedNow = new Date("2027-01-20T10:00:00Z");

  function dispatchPreviously(userId: string, date: Date, lines: Pick<OrderLine, "productId" | "quantity">[] = [{ productId: 1, quantity: 1 }]) {
    const id = db.nextOrderId++;
    db.orders.push({
      id,
      userId,
      status: "dispatched",
      lines: lines.map((l) => ({ ...l, unitPrice: "149.00" })),
      subtotal: "149.00",
      vat: "0.00",
      delivery: "4.99",
      total: "153.99",
      createdAt: new Date(date.getTime() - 86400000),
      dispatchedAt: date,
      paymentId: `prior-${id}`,
    });
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(approvedNow);
  });

  it("only discounts the next eligible pen for the same customer", async () => {
    dispatchPreviously("u_alice", new Date("2027-01-18T10:00:00Z"));
    expect((await placeOrder("u_bob")).lines[0]?.unitPrice).toBe("149.00");
    // Accessories do not consume the lock.
    await placeOrder("u_alice", [{ productId: 4, quantity: 1 }]);
    const discounted = await placeOrder("u_alice", [
      { productId: 2, quantity: 1 },
      { productId: 4, quantity: 1 },
    ]);
    expect(discounted.lines.map((l) => l.unitPrice)).toEqual(["159.00", "3.50"]);
    expect((await placeOrder("u_alice")).lines[0]?.unitPrice).toBe("149.00");
  });

  it("does not discount multiple pens, even if split across lines", async () => {
    dispatchPreviously("u_alice", new Date("2027-01-18T10:00:00Z"));
    expect((await placeOrder("u_alice", [{ productId: 1, quantity: 2 }])).lines[0]?.unitPrice).toBe("149.00");
    expect((await placeOrder("u_alice", [
      { productId: 1, quantity: 1 },
      { productId: 1, quantity: 1 },
    ])).lines.map((l) => l.unitPrice)).toEqual(["149.00", "149.00"]);
    expect((await placeOrder("u_alice", [
      { productId: 1, quantity: 1 },
      { productId: 2, quantity: 1 },
    ])).lines.map((l) => l.unitPrice)).toEqual(["149.00", "199.00"]);
    expect((await placeOrder("u_alice")).lines[0]?.unitPrice).toBe("109.00");
  });

  it("permits another discounted order after a new qualifying dispatch", async () => {
    dispatchPreviously("u_alice", new Date("2027-01-18T10:00:00Z"));
    const order = await placeOrder("u_alice");
    const stored = db.orders.find((o) => o.id === order.id)!;
    stored.status = "dispatched";
    stored.dispatchedAt = new Date(approvedNow.getTime() + 1000);
    vi.setSystemTime(new Date(approvedNow.getTime() + 2000));
    expect((await placeOrder("u_alice")).lines[0]?.unitPrice).toBe("109.00");
  });

  it("does not consume the lock when the eligible order is cancelled", async () => {
    dispatchPreviously("u_alice", new Date("2027-01-18T10:00:00Z"));
    const order = await placeOrder("u_alice");
    db.orders.find((o) => o.id === order.id)!.status = "cancelled";
    expect((await placeOrder("u_alice")).lines[0]?.unitPrice).toBe("109.00");
  });

  it("does not consume a new lock because an older order shares its dispatch timestamp", async () => {
    // Orders use sequential IDs, even when timestamps have millisecond precision.
    await placeOrder("u_alice");
    const dispatched = await placeOrder("u_alice");
    await webhook(dispatched.id, "dispatch-payment");
    const stored = db.orders.find((o) => o.id === dispatched.id)!;
    stored.status = "dispatched";
    stored.dispatchedAt = approvedNow;
    const next = await placeOrder("u_alice");
    expect(next.lines[0]?.unitPrice).toBe("109.00");
    expect((await placeOrder("u_alice")).lines[0]?.unitPrice).toBe("149.00");
  });

  it("only grants one lock price to simultaneous single-pen orders", async () => {
    dispatchPreviously("u_alice", new Date("2027-01-18T10:00:00Z"));
    const orders = await Promise.all([
      placeOrder("u_alice"),
      placeOrder("u_alice"),
      placeOrder("u_alice"),
    ]);
    expect(orders.map((o) => o.lines[0]?.unitPrice).sort())
      .toEqual(["109.00", "149.00", "149.00"]);
  });

  it("charges the standard price at exactly 25 days", async () => {
    dispatchPreviously("u_alice", new Date(approvedNow.getTime() - 25 * 86400000));
    expect((await placeOrder("u_alice")).lines[0]?.unitPrice).toBe("149.00");
  });
});

describe("payment webhooks and referral credit", () => {
  it("rejects malformed, missing-secret and unknown-order payment events without changing state", async () => {
    const order = await placeOrder("u_bob");
    expect((await post("/webhooks/payment", { orderId: order.id, paymentId: "pay", status: "paid" })).status).toBe(401);
    expect((await webhook(order.id, "", "paid")).status).toBe(400);
    expect((await webhook(order.id, "pay", "unknown")).status).toBe(400);
    expect((await webhook(order.id, "   ", "paid")).status).toBe(400);
    expect((await webhook(order.id, " pay ", "paid")).status).toBe(400);
    expect((await webhook(999, "pay")).status).toBe(404);
    expect(db.orders[0]?.status).toBe("pending");
    expect(db.orders[0]?.paymentId).toBeNull();
    expect(aliceCredit()).toBe("0.00");
  });

  it("credits the referrer only once on the first order's successful payment", async () => {
    const first = await placeOrder("u_bob");
    expect((await webhook(first.id, "pay-first")).status).toBe(200);
    expect(aliceCredit()).toBe("5.00");
    expect((await webhook(first.id, "pay-first")).status).toBe(200);
    expect(aliceCredit()).toBe("5.00");
    const second = await placeOrder("u_bob");
    expect((await webhook(second.id, "pay-second")).status).toBe(200);
    expect(aliceCredit()).toBe("5.00");
  });

  it("handles simultaneous retries without crediting a referrer twice", async () => {
    const order = await placeOrder("u_bob");
    const responses = await Promise.all([
      webhook(order.id, "pay-first"),
      webhook(order.id, "pay-first"),
      webhook(order.id, "pay-first"),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
    expect(aliceCredit()).toBe("5.00");
  });

  it("does not reward a later order even if its payment arrives first", async () => {
    const first = await placeOrder("u_bob");
    const second = await placeOrder("u_bob");
    expect((await webhook(second.id, "pay-second")).status).toBe(200);
    expect(aliceCredit()).toBe("0.00");
    expect((await webhook(first.id, "pay-first")).status).toBe(200);
    expect(aliceCredit()).toBe("5.00");
  });

  it("rejects unauthorized webhooks and leaves failed payments pending for retry", async () => {
    const order = await placeOrder("u_bob");
    expect((await webhook(order.id, "pay-first", "paid", "wrong")).status).toBe(401);
    expect((await webhook(order.id, "pay-failed", "failed")).status).toBe(200);
    expect(db.orders[0]?.status).toBe("pending");
    expect(aliceCredit()).toBe("0.00");
    expect((await webhook(order.id, "pay-retry")).status).toBe(200);
    expect(db.orders[0]?.status).toBe("paid");
    expect(aliceCredit()).toBe("5.00");
    expect((await webhook(order.id, "pay-failed", "failed")).status).toBe(200);
    expect(db.orders[0]?.status).toBe("paid");
  });

  it("does not regress a dispatched order when an old paid event is replayed", async () => {
    const order = await placeOrder("u_bob");
    await webhook(order.id, "pay-first");
    const stored = db.orders.find((o) => o.id === order.id)!;
    stored.status = "dispatched";
    stored.dispatchedAt = new Date();
    expect((await webhook(order.id, "pay-first")).status).toBe(200);
    expect(stored.status).toBe("dispatched");
    expect(stored.paymentId).toBe("pay-first");
    expect(aliceCredit()).toBe("5.00");
  });

  it("does not apply one payment to two orders or overwrite an existing payment ID", async () => {
    const first = await placeOrder("u_bob");
    const second = await placeOrder("u_bob");
    await webhook(first.id, "pay-first");
    expect((await webhook(first.id, "different-payment")).status).toBe(409);
    expect((await webhook(second.id, "pay-first")).status).toBe(409);
    expect(db.orders[0]?.paymentId).toBe("pay-first");
    expect(db.orders[1]?.status).toBe("pending");
    expect(aliceCredit()).toBe("5.00");
  });

  it("does not silently resurrect a cancelled order", async () => {
    const order = await placeOrder("u_bob");
    db.orders[0]!.status = "cancelled";
    expect((await webhook(order.id, "pay-first")).status).toBe(409);
    expect(db.orders[0]?.status).toBe("cancelled");
    expect(aliceCredit()).toBe("0.00");
  });

  it("credits each distinct referred customer once, adding to the existing balance", async () => {
    db.users.push({ id: "u_charlie", name: "Charlie", credit: "0.00", referredBy: "u_alice" });
    db.users.find((u) => u.id === "u_alice")!.credit = "1.27";
    const bob = await placeOrder("u_bob");
    const charlie = await placeOrder("u_charlie");
    const responses = await Promise.all([
      webhook(bob.id, "bob-pay"),
      webhook(charlie.id, "charlie-pay"),
      webhook(charlie.id, "charlie-pay"),
    ]);
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(aliceCredit()).toBe("11.27");
  });

  it("does not award any credit for customers without a referrer", async () => {
    const order = await placeOrder("u_alice");
    expect((await webhook(order.id, "pay-alice")).status).toBe(200);
    expect(aliceCredit()).toBe("0.00");
  });
});
