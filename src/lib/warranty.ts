// The warranty on everything the store sells: 3 months from the purchase date, and a claim is a replacement. Returns
// in the first 48 hours after delivery (defective or damaged products, with an unboxing video) are the return policy's, not the
// warranty's. The FAQ and the policies say the same.

export const WARRANTY_MONTHS = 3;

/** When the warranty on an order's items ends: WARRANTY_MONTHS after the order was placed. */
export function warrantyEnds(purchased: Date) {
  const end = new Date(purchased);
  end.setUTCMonth(end.getUTCMonth() + WARRANTY_MONTHS);
  return end;
}
