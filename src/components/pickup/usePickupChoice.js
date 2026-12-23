import { useEffect, useState } from 'react';
import api from '../../services/api';

/**
 * Which cart sellers the buyer can collect from at this PIN code, and which
 * ones they chose to. A choice stops counting as soon as it isn't on offer.
 */
export function usePickupChoice(pincode, sellerIds) {
  const [result, setResult] = useState({ key: '', options: {} });
  const [chosen, setChosen] = useState([]);
  const sellerKey = [...sellerIds].sort().join(',');
  const key = /^\d{6}$/.test(pincode) && sellerKey ? `${pincode}|${sellerKey}` : '';

  useEffect(() => {
    if (!key) return undefined;
    const [requestPincode, requestSellers] = key.split('|');
    const controller = new AbortController();
    api.get('/sellers/self-pickup/options/', {
      params: { pincode: requestPincode, seller_ids: requestSellers },
      signal: controller.signal,
    })
      .then(res => setResult({ key, options: res.data.options || {} }))
      // Delivery is always available, so a failed lookup just offers no pick-up.
      .catch(() => { if (!controller.signal.aborted) setResult({ key, options: {} }); });
    return () => controller.abort();
  }, [key]);

  const options = result.key === key ? result.options : {};
  const pickupSellerIds = chosen.filter(id => options[id]);
  const choose = (sellerId, isPickup) => setChosen(prev => (
    isPickup ? [...new Set([...prev, sellerId])] : prev.filter(id => id !== sellerId)
  ));

  return { options, pickupSellerIds, choose };
}
