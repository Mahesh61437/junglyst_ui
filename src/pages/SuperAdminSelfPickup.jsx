import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { parsePincodePrefixes } from '../utils/pickup';

const cardStyle = { background: 'white', borderRadius: '12px', border: '1px solid #e2e8f0', padding: '1.25rem' };
const inputStyle = { width: '100%', boxSizing: 'border-box', padding: '0.65rem 0.75rem', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '1rem', fontFamily: 'inherit' };
const labelStyle = { display: 'block', fontSize: '0.75rem', fontWeight: 800, color: '#475569', margin: '0.75rem 0 0.3rem' };
const checkStyle = { display: 'flex', alignItems: 'center', gap: '0.6rem', minHeight: '44px', fontWeight: 700, cursor: 'pointer' };
const headerStyle = { width: '100%', minHeight: '44px', display: 'flex', alignItems: 'center', gap: '0.6rem', padding: 0, border: 'none', background: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', fontSize: '1rem', fontWeight: 800, color: 'inherit' };
const badgeStyle = { padding: '0.2rem 0.6rem', borderRadius: '50px', fontSize: '0.7rem', whiteSpace: 'nowrap' };
const buttonStyle = { minHeight: '44px', padding: '0 1.25rem', marginTop: '0.75rem', borderRadius: '8px', border: 'none', background: 'var(--bg-deep)', color: 'white', fontWeight: 800, cursor: 'pointer' };

function errorText(error) {
  const data = error.response?.data;
  if (!data || typeof data !== 'object') return 'Something went wrong. Please try again.';
  return Object.values(data).flatMap(value => (typeof value === 'object' ? Object.values(value) : value)).flat().join(' ');
}

function Feedback({ message }) {
  if (!message) return null;
  return (
    <p role="status" style={{ margin: '0.5rem 0 0', fontSize: '0.85rem', color: message.isError ? '#b91c1c' : '#15803d' }}>
      {message.text}
    </p>
  );
}

/** Runs a save and keeps the button state and result message for it. */
function useSave() {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const save = async (request) => {
    setSaving(true);
    setMessage(null);
    try {
      await request();
      setMessage({ text: 'Saved.' });
    } catch (e) {
      setMessage({ text: errorText(e), isError: true });
    } finally {
      setSaving(false);
    }
  };
  return { saving, message, save };
}

function AreaSettings({ initial }) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [prefixText, setPrefixText] = useState(initial.pincode_prefixes.join(', '));
  const { saving, message, save } = useSave();

  const handleSubmit = (e) => {
    e.preventDefault();
    save(() => api.put('/sellers/self-pickup/settings/', {
      enabled, pincode_prefixes: parsePincodePrefixes(prefixText),
    }));
  };

  return (
    <form onSubmit={handleSubmit} style={cardStyle}>
      <h2 style={{ margin: 0, fontSize: '1rem' }}>Where self pick-up is offered</h2>
      <label style={checkStyle}>
        <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />
        Offer self pick-up at checkout
      </label>
      <label style={labelStyle} htmlFor="pickup-prefixes">Buyer PIN codes or prefixes (comma separated)</label>
      <input id="pickup-prefixes" inputMode="numeric" value={prefixText} onChange={e => setPrefixText(e.target.value)} style={inputStyle} />
      <p style={{ margin: '0.3rem 0 0', fontSize: '0.75rem', color: '#64748b' }}>560 covers Bengaluru city. A buyer whose delivery PIN code starts with any entry can choose pick-up.</p>
      <button type="submit" disabled={saving} style={buttonStyle}>{saving ? 'Saving…' : 'Save area'}</button>
      <Feedback message={message} />
    </form>
  );
}

/** What a collapsed seller card says about its pick-up setup. */
function statusBadge(isOffered, hasContact) {
  if (!isOffered) return { text: 'Pick-up off', background: '#f1f5f9', color: '#475569' };
  if (!hasContact) return { text: 'Contact missing', background: '#fef3c7', color: '#92400e' };
  return { text: 'Pick-up on', background: '#d1fae5', color: '#065f46' };
}

