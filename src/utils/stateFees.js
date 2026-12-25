// State-wise delivery fees as edited in the delivery settings form:
// { [stateCode]: input text }, holding only states with a fee of their own.

export const MAX_DELIVERY_FEE = 5000;

export function isValidFee(raw) {
  const fee = Number(raw);
  return Number.isInteger(fee) && fee >= 0 && fee <= MAX_DELIVERY_FEE;
}

// Keys stay sorted so retyping a fee doesn't look like an unsaved change.
const sortByStateCode = (entries) =>
  Object.fromEntries([...entries].sort(([first], [second]) => first.localeCompare(second)));

/** Form value for the fees the server sent. */
export function toStateFeeInputs(fees = {}) {
  return sortByStateCode(Object.entries(fees).map(([code, fee]) => [code, String(fee)]));
}

/** A copy of `inputs` with one state's fee changed; blank removes it. */
export function withStateFee(inputs, stateCode, value) {
  const entries = Object.entries(inputs).filter(([code]) => code !== stateCode);
  if (value !== '') entries.push([stateCode, value]);
  return sortByStateCode(entries);
}

/** Code of the first deliverable state with an unusable fee, else null. */
export function findInvalidStateFee(inputs, deliverableCodes) {
  return deliverableCodes.find(code => code in inputs && !isValidFee(inputs[code])) ?? null;
}

/**
 * API payload. Unusable values are left out: validation has already stopped any
 * on a deliverable state, so these sit on unticked (disabled) fields.
 */
export function toStateFeePayload(inputs) {
  return Object.fromEntries(
    Object.entries(inputs).filter(([, raw]) => isValidFee(raw)).map(([code, raw]) => [code, Number(raw)]),
  );
}
