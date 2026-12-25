import { useEffect, useId, useImperativeHandle, useState } from 'react';
import { Trash2 } from 'lucide-react';
import api from '../services/api';
import { useRegion } from '../context/RegionContext';
import { getApiErrorMessage } from '../utils/apiError';
import { REGION_LABELS } from '../utils/deliveryRegion';
import { MAX_DELIVERY_FEE } from '../utils/stateFees';
import {
  ALL_AREAS, ITEM_CLASSES, changedRates, quoteShipping, toRatesForm, toRatesPayload, toRow, validateRates,
} from '../utils/shippingRates';

const REGION_AREAS = Object.keys(REGION_LABELS);
const inputStyle = {
  width: '90px', minHeight: '44px', boxSizing: 'border-box', padding: '0.4rem 0.6rem',
  borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '1rem',
};
const linkButton = {
  minHeight: '44px', background: 'none', border: 'none', padding: '0 0.25rem', cursor: 'pointer',
  fontSize: '0.75rem', fontWeight: 700,
};
const cardStyle = { padding: '0.85rem 1rem', borderRadius: '12px', border: '1px solid #e2e8f0', backgroundColor: 'white' };
const mutedText = { fontSize: '0.72rem', color: '#64748b' };

/**
 * One seller's shipping prices: a row per area (All India, then any region or
 * state that differs), a column per item type, and each box either one price or
 * a price by order value. Used by the seller and, with `sellerProfileId`, by
 * superadmins. `ref.saveIfChanged()` lets a surrounding form save it too.
 */
