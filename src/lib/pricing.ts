import type { Money, Order, OrderLine, Product } from "../types";
import { fromPence, toPence } from "./money";

/** A single pen keeps the lower price if it's reordered within this many days. */
export const PRICE_LOCK_DAYS = 25;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A qualifying basket contains exactly one pen, optionally with other items. */
export function isSinglePenOrder(
  lines: Pick<OrderLine, "productId" | "quantity">[],
  products: Product[],
): boolean {
  const singlePenIds = new Set(
    products.filter((p) => p.singlePen).map((p) => p.id),
  );
  return lines.reduce(
    (count, line) => count + (singlePenIds.has(line.productId) ? line.quantity : 0),
    0,
  ) === 1;
}

/**
 * The customer's most recent qualifying dispatched order, regardless of
 * insertion order. A non-null dispatchedAt records when the parcel left.
 */
export function lastSinglePenOrder(
  orders: Order[],
  products: Product[],
): Order | null {
  let latest: Order | null = null;
  for (const order of orders) {
    if (order.dispatchedAt === null || !isSinglePenOrder(order.lines, products)) continue;
    if (!latest?.dispatchedAt ||
        order.dispatchedAt.getTime() > latest.dispatchedAt.getTime() ||
        (order.dispatchedAt.getTime() === latest.dispatchedAt.getTime() && order.id > latest.id)) {
      latest = order;
    }
  }
  return latest;
}

export function lastSinglePenDispatch(
  orders: Order[],
  products: Product[],
): Date | null {
  return lastSinglePenOrder(orders, products)?.dispatchedAt ?? null;
}

/**
 * Price-lock rule: the lock lasts exactly 25 days (25 x 24 hours) from the
 * moment the last single pen was dispatched. Ordering at any point before
 * that moment gets the lock price; at or after it, the standard price.
 */
export function isPriceLockActive(
  lastDispatch: Date | null,
  now: Date,
): boolean {
  if (!lastDispatch) return false;
  const elapsedMs = now.getTime() - lastDispatch.getTime();
  return elapsedMs >= 0 && elapsedMs < PRICE_LOCK_DAYS * DAY_MS;
}

/**
 * A dispatch unlocks the next qualifying order, not every reorder inside the
 * window. Placing an eligible order consumes it; a cancelled order does not.
 */
export function isPriceLockAvailable(
  orders: Order[],
  products: Product[],
  now: Date,
): boolean {
  const previous = lastSinglePenOrder(orders, products);
  const dispatch = previous?.dispatchedAt;
  if (!previous || !dispatch || !isPriceLockActive(dispatch, now)) return false;

  const dispatchedAt = dispatch.getTime();
  // Sequential IDs disambiguate an older order sharing the dispatch timestamp.
  return !orders.some((order) =>
    order.id !== previous.id &&
    order.status !== "cancelled" &&
    (order.createdAt.getTime() > dispatchedAt ||
      (order.createdAt.getTime() === dispatchedAt && order.id > previous.id)) &&
    isSinglePenOrder(order.lines, products),
  );
}

/** The price a customer pays for one unit of `product` right now. */
export function unitPriceFor(product: Product, lockActive: boolean): Money {
  if (product.singlePen && lockActive && product.lockPrice) {
    return product.lockPrice;
  }
  return product.standardPrice;
}

export type Totals = {
  subtotal: Money;
  vat: Money;
  delivery: Money;
  total: Money;
};

/**
 * Order totals. All prices INCLUDE VAT (UK retail), so `vat` is the VAT
 * contained in the subtotal, for the invoice - it is not added on top.
 * total = subtotal + delivery. Every value is a string with 2 decimals.
 */
export function computeTotals(
  lines: OrderLine[],
  products: Product[],
  delivery: Money,
): Totals {
  let subtotal = 0n;
  let standardRatedGross = 0n;
  for (const line of lines) {
    const product = products.find((p) => p.id === line.productId);
    if (!product) throw new Error(`Unknown product ${line.productId}`);
    const lineTotal = toPence(line.unitPrice) * BigInt(line.quantity);
    subtotal += lineTotal;
    if (product.vatRate === 20) standardRatedGross += lineTotal;
  }
  // The VAT-inclusive 20% amount contains 20/120 (one sixth) VAT.
  // Round the invoice's VAT to the nearest penny, with halves rounded up.
  const vat = (standardRatedGross + 3n) / 6n;
  return {
    subtotal: fromPence(subtotal),
    vat: fromPence(vat),
    delivery,
    total: fromPence(subtotal + toPence(delivery)),
  };
}
