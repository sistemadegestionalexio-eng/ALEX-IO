import { safeNumber, safeCurrency } from '../utils/format';
import React, { useState, useEffect } from 'react';
import {
  Check,
  Zap,
  Shield,
  Globe,
  Layers,
  Ticket,
  Loader,
  ArrowRight,
  AlertCircle,
  Calendar,
  DollarSign,
  Percent,
  Landmark
} from 'lucide-react';
import { fetchJsonWithApiFallback } from '../api';

const BillingTab = () => {
  const [status, setStatus] = useState(null);
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Checkout State
  const [selectedPlan, setSelectedPlan] = useState('pro');
  const [selectedProvider, setSelectedProvider] = useState('paypal');
  const [currency, setCurrency] = useState('usd');
  const [couponCode, setCouponCode] = useState('');
  const [validatingCoupon, setValidatingCoupon] = useState(false);
  const [couponError, setCouponError] = useState('');
  const [couponData, setCouponData] = useState(null);
  const [checkingOut, setCheckingOut] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');

  // 25 dic 2026: dLocal exige país + documento fiscal del pagador (ver
  // server/services/dlocalService.js) -- PayPal no necesita ninguno de
  // los dos, así que solo se piden/mandan cuando el cliente elige dLocal.
  const [dlocalCountry, setDlocalCountry] = useState('AR');
  const [dlocalDocument, setDlocalDocument] = useState('');

  const loadBillingData = async () => {
    try {
      setLoading(true);
      setError('');
      
      // Load current subscription status
      const { data: statusData } = await fetchJsonWithApiFallback('/api/billing/status');
      setStatus(statusData);
      const normalizedPlan = statusData?.plan ? String(statusData.plan).toLowerCase() : null;
      if (normalizedPlan && normalizedPlan !== 'free') {
        setSelectedPlan(normalizedPlan);
      }

      // Load plans
      const { data: plansData } = await fetchJsonWithApiFallback('/api/billing/plans');
      if (plansData && plansData.plans) {
        setPlans(plansData.plans);
      } else {
        // Fallback plans configuration -- mismos límites que server/config/plans.js
        // (la fuente de verdad real), para que el fallback nunca muestre un
        // número distinto al que el backend aplica de verdad.
        setPlans([
          { key: 'starter', name: 'Starter', limit: 3000, price_usd: 39, price_ars: 39000, description: 'Ideal para pequeños negocios que quieren automatizar su atención.' },
          { key: 'pro', name: 'Pro', limit: 30000, price_usd: 147, price_ars: 147000, popular: true, description: 'La máquina de ventas completa con IA profunda y RAG.' },
          { key: 'enterprise', name: 'Enterprise', limit: 50000, price_usd: 297, price_ars: 297000, description: 'Solución premium para agencias y grandes empresas.' }
        ]);
      }
    } catch (err) {
      console.error('[BillingTab] Error loading billing details:', err.message);
      setError('No se pudo cargar la información de facturación.');
      // Load fallback plans anyway to ensure UI doesn't break -- mismos
      // límites que server/config/plans.js (la fuente de verdad real).
      setPlans([
        { key: 'starter', name: 'Starter', limit: 3000, price_usd: 39, price_ars: 39000, description: 'Ideal para pequeños negocios que quieren automatizar su atención.' },
        { key: 'pro', name: 'Pro', limit: 30000, price_usd: 147, price_ars: 147000, popular: true, description: 'La máquina de ventas completa con IA profunda y RAG.' },
        { key: 'enterprise', name: 'Enterprise', limit: 50000, price_usd: 297, price_ars: 297000, description: 'Solución premium para agencias y grandes empresas.' }
      ]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBillingData();
  }, []);

  // Update default currency when provider changes
  useEffect(() => {
    if (selectedProvider === 'mercadopago') {
      setCurrency('ars');
    } else {
      setCurrency('usd');
    }
    // Re-validate coupon if it was active, as prices might change
    if (couponData) {
      validateCoupon(couponData.code, selectedPlan);
    }
  }, [selectedProvider, selectedPlan]);

  const handleApplyCoupon = async (e) => {
    e.preventDefault();
    if (!couponCode.trim()) return;
    await validateCoupon(couponCode, selectedPlan);
  };

  const validateCoupon = async (code, planKey) => {
    setValidatingCoupon(true);
    setCouponError('');
    try {
      const { data } = await fetchJsonWithApiFallback(
        `/api/billing/validate-coupon?code=${encodeURIComponent(code.trim().toUpperCase())}&plan=${planKey}`
      );
      if (data.valid) {
        setCouponData(data);
        setCouponError('');
      } else {
        setCouponData(null);
        setCouponError(data.error || 'Código de descuento inválido');
      }
    } catch (err) {
      setCouponData(null);
      setCouponError('Error al validar el código.');
    } finally {
      setValidatingCoupon(false);
    }
  };

  const handleRemoveCoupon = () => {
    setCouponData(null);
    setCouponCode('');
    setCouponError('');
  };

  const handleCheckout = async () => {
    if (selectedProvider === 'dlocal' && !dlocalDocument.trim()) {
      setCheckoutError('Para pagar con dLocal hace falta tu documento de identidad/fiscal.');
      return;
    }
    setCheckingOut(true);
    setCheckoutError('');
    try {
      const { response, data } = await fetchJsonWithApiFallback('/api/billing/create-checkout-session', {
        method: 'POST',
        body: JSON.stringify({
          plan: selectedPlan,
          provider: selectedProvider,
          currency: currency,
          couponCode: couponData ? couponData.code : undefined,
          ...(selectedProvider === 'dlocal' ? { country: dlocalCountry, document: dlocalDocument.trim() } : {})
        })
      });
      if (response.ok && data.url) {
        window.location.href = data.url;
      } else {
        setCheckoutError(data?.error || `Error al redirigir al checkout (HTTP ${response.status}).`);
      }
    } catch (err) {
      setCheckoutError(err.message || 'Error al procesar el pago.');
    } finally {
      setCheckingOut(false);
    }
  };

  // 20 oct 2026: recarga de saldo para el exceso de mensajes de WhatsApp
  // oficial por arriba del regalo gratis de Meta (ver
  // sql/65_WHATSAPP_OVERAGE_BILLING.sql) -- solo PayPal: es el único
  // provider real que este buy-credits soporta y que sigue activo acá
  // (Stripe nunca se ofrece en esta pantalla, MercadoPago está oculto a
  // pedido del dueño).
  const [buyingOverageTopup, setBuyingOverageTopup] = useState(false);
  const [overageTopupError, setOverageTopupError] = useState('');
  const handleBuyOverageTopup = async () => {
    setBuyingOverageTopup(true);
    setOverageTopupError('');
    try {
      const { response, data } = await fetchJsonWithApiFallback('/api/billing/buy-credits', {
        method: 'POST',
        body: JSON.stringify({ credits: 'whatsapp_overage_topup', provider: 'paypal' })
      });
      if (response.ok && data.url) {
        window.location.href = data.url;
      } else {
        setOverageTopupError(data?.error || `Error al redirigir al checkout (HTTP ${response.status}).`);
      }
    } catch (err) {
      setOverageTopupError(err.message || 'Error al procesar el pago.');
    } finally {
      setBuyingOverageTopup(false);
    }
  };

  // Get active plan details
  const activePlanCfg = plans.find(p => p.key === selectedPlan) || plans.find(p => p.key === 'pro');

  // Calculate pricing breakdown
  const getPricingDetails = () => {
    if (!activePlanCfg) return { original: 0, final: 0, savings: 0, currencySymbol: '$' };
    const isArs = currency === 'ars';
    const originalPrice = isArs ? activePlanCfg.price_ars : activePlanCfg.price_usd;
    const currencySymbol = isArs ? 'ARS $' : 'USD $';

    if (!couponData) {
      return { original: originalPrice, final: originalPrice, savings: 0, currencySymbol };
    }

    let finalPrice = originalPrice;
    let savings = 0;

    if (couponData.discount_type === 'percent') {
      savings = originalPrice * (couponData.discount_value / 100);
      finalPrice = originalPrice - savings;
    } else {
      // Fixed value discount (backend converts fixed USD discount directly, for ARS we match scale)
      const fixedSavings = isArs ? couponData.discount_value * 1000 : couponData.discount_value;
      savings = Math.min(originalPrice, fixedSavings);
      finalPrice = Math.max(0, originalPrice - savings);
    }

    return {
      original: Math.round(originalPrice * 100) / 100,
      final: Math.round(finalPrice * 100) / 100,
      savings: Math.round(savings * 100) / 100,
      currencySymbol
    };
  };

  const priceBreakdown = getPricingDetails();

  if (loading && !status) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
        <Loader className="w-8 h-8 text-amber-500 animate-spin" />
        <p className="text-slate-400 text-sm">Cargando detalles de facturación...</p>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-8 max-w-6xl mx-auto space-y-8 animate-in slide-in-from-bottom-4 duration-500 text-slate-100">
      
      {/* Page Title */}
      <div className="text-center max-w-2xl mx-auto mb-8">
        <h2 className="text-3xl md:text-5xl font-extrabold text-white tracking-tight leading-tight">
          Gestión de <span className="text-amber-500">Suscripción Premium</span>
        </h2>
        <p className="text-slate-400 mt-3 text-base md:text-lg">
          Lleva tu bot conversacional al siguiente nivel con IA avanzada, mayor límite de mensajes y RAG.
        </p>
      </div>

      {error && (
        <div className="bg-red-500/10 border border-red-500/20 p-4 rounded-2xl flex items-center gap-3 text-red-400 text-sm">
          <AlertCircle size={20} />
          <span>{error}</span>
        </div>
      )}

      {/* ── SECTION 1: CURRENT SUBSCRIPTION ── */}
      {status && (
        <div className="bg-slate-950 border border-white/5 p-6 rounded-3xl relative overflow-hidden">
          <div className="absolute top-0 right-0 w-64 h-64 bg-amber-500/5 rounded-full filter blur-3xl pointer-events-none" />
          
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6 pb-6 border-bottom border-white/5">
            <div>
              <span className="text-xs font-semibold tracking-wider text-slate-500 uppercase">Plan Actual</span>
              <div className="flex items-center gap-3 mt-1">
                <h3 className="text-2xl font-bold text-white capitalize">{status.plan}</h3>
                <span className={`text-[10px] uppercase font-bold tracking-widest px-2.5 py-0.5 rounded-full ${
                  status.status === 'active' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                }`}>
                  {status.status === 'active' ? 'Activo' : status.status}
                </span>
              </div>
            </div>

            {status.subscription_ends && (
              <div className="flex items-center gap-2.5 text-sm text-slate-400 bg-slate-900/60 px-4 py-2.5 rounded-2xl border border-white/5">
                <Calendar className="w-4 h-4 text-amber-500" />
                <span>Renovación: <strong>{new Date(status.subscription_ends).toLocaleDateString()}</strong></span>
                {status.days_left !== null && (
                  <span className="text-xs bg-amber-500/10 text-amber-400 px-2 py-0.5 rounded-full">
                    {status.days_left} días restantes
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Usage Progress Bar */}
          <div className="mt-6 space-y-3">
            <div className="flex justify-between text-xs md:text-sm">
              <span className="text-slate-400 flex items-center gap-1.5">
                <Zap size={14} className="text-amber-500" />
                Uso Mensual de Mensajes
              </span>
              <span className="font-semibold text-white">
                {safeNumber(status.used, 0)} / {(status.limit ?? 0) === 999999 ? 'Ilimitado' : safeNumber(status.limit, 0)}
              </span>
            </div>
            <div className="w-full bg-slate-900 rounded-full h-3 overflow-hidden border border-white/5 p-[2px]">
              <div 
                className="bg-gradient-to-r from-amber-500 to-amber-600 h-full rounded-full transition-all duration-1000" 
                style={{ width: `${Math.min(status.usage_pct, 100)}%` }}
              />
            </div>
            <div className="flex justify-between text-[11px] text-slate-500">
              <span>Se reinicia al finalizar el ciclo de facturación</span>
              <span>{status.usage_pct}% utilizado</span>
            </div>
          </div>

          {/* 20 oct 2026: WhatsApp oficial (YCloud/360dialog/Meta Cloud/
              Zernio) -- Meta cobra desde el 1 oct 2026 los mensajes que
              pasan de 1.000 gratis/mes. Solo relevante para quien usa
              WhatsApp oficial -- Baileys nunca gasta esto. */}
          {status.whatsapp_official_free_limit !== undefined && (
            <div className="mt-6 pt-6 border-t border-white/5 space-y-3">
              <div className="flex justify-between text-xs md:text-sm">
                <span className="text-slate-400 flex items-center gap-1.5">
                  <DollarSign size={14} className="text-amber-500" />
                  WhatsApp Oficial (más allá de los 1.000 gratis de Meta/mes)
                </span>
                <span className="font-semibold text-white">
                  {safeNumber(status.whatsapp_official_messages_used, 0)} mensajes este mes
                </span>
              </div>
              <div className="flex items-center justify-between bg-slate-900/60 px-4 py-2.5 rounded-2xl border border-white/5">
                <span className="text-sm text-slate-300">
                  Saldo disponible: <strong className="text-white">${safeNumber(status.whatsapp_overage_balance_usd, 2)}</strong>
                </span>
                <button
                  onClick={handleBuyOverageTopup}
                  disabled={buyingOverageTopup}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold transition-all disabled:opacity-40"
                >
                  {buyingOverageTopup ? <Loader size={12} className="animate-spin" /> : <DollarSign size={12} />}
                  Recargar $10
                </button>
              </div>
              {overageTopupError && (
                <p className="text-[11px] text-red-400">{overageTopupError}</p>
              )}
              <p className="text-[11px] text-slate-500">
                Solo aplica si conectaste WhatsApp oficial (no afecta a WhatsApp QR/Baileys). Si te quedás sin saldo, se pausa el envío por ese canal hasta que recargues -- nunca se corta tu bot entero.
              </p>
            </div>
          )}
        </div>
      )}

      {/* ── SECTION 2: PLAN SELECTION ── */}
      <div>
        <div className="text-center mb-6">
          <h3 className="text-xl font-bold text-white flex items-center justify-center gap-2">
            <Layers className="text-amber-500" size={20} />
            Selecciona el plan ideal para tu negocio
          </h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-5xl mx-auto">
          {plans.map((p) => {
            const isSelected = selectedPlan === p.key;
            return (
              <div 
                key={p.key} 
                onClick={() => setSelectedPlan(p.key)}
                className={`relative bg-slate-950/30 border p-6 rounded-3xl cursor-pointer transition-all duration-300 ${
                  isSelected 
                    ? 'border-amber-500 shadow-xl shadow-amber-500/5 bg-slate-950/60' 
                    : 'border-white/5 hover:border-white/10 hover:bg-slate-900/10'
                }`}
              >
                {p.popular && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 bg-amber-500 text-slate-950 text-[10px] font-black uppercase tracking-widest px-4 py-0.5 rounded-full shadow-lg shadow-amber-500/20">
                    Popular
                  </div>
                )}
                
                <div className="mb-6">
                  <h4 className="text-xl font-bold text-white capitalize">{p.name}</h4>
                  <div className="flex items-baseline mt-3">
                    <span className="text-3xl font-black text-white">${currency === 'ars' ? (p.price_ars ?? 0).toLocaleString() : p.price_usd}</span>
                    <span className="text-slate-500 text-xs ml-1.5">/{currency === 'ars' ? 'ars' : 'usd'} mes</span>
                  </div>
                  <p className="text-slate-400 mt-3 text-xs leading-relaxed min-h-[36px]">{p.description}</p>
                </div>

                <div className="space-y-3 mb-4 pt-4 border-t border-white/5 text-xs text-slate-300">
                  <div className="flex items-center gap-2">
                    <div className="p-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                      <Check size={12} />
                    </div>
                    <span>Hasta <strong>{(p.limit ?? 0).toLocaleString()}</strong> mensajes/mes</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="p-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                      <Check size={12} />
                    </div>
                    <span>Integración de IA con RAG</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="p-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                      <Check size={12} />
                    </div>
                    <span>Soporte prioritario</span>
                  </div>
                </div>

                <div className={`w-full py-2.5 rounded-xl text-center text-xs font-bold transition-all ${
                  isSelected 
                    ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/10' 
                    : 'bg-white/5 text-slate-400'
                }`}>
                  {isSelected ? 'Plan Seleccionado' : 'Elegir Plan'}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── SECTION 3: CHECKOUT DETAIL PANEL ── */}
      {activePlanCfg && (
        <div className="max-w-3xl mx-auto bg-slate-950 border border-white/5 rounded-3xl p-6 md:p-8">
          <h3 className="text-lg font-bold text-white mb-6 border-b border-white/5 pb-4">
            Resumen de Facturación y Pago
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            
            {/* Step 1: Payment Method Selection */}
            <div className="space-y-5">
              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-400 block mb-2.5">
                  Método de Pago
                </label>
                <div className="grid grid-cols-1 gap-3">
                  {[
                    // 22 oct 2026: AstroPay y Binance ocultos del checkout a
                    // pedido explícito del dueño -- "solo cobramos por pay o
                    // transferencia, el resto ocultarlos" -- mismo criterio
                    // ya aplicado a MercadoPago el 18 oct 2026 (ver abajo).
                    // El backend sigue intacto para el día que se reactiven.
                    // 18 oct 2026: MercadoPago oculto del checkout a pedido
                    // explícito del dueño -- "no quiero que lo actives, solo
                    // PayPal". El backend (billing-portal.js) ya quedó
                    // arreglado (ver commit d50dc0e) para el día que se
                    // reactive, pero por ahora no se ofrece al cliente.
                    { id: 'paypal', name: 'PayPal (USD)', icon: Globe },
                    // 25 dic 2026: dLocal agregado a pedido explícito del
                    // dueño -- "cobrar con dlocal con paypal y que el
                    // cliente elija" -- métodos locales de LATAM (ver
                    // server/services/dlocalService.js).
                    { id: 'dlocal', name: 'dLocal (LATAM)', icon: Landmark },
                  ].map((p) => {
                    const isSelected = selectedProvider === p.id;
                    const IconComponent = p.icon;
                    return (
                      <button
                        key={p.id}
                        onClick={() => setSelectedProvider(p.id)}
                        className={`flex flex-col items-center justify-center p-3 rounded-2xl border text-center transition-all ${
                          isSelected
                            ? 'border-amber-500 bg-amber-500/5 text-white'
                            : 'border-white/5 bg-slate-950/40 text-slate-400 hover:border-white/10'
                        }`}
                      >
                        <IconComponent className={`w-5 h-5 mb-1.5 ${isSelected ? 'text-amber-500' : 'text-slate-500'}`} />
                        <span className="text-[11px] font-medium leading-tight">{p.name}</span>
                      </button>
                    );
                  })}
                </div>
                {selectedProvider === 'dlocal' && (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] text-slate-500 block mb-1">País</label>
                      <select
                        value={dlocalCountry}
                        onChange={(e) => setDlocalCountry(e.target.value)}
                        className="w-full bg-slate-900 border border-white/5 px-3 py-2 rounded-xl text-xs text-white focus:border-amber-500/50 outline-none"
                      >
                        <option value="AR">Argentina</option>
                        <option value="MX">México</option>
                        <option value="CL">Chile</option>
                        <option value="CO">Colombia</option>
                        <option value="PE">Perú</option>
                        <option value="BR">Brasil</option>
                        <option value="UY">Uruguay</option>
                        <option value="EC">Ecuador</option>
                        <option value="CR">Costa Rica</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-500 block mb-1">Documento (DNI/CUIT/RFC/etc.)</label>
                      <input
                        type="text"
                        value={dlocalDocument}
                        onChange={(e) => setDlocalDocument(e.target.value)}
                        placeholder="Tu identificación fiscal"
                        className="w-full bg-slate-900 border border-white/5 px-3 py-2 rounded-xl text-xs text-white placeholder-slate-600 focus:border-amber-500/50 outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Step 2: Coupon Apply Box */}
              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-400 block mb-2.5">
                  ¿Tienes un cupón de descuento?
                </label>
                {!couponData ? (
                  <form onSubmit={handleApplyCoupon} className="flex gap-2">
                    <div className="relative flex-1">
                      <Ticket className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500 w-4 h-4" />
                      <input
                        type="text"
                        placeholder="CÓDIGO DE PARTNER"
                        value={couponCode}
                        onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                        className="w-full bg-slate-900 border border-white/5 pl-10 pr-4 py-2.5 rounded-xl text-sm focus:border-amber-500/50 outline-none text-white font-mono uppercase tracking-wider"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={validatingCoupon || !couponCode.trim()}
                      aria-label="Validar cupón de descuento"
                      className="bg-white/5 hover:bg-white/10 text-white font-semibold px-4 py-2.5 rounded-xl border border-white/10 text-xs transition-all flex items-center justify-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {validatingCoupon ? <Loader className="w-3.5 h-3.5 animate-spin" /> : 'Aplicar'}
                    </button>
                  </form>
                ) : (
                  <div className="bg-emerald-500/10 border border-emerald-500/20 p-3 rounded-2xl flex items-center justify-between gap-3 text-emerald-400 text-xs">
                    <div className="flex items-center gap-2.5">
                      <Ticket size={16} className="text-emerald-400" />
                      <span>
                        Cupón <strong>{couponData.code}</strong> aplicado ({couponData.discount_value}% desc.)
                      </span>
                    </div>
                    <button 
                      onClick={handleRemoveCoupon}
                      className="text-xs text-slate-400 hover:text-white font-bold bg-white/5 px-2 py-1 rounded-md"
                    >
                      Quitar
                    </button>
                  </div>
                )}
                {couponError && (
                  <p className="text-red-400 text-xs mt-2 flex items-center gap-1">
                    <AlertCircle size={12} />
                    {couponError}
                  </p>
                )}
              </div>
            </div>

            {/* Step 3: Checkout Summary & Total */}
            <div className="flex flex-col justify-between bg-slate-950/40 border border-white/5 p-5 rounded-2xl">
              <div className="space-y-3.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                  Desglose del pago
                </span>
                
                <div className="flex justify-between text-xs">
                  <span className="text-slate-400 capitalize">Subtotal Plan {activePlanCfg.name}</span>
                  <span className="text-slate-300 font-mono">
                    {priceBreakdown.currencySymbol}{safeNumber(priceBreakdown.original, 2)}
                  </span>
                </div>

                {couponData && (
                  <div className="flex justify-between text-xs text-emerald-400">
                    <span className="flex items-center gap-1">
                      <Percent size={12} />
                      Descuento Partner ({couponData.code})
                    </span>
                    <span className="font-mono">
                      -{priceBreakdown.currencySymbol}{safeNumber(priceBreakdown.savings, 2)}
                    </span>
                  </div>
                )}

                <div className="border-t border-white/5 my-2.5" />

                <div className="flex justify-between items-baseline">
                  <span className="text-sm font-bold text-white">Monto a pagar</span>
                  <div className="text-right">
                    <span className="text-2xl font-black text-amber-500 font-mono">
                      {priceBreakdown.currencySymbol}{safeNumber(priceBreakdown.final, 2)}
                    </span>
                    <span className="text-slate-500 text-[10px] block mt-0.5">Facturado mensual</span>
                  </div>
                </div>
              </div>

              <div className="mt-6 space-y-3">
                {checkoutError && (
                  <div className="bg-red-500/10 border border-red-500/20 p-3 rounded-xl text-xs text-red-400 flex items-center gap-2">
                    <AlertCircle size={14} />
                    <span>{checkoutError}</span>
                  </div>
                )}
                
                <button
                  onClick={handleCheckout}
                  disabled={checkingOut}
                  className="w-full bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-extrabold py-3.5 rounded-xl shadow-lg shadow-amber-500/20 hover:shadow-amber-500/30 transition-all text-xs uppercase tracking-wider flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {checkingOut ? (
                    <>
                      <Loader className="w-4 h-4 animate-spin text-slate-950" />
                      Procesando pedido...
                    </>
                  ) : (
                    <>
                      Proceder al Pago
                      <ArrowRight className="w-4 h-4 text-slate-950" />
                    </>
                  )}
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* Footer / Safety Badge */}
      <div className="bg-slate-950/10 border border-white/5 p-4 rounded-2xl max-w-3xl mx-auto flex items-center justify-between gap-4 text-xs text-slate-500">
        <div className="flex items-center gap-2.5">
          <Shield size={16} className="text-slate-400" />
          <span>Suscripción segura protegida por cifrado SSL de 256 bits.</span>
        </div>
        <div className="flex gap-4 opacity-50 grayscale hover:opacity-100 hover:grayscale-0 transition-all">
          <span className="font-bold text-slate-400 tracking-wider">SECURE CHECKOUT</span>
        </div>
      </div>

    </div>
  );
};

export default BillingTab;