export default function ShippingPriceGrid({ brandColor, ref, sellerProfileId = null, onSaved }) {
  const endpoint = sellerProfileId
    ? `/sellers/profiles/${sellerProfileId}/shipping-rates/`
    : '/sellers/shipping-rates/';
  const { states } = useRegion();
  const [form, setForm] = useState(null);
  const [savedRates, setSavedRates] = useState({});
  const [loadError, setLoadError] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.get(endpoint)
      .then(res => {
        if (cancelled) return;
        setSavedRates(res.data.rates);
        setForm(toRatesForm(res.data.rates));
      })
      .catch(err => { if (!cancelled) setLoadError(getApiErrorMessage(err, 'Could not load shipping prices.')); });
    return () => { cancelled = true; };
  }, [endpoint]);

  const areaName = area => (
    area === ALL_AREAS ? 'All India' : REGION_LABELS[area] ?? states.find(s => s.code === area)?.name ?? area
  );
  const changes = form ? changedRates(form, savedRates) : {};
  // A store with no prices yet shows ₹0 boxes; that alone isn't an unsaved change
  const untouched = Object.keys(savedRates).length === 0
    && JSON.stringify(form) === JSON.stringify(toRatesForm(savedRates));
  const hasUnsavedChanges = !untouched && Object.keys(changes).length > 0;

  const change = (nextForm) => {
    setForm(nextForm);
    setSaved(false);
    setError(null);
  };
  const changeCell = (area, itemClass, values) =>
    change({ ...form, [area]: { ...form[area], [itemClass]: { ...form[area][itemClass], ...values } } });
  const addArea = area => change({ ...form, [area]: toRow(toRatesPayload(form)[ALL_AREAS]) });
  const removeArea = area => {
    const { [area]: _removed, ...rest } = form;
    change(rest);
  };

  const save = async () => {
    const problem = validateRates(form, areaName);
    if (problem) { setError(problem); return false; }
    setSaving(true);
    setError(null);
    try {
      const res = await api.patch(endpoint, { rates: changes });
      setSavedRates(res.data.rates);
      setForm(toRatesForm(res.data.rates));
      setSaved(true);
      onSaved?.(res.data);
      return true;
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not save shipping prices.'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  useImperativeHandle(ref, () => ({
    saveIfChanged: async () => !hasUnsavedChanges || save(),
  }));

  if (loadError) return <div role="alert" style={{ color: '#dc2626', fontSize: '0.8rem' }}>{loadError}</div>;
  if (!form) return <p style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Loading shipping prices…</p>;

  const areas = [
    ALL_AREAS,
    ...REGION_AREAS.filter(area => area in form),
    ...Object.keys(form).filter(area => area !== ALL_AREAS && !REGION_AREAS.includes(area))
      .sort((a, b) => areaName(a).localeCompare(areaName(b))),
  ];
  const statesToAdd = states.filter(s => !(s.code in form)).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      <div>
        <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#1b2d2a' }}>Shipping prices</div>
        <p style={{ ...mutedText, margin: '0.25rem 0 0' }}>
          Set the All India price, then add a region or state only where it differs. ₹0 means free.
          An order with light and heavy items pays the higher price once.
        </p>
      </div>

      {areas.map(area => (
        <fieldset key={area} style={{ ...cardStyle, margin: 0, minWidth: 0 }}>
          <legend style={{ fontSize: '0.8rem', fontWeight: 800, color: '#1b2d2a', padding: '0 0.3rem' }}>
            {areaName(area)}{area === ALL_AREAS && ' (everywhere else)'}
          </legend>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '0.75rem' }}>
            {ITEM_CLASSES.map(itemClass => (
              <PriceCell
                key={itemClass.code}
                brandColor={brandColor}
                itemClass={itemClass}
                areaLabel={areaName(area)}
                cell={form[area][itemClass.code]}
                onChange={values => changeCell(area, itemClass.code, values)}
              />
            ))}
          </div>
          {area !== ALL_AREAS && (
            <button type="button" onClick={() => removeArea(area)} style={{ ...linkButton, color: '#dc2626', display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
              <Trash2 size={12} /> Remove {areaName(area)} price
            </button>
          )}
        </fieldset>
      ))}

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem' }}>
        {REGION_AREAS.filter(area => !(area in form)).map(area => (
          <button key={area} type="button" onClick={() => addArea(area)} style={{ ...linkButton, border: '1px dashed #cbd5e1', borderRadius: '8px', padding: '0 0.75rem', color: '#475569' }}>
            + {REGION_LABELS[area]} price
          </button>
        ))}
        <select
          aria-label="Add a price for one state"
          value=""
          onChange={e => { if (e.target.value) addArea(e.target.value); }}
          style={{ ...inputStyle, width: 'auto', backgroundColor: 'white', fontSize: '0.8rem' }}
        >
          <option value="">+ Price for one state…</option>
          {statesToAdd.map(state => <option key={state.code} value={state.code}>{state.name}</option>)}
        </select>
      </div>

      <PriceCheck form={form} states={states} isValid={!validateRates(form, areaName)} />

      {error && (
        <div role="alert" style={{ padding: '0.5rem 0.75rem', backgroundColor: '#fef2f2', color: '#dc2626', fontSize: '0.75rem', borderRadius: '6px' }}>{error}</div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={save}
          disabled={saving || !hasUnsavedChanges}
          style={{ minHeight: '44px', padding: '0.6rem 1.25rem', borderRadius: '8px', border: 'none', backgroundColor: brandColor, color: 'white', fontWeight: 700, fontSize: '0.8rem', cursor: saving || !hasUnsavedChanges ? 'default' : 'pointer', opacity: hasUnsavedChanges ? 1 : 0.5 }}
        >
          {saving ? 'Saving…' : 'Save prices'}
        </button>
        {hasUnsavedChanges
          ? <span role="status" style={{ fontSize: '0.75rem', color: '#b45309', fontWeight: 700 }}>Unsaved price changes</span>
          : saved && <span role="status" style={{ fontSize: '0.75rem', color: '#10b981', fontWeight: 700 }}>Saved</span>}
      </div>
    </div>
  );
}

function AmountInput({ label, value, onChange, max }) {
  return (
    <input
      type="number" inputMode="numeric" min="0" max={max} step="1"
      aria-label={label} value={value} onChange={e => onChange(e.target.value)} style={inputStyle}
    />
  );
}