function SellerPickupRow({ row }) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [savedEnabled, setSavedEnabled] = useState(row.is_enabled);
  const [enabled, setEnabled] = useState(row.is_enabled);
  const [address, setAddress] = useState(row.address || row.suggested_address);
  const [pincode, setPincode] = useState(row.pincode || row.suggested_pincode);
  const [instructions, setInstructions] = useState(row.instructions);
  const [contactName, setContactName] = useState(row.contact_name || row.suggested_contact_name);
  const [contactPhone, setContactPhone] = useState(row.contact_phone || row.suggested_contact_phone);
  const [mapLink, setMapLink] = useState(row.map_link);
  const { saving, message, save } = useSave();
  const [contactSaved, setContactSaved] = useState(Boolean(row.contact_phone));
  const id = row.seller_profile_id;

  const handleSubmit = (e) => {
    e.preventDefault();
    save(async () => {
      const response = await api.patch(`/sellers/self-pickup/sellers/${id}/`, {
        is_enabled: enabled, address, pincode: pincode.trim(), instructions,
        contact_name: contactName, contact_phone: contactPhone, map_link: mapLink.trim(),
      });
      setContactSaved(Boolean(response.data.contact_phone));
      setSavedEnabled(response.data.is_enabled);
    });
  };

  const badge = statusBadge(savedEnabled, contactSaved);

  return (
    <form onSubmit={handleSubmit} style={cardStyle}>
      <button type="button" aria-expanded={isExpanded} aria-controls={`seller-${id}`} onClick={() => setIsExpanded(open => !open)} style={headerStyle}>
        <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{row.store_name}</span>
        <span style={{ ...badgeStyle, background: badge.background, color: badge.color }}>{badge.text}</span>
        {isExpanded ? <ChevronUp size={18} aria-hidden="true" /> : <ChevronDown size={18} aria-hidden="true" />}
      </button>
      {isExpanded && (
        <div id={`seller-${id}`}>
          <label style={checkStyle}>
            <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />
            Offer pick-up from this seller
          </label>
          <label style={labelStyle} htmlFor={`address-${id}`}>Pick-up address (shown to buyers)</label>
          <textarea id={`address-${id}`} rows={2} maxLength={500} value={address} onChange={e => setAddress(e.target.value)} style={inputStyle} />
          <label style={labelStyle} htmlFor={`pincode-${id}`}>Pick-up PIN code</label>
          <input id={`pincode-${id}`} inputMode="numeric" maxLength={6} value={pincode} onChange={e => setPincode(e.target.value)} style={inputStyle} />
          <p style={{ margin: '0.3rem 0 0', fontSize: '0.75rem', color: '#64748b' }}>Only buyers in the same area (same first 3 digits) are offered pick-up from this seller.</p>
          <label style={labelStyle} htmlFor={`instructions-${id}`}>Timings and instructions (optional)</label>
          <input id={`instructions-${id}`} maxLength={500} value={instructions} onChange={e => setInstructions(e.target.value)} style={inputStyle} />
          <label style={labelStyle} htmlFor={`contact-name-${id}`}>Contact name (shown to buyers)</label>
          <input id={`contact-name-${id}`} maxLength={100} value={contactName} onChange={e => setContactName(e.target.value)} style={inputStyle} />
          <label style={labelStyle} htmlFor={`contact-phone-${id}`}>Seller mobile number (shown to buyers)</label>
          <input id={`contact-phone-${id}`} type="tel" maxLength={20} value={contactPhone} onChange={e => setContactPhone(e.target.value)} style={inputStyle} />
          <label style={labelStyle} htmlFor={`map-link-${id}`}>Google Maps link (optional)</label>
          <input id={`map-link-${id}`} type="url" maxLength={500} placeholder="https://maps.app.goo.gl/…" value={mapLink} onChange={e => setMapLink(e.target.value)} style={inputStyle} />
          {enabled && !contactSaved && (
            <p role="alert" style={{ margin: '0.75rem 0 0', padding: '0.6rem 0.75rem', borderRadius: '8px', background: '#fef3c7', color: '#92400e', fontSize: '0.82rem', fontWeight: 700 }}>
              Contact not saved yet. Buyers see no number until you click Save seller.
            </p>
          )}
          <button type="submit" disabled={saving} style={buttonStyle}>{saving ? 'Saving…' : 'Save seller'}</button>
          <Feedback message={message} />
        </div>
      )}
    </form>
  );
}

const fetchSellers = (page) => api.get('/sellers/self-pickup/sellers/', { params: { page } });

export default function SuperAdminSelfPickup() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [areaSettings, setAreaSettings] = useState(null);
  const [sellers, setSellers] = useState([]);
  const [nextPage, setNextPage] = useState(null);
  const [loadError, setLoadError] = useState('');

  const showSellers = useCallback((data, page) => {
    setSellers(prev => (page === 1 ? data.results : [...prev, ...data.results]));
    setNextPage(data.next ? page + 1 : null);
  }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!user?.is_superuser) {
      navigate('/');
      return;
    }
    Promise.all([api.get('/sellers/self-pickup/settings/'), fetchSellers(1)])
      .then(([settingsResponse, sellersResponse]) => {
        setAreaSettings(settingsResponse.data);
        showSellers(sellersResponse.data, 1);
      })
      .catch(e => setLoadError(errorText(e)));
  }, [user, authLoading, navigate, showSellers]);

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f8fafc' }}>
      <header style={{ backgroundColor: 'var(--bg-deep)', color: 'white', padding: '1rem 1.25rem', display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <button type="button" onClick={() => navigate('/super-admin')} style={{ minHeight: '44px', padding: '0 0.75rem', borderRadius: '8px', border: 'none', background: 'rgba(255,255,255,0.1)', color: 'white', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontWeight: 700 }}>
          <ArrowLeft size={14} /> Back
        </button>
        <h1 style={{ fontSize: '1.1rem', fontFamily: 'var(--font-serif)', margin: 0, color: 'white' }}>Self Pick-up</h1>
      </header>
      <main style={{ maxWidth: '760px', margin: '0 auto', padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        {loadError && <p role="alert" style={{ color: '#b91c1c' }}>{loadError}</p>}
        {!areaSettings && !loadError && <p style={{ textAlign: 'center', color: '#94a3b8' }}><Loader2 size={18} className="spin" /> Loading…</p>}
        {areaSettings && (
          <>
            <AreaSettings initial={areaSettings} />
            <h2 style={{ margin: '0.5rem 0 0', fontSize: '1rem' }}>Sellers buyers can collect from</h2>
            {sellers.length === 0 && <p style={{ color: '#64748b' }}>No active sellers yet.</p>}
            {sellers.map(row => <SellerPickupRow key={row.seller_profile_id} row={row} />)}
            {nextPage && (
              <button type="button" onClick={() => fetchSellers(nextPage).then(res => showSellers(res.data, nextPage)).catch(e => setLoadError(errorText(e)))} style={buttonStyle}>
                Load more sellers
              </button>
            )}
          </>
        )}
      </main>
    </div>
  );
}
