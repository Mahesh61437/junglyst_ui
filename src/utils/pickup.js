// Self pick-up pricing and checks. Pure, so it runs under node --test.

/** The cart with no shipping charged for the sellers the buyer will collect from. */
export function applyPickup(cart, pickupSellerIds) {
  if (!cart || pickupSellerIds.length === 0) return cart;
  const sellerGroups = {};
  let shippingTotal = 0;
  for (const [sellerId, group] of Object.entries(cart.seller_groups || {})) {
    const isPickup = pickupSellerIds.includes(sellerId);
    sellerGroups[sellerId] = isPickup ? { ...group, shipping_fee: 0, shipping_pending: false, nudge: null } : group;
    shippingTotal += sellerGroups[sellerId].shipping_fee || 0;
  }
  return {
    ...cart,
    seller_groups: sellerGroups,
    shipping_total: shippingTotal,
    shipping_pending: Object.values(sellerGroups).some(group => group.shipping_pending),
    grand_total: cart.subtotal + shippingTotal,
  };
}

export const PICKUP_NEXT_STEPS = {
  placed: { status: 'confirmed', label: 'Accept order' },
  confirmed: { status: 'ready_for_pickup', label: 'Mark ready for pick-up' },
  ready_for_pickup: { status: 'delivered', label: 'Mark collected' },
};

/** "560, 562106" → ['560', '562106'] */
export function parsePincodePrefixes(text) {
  return [...new Set(text.split(/[\s,]+/).filter(Boolean))];
}

/** 'none', 'some' or 'all' of an order is collected by the buyer. */
export function pickupCoverage(order) {
  if (order?.pickup_coverage) return order.pickup_coverage;
  const subOrders = order?.sub_orders || [];
  const pickupCount = subOrders.filter(subOrder => subOrder.fulfilment_method === 'pickup').length;
  if (pickupCount === 0) return 'none';
  return pickupCount === subOrders.length ? 'all' : 'some';
}

/** What to show on a "Shipping" line. */
export function shippingLabel(fee, coverage) {
  if (Number(fee) > 0) return `₹${Number(fee).toLocaleString('en-IN')}`;
  return coverage === 'all' ? 'SELF PICK-UP' : 'COMPLIMENTARY';
}
