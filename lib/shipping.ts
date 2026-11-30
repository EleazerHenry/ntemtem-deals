// Per-product shipping to Accra, charged per item × quantity.
//   null (not set yet) → the flat default below, so nothing changes for customers
//                        until the owner enters a fee for that product
//   0                  → free shipping, on purpose
//   > 0                → that fee per item
// Used by the product page, the cart and checkout, so every screen shows the real charge.

/** Transitional flat fee for products whose shipping hasn't been set (the old Accra fee). */
export const DEFAULT_SHIPPING_FEE = 30;

/** What one item actually costs to ship. */
export function shippingFor(fee: number | null | undefined) {
  return fee ?? DEFAULT_SHIPPING_FEE;
}
