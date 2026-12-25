import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Truck, Pencil, X, Loader2, Search } from 'lucide-react';
import api from '../services/api';
import ShippingPriceGrid from '../components/ShippingPriceGrid';
import { useAuth } from '../context/AuthContext';
import { useRegion } from '../context/RegionContext';
import { getApiErrorMessage } from '../utils/apiError';
import { REGION_LABELS } from '../utils/deliveryRegion';
import { ALL_AREAS, ITEM_CLASSES } from '../utils/shippingRates';

const LIST_URL = '/sellers/shipping-rates/all/';
const buttonStyle = {
  display: 'flex', alignItems: 'center', gap: '0.35rem', minHeight: '44px', padding: '0 1rem', borderRadius: '8px',
  border: '1px solid #e2e8f0', backgroundColor: 'white', cursor: 'pointer', fontSize: '0.78rem', fontWeight: 700, color: '#1b2d2a',
};

const describeRule = (rule) => {
  if (!rule) return 'free';
  if (rule.fee !== undefined) return rule.fee === 0 ? 'free' : `₹${rule.fee}`;
  return `₹${rule.tier1_fee}/₹${rule.tier2_fee} by order value, free from ₹${rule.tier2_max}`;
};

export default function SuperAdminShippingFees() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const { states } = useRegion();

  const [sellers, setSellers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [editing, setEditing] = useState(null); // the seller row open in the editor
  const [applying, setApplying] = useState(false);
  const [notice, setNotice] = useState(null);

  const fetchSellers = useCallback(() => api.get(LIST_URL)
    .then(res => {
      setSellers(res.data);
      setLoadError(null);
    })
    .catch(err => setLoadError(getApiErrorMessage(err, 'Could not load shipping prices.')))
    .finally(() => setLoading(false)), []);

  useEffect(() => {
    if (authLoading) return;
    if (!user?.is_superuser) {
      navigate('/');
      return;
    }
    fetchSellers();
  }, [user, authLoading, navigate, fetchSellers]);

  const unpriced = sellers.filter(seller => Object.keys(seller.rates).length === 0);
  const visible = sellers.filter(seller =>
    (seller.store_name || '').toLowerCase().includes(searchTerm.toLowerCase()));
  const areaName = code => REGION_LABELS[code] ?? states.find(s => s.code === code)?.name ?? code;

  const applyStandardPrices = async () => {
    setNotice(null);
    setApplying(true);
    try {
      const { data: defaults } = await api.get('/sellers/shipping-rates/defaults/');
      if (Object.keys(defaults).length === 0) {
        setNotice('No standard prices are set up yet. Add them in Django admin under Shipping Default Configs.');
        return;
      }
      if (!window.confirm(`Give ${unpriced.length} store(s) without prices the standard prices?`)) return;
      const rates = { [ALL_AREAS]: Object.fromEntries(ITEM_CLASSES.map(({ code }) => [code, defaults[code] ?? { fee: 0 }])) };
      const results = await Promise.allSettled(
        unpriced.map(seller => api.patch(`/sellers/profiles/${seller.id}/shipping-rates/`, { rates })),
      );
      const failed = results.filter(result => result.status === 'rejected').length;
      setNotice(failed ? `${failed} store(s) could not be updated.` : 'Standard prices applied.');
      await fetchSellers();
    } catch (err) {
      setNotice(getApiErrorMessage(err, 'Could not apply the standard prices.'));
    } finally {
      setApplying(false);
    }
  };

  const updateSeller = updated => setSellers(prev => prev.map(row => (row.id === updated.id ? updated : row)));

  if (authLoading || loading) {
    return (
      <div role="status" aria-label="Loading shipping prices" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', backgroundColor: '#f8fafc' }}>
        <Loader2 size={32} style={{ animation: 'spin 1s linear infinite', color: '#1b2d2a' }} />
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f8fafc', fontFamily: 'var(--font-sans)', paddingBottom: '4rem' }}>
      <header style={{ backgroundColor: 'var(--bg-deep)', color: 'white', padding: '0.75rem 1rem', position: 'sticky', top: 0, zIndex: 10 }}>
        <div style={{ maxWidth: '900px', margin: '0 auto', display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <button onClick={() => navigate('/super-admin')} style={{ ...buttonStyle, background: 'none', border: 'none', color: 'rgba(255,255,255,0.8)', padding: 0 }}>
            <ArrowLeft size={16} /> Back
          </button>
          <Truck size={20} color="var(--brand-gold)" />
          <h1 style={{ fontSize: '1.1rem', fontFamily: 'var(--font-serif)', margin: 0 }}>Shipping Prices</h1>
        </div>
      </header>

      <main style={{ maxWidth: '900px', margin: '1.5rem auto', padding: '0 1rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <p style={{ margin: 0, fontSize: '0.82rem', color: '#475569' }}>
          Sellers can edit these too, from Studio Identity on their dashboard. The latest save wins.
        </p>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', justifyContent: 'space-between' }}>
          <label style={{ ...buttonStyle, cursor: 'text', flex: '1 1 220px', maxWidth: '380px' }}>
            <Search size={16} color="#94a3b8" />
            <input
              type="search" aria-label="Search sellers" placeholder="Search sellers…" value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              style={{ border: 'none', outline: 'none', fontSize: '1rem', flex: 1, minWidth: 0, backgroundColor: 'transparent' }}
            />
          </label>
          {unpriced.length > 0 && (
            <button onClick={applyStandardPrices} disabled={applying} style={{ ...buttonStyle, opacity: applying ? 0.6 : 1 }}>
              {applying ? 'Applying…' : `Apply standard prices (${unpriced.length} without)`}
            </button>
          )}
        </div>

        {notice && <div role="status" style={{ fontSize: '0.8rem', fontWeight: 700, color: '#1e40af' }}>{notice}</div>}
        {loadError && <div role="alert" style={{ fontSize: '0.8rem', fontWeight: 700, color: '#dc2626' }}>{loadError}</div>}
        {!loadError && visible.length === 0 && (
          <p style={{ textAlign: 'center', color: '#94a3b8', fontSize: '0.85rem', padding: '2rem 0' }}>
            {sellers.length === 0 ? 'No sellers found.' : 'No sellers match your search.'}
          </p>
        )}

        {visible.map(seller => {
          const extraAreas = Object.keys(seller.rates).filter(area => area !== ALL_AREAS);
          return (
            <article key={seller.id} style={{ backgroundColor: 'white', borderRadius: '14px', border: '1px solid #e2e8f0', padding: '1rem', display: 'flex', flexWrap: 'wrap', gap: '0.75rem', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                <h2 style={{ margin: 0, fontSize: '0.95rem', color: '#1b2d2a' }}>{seller.store_name}</h2>
                {seller.rates[ALL_AREAS] ? (
                  <div style={{ fontSize: '0.78rem', color: '#475569', lineHeight: 1.6 }}>
                    {ITEM_CLASSES.map(({ code, label }) => (
                      <div key={code}>{label}: {describeRule(seller.rates[ALL_AREAS][code])}</div>
                    ))}
                    {extraAreas.length > 0 && <div style={{ fontWeight: 700 }}>Different in: {extraAreas.map(areaName).join(', ')}</div>}
                  </div>
                ) : (
                  <div style={{ fontSize: '0.78rem', color: '#b45309', fontWeight: 700 }}>No prices set — delivery is free</div>
                )}
              </div>
              <button onClick={() => setEditing(seller)} style={buttonStyle} aria-label={`Edit prices for ${seller.store_name}`}>
                <Pencil size={13} /> Edit prices
              </button>
            </article>
          );
        })}
      </main>

      {editing && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', zIndex: 100, padding: '0.75rem', overflowY: 'auto' }}>
          <div role="dialog" aria-modal="true" aria-label={`Shipping prices for ${editing.store_name}`} style={{ backgroundColor: 'white', borderRadius: '16px', padding: '1rem', width: '100%', maxWidth: '720px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: '0.75rem' }}>
              <h2 style={{ margin: 0, fontSize: '1rem', color: '#1b2d2a' }}>{editing.store_name}</h2>
              <button onClick={() => setEditing(null)} aria-label="Close" style={{ ...buttonStyle, padding: '0 0.75rem' }}>
                <X size={18} />
              </button>
            </div>
            <ShippingPriceGrid key={editing.id} brandColor="#1b2d2a" sellerProfileId={editing.id} onSaved={updateSeller} />
          </div>
        </div>
      )}
    </div>
  );
}
