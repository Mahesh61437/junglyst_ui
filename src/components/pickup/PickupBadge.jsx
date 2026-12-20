import { Store } from 'lucide-react';

/** Marks a sub-order the buyer collects; renders nothing for deliveries. */
export default function PickupBadge({ method }) {
  if (method !== 'pickup') return null;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', padding: '0.2rem 0.55rem', borderRadius: '6px', backgroundColor: '#be185d', color: 'white', fontSize: '0.65rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', whiteSpace: 'nowrap' }}>
      <Store size={11} aria-hidden="true" /> Self pick-up
    </span>
  );
}
