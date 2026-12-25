// Shipping price table rules and the form that edits it.
// The fee rules mirror junglyst_backend/sellers/rates.py — change both together.
import { MAX_DELIVERY_FEE } from './stateFees.js';

export const ALL_AREAS = 'all';
export const ITEM_CLASSES = [
  { code: 'light', label: 'Light items', hint: 'Plants, moss, isopods' },
  { code: 'heavy', label: 'Heavy items', hint: 'Rocks, substrate, hardscape' },
];
const TIER_FIELDS = ['tier1_max', 'tier1_fee', 'tier2_max', 'tier2_fee'];
const MAX_ORDER_VALUE = 1_000_000;

export function itemClasses(itemCategory) {
  if (itemCategory === 'hybrid') return ['light', 'heavy'];
  return itemCategory === 'heavy' ? ['heavy'] : ['light'];
}

export function ruleFee(rule, subtotal) {
  if (rule.fee !== undefined) return rule.fee;
  if (subtotal < rule.tier1_max) return rule.tier1_fee;
  if (subtotal < rule.tier2_max) return rule.tier2_fee;
  return 0;
}

function ruleFor(table, area, itemClass) {
  for (const code of [area?.stateCode, area?.region, ALL_AREAS]) {
    const rule = table?.[code]?.[itemClass];
    if (rule) return rule;
  }
  return null;
}

/**
 * The price for an order holding these item classes: the higher one, charged once.
 * `rule` is the one that set it; `mixed` when the classes follow different rules.
 */
export function quoteShipping(table, area, classes, subtotal) {
  const rules = [...classes].map(itemClass => ruleFor(table, area, itemClass)).filter(Boolean);
  let fee = 0;
  let rule = rules[0] ?? null;
  for (const candidate of rules) {
    const amount = ruleFee(candidate, subtotal);
    if (amount > fee) { fee = amount; rule = candidate; }
  }
  const mixed = new Set(rules.map(r => JSON.stringify(r))).size > 1;
  return { fee, rule, mixed };
}

/** True when the price depends on a part of the address the buyer hasn't given. */
export function needsArea(table, area) {
  const codes = Object.keys(table || {}).filter(code => code !== ALL_AREAS);
  const pricedByState = codes.some(code => code === code.toUpperCase());
  const pricedByRegion = codes.some(code => code === code.toLowerCase());
  return (pricedByState && !area?.stateCode) || (pricedByRegion && !area?.region);
}

// ── Editing ──────────────────────────────────────────────────────────────────

export function toCell(rule) {
  const slab = !!rule && rule.fee === undefined;
  return {
    mode: slab ? 'slab' : 'fixed',
    fee: slab ? '' : String(rule?.fee ?? 0),
    ...Object.fromEntries(TIER_FIELDS.map(field => [field, slab ? String(rule[field]) : ''])),
    show_nudge_products: rule?.show_nudge_products ?? true,
  };
}

export const toRow = (rules) =>
  Object.fromEntries(ITEM_CLASSES.map(({ code }) => [code, toCell(rules?.[code])]));

/** { area: { light: cell, heavy: cell } }, always with an All India row. */
export function toRatesForm(rates) {
  const areas = new Set([ALL_AREAS, ...Object.keys(rates || {})]);
  return Object.fromEntries([...areas].map(area => [area, toRow(rates?.[area])]));
}

function toRule(cell) {
  if (cell.mode === 'fixed') return { fee: Number(cell.fee) };
  return {
    ...Object.fromEntries(TIER_FIELDS.map(field => [field, Number(cell[field])])),
    show_nudge_products: cell.show_nudge_products,
  };
}

const toAreaPayload = (row) =>
  Object.fromEntries(ITEM_CLASSES.map(({ code }) => [code, toRule(row[code])]));

export const toRatesPayload = (form) =>
  Object.fromEntries(Object.entries(form).map(([area, row]) => [area, toAreaPayload(row)]));

/** Only the areas that differ from what was loaded; null removes an area. */
export function changedRates(form, savedRates) {
  const changes = {};
  const current = toRatesPayload(form);
  const before = toRatesPayload(toRatesForm(savedRates));
  for (const [area, rules] of Object.entries(current)) {
    const unsaved = !savedRates?.[area];
    if (unsaved || JSON.stringify(rules) !== JSON.stringify(before[area])) changes[area] = rules;
  }
  for (const area of Object.keys(savedRates || {})) {
    if (!(area in form)) changes[area] = null;
  }
  return changes;
}

const isWholeNumber = (value, min, max) =>
  /^\d+$/.test(String(value).trim()) && Number(value) >= min && Number(value) <= max;

function cellError(cell) {
  const price = `a whole number of rupees from ₹0 to ₹${MAX_DELIVERY_FEE}`;
  if (cell.mode === 'fixed') {
    return isWholeNumber(cell.fee, 0, MAX_DELIVERY_FEE) ? null : `enter ${price}.`;
  }
  const valid = isWholeNumber(cell.tier1_max, 1, MAX_ORDER_VALUE) && isWholeNumber(cell.tier2_max, 1, MAX_ORDER_VALUE)
    && isWholeNumber(cell.tier1_fee, 0, MAX_DELIVERY_FEE) && isWholeNumber(cell.tier2_fee, 0, MAX_DELIVERY_FEE);
  if (!valid) return `fill in both order values, and prices as ${price}.`;
  return Number(cell.tier2_max) > Number(cell.tier1_max)
    ? null
    : 'the second order value must be higher than the first.';
}

export function validateRates(form, areaName) {
  for (const [area, row] of Object.entries(form)) {
    for (const { code, label } of ITEM_CLASSES) {
      const problem = cellError(row[code]);
      if (problem) return `${areaName(area)}, ${label.toLowerCase()}: ${problem}`;
    }
  }
  return null;
}
