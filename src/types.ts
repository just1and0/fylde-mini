/**
 * Money is stored the way Postgres `numeric` columns come back from Drizzle:
 * as strings with 2 decimal places, e.g. "109.00".
 */
export type Money = string;

export type Product = {
  id: number;
  name: string;
  /** Normal price, VAT included (UK shelf prices include VAT). */
  standardPrice: Money;
  /** Lower price for single pens reordered on time (see the price-lock rule). */
  lockPrice: Money | null;
  /** VAT rate in percent: 0 for most medicines, 20 for supplements etc. */
  vatRate: 0 | 20;
  /** True for products that count as a "single pen" for the price lock. */
  singlePen: boolean;
};

export type OrderLine = {
  productId: number;
  quantity: number;
  unitPrice: Money;
};

export type OrderStatus = "pending" | "paid" | "dispatched" | "cancelled";

export type Order = {
  id: number;
  userId: string;
  status: OrderStatus;
  lines: OrderLine[];
  subtotal: Money;
  vat: Money;
  delivery: Money;
  total: Money;
  createdAt: Date;
  /** When the parcel left the pharmacy. Null until dispatched. */
  dispatchedAt: Date | null;
  paymentId: string | null;
};

export type User = {
  id: string;
  name: string;
  /** Account credit in pounds (e.g. referral rewards), stored as Money. */
  credit: Money;
  referredBy: string | null;
};
