/** Buyer's name and phone for admin order lists; falls back to whatever contact the order has. */
export default function BuyerContact({ order }) {
  const phone = order.buyer_phone || order.user__phone || order.guest_phone;
  const fallback = order.user__email || order.guest_email || 'Unknown';
  return (
    <span style={{ overflowWrap: 'anywhere' }}>
      <span style={{ fontWeight: 700 }}>{order.buyer_name || fallback}</span>
      {phone && <><br /><a href={`tel:${phone}`} onClick={event => event.stopPropagation()} style={{ color: 'inherit' }}>{phone}</a></>}
    </span>
  );
}
