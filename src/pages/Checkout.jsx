import { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useCart } from '../context/CartContext';
import { useAuth } from '../context/AuthContext';
import { OrderService } from '../services/OrderService';
import { CartService } from '../services/CartService';
import api from '../services/api';
import { ShieldCheck, ArrowLeft, Leaf, ChevronRight, Info, Trash2, Package, Truck, Calendar, Store, Tag, X } from 'lucide-react';
import { getImageUrl } from '../utils/imageUtils';
import { useRegion } from '../context/RegionContext';
import { findState } from '../utils/deliveryRegion';
import { load } from '@cashfreepayments/cashfree-js';
import PickupChoice from '../components/pickup/PickupChoice';
import { usePickupChoice } from '../components/pickup/usePickupChoice';
import { applyPickup, shippingLabel } from '../utils/pickup';
import { shippingFeeLabel } from '../utils/shippingFee';
import { trackEvent, trackCheckoutInitiated } from '../utils/analytics';

function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(true));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export default function Checkout() {
  const { cart, cartId, clearCart, removeItem, updateItemQuantity, fetchCart, checkPincode, setAddressArea, pincodeResult } = useCart();
  const {
    states: regionStates, stateCode: shoppingStateCode, stateName: shoppingStateName, selectState,
  } = useRegion();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [addresses, setAddresses] = useState([]);
  const [selectedAddressId, setSelectedAddressId] = useState(null);
  const [saveAddress, setSaveAddress] = useState(false);
  const [isDefault, setIsDefault] = useState(false);
  const [shipping, setShipping] = useState({
    full_name: '', email: '', phone: '',
    address_line1: '', address_line2: '',
    city: '', state: '', pincode: ''
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [showGuestConfirm, setShowGuestConfirm] = useState(false);
  const [showStockConfirm, setShowStockConfirm] = useState(false);
  // Set once the buyer accepts proceeding without the unfulfillable items.
  // A ref, not state, so the re-submit fired from the modal sees it immediately.
  const stockConfirmed = useRef(false);
  const [verifying, setVerifying] = useState(false); // polling overlay state
  // Coupon: `coupon` holds the server's priced preview for the current cart.
  // Any cart change re-validates it (see effect below) so the summary never
  // shows a discount the backend would reject at checkout.
  const [couponInput, setCouponInput] = useState('');
  const [coupon, setCoupon] = useState(null);
  const [couponError, setCouponError] = useState(null);
  const [couponLoading, setCouponLoading] = useState(false);
  // Ref to prevent empty-cart guard from redirecting to /cart after order is placed
  const orderPlaced = useRef(false);
  // Gateway order IDs stored so polling can query status after modal closes
  const pendingGatewayId = useRef({ cashfree: null, razorpay: null });

  // Buyers in the pick-up area may collect from some sellers instead of paying delivery.
  const {
    options: pickupOptions, pickupSellerIds, choose: choosePickup,
  } = usePickupChoice((shipping.pincode || '').trim(), Object.keys(cart?.seller_groups || {}));
  // The cart as this order will be charged.
  const orderCart = applyPickup(cart, pickupSellerIds);
  const sellerGroups = orderCart?.seller_groups || {};
  const sellerShippingLines = Object.entries(sellerGroups).map(([sellerId, group]) => ({
    sellerId,
    storeName: group.seller?.store_name || group.seller?.seller_profile?.store_name || group.seller?.full_name || 'Curator',
    label: pickupSellerIds.includes(sellerId) ? 'SELF PICK-UP' : shippingFeeLabel(group.shipping_fee, group.shipping_pending),
    isFree: group.shipping_fee === 0 && !group.shipping_pending,
  }));
  const allPickup = pickupSellerIds.length > 0 && pickupSellerIds.length === Object.keys(sellerGroups).length;
  const deliveryBlocked = cart?.delivery_blocked;
  // Rows the server cart still holds but stock can't fulfil. They never appear in
  // seller_groups, so they must be listed separately here — checkout posts
  // cart_id and the backend rejects the whole cart over them with a 400.
  const outOfStockItems = cart?.unavailable_items || [];
  // Re-confirm whenever the excluded set changes — a consent given against a
  // different set of items (and a different total) is not consent for this one.
  const stockSignature = outOfStockItems
    .map(i => `${i.id}:${i.quantity}:${i.available_stock}`)
    .join('|');

  // The rows an order would actually cover — exactly what the summary prices.
  // Shared by the coupon preview and checkout so both see the same set.
  const getOrderableItems = () => (cart?.items || []).filter(
    item => item.variant?.id && item.quantity >= 1 && !item.unavailable
  );
  const buildCartPayload = (orderableItems, currentCartId) => {
    if (currentCartId) {
      const rowIds = orderableItems
        .map(item => item.id)
        .filter(id => id && !String(id).startsWith('temp-'));
      return rowIds.length > 0 ? { cart_id: currentCartId, item_ids: rowIds } : { cart_id: currentCartId };
    }
    return { items: orderableItems.map(item => ({ variant_id: item.variant.id, quantity: item.quantity })) };
  };

  const applyCoupon = async (code) => {
    const trimmed = (code || '').trim();
    if (!trimmed) return;
    setCouponLoading(true);
    setCouponError(null);
    try {
      const payload = {
        code: trimmed,
        ...buildCartPayload(getOrderableItems(), cartId || cart?.id),
      };
      if (!user && shipping.email) payload.guest_email = shipping.email;
      const data = await CartService.applyCoupon(payload);
      setCoupon(data);
      setCouponInput(data.code);
      trackEvent('coupon_applied', { code: data.code, discount: parseFloat(data.discount_amount) });
    } catch (err) {
      setCoupon(null);
      setCouponError(err.response?.data?.error || 'Could not apply this coupon.');
    } finally {
      setCouponLoading(false);
    }
  };
  const removeCoupon = () => { setCoupon(null); setCouponInput(''); setCouponError(null); };

  // Re-price the applied coupon whenever the orderable set or quantities move.
  const cartSignature = getOrderableItems().map(i => `${i.variant.id}:${i.quantity}`).join('|');
  useEffect(() => {
    if (!coupon) return;
    const code = coupon.code;
    (async () => {
      if (!cartSignature) removeCoupon();
      else await applyCoupon(code);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartSignature]);

  const discountAmount = coupon ? parseFloat(coupon.discount_amount) : 0;
  const payableTotal = Math.max(0, (orderCart?.grand_total || 0) - discountAmount);

  // Fire checkout_initiated once when user lands on checkout with a valid cart
  useEffect(() => {
    if (cart?.items?.length) {
      trackCheckoutInitiated({ value: cart.grand_total, numItems: cart.items.length });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-pull the server cart on mount. Checkout posts cart_id, so the backend
  // charges whatever the DB holds — the locally cached snapshot (localStorage,
  // or state left over from an earlier page) must not be what we price and
  // display. Stock also moves between add-to-cart and checkout.
  useEffect(() => {
    if (user) fetchCart();
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    stockConfirmed.current = false;
  }, [stockSignature]);

  // Fetch saved addresses; pre-fill form from default or profile
  useEffect(() => {
    if (!user) {
      // Guest: no pre-fill needed
      return;
    }
    api.get('/shipping/addresses/')
      .then(res => {
        const list = res.data.results ?? (Array.isArray(res.data) ? res.data : []);
        setAddresses(list);
        if (list.length > 0) {
          const def = list.find(a => a.is_default) || list[0];
          setSelectedAddressId(def.id);
          setShipping({ ...def });
        } else {
          // First-time user: pre-fill from profile
          setShipping(prev => ({
            ...prev,
            full_name: user.full_name || '',
            email: user.email || '',
            phone: user.phone || '',
          }));
        }
      })
      .catch(() => {
        setShipping(prev => ({
          ...prev,
          full_name: user.full_name || '',
          email: user.email || '',
          phone: user.phone || '',
        }));
      });
  }, [user]);

  // Re-check the cart against the delivery address, not just the region picked
  // in the navbar: sellers who don't deliver there drop into "Not included in
  // this order" before the buyer pays. The State field gives the state (for
  // sellers' excluded states) and a provisional region; a complete pincode then
  // decides the region and re-checks serviceability. The server repeats this
  // check when the order is placed.
  const addressPincode = (shipping.pincode || '').trim();
  const addressState = shipping.state;
  useEffect(() => {
    const state = findState(regionStates, addressState);
    setAddressArea(state ? { region: state.region, stateCode: state.code, stateName: state.name } : null);
    if (/^\d{6}$/.test(addressPincode)) checkPincode(addressPincode);
  }, [addressPincode, addressState, regionStates, checkPincode, setAddressArea]);

  // Leaving checkout: fall back to the area picked in the navbar.
  useEffect(() => () => setAddressArea(null), [setAddressArea]);

  // A PIN code from another state would ship (and be checked) somewhere other
  // than the address the buyer chose — flag it and block the order.
  const addressStateInfo = findState(regionStates, addressState);
  const pincodeStates = pincodeResult?.pincode === addressPincode ? (pincodeResult.states || []) : [];
  const pincodeStateMismatch = !!addressStateInfo && pincodeStates.length > 0
    && !pincodeStates.includes(addressStateInfo.code);
  const pincodeMismatchMessage = pincodeStateMismatch
    ? `PIN code ${addressPincode} is in ${pincodeStates.map(code => findState(regionStates, code)?.name || code).join(' / ')}, not ${addressStateInfo.name}. Please check your state or PIN code.`
    : null;
  // Shopping location (navbar) and delivery address in different states: the
  // order is checked for the address, so say so rather than surprise the buyer.
  const shipsOutsideShoppingLocation = !!addressStateInfo && !!shoppingStateCode
    && addressStateInfo.code !== shoppingStateCode && !pincodeStateMismatch;

  // ── Payment status polling (handles UPI in-processing / modal-close edge case) ──
  const startPolling = async (gatewayType, gatewayId) => {
    setVerifying(true);
    orderPlaced.current = true;
    const param = gatewayType === 'cashfree' ? 'cashfree_order_id' : 'razorpay_order_id';

    // Immediate first check — handles the common "user cancelled the modal"
    // case in one round-trip instead of waiting for the 3s interval to tick.
    try {
      const res = await api.get(`/orders/payment-status/?${param}=${gatewayId}`);
      const { status: pStatus, order } = res.data;
      if (pStatus === 'success') {
        clearCart();
        try { sessionStorage.setItem('junglyst_last_order', JSON.stringify(order)); } catch { }
        navigate('/checkout/success', { state: { order } });
        return;
      }
      if (pStatus === 'cancelled') {
        orderPlaced.current = false;
        setVerifying(false);
        trackEvent('payment_failed', { reason: 'user_cancelled', gateway: gatewayType });
        navigate('/checkout/failure', { state: { error: 'Payment was cancelled. You can retry from your cart.' } });
        return;
      }
      if (pStatus === 'failed') {
        orderPlaced.current = false;
        setVerifying(false);
        trackEvent('payment_failed', { reason: 'declined', gateway: gatewayType });
        navigate('/checkout/failure', { state: { error: 'Payment was declined. Please try a different payment method.' } });
        return;
      }
      // 'processing' — payment is in flight (UPI collect/QR completed out-of-band).
      // Fall through to the long poll below.
    } catch {
      // Network error on first check — fall through to the long poll, which
      // will retry and eventually time out with a clear message.
    }

    const MAX_ATTEMPTS = 30; // 30 × 3s = 90 seconds
    let attempts = 0;
    const interval = setInterval(async () => {
      attempts++;
      try {
        const res = await api.get(`/orders/payment-status/?${param}=${gatewayId}`);
        const { status: pStatus, order } = res.data;
        if (pStatus === 'success') {
          clearInterval(interval);
          clearCart();
          try { sessionStorage.setItem('junglyst_last_order', JSON.stringify(order)); } catch { }
          navigate('/checkout/success', { state: { order } });
        } else if (pStatus === 'failed' || pStatus === 'cancelled') {
          clearInterval(interval);
          orderPlaced.current = false;
          setVerifying(false);
          trackEvent('payment_failed', { reason: pStatus === 'cancelled' ? 'user_cancelled' : 'declined', gateway: gatewayType });
          const msg = pStatus === 'cancelled'
            ? 'Payment was cancelled. You can retry from your cart.'
            : 'Payment was declined. Please try a different payment method.';
          navigate('/checkout/failure', { state: { error: msg } });
        } else if (attempts >= MAX_ATTEMPTS) {
          clearInterval(interval);
          orderPlaced.current = false;
          setVerifying(false);
          navigate('/checkout/failure', { state: { error: 'Payment status is taking longer than expected. Please check My Orders or contact support.' } });
        }
      } catch {
        if (attempts >= MAX_ATTEMPTS) {
          clearInterval(interval);
          orderPlaced.current = false;
          setVerifying(false);
          navigate('/checkout/failure', { state: { error: 'Could not verify payment status. Please check My Orders or contact support.' } });
        }
      }
    }, 3000);
  };

  if (!orderPlaced.current && (!cart || !cart.items || cart.items.length === 0)) {
    navigate('/cart');
    return null;
  }

  const handleAddressSelect = (addr) => {
    setSelectedAddressId(addr.id);
    setShipping({ ...addr });
  };

  const handleNewAddress = () => {
    setSelectedAddressId(null);
    setShipping({
      full_name: user?.full_name || '',
      email: user?.email || '',
      phone: user?.phone || '',
      address_line1: '', address_line2: '', city: '', state: '', pincode: ''
    });
    setSaveAddress(false);
    setIsDefault(false);
  };

  // Editing a selected saved address turns it into a one-time address: checkout
  // sends saved addresses by id, so edits would otherwise be silently ignored.
  const f = (field) => e => {
    setShipping(prev => ({ ...prev, [field]: e.target.value }));
    if (selectedAddressId) setSelectedAddressId(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);

    if (pincodeStateMismatch) {
      setError(pincodeMismatchMessage);
      return;
    }

    // Items stock can't fulfil are excluded from this order. Never do that
    // silently — show exactly what drops out and what the order costs without
    // them (removing items can push a seller back over a shipping slab), and
    // let the buyer decide before anything is charged.
    if (outOfStockItems.length > 0 && !stockConfirmed.current) {
      setShowStockConfirm(true);
      return;
    }

    if (!user && !showGuestConfirm) {
      setShowGuestConfirm(true);
      return;
    }
    setShowGuestConfirm(false);

    if (deliveryBlocked) {
      setError("Delivery is not available for your selected address. Please update the address or contact support.");
      return;
    }

    setLoading(true);
    trackEvent('payment_initiated', { value: cart?.grand_total, num_items: cart?.items?.length, gateway: 'pending' });
    try {
      let checkoutAddressId = selectedAddressId;

      // Save new address if checkbox is ticked
      if (user && !selectedAddressId && saveAddress) {
        if (addresses.length >= 5) {
          setError('You have 5 saved addresses (the maximum). Uncheck "Save address" to use a one-time address.');
          setLoading(false);
          return;
        }
        const res = await api.post('/shipping/addresses/', { ...shipping, is_default: isDefault });
        checkoutAddressId = res.data.id;
      }

      // Try to resolve backend cart ID for logged-in users
      let currentCartId = cartId || cart.id;
      if (!currentCartId && user) {
        try {
          const cartRes = await api.get('/cart/');
          currentCartId = cartRes.data.id;
        } catch { }
      }

      // The rows this order actually covers — exactly what the summary above
      // priced. Anything the UI excluded (no variant details, or a quantity
      // stock can't fulfil) is left out of both paths.
      const orderableItems = getOrderableItems();

      if (orderableItems.length === 0) {
        setError('None of your cart items are available to order right now. Please update your cart and try again.');
        setLoading(false);
        return;
      }

      // Cart: prefer backend cart_id (+ explicit row ids, so the server orders
      // and prices the same set the buyer just confirmed), else inline items.
      const checkoutData = buildCartPayload(orderableItems, currentCartId);
      // Only the code travels — the server re-prices the discount itself.
      if (coupon) checkoutData.coupon_code = coupon.code;

      // Address
      if (user && checkoutAddressId) {
        checkoutData.address_id = checkoutAddressId;
      } else {
        // Guest OR logged-in user using a one-time address
        checkoutData.guest_info = {
          email: shipping.email,
          phone: shipping.phone,
          address: shipping,
        };
      }

      if (shipping.pincode) {
        checkoutData.pincode = shipping.pincode;
      }
      if (pickupSellerIds.length > 0) checkoutData.pickup_seller_ids = pickupSellerIds;

      const response = await OrderService.checkout(checkoutData);
      const { order, razorpay_order_id, amount, mock_payment, gateway } = response;

      if (mock_payment) {
        await clearCart();
        try { sessionStorage.setItem('junglyst_last_order', JSON.stringify(order)); } catch { }
        navigate('/checkout/success', { state: { order } });
        return;
      }

      if (gateway === 'razorpay') {
        const ok = await loadRazorpayScript();
        if (!ok) throw new Error('Failed to load Razorpay. Please refresh and try again.');

        const { razorpay_order_id, razorpay_key_id, amount, currency } = response;
        const rzpAmount = Math.round(parseFloat(amount) * 100);
        // Store gateway ID for polling if modal closes during processing
        pendingGatewayId.current.razorpay = razorpay_order_id;

        const options = {
          key: razorpay_key_id,
          amount: rzpAmount,
          currency: currency || 'INR',
          order_id: razorpay_order_id,
          name: 'JungLyst',
          description: 'Order payment',
          // Use Razorpay's default checkout — natively renders UPI (VPA input,
          // QR, intent apps), Cards, Net Banking, and Wallets. Custom
          // config.display.blocks was collapsing UPI to QR-only on desktop.
          handler: async function (rzpRes) {
            // Mark order placed immediately so the empty-cart guard
            // doesn't redirect to /cart while verifyPayment runs
            orderPlaced.current = true;
            setLoading(true);
            try {
              const response = await OrderService.verifyPayment({
                gateway: 'razorpay',
                razorpay_order_id: rzpRes.razorpay_order_id,
                razorpay_payment_id: rzpRes.razorpay_payment_id,
                razorpay_signature: rzpRes.razorpay_signature,
              });
              clearCart();
              try { sessionStorage.setItem('junglyst_last_order', JSON.stringify(response.order)); } catch { }
              navigate('/checkout/success', { state: { order: response.order } });
            } catch (e) {
              console.error('Razorpay verify failed:', e);
              orderPlaced.current = false;
              setVerifying(false);
              navigate('/checkout/failure', { state: { error: 'Payment verified but order confirmation failed. Please contact support.' } });
            }
          },
          modal: {
            ondismiss: function () {
              // Handler (success) or payment.failed already navigated — bail.
              if (orderPlaced.current) return;
              orderPlaced.current = true; // prevent double-nav from late callbacks
              setLoading(false);
              trackEvent('payment_failed', { reason: 'user_cancelled', gateway: 'razorpay' });
              navigate('/checkout/failure', { state: { error: 'Payment was cancelled. You can retry from your cart.' } });
            }
          },
          prefill: {
            name: shipping.full_name,
            email: shipping.email,
            contact: shipping.phone,
          },
          theme: { color: '#1b2d2a' }
        };

        const rzp = new window.Razorpay(options);
        rzp.on('payment.failed', function () {
          orderPlaced.current = true; // prevent ondismiss from double-navigating
          setLoading(false);
          trackEvent('payment_failed', { reason: 'gateway_failed', gateway: 'razorpay' });
          navigate('/checkout/failure', { state: { error: 'Payment failed. Please try a different payment method or retry.' } });
        });
        rzp.open();
        return;
      }

      const { payment_session_id, cashfree_order_id } = response;
      if (!payment_session_id) throw new Error('Payment session could not be created. Please try again.');
      // Store gateway ID for polling if modal closes during processing
      pendingGatewayId.current.cashfree = cashfree_order_id;

      // Initialize Cashfree
      const mode = (import.meta.env.VITE_CASHFREE_MODE || 'sandbox').toLowerCase();
      const appId = import.meta.env.VITE_CASHFREE_APP_ID;
      console.log('[CHECKOUT] Loading Cashfree SDK with mode:', mode, 'appId:', appId);
      const cashfree = await load({
        mode: mode,
        appId: appId
      });

      if (!cashfree) throw new Error('Payment SDK could not be initialized. Please refresh and try again.');

      // Hosted checkout with multiple payment methods
      const checkoutOptions = {
        paymentSessionId: payment_session_id,
        redirectTarget: "_modal",
        components: ["order-details", "card", "netbanking", "upi", "wallet"],
      };

      cashfree.checkout(checkoutOptions).then((result) => {
        if (result.error) {
          console.error('[CHECKOUT] Cashfree error:', result.error);
          setLoading(false);
          trackEvent('payment_failed', { reason: result.error?.message || 'not_completed', gateway: 'cashfree' });
          navigate('/checkout/failure', { state: { error: result.error?.message || 'Payment was not completed. Please try again.' } });
        } else if (result.paymentDetails) {
          orderPlaced.current = true;
          setVerifying(true); // show blocking overlay while we confirm with backend
          OrderService.verifyPayment({
            cashfree_order_id: cashfree_order_id,
          }).then((response) => {
            clearCart();
            try { sessionStorage.setItem('junglyst_last_order', JSON.stringify(response.order)); } catch { }
            navigate('/checkout/success', { state: { order: response.order } });
          }).catch(() => {
            orderPlaced.current = false;
            setVerifying(false);
            navigate('/checkout/failure', { state: { error: 'Payment was received but order confirmation failed. Please contact support.' } });
          });
        } else {
          // Modal closed without success or error — payment may still be processing
          const cfId = pendingGatewayId.current.cashfree;
          if (cfId) {
            startPolling('cashfree', cfId);
          } else {
            setLoading(false);
          }
        }
      }).catch((error) => {
        console.error('[CHECKOUT] Cashfree checkout error:', error);
        setLoading(false);
        navigate('/checkout/failure', { state: { error: error?.message || 'Payment could not be initialized. Please try again.' } });
      });
    } catch (err) {
      console.error('Checkout failed:', err);
      if (err.response?.data?.coupon_error) {
        // Coupon stopped being valid between preview and checkout — drop it so
        // the buyer sees the real total before retrying.
        setCoupon(null);
        setCouponError(err.response.data.error);
      }
      setError(err.response?.data?.error || err.message || 'Something went wrong. Please try again.');
      // A 400 means the server cart disagrees with what we're showing (stock
      // moved, a row we pruned locally is still there). Re-pull so the offending
      // item becomes visible and removable instead of rejecting on every retry.
      if (err.response?.status === 400 && user) fetchCart();
    } finally {
      setLoading(false);
    }
  };

  const inputStyle = {
    width: '100%', padding: '0.85rem', borderRadius: '10px',
    border: '1px solid #e2e8f0', fontSize: '0.9rem', fontFamily: 'inherit',
    outline: 'none', boxSizing: 'border-box'
  };
  const labelStyle = {
    display: 'block', fontSize: '0.65rem', fontWeight: 800,
    textTransform: 'uppercase', letterSpacing: '0.08em',
    color: '#64748b', marginBottom: '0.5rem'
  };

  return (
    <>
    <div className="container" style={{ padding: '4rem 1rem 10rem' }}>

      {/* ── Payment Verifying Overlay ── */}
      {verifying && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9999,
          backgroundColor: 'rgba(27, 45, 42, 0.92)',
          display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center', gap: '1.5rem',
          backdropFilter: 'blur(8px)',
        }}>
          {/* Spinner */}
          <div style={{
            width: '64px', height: '64px', borderRadius: '50%',
            border: '4px solid rgba(255,255,255,0.15)',
            borderTopColor: '#a3c4a8',
            animation: 'spin 0.9s linear infinite',
          }} />
          <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
          <div style={{ textAlign: 'center' }}>
            <p style={{ color: 'white', fontWeight: 800, fontSize: '1.2rem', margin: 0 }}>
              Verifying your payment…
            </p>
            <p style={{ color: 'rgba(255,255,255,0.55)', fontSize: '0.82rem', marginTop: '0.5rem' }}>
              Please don't close this page. This may take up to 90 seconds.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', opacity: 0.5 }}>
            <ShieldCheck size={14} color="#a3c4a8" />
            <span style={{ color: '#a3c4a8', fontSize: '0.72rem' }}>
              {pendingGatewayId.current.razorpay ? 'Secured by Razorpay' : 'Secured by Cashfree Payments'}
            </span>
          </div>
        </div>
      )}
      <div style={{ marginBottom: '3rem' }}>
        <Link to="/cart" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.7rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.1em', textDecoration: 'none' }}>
          <ArrowLeft size={14} /> Back to Collection
        </Link>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 380px), 1fr))', gap: 'clamp(1.5rem, 4vw, 4rem)', alignItems: 'start' }}>

        {/* ── Left: Form ── */}
        <div className="slide-up">
          <form id="checkout-form" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>

            {/* Section 1: Delivery */}
            <section style={{ backgroundColor: 'white', padding: '2.5rem', borderRadius: '24px', border: '1px solid #f1f5f9' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '2rem' }}>
                <div style={{ width: '32px', height: '32px', borderRadius: '50%', backgroundColor: '#f0f4f0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.8rem', fontWeight: 900, color: '#1b2d2a' }}>1</div>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 700, fontFamily: 'var(--font-serif)', margin: 0 }}>Delivery Details</h3>
              </div>

              {/* Saved address quick-fill chips */}
              {user && addresses.length > 0 && (
                <div style={{ marginBottom: '2rem' }}>
                  <p style={labelStyle}>Quick-fill from saved address</p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                    {addresses.map(addr => (
                      <button
                        key={addr.id}
                        type="button"
                        onClick={() => handleAddressSelect(addr)}
                        style={{
                          padding: '0.45rem 1rem', borderRadius: '20px', cursor: 'pointer',
                          border: selectedAddressId === addr.id ? '2px solid #1b2d2a' : '1px solid #e2e8f0',
                          backgroundColor: selectedAddressId === addr.id ? '#f0fdf4' : 'white',
                          fontSize: '0.78rem', fontWeight: selectedAddressId === addr.id ? 800 : 600,
                          color: selectedAddressId === addr.id ? '#1b2d2a' : '#64748b',
                          transition: 'all 0.15s'
                        }}
                      >
                        {addr.full_name}{addr.is_default ? ' · Default' : ''}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={handleNewAddress}
                      style={{
                        padding: '0.45rem 1rem', borderRadius: '20px', cursor: 'pointer',
                        border: !selectedAddressId ? '2px solid #1b2d2a' : '1px dashed #cbd5e1',
                        backgroundColor: !selectedAddressId ? '#f8fafc' : 'white',
                        fontSize: '0.78rem', fontWeight: !selectedAddressId ? 800 : 600,
                        color: !selectedAddressId ? '#1b2d2a' : '#94a3b8',
                        transition: 'all 0.15s'
                      }}
                    >
                      + New Address
                    </button>
                  </div>
                </div>
              )}

              {/* Always-visible form */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))', gap: '1.25rem', marginBottom: '1.25rem' }}>
                <div>
                  <label style={labelStyle}>Full Name <span style={{ color: '#ef4444' }}>*</span></label>
                  <input required type="text" placeholder="Pavan Kumar" value={shipping.full_name} onChange={f('full_name')} style={inputStyle} />
                </div>
                <div>
                  <label style={labelStyle}>Mobile <span style={{ color: '#ef4444' }}>*</span></label>
                  <input required type="tel" placeholder="+91 12345 67890" value={shipping.phone} onChange={f('phone')} style={inputStyle} />
                </div>
              </div>

              <div style={{ marginBottom: '1.25rem' }}>
                <label style={labelStyle}>Email <span style={{ color: '#ef4444' }}>*</span></label>
                <input required type="email" placeholder="collector@email.com" value={shipping.email} onChange={f('email')} style={inputStyle} />
              </div>

              <div style={{ marginBottom: '1.25rem' }}>
                <label style={labelStyle}>Address Line 1 <span style={{ color: '#ef4444' }}>*</span></label>
                <input required placeholder="House / flat no., street, landmark" value={shipping.address_line1} onChange={f('address_line1')} style={inputStyle} />
              </div>

              <div style={{ marginBottom: '1.25rem' }}>
                <label style={labelStyle}>Address Line 2 <span style={{ color: '#64748b', fontWeight: 600, textTransform: 'none', letterSpacing: 0, fontSize: '0.65rem' }}>(Optional)</span></label>
                <input placeholder="Apartment, suite, area, etc." value={shipping.address_line2} onChange={f('address_line2')} style={inputStyle} />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 110px), 1fr))', gap: '1.25rem' }}>
                <div>
                  <label style={labelStyle}>City <span style={{ color: '#ef4444' }}>*</span></label>
                  <input required value={shipping.city} onChange={f('city')} style={inputStyle} />
                </div>
                <div>
                  <label style={labelStyle}>State <span style={{ color: '#ef4444' }}>*</span></label>
                  {/* A known state is needed to honour sellers' excluded states;
                      falls back to free text if the list hasn't loaded. */}
                  {regionStates.length > 0 ? (
                    <select
                      required
                      aria-label="State"
                      value={findState(regionStates, shipping.state)?.name || ''}
                      onChange={f('state')}
                      style={inputStyle}
                    >
                      <option value="">Select state</option>
                      {[...regionStates].sort((a, b) => a.name.localeCompare(b.name)).map(state => (
                        <option key={state.code} value={state.name}>{state.name}</option>
                      ))}
                    </select>
                  ) : (
                    <input required value={shipping.state} onChange={f('state')} style={inputStyle} />
                  )}
                </div>
                <div>
                  <label style={labelStyle}>PIN Code <span style={{ color: '#ef4444' }}>*</span></label>
                  <input
                    required
                    placeholder="6-digit"
                    maxLength={6}
                    inputMode="numeric"
                    value={shipping.pincode}
                    onChange={f('pincode')}
                    aria-invalid={pincodeStateMismatch}
                    aria-describedby={pincodeStateMismatch ? 'pincode-state-error' : undefined}
                    style={{ ...inputStyle, ...(pincodeStateMismatch ? { borderColor: '#ef4444' } : {}) }}
                  />
                </div>
              </div>

              {pincodeStateMismatch && (
                <p id="pincode-state-error" role="alert" style={{ margin: '0.75rem 0 0', padding: '0.75rem 1rem', borderRadius: '10px', backgroundColor: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: '0.82rem', lineHeight: 1.5 }}>
                  {pincodeMismatchMessage}
                </p>
              )}

              {shipsOutsideShoppingLocation && (
                <div role="status" style={{ marginTop: '0.75rem', padding: '0.85rem 1rem', borderRadius: '10px', backgroundColor: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', fontSize: '0.82rem', lineHeight: 1.5, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.5rem 1rem' }}>
                  <span style={{ flex: '1 1 220px' }}>
                    Your location is set to <strong>{shoppingStateName}</strong>, but this order ships to <strong>{addressStateInfo.name}</strong>. Availability and delivery charges are checked for {addressStateInfo.name}.
                  </span>
                  <button
                    type="button"
                    onClick={() => selectState(addressStateInfo, 'manual')}
                    style={{ minHeight: '44px', padding: '0.5rem 0.9rem', borderRadius: '8px', border: '1px solid #f59e0b', backgroundColor: 'white', color: '#92400e', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer' }}
                  >
                    Use {addressStateInfo.name} as my location
                  </button>
                </div>
              )}

              {/* Save options — only shown for logged-in users entering a new address */}
              {user && !selectedAddressId && (
                <div style={{ marginTop: '1.5rem', paddingTop: '1.5rem', borderTop: '1px solid #f1f5f9', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  {addresses.length >= 5 ? (
                    <div style={{ padding: '0.75rem', backgroundColor: '#f8fafc', color: '#64748b', fontSize: '0.82rem', fontWeight: 600, borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                      Max 5 addresses saved. This will be used as a one-time delivery address.
                    </div>
                  ) : (
                    <>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.85rem', fontWeight: 700 }}>
                        <input type="checkbox" checked={saveAddress} onChange={e => setSaveAddress(e.target.checked)} style={{ width: '16px', height: '16px' }} />
                        Save this address for future orders
                      </label>
                      {saveAddress && (
                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.82rem', fontWeight: 700, marginLeft: '1.5rem', color: '#64748b' }}>
                          <input type="checkbox" checked={isDefault} onChange={e => setIsDefault(e.target.checked)} style={{ width: '14px', height: '14px' }} />
                          Make this my default address
                        </label>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* Guest nudge to log in */}
              {!user && (
                <div style={{ marginTop: '1.5rem', padding: '1rem', backgroundColor: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0', fontSize: '0.82rem', color: '#64748b' }}>
                  <Link to="/login" style={{ color: '#1b2d2a', fontWeight: 800, textDecoration: 'underline' }}>Sign in</Link> to save your address and track orders easily.
                </div>
              )}
            </section>

            {/* Section 2: Payment Methods */}
            <section style={{ backgroundColor: 'white', padding: '2.5rem', borderRadius: '24px', border: '1px solid #f1f5f9' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', marginBottom: '2rem' }}>
                <div style={{ width: '32px', height: '32px', borderRadius: '50%', backgroundColor: '#f0f4f0', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.8rem', fontWeight: 900, color: '#1b2d2a' }}>2</div>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 700, fontFamily: 'var(--font-serif)', margin: 0 }}>Payment Methods</h3>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 140px), 1fr))', gap: '1rem', marginBottom: '2rem' }}>
                {/* Cards Payment */}
                {/*<div style={{ padding: '1rem', borderRadius: '12px', border: '2px solid #e2e8f0', backgroundColor: '#f8fafc', textAlign: 'center', cursor: 'default' }}>
                  <div style={{ fontSize: '1.5rem', marginBottom: '0.5rem' }}>💳</div>
                  <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#1b2d2a', marginBottom: '0.25rem' }}>Cards</div>
                  <div style={{ fontSize: '0.65rem', color: '#64748b' }}>Credit/Debit</div>
                </div>*/}

                {/* Net Banking */}
                {/*<div style={{ padding: '1rem', borderRadius: '12px', border: '2px solid #e2e8f0', backgroundColor: '#f8fafc', textAlign: 'center', cursor: 'default' }}>
                  <div style={{ fontSize: '1.5rem', marginBottom: '0.5rem' }}>🏦</div>
                  <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#1b2d2a', marginBottom: '0.25rem' }}>Net Banking</div>
                  <div style={{ fontSize: '0.65rem', color: '#64748b' }}>All Major Banks</div>
                </div>*/}

                {/* Digital Wallets */}
                {/*<div style={{ padding: '1rem', borderRadius: '12px', border: '2px solid #e2e8f0', backgroundColor: '#f8fafc', textAlign: 'center', cursor: 'default' }}>
                  <div style={{ fontSize: '1.5rem', marginBottom: '0.5rem' }}>📱</div>
                  <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#1b2d2a', marginBottom: '0.25rem' }}>Wallets</div>
                  <div style={{ fontSize: '0.65rem', color: '#64748b' }}>Google/PhonePe/Paytm</div>
                </div>*/}

                {/* UPI */}
                <div style={{ padding: '1rem', borderRadius: '12px', border: '2px solid #1b2d2a', backgroundColor: '#f0fdf4', textAlign: 'center', cursor: 'default' }}>
                  <div style={{ fontSize: '1.5rem', marginBottom: '0.5rem' }}>💸</div>
                  <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#1b2d2a', marginBottom: '0.25rem' }}>UPI</div>
                  <div style={{ fontSize: '0.65rem', color: '#10b981' }}>Instant Transfer</div>
                </div>
              </div>

              <div style={{ border: '2px solid var(--brand-gold)', borderRadius: '16px', padding: '1.25rem', display: 'flex', alignItems: 'center', gap: '1rem', backgroundColor: '#fffdf9' }}>
                <div style={{ width: '20px', height: '20px', borderRadius: '50%', border: '5px solid var(--brand-gold)', backgroundColor: 'white', flexShrink: 0 }} />
                <div style={{ flexGrow: 1 }}>
                  <span style={{ fontWeight: 800, color: '#1b2d2a', display: 'block', fontSize: '0.95rem' }}>Secure Payment Processing</span>
                  <span style={{ color: '#64748b', fontSize: '0.75rem' }}>Industry-leading encryption</span>
                </div>
                <ShieldCheck size={20} color="var(--brand-gold)" />
              </div>
            </section>

          </form>
        </div>

        {/* ── Right: Order Summary ── */}
        <aside style={{ position: 'sticky', top: '8rem' }} className="slide-up">
          <div style={{ backgroundColor: 'white', padding: '2.5rem', borderRadius: '24px', border: '1px solid #f1f5f9', boxShadow: '0 20px 40px rgba(0,0,0,0.02)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2rem' }}>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 700, fontFamily: 'var(--font-serif)', margin: 0 }}>Order Summary</h3>
              <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#10b981', textTransform: 'uppercase', backgroundColor: '#ecfdf5', padding: '0.25rem 0.5rem', borderRadius: '4px' }}>Secure</span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', maxHeight: '420px', overflowY: 'auto', marginBottom: '2rem', paddingRight: '0.5rem' }}>
              {Object.entries(sellerGroups).map(([sellerId, group]) => {
                const storeName = group.seller?.store_name
                  || group.seller?.seller_profile?.store_name
                  || group.seller?.full_name
                  || 'Curator';
                const win = group.shipping_window;
                const pincodeReady = !!shipping.pincode && shipping.pincode.length === 6;
                const isPickup = pickupSellerIds.includes(sellerId);
                return (
                  <div key={sellerId} style={{ border: '1px solid #f1f5f9', borderRadius: '14px', padding: '1rem', backgroundColor: '#fcfdfc' }}>
                    {/* Per-seller header */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem', paddingBottom: '0.5rem', borderBottom: '1px dashed #e2e8f0' }}>
                      <Store size={14} color="#0A3029" />
                      <span style={{ fontSize: '0.82rem', fontWeight: 800, color: '#1b2d2a' }}>{storeName}</span>
                    </div>

                    {/* Items from this seller */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                      {group.items.map(item => {
                        const product = item.product_details || (item.product && typeof item.product === 'object' ? item.product : {});
                        const variant = item.variant_details || (item.variant && typeof item.variant === 'object' ? item.variant : {});
                        return (
                          <div key={item.id} style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                            <Link to={`/product/${product.slug || product.id}`} style={{ width: '54px', height: '54px', borderRadius: '10px', overflow: 'hidden', flexShrink: 0, backgroundColor: '#f8fafc', display: 'block' }}>
                              <img src={getImageUrl(variant.image_url || product.image_url || product.image)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} alt="" onError={e => { e.target.onerror = null; e.target.src = '/assets/default-product.jpg'; }} />
                            </Link>
                            <div style={{ flexGrow: 1, minWidth: 0 }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                                <Link to={`/product/${product.slug || product.id}`} style={{ textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '150px' }}>
                                  <h4 style={{ fontSize: '0.82rem', fontWeight: 700, margin: 0, color: '#1b2d2a' }}>{product.name || 'Botanical Specimen'}</h4>
                                </Link>
                                <button onClick={() => removeItem(cart.items.indexOf(item))} style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '2px', flexShrink: 0 }} aria-label="Remove item">
                                  <Trash2 size={14} />
                                </button>
                              </div>
                              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '0.2rem' }}>
                                <span style={{ fontSize: '0.72rem', color: '#64748b' }}>Qty: {item.quantity} · {variant.name || 'Standard'}</span>
                                <span style={{ fontSize: '0.82rem', fontWeight: 800 }}>₹{((parseFloat(variant.price || product.price) || 0) * item.quantity).toLocaleString()}</span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Shipping window */}
                    <div style={{ marginTop: '0.85rem', padding: '0.7rem 0.85rem', backgroundColor: '#f0fdf4', borderRadius: '10px', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                      {win ? (
                        win.unavailable ? (
                          <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#92400e' }}>
                            <Info size={12} style={{ display: 'inline', marginRight: 4 }} />
                            This curator hasn't published a shipping schedule yet.
                          </div>
                        ) : (
                          <>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.75rem', color: '#15803d' }}>
                              <Truck size={13} />
                              {isPickup ? 'Ready to collect' : 'Ships'} <strong style={{ color: '#1b2d2a' }}>{win.ships_on}</strong>
                            </div>
                            {isPickup && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.75rem', color: '#15803d' }}>
                                <Calendar size={13} />
                                Expected delivery <strong style={{ color: '#1b2d2a' }}>Self pick-up</strong>
                              </div>
                            )}
                            {!isPickup && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.75rem', color: '#15803d' }}>
                                <Calendar size={13} />
                                Est. delivery <strong style={{ color: '#1b2d2a' }}>{pincodeReady ? win.estimated_delivery : 'enter pincode for ETA'}</strong>
                              </div>
                            )}
                            {win.on_break && (
                              <div style={{ fontSize: '0.7rem', color: '#92400e', backgroundColor: '#fef3c7', padding: '0.3rem 0.5rem', borderRadius: '6px', marginTop: '0.2rem' }}>
                                Curator is on a break today — order will dispatch on their next shipping day.
                              </div>
                            )}
                          </>
                        )
                      ) : (
                        <div style={{ fontSize: '0.74rem', color: '#64748b' }}>Shipping date unavailable.</div>
                      )}
                    </div>

                    {!pickupOptions[sellerId] && Object.keys(pickupOptions).length > 0 && (
                      <p style={{ margin: '0.6rem 0 0', fontSize: '0.75rem', fontWeight: 700, color: '#475569' }}>
                        Online delivery only. Self pick-up isn't available from this seller at your PIN code.
                      </p>
                    )}
                    {pickupOptions[sellerId] && (
                      <PickupChoice
                        sellerId={sellerId}
                        storeName={storeName}
                        option={pickupOptions[sellerId]}
                        isPickup={isPickup}
                        deliveryFee={cart.seller_groups[sellerId].shipping_fee}
                        onChange={choosePickup}
                      />
                    )}
                  </div>
                );
              })}
            </div>

            <div style={{ borderTop: '1px solid #f1f5f9', padding: '1.5rem 0' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', color: '#64748b' }}>
                  <span>Subtotal <span style={{ fontSize: '0.65rem', opacity: 0.6 }}>(GST Incl.)</span></span>
                  <span style={{ fontWeight: 700, color: '#1b2d2a' }}>₹{cart.subtotal.toLocaleString()}</span>
                </div>
                {coupon && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', color: '#64748b' }}>
                    <span>Discount <span style={{ fontSize: '0.65rem', opacity: 0.6 }}>({coupon.code})</span></span>
                    <span style={{ fontWeight: 700, color: '#10b981' }}>−₹{discountAmount.toLocaleString()}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', color: '#64748b' }}>
                  <span>Shipping</span>
                  <span style={{ fontWeight: 700, color: orderCart.shipping_total === 0 ? '#10b981' : '#1b2d2a' }}>
                    {orderCart.shipping_pending
                      ? shippingFeeLabel(orderCart.shipping_total, true)
                      : shippingLabel(orderCart.shipping_total, allPickup ? 'all' : 'none')}
                  </span>
                </div>
                {sellerShippingLines.length > 1 && sellerShippingLines.map(line => (
                  <div key={line.sellerId} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', fontSize: '0.78rem', color: '#64748b', paddingLeft: '0.85rem', marginTop: '-0.25rem' }}>
                    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{line.storeName}</span>
                    <span style={{ fontWeight: 700, flexShrink: 0, color: line.isFree ? '#10b981' : '#475569' }}>{line.label}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Coupon */}
            <div style={{ borderTop: '1px solid #f1f5f9', padding: '1.25rem 0' }}>
              {coupon ? (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', padding: '0.75rem 1rem', borderRadius: '10px', backgroundColor: '#ecfdf5', border: '1px dashed #10b981' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', minWidth: 0 }}>
                    <Tag size={16} color="#10b981" />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#065f46', letterSpacing: '0.04em' }}>{coupon.code}</div>
                      <div style={{ fontSize: '0.72rem', color: '#047857', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{coupon.name} · {coupon.discount_label}</div>
                    </div>
                  </div>
                  <button type="button" onClick={removeCoupon} aria-label="Remove coupon" style={{ background: 'none', border: 'none', color: '#065f46', cursor: 'pointer', padding: '2px', flexShrink: 0 }}>
                    <X size={16} />
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <input
                    type="text"
                    placeholder="Coupon code"
                    value={couponInput}
                    onChange={e => { setCouponInput(e.target.value.toUpperCase()); setCouponError(null); }}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); applyCoupon(couponInput); } }}
                    style={{ ...inputStyle, padding: '0.7rem 0.85rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}
                    aria-label="Coupon code"
                  />
                  <button
                    type="button"
                    onClick={() => applyCoupon(couponInput)}
                    disabled={couponLoading || !couponInput.trim()}
                    style={{ padding: '0 1.1rem', borderRadius: '10px', border: '1px solid #1b2d2a', backgroundColor: '#1b2d2a', color: 'white', fontWeight: 800, fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.06em', cursor: couponLoading || !couponInput.trim() ? 'not-allowed' : 'pointer', opacity: couponLoading || !couponInput.trim() ? 0.5 : 1, flexShrink: 0 }}
                  >
                    {couponLoading ? 'Checking' : 'Apply'}
                  </button>
                </div>
              )}
              {couponError && (
                <div style={{ marginTop: '0.6rem', fontSize: '0.78rem', color: '#b91c1c', lineHeight: 1.4 }}>{couponError}</div>
              )}
            </div>

            <div style={{ borderTop: '2px solid #000', paddingTop: '1.5rem', marginBottom: '2rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '1rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Total</span>
                <span style={{ fontSize: '1.75rem', fontWeight: 900, color: '#1b2d2a' }}>₹{payableTotal.toLocaleString()}</span>
              </div>
            </div>

            {outOfStockItems.length > 0 && (
              <div style={{ padding: '1rem', borderRadius: '10px', backgroundColor: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', fontSize: '0.85rem', marginBottom: '1rem', lineHeight: 1.5, display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <div style={{ fontWeight: 800, fontSize: '0.78rem', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  Not included in this order
                </div>
                {outOfStockItems.map(item => {
                  const stock = item.available_stock ?? 0;
                  const itemIndex = cart.items.findIndex(i => i.id === item.id);
                  return (
                    <div key={item.id} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                      <div style={{ flexGrow: 1, minWidth: 0 }}>
                        <strong>{item.product?.name}</strong> ({item.variant?.name || 'Standard'}) — {item.area_blocked
                          ? `the seller doesn't deliver to ${item.area_label}.`
                          : stock < 1
                            ? 'out of stock.'
                            : `only ${stock} left, but ${item.quantity} are in your cart.`}
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem', flexShrink: 0 }}>
                        {stock > 0 && (
                          <button type="button" onClick={() => updateItemQuantity(itemIndex, -1)} style={{ background: 'white', border: '1px solid #fde68a', borderRadius: '8px', padding: '0.3rem 0.7rem', fontSize: '0.72rem', fontWeight: 700, color: '#1b2d2a', cursor: 'pointer' }}>
                            Order {stock}
                          </button>
                        )}
                        <button type="button" onClick={() => removeItem(itemIndex)} style={{ background: 'none', border: 'none', color: '#92400e', fontSize: '0.75rem', fontWeight: 800, cursor: 'pointer', textDecoration: 'underline' }}>
                          Remove
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {error && (
              <div style={{ padding: '1rem', borderRadius: '10px', backgroundColor: '#fef2f2', border: '1px solid #fecaca', color: '#dc2626', fontSize: '0.85rem', marginBottom: '1rem', lineHeight: 1.5 }}>
                {error}
              </div>
            )}

            {deliveryBlocked && (
              <div style={{ padding: '1rem', borderRadius: '12px', backgroundColor: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', fontSize: '0.88rem', marginBottom: '1rem' }}>
                Delivery is not available for your selected delivery address. Please update the address or choose a different shipping pin code.
              </div>
            )}

            <button
              type="submit"
              form="checkout-form"
              disabled={loading || deliveryBlocked || pincodeStateMismatch || cart.total_items === 0}
              style={{
                width: '100%', padding: '1.25rem',
                backgroundColor: loading || deliveryBlocked || pincodeStateMismatch || cart.total_items === 0 ? '#94a3b8' : '#1b2d2a',
                color: 'white', border: 'none', borderRadius: '14px',
                fontWeight: 800, fontSize: '1rem', cursor: loading || deliveryBlocked || pincodeStateMismatch || cart.total_items === 0 ? 'not-allowed' : 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.75rem',
                transition: 'opacity 0.2s'
              }}
            >
              {loading ? 'Processing...' : 'PLACE ORDER'} {!loading && <ChevronRight size={20} />}
            </button>

            <div style={{ marginTop: '2rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                <ShieldCheck size={16} color="#10b981" />
                <span style={{ fontSize: '0.78rem', color: '#64748b', fontWeight: 600 }}>Thermal-locked botanical packaging</span>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                <Leaf size={16} color="#10b981" />
                <span style={{ fontSize: '0.78rem', color: '#64748b', fontWeight: 600 }}>100% vitality guaranteed</span>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                <Info size={14} color="#94a3b8" />
                <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>By clicking, you agree to our shipping & care protocols.</span>
              </div>
            </div>
          </div>
        </aside>

      </div>
    </div>

      {/* Unfulfillable-items confirmation — states what drops out of the order
          and what the order costs without it, since removing items re-runs each
          seller's shipping slab and can raise the fee. */}
      {showStockConfirm && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.55)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem' }}>
          <div style={{ backgroundColor: 'white', borderRadius: '20px', padding: '2rem', maxWidth: '460px', width: '100%', maxHeight: '85vh', overflowY: 'auto', boxShadow: '0 24px 64px rgba(0,0,0,0.2)' }}>
            <div style={{ width: '44px', height: '44px', borderRadius: '50%', backgroundColor: '#fef3c7', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '1.25rem' }}>
              <Info size={22} color="#d97706" />
            </div>
            <h3 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.25rem', color: '#1b2d2a', marginBottom: '0.5rem' }}>
              Some items can't be included
            </h3>
            <p style={{ fontSize: '0.88rem', color: '#64748b', lineHeight: 1.6, marginBottom: '1.25rem' }}>
              {outOfStockItems.some(item => item.area_blocked)
                ? "Some of these can't be delivered to your address, or stock changed since you added them."
                : 'Stock changed since you added these.'}{' '}
              We can place the rest of your order now — these won't be charged, and they stay in your cart.
            </p>

            <div style={{ backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '12px', padding: '1rem', marginBottom: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              {outOfStockItems.map(item => {
                const stock = item.available_stock ?? 0;
                return (
                  <div key={item.id} style={{ fontSize: '0.82rem', color: '#92400e', lineHeight: 1.5 }}>
                    <strong>{item.product?.name}</strong> ({item.variant?.name || 'Standard'})
                    <div style={{ fontSize: '0.75rem', opacity: 0.85 }}>
                      {item.area_blocked
                        ? `${item.note} — removed from this order`
                        : stock < 1
                          ? `Out of stock — all ${item.quantity} removed from this order`
                          : `Only ${stock} left, ${item.quantity} in cart — removed from this order`}
                    </div>
                  </div>
                );
              })}
            </div>

            <div style={{ border: '1px solid #f1f5f9', borderRadius: '12px', padding: '1rem', marginBottom: '1.75rem' }}>
              <div style={{ fontSize: '0.68rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.08em', color: '#64748b', marginBottom: '0.75rem' }}>
                Updated order
              </div>
              {sellerShippingLines.map(line => (
                <div key={line.sellerId} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: '#64748b', marginBottom: '0.4rem' }}>
                  <span>{line.storeName} shipping</span>
                  <span style={{ fontWeight: 700, color: line.isFree ? '#10b981' : '#1b2d2a' }}>{line.label}</span>
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: '#64748b', marginTop: '0.6rem', paddingTop: '0.6rem', borderTop: '1px dashed #e2e8f0' }}>
                <span>Subtotal</span>
                <span style={{ fontWeight: 700, color: '#1b2d2a' }}>₹{cart.subtotal.toLocaleString()}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.6rem', paddingTop: '0.6rem', borderTop: '2px solid #000' }}>
                <span style={{ fontSize: '0.85rem', fontWeight: 800, color: '#1b2d2a' }}>You'll be charged</span>
                <span style={{ fontSize: '1.2rem', fontWeight: 900, color: '#1b2d2a' }}>₹{orderCart.grand_total.toLocaleString()}</span>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '0.75rem' }}>
              <button
                type="button"
                onClick={() => setShowStockConfirm(false)}
                style={{ flex: 1, padding: '0.85rem', borderRadius: '12px', border: '1.5px solid #e2e8f0', backgroundColor: 'white', color: '#1b2d2a', fontWeight: 700, fontSize: '0.9rem', cursor: 'pointer' }}
              >
                Go Back
              </button>
              <button
                type="button"
                onClick={() => {
                  stockConfirmed.current = true;
                  setShowStockConfirm(false);
                  const form = document.getElementById('checkout-form');
                  if (form) form.requestSubmit();
                }}
                style={{ flex: 1, padding: '0.85rem', borderRadius: '12px', border: 'none', backgroundColor: '#1b2d2a', color: 'white', fontWeight: 700, fontSize: '0.9rem', cursor: 'pointer' }}
              >
                Order the rest
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Guest checkout confirmation modal */}

      {showGuestConfirm && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.55)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem' }}>
          <div style={{ backgroundColor: 'white', borderRadius: '20px', padding: '2rem', maxWidth: '400px', width: '100%', boxShadow: '0 24px 64px rgba(0,0,0,0.2)' }}>
            <div style={{ width: '44px', height: '44px', borderRadius: '50%', backgroundColor: '#fef9c3', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '1.25rem' }}>
              <Info size={22} color="#ca8a04" />
            </div>
            <h3 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.25rem', color: '#1b2d2a', marginBottom: '0.5rem' }}>Continue without signing in?</h3>
            <p style={{ fontSize: '0.88rem', color: '#64748b', lineHeight: 1.6, marginBottom: '1.75rem' }}>
              You're about to complete your order as a guest. You won't be able to track your order or view it in your account later.{' '}
              <Link to="/login" style={{ color: '#1b2d2a', fontWeight: 700, textDecoration: 'underline' }}>Sign in</Link> for a better experience.
            </p>
            <div style={{ display: 'flex', gap: '0.75rem' }}>
              <button
                onClick={() => setShowGuestConfirm(false)}
                style={{ flex: 1, padding: '0.85rem', borderRadius: '12px', border: '1.5px solid #e2e8f0', backgroundColor: 'white', color: '#1b2d2a', fontWeight: 700, fontSize: '0.9rem', cursor: 'pointer' }}
              >
                Go Back
              </button>
              <button
                onClick={() => {
                  const form = document.getElementById('checkout-form');
                  if (form) form.requestSubmit();
                }}
                style={{ flex: 1, padding: '0.85rem', borderRadius: '12px', border: 'none', backgroundColor: '#1b2d2a', color: 'white', fontWeight: 700, fontSize: '0.9rem', cursor: 'pointer' }}
              >
                Continue as Guest
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
