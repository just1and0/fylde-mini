import { describe, expect, it } from "vitest";
import { db, resetDb } from "../src/db";
import { fromPence, toPence } from "../src/lib/money";
import { computeTotals, isPriceLockActive, lastSinglePenDispatch } from "../src/lib/pricing";

import type { Order, OrderLine } from "../src/types";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2027-01-20T10:00:00Z");

describe("isPriceLockActive", () => {
  it("is off when there was no previous single pen", () => {
    expect(isPriceLockActive(null, now)).toBe(false);
  });
  it("is on 24 days after dispatch", () => {
    expect(isPriceLockActive(new Date(now.getTime() - 24 * DAY), now)).toBe(true);
  });
  it("is off 25 days and 1 hour after dispatch", () => {
    const dispatched = new Date(now.getTime() - 25 * DAY - 60 * 60 * 1000);
    expect(isPriceLockActive(dispatched, now)).toBe(false);
  });
});

describe("computeTotals", () => {
  resetDb();

  it("adds delivery to a zero-VAT order", () => {
    const t = computeTotals(
      [{ productId: 1, quantity: 1, unitPrice: "109.00" }],
      db.products,
      "4.99",
    );
    expect(t).toEqual({
      subtotal: "109.00",
      vat: "0.00",
      delivery: "4.99",
      total: "113.99",
    });
  });

  it("works out the VAT included in a 20% item", () => {
    const t = computeTotals(
      [{ productId: 3, quantity: 1, unitPrice: "12.00" }],
      db.products,
      "4.99",
    );
    expect(t.vat).toBe("2.00");
    expect(t.total).toBe("16.99");
  });
});

describe("pricing regression cases", () => {
  it("expires at exactly 25 × 24 hours, not a rounded number of days", () => {
    const dispatch = new Date(now.getTime() - 25 * DAY);
    expect(isPriceLockActive(dispatch, new Date(now.getTime() - 1))).toBe(true);
    expect(isPriceLockActive(dispatch, now)).toBe(false);
    expect(isPriceLockActive(new Date(now.getTime() + 1), now)).toBe(false);
  });

  it("uses the most recent qualifying dispatch, regardless of array order", () => {
    const orders = [
      dispatchedOrder(1, "2026-12-01", [{ productId: 1, quantity: 1 }]),
      dispatchedOrder(2, "2027-01-10", [{ productId: 2, quantity: 1 }]),
      dispatchedOrder(3, "2027-01-12", [{ productId: 1, quantity: 2 }]),
      dispatchedOrder(4, "2027-01-13", [
        { productId: 1, quantity: 1 },
        { productId: 2, quantity: 1 },
      ]),
      dispatchedOrder(5, "2027-01-14", [{ productId: 3, quantity: 1 }]),
    ];
    expect(lastSinglePenDispatch(orders, db.products)).toEqual(new Date("2027-01-10"));
    expect(lastSinglePenDispatch([...orders].reverse(), db.products)).toEqual(new Date("2027-01-10"));
  });

  it("does not allow multi-pen or undelivered orders to start a price lock", () => {
    const pending = {
      ...dispatchedOrder(1, "2027-01-10", [{ productId: 1, quantity: 1 }]),
      status: "pending" as const,
      dispatchedAt: null,
    };
    const multi = dispatchedOrder(2, "2027-01-11", [{ productId: 1, quantity: 2 }]);
    expect(lastSinglePenDispatch([multi, pending], db.products)).toBeNull();
  });

  it("allows accessories alongside one pen when finding the dispatch", () => {
    const order = dispatchedOrder(1, "2027-01-10", [
      { productId: 1, quantity: 1 },
      { productId: 4, quantity: 2 },
    ]);
    expect(lastSinglePenDispatch([order], db.products)).toEqual(order.dispatchedAt);
  });

  it("adds delivery once, with fixed decimal places, to a mixed basket", () => {
    expect(computeTotals([
      { productId: 1, quantity: 1, unitPrice: "109.00" },
      { productId: 3, quantity: 2, unitPrice: "12.00" },
      { productId: 4, quantity: 2, unitPrice: "3.50" },
    ], db.products, "4.99")).toEqual({
      subtotal: "140.00",
      vat: "5.17",
      delivery: "4.99",
      total: "144.99",
    });
  });

  it("rounds invoice VAT once and keeps trailing zeroes in the total", () => {
    expect(computeTotals([
      { productId: 4, quantity: 1, unitPrice: "0.01" },
    ], db.products, "4.99")).toEqual({
      subtotal: "0.01",
      vat: "0.00",
      delivery: "4.99",
      total: "5.00",
    });
    expect(computeTotals([
      { productId: 4, quantity: 1, unitPrice: "0.03" },
    ], db.products, "4.99").vat).toBe("0.01");
  });
});

function dispatchedOrder(id: number, date: string, lines: Pick<OrderLine, "productId" | "quantity">[]): Order {
  return {
    id,
    userId: "u_alice",
    status: "dispatched",
    lines: lines.map((line) => ({ ...line, unitPrice: "149.00" })),
    subtotal: "149.00",
    vat: "0.00",
    delivery: "4.99",
    total: "153.99",
    createdAt: new Date(new Date(date).getTime() - DAY),
    dispatchedAt: new Date(date),
    paymentId: `payment-${id}`,
  };
}

describe("money representation", () => {
  it.each(["4.9", "12", "1.234", "1e3", "", "1.00\n", " 1.00"])(
    "rejects malformed internal money %j rather than silently changing its value",
    (value) => {
      expect(() => toPence(value)).toThrow("Invalid money");
    },
  );

  it("preserves exact pence even beyond floating-point integer precision", () => {
    expect(fromPence(toPence("90071992547409.93"))).toBe("90071992547409.93");
    expect(fromPence(toPence("-0.01"))).toBe("-0.01");
    expect(fromPence(toPence("0.00"))).toBe("0.00");
  });
});
