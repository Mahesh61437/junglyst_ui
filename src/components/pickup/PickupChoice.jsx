import { MapPin } from 'lucide-react';

const optionStyle = (selected) => ({
  display: 'flex', alignItems: 'center', gap: '0.6rem', minHeight: '44px', padding: '0 0.75rem',
  borderRadius: '10px', cursor: 'pointer', fontSize: '0.8rem', fontWeight: 700, color: '#1b2d2a',
  border: selected ? '2px solid #1b2d2a' : '1px solid #e2e8f0',
  backgroundColor: selected ? '#f0fdf4' : 'white',
});

/** Delivery or self pick-up, for one seller's part of the order. */
export default function PickupChoice({ sellerId, storeName, option, isPickup, deliveryFee, onChange }) {
  const choices = [
    { value: false, label: 'Online delivery', price: deliveryFee ? `₹${deliveryFee}` : 'Free' },
    { value: true, label: 'Self pick-up', price: 'Free' },
  ];
  return (
    <fieldset aria-label={`How to receive your order from ${storeName}`} style={{ border: 'none', padding: 0, margin: '0.85rem 0 0', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
      {choices.map(choice => (
        <label key={choice.label} style={optionStyle(isPickup === choice.value)}>
          <input
            type="radio"
            name={`fulfilment-${sellerId}`}
            checked={isPickup === choice.value}
            onChange={() => onChange(sellerId, choice.value)}
            style={{ accentColor: '#1b2d2a' }}
          />
          <span style={{ flexGrow: 1 }}>{choice.label}</span>
          <span style={{ color: '#15803d' }}>{choice.price}</span>
        </label>
      ))}
      {isPickup && (
        <div style={{ display: 'flex', gap: '0.5rem', fontSize: '0.75rem', color: '#475569', lineHeight: 1.5, overflowWrap: 'anywhere' }}>
          <MapPin size={14} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>
            {option.address}
            {option.instructions && <><br />{option.instructions}</>}
          </span>
        </div>
      )}
    </fieldset>
  );
}
