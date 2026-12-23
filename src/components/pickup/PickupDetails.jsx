import { MapPin } from 'lucide-react';
import PickupContact from './PickupContact';

const HEADINGS = { delivered: 'Collected from', ready_for_pickup: 'Ready to collect from' };

/** Where to collect a self pick-up sub-order; renders nothing for deliveries. */
export default function PickupDetails({ subOrder }) {
  if (subOrder.fulfilment_method !== 'pickup') return null;
  return (
    <div style={{ display: 'flex', gap: '0.5rem', margin: '0.75rem 0', padding: '0.75rem', borderRadius: '10px', backgroundColor: '#f0fdf4', border: '1px solid #d1fae5', fontSize: '0.78rem', color: '#1b2d2a', lineHeight: 1.5, overflowWrap: 'anywhere' }}>
      <MapPin size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
      <span>
        <strong>{HEADINGS[subOrder.status] || 'Self pick-up at'}</strong><br />
        {subOrder.pickup_address}
        {subOrder.pickup_instructions && <><br />Timings: <strong>{subOrder.pickup_instructions}</strong></>}
        <PickupContact subOrder={subOrder} />
        {subOrder.pickup_map_link && (
          <><br /><a href={subOrder.pickup_map_link} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit', fontWeight: 800, textDecoration: 'underline' }}>Open in Google Maps</a></>
        )}
        {subOrder.status !== 'delivered' && <><br />Expected delivery: <strong>Self pick-up</strong></>}
      </span>
    </div>
  );
}
