import React, { useState, useEffect, useCallback } from 'react';
import AgencySubPanel from './AgencySubPanel';
import WhiteLabelSettings from './WhiteLabelSettings';

const API = (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) ? window.location.origin : (import.meta.env.VITE_API_URL || 'https://whatsapp-fullstack-ylsx.onrender.com');

async function apiFetch(path, opts = {}) {
  const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(opts.headers || {}) },
  });
  if (!res.ok) throw new Error((await res.json()).error || 'API error');
  return res.json();
}

// ─── Stat Card ────────────────────────────────────────────────────────────────
const StatCard = ({ label, value, sub, color = '#C5A028', icon }) => (
  <div style={{
    padding: '28px 24px', borderRadius: 16, background: 'rgba(255,255,255,0.04)',
    border: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: 8,
    transition: 'border-color .2s', cursor: 'default',
  }}
    onMouseEnter={e => e.currentTarget.style.borderColor = color + '50'}
    onMouseLeave={e => e.currentTarget.style.borderColor = 'rgba(255,255,255,0.08)'}
  >
    <div style={{ fontSize: 22 }}>{icon}</div>
    <div style={{ fontFamily: 'DM Mono, monospace', fontSize: 28, fontWeight: 900, color }}>{value}</div>
    <div style={{ fontSize: 13, fontWeight: 700, color: 'rgba(255,255,255,0.85)', textTransform: 'uppercase', letterSpacing: '.06em' }}>{label}</div>
    {sub && <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.35)' }}>{sub}</div>}
  </div>
);

// ─── Mini Bar Chart ───────────────────────────────────────────────────────────
const BarChart = ({ data, color = '#C5A028' }) => {
  const max = Math.max(...data.map(d => d.value), 1);
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 80 }}>
      {data.map((d, i) => (
        <div key={i} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
          <div style={{
            width: '100%', background: color, opacity: 0.7 + (d.value / max) * 0.3,
            height: `${Math.max((d.value / max) * 70, 4)}px`, borderRadius: '3px 3px 0 0',
            transition: 'height .4s ease',
          }} />
          <div style={{ fontSize: 9, color: 'rgba(255,255,255,0.3)', whiteSpace: 'nowrap' }}>{d.label}</div>
        </div>
      ))}
    </div>
  );
};

// ─── Pill Badge ───────────────────────────────────────────────────────────────
const Badge = ({ status }) => {
  const map = {
    paying:    { label: 'Activo',    bg: 'rgba(16,185,129,0.15)', color: '#10b981' },
    lead:      { label: 'Lead',      bg: 'rgba(197,160,40,0.15)',  color: '#C5A028' },
    churned:   { label: 'Churned',   bg: 'rgba(239,68,68,0.15)',   color: '#ef4444' },
    approved:  { label: 'Aprobado',  bg: 'rgba(16,185,129,0.15)', color: '#10b981' },
    pending_clearance: { label: 'En revisión', bg: 'rgba(197,160,40,0.15)', color: '#C5A028' },
    paid:      { label: 'Pagado',    bg: 'rgba(99,102,241,0.15)',  color: '#818cf8' },
    refunded:  { label: 'Reembolso', bg: 'rgba(239,68,68,0.15)',   color: '#ef4444' },
    pending:   { label: 'Pendiente', bg: 'rgba(197,160,40,0.15)', color: '#C5A028' },
    active:    { label: 'Activo',    bg: 'rgba(16,185,129,0.15)', color: '#10b981' },
    pending_approval: { label: 'Esperando aprobación', bg: 'rgba(197,160,40,0.15)', color: '#C5A028' },
    suspended: { label: 'Suspendido',bg: 'rgba(239,68,68,0.15)',  color: '#ef4444' },
  };
  const s = map[status] || { label: status, bg: 'rgba(255,255,255,0.1)', color: '#fff' };
  return (
    <span style={{ padding: '3px 10px', borderRadius: 100, background: s.bg, color: s.color, fontSize: 11, fontWeight: 700 }}>
      {s.label}
    </span>
  );
};

// ─── Copy Button ──────────────────────────────────────────────────────────────
const CopyBtn = ({ text }) => {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };
  return (
    <button onClick={copy} style={{
      padding: '8px 14px', borderRadius: 8, border: '1px solid rgba(197,160,40,0.3)',
      background: copied ? 'rgba(16,185,129,0.15)' : 'rgba(197,160,40,0.08)',
      color: copied ? '#10b981' : '#C5A028', cursor: 'pointer', fontSize: 12, fontWeight: 700,
      transition: 'all .2s',
    }}>
      {copied ? '✓ Copiado' : '📋 Copiar'}
    </button>
  );
};

