/** Whom to call about a collection; renders nothing until a contact is set. */
export default function PickupContact({ subOrder, label = 'Contact' }) {
  const { pickup_contact_name: name, pickup_contact_phone: phone } = subOrder;
  if (!name && !phone) return null;
  return (
    <div>
      {label}: <strong>{name}</strong>
      {phone && <> · <a href={`tel:${phone}`} style={{ color: 'inherit', fontWeight: 800, textDecoration: 'underline' }}>{phone}</a></>}
    </div>
  );
}
