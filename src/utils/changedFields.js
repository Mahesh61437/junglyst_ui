// Send only what was edited, so saving a form that has been open for a while
// doesn't undo someone else's newer changes to the other fields.
export function changedFields(current, saved) {
  return Object.fromEntries(
    Object.entries(current).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(saved[key])),
  );
}