// ─── Apply Form ───────────────────────────────────────────────────────────────
const ApplyForm = ({ onSuccess }) => {
  const [form, setForm] = useState({ companyName: '', payoutEmail: '', payoutMethod: 'paypal', type: 'affiliate' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await apiFetch('/api/partners/apply', { method: 'POST', body: JSON.stringify(form) });
      onSuccess();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const field = (label, key, type = 'text', options = null) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <label style={{ fontSize: 12, fontWeight: 700, color: 'rgba(255,255,255,0.5)', textTransform: 'uppercase', letterSpacing: '.08em' }}>{label}</label>
      {options ? (
        <select value={form[key]} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
          style={{ padding: '12px 14px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.1)', background: '#0d0d1a', color: '#fff', fontSize: 14, outline: 'none' }}>
          {options.map(o => <option key={o.v} value={o.v}>{o.l}</option>)}
        </select>
      ) : (
        <input type={type} value={form[key]} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} required
          style={{ padding: '12px 14px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.1)', background: '#0d0d1a', color: '#fff', fontSize: 14, outline: 'none' }} />
      )}
    </div>
  );

  return (
    <div style={{ maxWidth: 540, margin: '0 auto' }}>
      <h2 style={{ fontFamily: 'Playfair Display, serif', fontSize: 36, fontWeight: 900, marginBottom: 8 }}>
        Únete al <em style={{ color: '#C5A028' }}>Partner Program</em>
      </h2>
      <p style={{ color: 'rgba(255,255,255,0.5)', marginBottom: 32, fontSize: 15, lineHeight: 1.6 }}>
        Genera ingresos recurrentes refiriendo clientes a ALEX IO. Recibe el 20% mensual mientras el cliente siga activo.
      </p>
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
        {field('Nombre de Empresa / Agencia', 'companyName')}
        {field('Email para pagos (PayPal/Bancario)', 'payoutEmail', 'email')}
        {field('Tipo de Partner', 'type', 'text', [
          { v: 'affiliate', l: '👤 Afiliado Individual' },
          { v: 'agency', l: '🏢 Agencia' },
          { v: 'reseller', l: '🔄 Reseller / White Label' },
        ])}
        {field('Método de Pago', 'payoutMethod', 'text', [
          { v: 'paypal', l: 'PayPal' },
          { v: 'bank_transfer', l: 'Transferencia Bancaria' },
          { v: 'crypto', l: 'Criptomonedas (USDT)' },
        ])}
        {error && <div style={{ padding: '12px 16px', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.2)', borderRadius: 10, color: '#ef4444', fontSize: 13 }}>{error}</div>}
        <button type="submit" disabled={loading} style={{
          padding: '16px', borderRadius: 100, border: 'none', background: '#C5A028', color: '#fff',
          fontSize: 14, fontWeight: 700, cursor: loading ? 'not-allowed' : 'pointer', opacity: loading ? 0.6 : 1, letterSpacing: '.05em', textTransform: 'uppercase',
        }}>
          {loading ? 'Enviando solicitud...' : 'Solicitar Membresía Partner →'}
        </button>
      </form>
    </div>
  );
};

// ─── MAIN DASHBOARD ───────────────────────────────────────────────────────────
const PartnerDashboard = () => {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('overview');
  const [notPartner, setNotPartner] = useState(false);
  const [applied, setApplied] = useState(false);
  const [newCouponCode, setNewCouponCode] = useState('');
  const [newCouponVal, setNewCouponVal] = useState(10);
  const [couponError, setCouponError] = useState('');
  const [couponSuccess, setCouponSuccess] = useState('');
  const [creatingCoupon, setCreatingCoupon] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const d = await apiFetch('/api/partners/dashboard');
      setData(d);
    } catch (err) {
      if (err.message === 'Not a registered partner') setNotPartner(true);
      else setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // ── Styles ──────────────────────────────────────────────────────────────────
  const styles = `
    @import url('https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,900;1,900&family=Instrument+Sans:wght@400;600;700&family=DM+Mono:wght@400;500&display=swap');
    .pd-root * { box-sizing: border-box; margin: 0; padding: 0; }
    .pd-root { font-family: 'Instrument Sans', sans-serif; background: #08080D; color: #F2F0E8; min-height: 100vh; }
    .pd-tab { padding: 10px 20px; border-radius: 100px; border: 1px solid rgba(255,255,255,0.08); background: none; color: rgba(255,255,255,0.4); cursor: pointer; font-size: 13px; font-weight: 600; transition: all .2s; }
    .pd-tab.active { background: rgba(197,160,40,0.12); border-color: rgba(197,160,40,0.3); color: #C5A028; }
    .pd-table { width: 100%; border-collapse: collapse; }
    .pd-table th { text-align: left; padding: 12px 16px; font-size: 10px; font-weight: 700; color: rgba(255,255,255,0.3); text-transform: uppercase; letter-spacing: .12em; border-bottom: 1px solid rgba(255,255,255,0.06); }
    .pd-table td { padding: 14px 16px; font-size: 13px; color: rgba(255,255,255,0.7); border-bottom: 1px solid rgba(255,255,255,0.04); }
    .pd-table tr:hover td { background: rgba(255,255,255,0.02); }
  `;

  // ── Loading ──────────────────────────────────────────────────────────────────
  if (loading) return (
    <div className="pd-root" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh' }}>
      <style>{styles}</style>
      <div style={{ textAlign: 'center' }}>
        <div style={{ width: 40, height: 40, border: '3px solid rgba(197,160,40,0.2)', borderTopColor: '#C5A028', borderRadius: '50%', animation: 'spin 1s linear infinite', margin: '0 auto 16px' }} />
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
        <p style={{ color: 'rgba(255,255,255,0.3)', fontSize: 12, letterSpacing: '.2em' }}>CARGANDO PARTNER DASHBOARD</p>
      </div>
    </div>
  );

  // ── Not a partner: show apply form ───────────────────────────────────────────
  if (notPartner || applied) return (
    <div className="pd-root" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', padding: '40px 20px' }}>
      <style>{styles}</style>
      {applied ? (
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 64, marginBottom: 24 }}>🎉</div>
          <h2 style={{ fontFamily: 'Playfair Display, serif', fontSize: 32, fontWeight: 900, marginBottom: 12 }}>¡Solicitud enviada!</h2>
          <p style={{ color: 'rgba(255,255,255,0.5)', maxWidth: 400 }}>Tu aplicación está en revisión. Te notificaremos por email cuando sea aprobada (generalmente 24-48hs).</p>
        </div>
      ) : (
        <ApplyForm onSuccess={() => setApplied(true)} />
      )}
    </div>
  );

  if (error) return (
    <div className="pd-root" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh' }}>
      <style>{styles}</style>
      <div style={{ textAlign: 'center', color: '#ef4444' }}>{error}</div>
    </div>
  );

  if (!data) return null;

  const { partner, metrics, referrals, commissions, payouts, discountCodes = [], subTenants = [], referralLink } = data;

  // ── Monthly chart data ────────────────────────────────────────────────────────
  const last6months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date();
    d.setMonth(d.getMonth() - (5 - i));
    return d.toISOString().slice(0, 7);
  });

  const mrrByMonth = last6months.map(m => ({
    label: m.slice(5),
    value: commissions.filter(c => c.billing_period === m && c.status !== 'refunded').reduce((s, c) => s + parseFloat(c.commission_amount), 0),
  }));

  return (
    <div className="pd-root">
      <style>{styles}</style>

      {/* HEADER */}
      <div style={{ padding: '28px 40px', borderBottom: '1px solid rgba(255,255,255,0.06)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(255,255,255,0.01)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <div style={{ width: 36, height: 36, background: '#C5A028', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 900, color: '#fff', fontSize: 16, transform: 'rotate(6deg)' }}>A</div>
          <div>
            <div style={{ fontFamily: 'Playfair Display, serif', fontSize: 20, fontWeight: 900 }}>ALEX <em style={{ color: '#C5A028', fontStyle: 'italic' }}>IO</em></div>
            <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.3)', letterSpacing: '.15em', textTransform: 'uppercase' }}>Partner Program</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <Badge status={partner.status} />
          <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.5)' }}>{partner.company_name || 'Mi Cuenta'}</div>
        </div>
      </div>

      <div style={{ maxWidth: 1200, margin: '0 auto', padding: '40px 40px' }}>

        {/* PENDING APPROVAL NOTICE */}
        {partner.status === 'pending_approval' && (
          <div style={{ padding: '16px 20px', borderRadius: 12, background: 'rgba(197,160,40,0.08)', border: '1px solid rgba(197,160,40,0.2)', marginBottom: 32, fontSize: 14, color: 'rgba(255,255,255,0.7)' }}>
            ⏳ <strong style={{ color: '#C5A028' }}>Solicitud en revisión.</strong> Estamos verificando tu cuenta. El acceso completo estará disponible cuando el equipo de ALEX IO apruebe tu perfil.
          </div>
        )}

        {/* REFERRAL LINK */}
        <div style={{ padding: '20px 24px', borderRadius: 16, background: 'rgba(197,160,40,0.06)', border: '1px solid rgba(197,160,40,0.2)', marginBottom: 40, display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 240 }}>
            <div style={{ fontSize: 11, color: '#C5A028', fontWeight: 700, letterSpacing: '.1em', textTransform: 'uppercase', marginBottom: 6 }}>Tu Link de Referidos</div>
            <div style={{ fontFamily: 'DM Mono, monospace', fontSize: 13, color: 'rgba(255,255,255,0.8)', wordBreak: 'break-all' }}>{referralLink}</div>
          </div>
          <CopyBtn text={referralLink} />
        </div>

        {/* TABS */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 32, flexWrap: 'wrap' }}>
          {[
            ['overview','📊 Resumen'],
            ['clients','👥 Clientes'],
            ['commissions','💰 Comisiones'],
            ['payments','💸 Pagos y Retiros'],
            ['coupons','🏷️ Cupones (Descuentos)'],
            ...(partner.is_white_label ? [['whitelabel', '🏢 Mi Marca (White Label)']] : []),
            ...(partner.type === 'agency' ? [['agency', '🏢 Panel de Agencia']] : [])
          ].map(([k, l]) => (
            <button key={k} className={`pd-tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>

        {tab === 'agency' && <AgencySubPanel partner={partner} />}

        {/* ── OVERVIEW ── */}
        {tab === 'overview' && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 16, marginBottom: 40 }}>
              <StatCard icon="💵" label="MRR Generado" value={`$${metrics.mrr.toFixed(0)}`} sub="Este mes" />
              <StatCard icon="📈" label="Comisión Estimada" value={`$${metrics.estimatedCommission.toFixed(0)}`} sub="Pendiente de cobro" />
              <StatCard icon="⏳" label="En Revisión" value={`$${metrics.pendingCommission.toFixed(0)}`} sub="Periodo de clearing" />
              <StatCard icon="✅" label="Comisión Pagada" value={`$${metrics.paidCommission.toFixed(0)}`} sub="Total histórico" color="#10b981" />
              <StatCard icon="👤" label="Clientes Activos" value={metrics.activeClients} sub="Suscripciones vigentes" color="#818cf8" />
              <StatCard icon="📉" label="Churn Rate" value={`${metrics.churnRate}%`} sub="Clientes cancelados" color="#ef4444" />
              <StatCard icon="🎯" label="Conversión" value={`${metrics.conversionRate}%`} sub="Leads → Pagando" color="#06b6d4" />
              <StatCard icon="🖱️" label="Clicks (30d)" value={metrics.totalClicks} sub="Visitas con tu link" color="#a78bfa" />
            </div>

            <div style={{ padding: '28px 28px', borderRadius: 16, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'rgba(255,255,255,0.4)', textTransform: 'uppercase', letterSpacing: '.1em', marginBottom: 20 }}>Comisiones — Últimos 6 meses</div>
              <BarChart data={mrrByMonth} />
            </div>
          </>
        )}

        {/* ── CLIENTS ── */}
        {tab === 'clients' && (
          <div style={{ borderRadius: 16, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.06)' }}>
            <table className="pd-table">
              <thead>
                <tr>
                  <th>Tenant ID</th>
                  <th>Fuente</th>
                  <th>Código Usado</th>
                  <th>Estado</th>
                  <th>Fecha Alta</th>
                  <th>Conversión</th>
                </tr>
              </thead>
              <tbody>
                {referrals.length === 0 ? (
                  <tr><td colSpan={6} style={{ textAlign: 'center', padding: 40, color: 'rgba(255,255,255,0.2)' }}>Aún no tienes clientes referidos</td></tr>
                ) : referrals.map(r => (
                  <tr key={r.id}>
                    <td style={{ fontFamily: 'DM Mono, monospace', fontSize: 11 }}>{r.tenant_id?.slice(0, 12)}…</td>
                    <td>{r.attribution_source}</td>
                    <td><span style={{ fontFamily: 'DM Mono, monospace', fontSize: 11, color: '#C5A028' }}>{r.referral_code}</span></td>
                    <td><Badge status={r.conversion_status} /></td>
                    <td>{new Date(r.created_at).toLocaleDateString()}</td>
                    <td>{r.converted_at ? new Date(r.converted_at).toLocaleDateString() : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* ── COMMISSIONS ── */}
        {tab === 'commissions' && (
          <div style={{ borderRadius: 16, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.06)' }}>
            <table className="pd-table">
              <thead>
                <tr>
                  <th>Período</th>
                  <th>Factura</th>
                  <th>Proveedor</th>
                  <th>Monto Cliente</th>
                  <th>Tasa</th>
                  <th>Tu Comisión</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {commissions.length === 0 ? (
                  <tr><td colSpan={7} style={{ textAlign: 'center', padding: 40, color: 'rgba(255,255,255,0.2)' }}>Sin comisiones registradas aún</td></tr>
                ) : commissions.map(c => (
                  <tr key={c.id}>
                    <td style={{ fontFamily: 'DM Mono, monospace' }}>{c.billing_period}</td>
                    <td style={{ fontFamily: 'DM Mono, monospace', fontSize: 11 }}>{c.invoice_id?.slice(0, 16) || '—'}</td>
                    <td>{c.billing_provider}</td>
                    <td>${parseFloat(c.amount).toFixed(2)} {c.currency}</td>
                    <td>{c.commission_rate}%</td>
                    <td style={{ color: '#C5A028', fontWeight: 700 }}>${parseFloat(c.commission_amount).toFixed(2)}</td>
                    <td><Badge status={c.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* ── PAYOUTS ── */}
        {tab === 'payments' && (
          <div style={{ borderRadius: 16, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.06)' }}>
            <table className="pd-table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Monto</th>
                  <th>Método</th>
                  <th>Referencia</th>
                  <th>Estado</th>
                  <th>Pagado</th>
                </tr>
              </thead>
              <tbody>
                {payouts.length === 0 ? (
                  <tr><td colSpan={6} style={{ textAlign: 'center', padding: 40, color: 'rgba(255,255,255,0.2)' }}>Sin pagos realizados aún</td></tr>
                ) : payouts.map(p => (
                  <tr key={p.id}>
                    <td>{new Date(p.created_at).toLocaleDateString()}</td>
                    <td style={{ fontWeight: 700, color: '#10b981' }}>${parseFloat(p.amount).toFixed(2)} {p.currency}</td>
                    <td>{p.payout_provider}</td>
                    <td style={{ fontFamily: 'DM Mono, monospace', fontSize: 11 }}>{p.payout_reference || '—'}</td>
                    <td><Badge status={p.status} /></td>
                    <td>{p.paid_at ? new Date(p.paid_at).toLocaleDateString() : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* ── COUPONS (DISCOUNT CODES) ── */}
        {tab === 'coupons' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 32 }}>
            {/* List Existing Coupons */}
            <div style={{ borderRadius: 16, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.06)', background: 'rgba(255,255,255,0.01)' }}>
              <div style={{ padding: '20px 24px', borderBottom: '1px solid rgba(255,255,255,0.06)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 14, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.08em', color: 'rgba(255,255,255,0.6)' }}>Mis Cupones de Descuento Activos</span>
                <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.3)' }}>({discountCodes.length} de 3 creados)</span>
              </div>
              <table className="pd-table">
                <thead>
                  <tr>
                    <th>Código</th>
                    <th>Descuento</th>
                    <th>Aplica A</th>
                    <th>Usos</th>
                    <th>Estado</th>
                    <th>Creado</th>
                  </tr>
                </thead>
                <tbody>
                  {discountCodes.length === 0 ? (
                    <tr><td colSpan={6} style={{ textAlign: 'center', padding: 40, color: 'rgba(255,255,255,0.2)' }}>Aún no tienes cupones creados</td></tr>
                  ) : discountCodes.map(c => (
                    <tr key={c.id}>
                      <td style={{ fontFamily: 'DM Mono, monospace', fontWeight: 700, color: '#C5A028' }}>{c.code}</td>
                      <td>{c.discount_value}%</td>
                      <td>{c.applies_to === 'first_month' ? 'Primer Mes' : 'Recurrente'}</td>
                      <td>{c.uses_count} {c.max_uses ? `/ ${c.max_uses}` : ''}</td>
                      <td><Badge status={c.active ? 'active' : 'suspended'} /></td>
                      <td>{new Date(c.created_at).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Create New Coupon Form */}
            {discountCodes.length < 3 && (
              <div style={{ padding: 28, borderRadius: 16, border: '1px solid rgba(255,255,255,0.06)', background: 'rgba(255,255,255,0.02)', maxWidth: 600 }}>
                <h3 style={{ fontFamily: 'Playfair Display, serif', fontSize: 24, fontWeight: 900, marginBottom: 8 }}>Crear Cupón Personalizado</h3>
                <p style={{ color: 'rgba(255,255,255,0.4)', fontSize: 13, marginBottom: 20 }}>
                  Ofrece un descuento a tus referidos. Ellos obtendrán el descuento al pagar y tú ganarás tu comisión de partner.
                </p>

                <form onSubmit={async (e) => {
                  e.preventDefault();
                  setCreatingCoupon(true);
                  setCouponError('');
                  setCouponSuccess('');
                  try {
                    await apiFetch('/api/partners/coupons', {
                      method: 'POST',
                      body: JSON.stringify({ code: newCouponCode, discountValue: newCouponVal })
                    });
                    setCouponSuccess('¡Cupón creado exitosamente!');
                    setNewCouponCode('');
                    load(); // Refresh data
                  } catch (err) {
                    setCouponError(err.message);
                  } finally {
                    setCreatingCoupon(false);
                  }
                }} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'rgba(255,255,255,0.5)', textTransform: 'uppercase' }}>Código del Cupón (Ej: CARLOS20, INFLUALEX)</label>
                    <input
                      type="text"
                      value={newCouponCode}
                      onChange={e => setNewCouponCode(e.target.value)}
                      placeholder="MINIMO 3 LETRAS O NUMEROS"
                      required
                      style={{ padding: '12px 14px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.1)', background: '#0d0d1a', color: '#fff', fontSize: 14, outline: 'none' }}
                    />
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'rgba(255,255,255,0.5)', textTransform: 'uppercase' }}>Porcentaje de Descuento (5% a 25%)</label>
                    <select
                      value={newCouponVal}
                      onChange={e => setNewCouponVal(parseInt(e.target.value))}
                      style={{ padding: '12px 14px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.1)', background: '#0d0d1a', color: '#fff', fontSize: 14, outline: 'none' }}
                    >
                      <option value={5}>5% de Descuento</option>
                      <option value={10}>10% de Descuento (Recomendado)</option>
                      <option value={15}>15% de Descuento</option>
                      <option value={20}>20% de Descuento</option>
                      <option value={25}>25% de Descuento</option>
                    </select>
                  </div>

                  {couponError && <div style={{ padding: '12px 16px', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.2)', borderRadius: 10, color: '#ef4444', fontSize: 13 }}>{couponError}</div>}
                  {couponSuccess && <div style={{ padding: '12px 16px', background: 'rgba(16,185,129,0.1)', border: '1px solid rgba(16,185,129,0.2)', borderRadius: 10, color: '#10b981', fontSize: 13 }}>{couponSuccess}</div>}

                  <button
                    type="submit"
                    disabled={creatingCoupon}
                    style={{
                      alignSelf: 'flex-start',
                      padding: '12px 24px',
                      borderRadius: 100,
                      border: 'none',
                      background: '#C5A028',
                      color: '#fff',
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: creatingCoupon ? 'not-allowed' : 'pointer',
                      opacity: creatingCoupon ? 0.6 : 1,
                      textTransform: 'uppercase',
                      letterSpacing: '.05em'
                    }}
                  >
                    {creatingCoupon ? 'Creando...' : 'Crear Cupón →'}
                  </button>
                </form>
              </div>
            )}
          </div>
        )}

        {tab === 'whitelabel' && partner.is_white_label && (
          <WhiteLabelSettings partner={partner} subTenants={subTenants} />
        )}
      </div>
    </div>
  );
};


export default PartnerDashboard;
