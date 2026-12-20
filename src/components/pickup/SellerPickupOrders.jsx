import { useState } from 'react';
import api from '../../services/api';
import { PICKUP_NEXT_STEPS } from '../../utils/pickup';
import PickupBadge from './PickupBadge';
import PickupContact from './PickupContact';

const STATUS_LABELS = {
  placed: 'New', confirmed: 'Accepted', ready_for_pickup: 'Ready for pick-up',
  delivered: 'Collected', cancelled: 'Cancelled', doa_raised: 'DOA raised',
};

/** Orders the buyer collects: no courier, just accept → ready → collected. */
export default function SellerPickupOrders({ orders, onUpdated }) {
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  if (orders.length === 0) return null;

  const advance = async (order) => {
    const step = PICKUP_NEXT_STEPS[order.status];
    if (step.status === 'delivered' && !window.confirm(`Has the buyer collected ${order.sub_order_number}?`)) return;
    setBusyId(order.id);
    setError('');
    const url = `/orders/seller/sub-orders/${order.id}`;
    try {
      const res = step.status === 'confirmed'
        ? await api.post(`${url}/confirm/`)
        : await api.patch(`${url}/status/`, { status: step.status });
      onUpdated(res.data);
    } catch (e) {
      setError(e.response?.data?.error || 'Could not update the order. Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section aria-label="Self pick-up orders" style={{ backgroundColor: 'white', borderRadius: '20px', border: '1px solid #edf2ed', padding: '1.25rem' }}>
      <h3 style={{ margin: '0 0 0.75rem', fontSize: '1rem', fontFamily: 'var(--font-serif)' }}>Self pick-up orders ({orders.length})</h3>
      {error && <p role="alert" style={{ color: '#b91c1c', fontSize: '0.82rem' }}>{error}</p>}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: '28rem', overflowY: 'auto' }}>
        {orders.map(order => {
          const step = PICKUP_NEXT_STEPS[order.status];
          return (
            <li key={order.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', padding: '0.85rem 0', borderTop: '1px solid #f1f5f9' }}>
              <div style={{ minWidth: 0, flex: '1 1 220px', fontSize: '0.8rem', color: '#475569', overflowWrap: 'anywhere' }}>
                <strong style={{ color: '#1b2d2a' }}>{order.sub_order_number}</strong> · {STATUS_LABELS[order.status] || order.status}{' '}
                <PickupBadge method={order.fulfilment_method} />
                <div>Buyer: <strong>{order.buyer_full_name}</strong> · <a href={`tel:${order.buyer_phone}`}>{order.buyer_phone}</a></div>
                <PickupContact subOrder={order} label="Pick-up contact" />
                <div>{order.items.map(item => `${item.product_name} (${item.variant_name}) × ${item.quantity}`).join(', ')}</div>
                <div>₹{Number(order.seller_total).toLocaleString('en-IN')}</div>
              </div>
              {step && (
                <button
                  type="button"
                  onClick={() => advance(order)}
                  disabled={busyId === order.id}
                  style={{ minHeight: '44px', padding: '0 1.1rem', borderRadius: '10px', border: 'none', backgroundColor: '#1b2d2a', color: 'white', fontWeight: 800, fontSize: '0.78rem', cursor: busyId === order.id ? 'wait' : 'pointer' }}
                >
                  {busyId === order.id ? 'Saving…' : step.label}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
