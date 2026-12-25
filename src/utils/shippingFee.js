// How a shipping amount reads in the cart and checkout.

export const SHIPPING_PENDING_LABEL = 'AT CHECKOUT';

/** `pending`: the fee depends on a delivery state the buyer hasn't given yet. */
export function shippingFeeLabel(fee, pending, freeLabel = 'FREE') {
  if (pending) return fee > 0 ? `₹${fee} + more at checkout` : SHIPPING_PENDING_LABEL;
  return fee === 0 ? freeLabel : `₹${fee}`;
}