function PriceCell({ brandColor, itemClass, areaLabel, cell, onChange }) {
  const name = `${areaLabel}, ${itemClass.label.toLowerCase()}`;
  const slab = cell.mode === 'slab';
  const amount = (field, label, max) => (
    <AmountInput label={`${name}: ${label}`} value={cell[field]} max={max} onChange={value => onChange({ [field]: value })} />
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', minWidth: 0 }}>
      <div>
        <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#1b2d2a' }}>{itemClass.label}</div>
        <div style={mutedText}>{itemClass.hint}</div>
      </div>
      <div role="group" aria-label={`${name}: how to charge`} style={{ display: 'flex', gap: '0.35rem' }}>
        {[['fixed', 'One price'], ['slab', 'By order value']].map(([mode, label]) => (
          <button
            key={mode} type="button" aria-pressed={cell.mode === mode} onClick={() => onChange({ mode })}
            style={{ minHeight: '44px', padding: '0 0.75rem', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer', border: '1.5px solid', backgroundColor: cell.mode === mode ? brandColor : 'white', color: cell.mode === mode ? 'white' : '#64748b', borderColor: cell.mode === mode ? brandColor : '#e2e8f0' }}
          >{label}</button>
        ))}
      </div>
      {!slab && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', ...mutedText }}>
          ₹ {amount('fee', 'price in rupees', MAX_DELIVERY_FEE)} {cell.fee === '0' && <strong style={{ color: '#10b981' }}>Free</strong>}
        </div>
      )}
      {slab && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', ...mutedText }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.35rem' }}>
            Below ₹ {amount('tier1_max', 'first order value')} pay ₹ {amount('tier1_fee', 'price below the first order value', MAX_DELIVERY_FEE)}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.35rem' }}>
            Below ₹ {amount('tier2_max', 'second order value')} pay ₹ {amount('tier2_fee', 'price below the second order value', MAX_DELIVERY_FEE)}
          </div>
          <div style={{ color: '#10b981', fontWeight: 700 }}>₹{cell.tier2_max || '…'} and above: free</div>
          <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minHeight: '44px' }}>
            <input type="checkbox" checked={cell.show_nudge_products} onChange={e => onChange({ show_nudge_products: e.target.checked })} style={{ accentColor: brandColor }} />
            Suggest more products in the cart to reach free shipping
          </label>
        </div>
      )}
    </div>
  );
}

/** "What would a buyer pay?" — answers from the boxes as they are being edited. */
function PriceCheck({ form, states, isValid }) {
  const id = useId();
  const [stateCode, setStateCode] = useState('');
  const [itemType, setItemType] = useState('light');
  const [orderValue, setOrderValue] = useState('500');
  const state = states.find(s => s.code === stateCode);
  const classes = itemType === 'both' ? ['light', 'heavy'] : [itemType];
  const fee = state && isValid
    ? quoteShipping(toRatesPayload(form), { stateCode, region: state.region }, classes, Number(orderValue)).fee
    : null;
  const selectStyle = { ...inputStyle, width: 'auto', backgroundColor: 'white', fontSize: '0.8rem' };

  return (
    <div style={{ ...cardStyle, backgroundColor: '#f8fafc' }}>
      <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#1b2d2a', marginBottom: '0.5rem' }}>Check what a buyer pays</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
        <select aria-label="Buyer's state" value={stateCode} onChange={e => setStateCode(e.target.value)} style={selectStyle}>
          <option value="">Choose a state…</option>
          {[...states].sort((a, b) => a.name.localeCompare(b.name)).map(s => <option key={s.code} value={s.code}>{s.name}</option>)}
        </select>
        <select aria-label="Items ordered" value={itemType} onChange={e => setItemType(e.target.value)} style={selectStyle}>
          <option value="light">Light items</option>
          <option value="heavy">Heavy items</option>
          <option value="both">Light and heavy</option>
        </select>
        <label htmlFor={id} style={mutedText}>Order ₹</label>
        <input id={id} type="number" inputMode="numeric" min="0" value={orderValue} onChange={e => setOrderValue(e.target.value)} style={inputStyle} />
        <output aria-live="polite" style={{ fontSize: '0.85rem', fontWeight: 800, color: '#1b2d2a' }}>
          {fee !== null && (fee === 0 ? 'Shipping: free' : `Shipping: ₹${fee}`)}
        </output>
      </div>
    </div>
  );
}
