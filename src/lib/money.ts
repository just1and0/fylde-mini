import type { Money } from "../types";

/** Money values are stored as decimal strings with exactly two decimal places. */
export function toPence(money: Money): bigint {
  return BigInt(money.replace(".", ""));
}

export function fromPence(pence: bigint): Money {
  const sign = pence < 0n ? "-" : "";
  const absolute = pence < 0n ? -pence : pence;
  return `${sign}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, "0")}`;
}
