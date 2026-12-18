import type { Order, Product, User } from "./types";

/**
 * In-memory stand-in for the real Postgres database, so the task runs with no
 * setup. Treat these arrays as tables. `resetDb()` restores the seed data
 * (the tests call it before each test).
 */
export const db = {
  products: [] as Product[],
  orders: [] as Order[],
  users: [] as User[],
  nextOrderId: 1,
};

const DELIVERY_FEE = "4.99";
export { DELIVERY_FEE };

export function resetDb(): void {
  db.products = [
    { id: 1, name: "Weight loss pen 2.5mg", standardPrice: "149.00", lockPrice: "109.00", vatRate: 0, singlePen: true },
    { id: 2, name: "Weight loss pen 5mg", standardPrice: "199.00", lockPrice: "159.00", vatRate: 0, singlePen: true },
    { id: 3, name: "Vitamin D 1000IU (90 tablets)", standardPrice: "12.00", lockPrice: null, vatRate: 20, singlePen: false },
    { id: 4, name: "Sharps bin", standardPrice: "3.50", lockPrice: null, vatRate: 20, singlePen: false },
  ];
  db.users = [
    { id: "u_alice", name: "Alice", credit: "0.00", referredBy: null },
    { id: "u_bob", name: "Bob", credit: "0.00", referredBy: "u_alice" },
  ];
  db.orders = [];
  db.nextOrderId = 1;
}

resetDb();
