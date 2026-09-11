import React, { useState, useEffect, useCallback } from 'react';
import AgencySubPanel from './AgencySubPanel';
import WhiteLabelSettings from './WhiteLabelSettings';
import { NavItem } from './ui/EnterpriseUI';
import { ThemeToggle } from './ui/ThemeToggle';
import { LanguageSelector } from './ui/LanguageSelector';
import { 
  LayoutDashboard, 
  Users, 
  CreditCard, 
  TrendingUp, 
  Tag,
  Briefcase,
  Building2,
  LogOut,
  Image as ImageIcon
} from 'lucide-react';

const LAYOUT = {
  wrapper: {
    display:'flex', minHeight:'100vh',
    fontFamily:'var(--font-sans)',
    background:'var(--bg-base)',
    color:'var(--text-primary)',
  },
  sidebar: {
    width:230,
    minHeight:'100vh',
    background:'var(--sidebar-bg)',
    display:'flex', flexDirection:'column',
    position:'fixed', top:0, left:0, bottom:0,
    zIndex:50,
    borderRight:'1px solid var(--sidebar-border)',
  },
  sidebarLogo: {
    padding:'20px 16px 16px',
    borderBottom:'1px solid var(--sidebar-border)',
    display:'flex', alignItems:'center', gap:10,
  },
  sidebarLogoMark: {
    width:30, height:30, borderRadius:8,
    background:'var(--accent)',
    display:'flex', alignItems:'center', justifyContent:'center',
    color:'white', fontSize:15, fontWeight:800, flexShrink:0,
  },
  sidebarLogoText: {
    color:'var(--sidebar-text-active)',
    fontSize:14, fontWeight:800, letterSpacing:'-0.3px',
  },
  sidebarNav: {
    flex:1, padding:'10px 0', overflowY:'auto',
  },
  sidebarFooter: {
    padding:'14px 16px',
    borderTop:'1px solid var(--sidebar-border)',
    display:'flex', alignItems:'center', gap:10,
  },
  avatar: {
    width:30, height:30, borderRadius:'50%',
    background:'var(--accent)',
    display:'flex', alignItems:'center', justifyContent:'center',
    color:'white', fontSize:12, fontWeight:700, flexShrink:0,
  },
  content: {
    flex:1, marginLeft:230,
    display:'flex', flexDirection:'column', minHeight:'100vh',
  },
  header: {
    background:'var(--bg-surface)',
    borderBottom:'1px solid var(--border)',
    padding:'13px 28px',
    display:'flex', alignItems:'center', justifyContent:'space-between',
    boxShadow:'var(--shadow-xs)',
    position:'sticky', top:0, zIndex:40,
  },
  headerTitle: {
    fontSize:15, fontWeight:800,
    color:'var(--text-primary)', margin:0, letterSpacing:'-0.3px',
  },
  statsGrid: {
    display:'grid',
    gridTemplateColumns:'repeat(4, minmax(0,1fr))',
    gap:12,
  },
  mainPadding: {
    padding:'20px 28px',
  },
};

const API = (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) ? window.location.origin : (import.meta.env.VITE_API_URL || '');

async function apiFetch(path, opts = {}) {
  const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(opts.headers || {}) },
  });
  if (!res.ok) throw new Error((await res.json()).error || 'API error');
  return res.json();
}

// ─── Stat Card (UI Enterprise - Glassmorphic) ───────────────────────────────
const StatCard = ({ label, value, sub, color = 'var(--text-accent)', icon }) => (
  <div className="glass-card animate-fade-in" style={{
    padding: '24px', borderRadius: 'var(--radius-lg)', display: 'flex', flexDirection: 'column', gap: 10,
    transition: 'all var(--transition)', cursor: 'default',
  }}>
    <div style={{ fontSize: 24, display: 'flex', alignItems: 'center', gap: 8 }}>
      <span>{icon}</span>
    </div>
    <div style={{ fontFamily: 'var(--font-mono), monospace', fontSize: 28, fontWeight: 800, color }}>{value}</div>
    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '.06em' }}>{label}</div>
    {sub && <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{sub}</div>}
  </div>
);

// ─── Mini Bar Chart ───────────────────────────────────────────────────────────
const BarChart = ({ data, color = 'var(--accent)' }) => {
  const max = Math.max(...data.map(d => d.value), 1);
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8, height: 100, paddingBottom: 8 }}>
      {data.map((d, i) => (
        <div key={i} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
          <div style={{
            width: '100%', background: `linear-gradient(to top, var(--accent-from), ${color})`, opacity: 0.75 + (d.value / max) * 0.25,
            height: `${Math.max((d.value / max) * 80, 6)}px`, borderRadius: '4px 4px 0 0',
            transition: 'height .4s cubic-bezier(0.4, 0, 0.2, 1)',
            boxShadow: 'var(--shadow-sm)'
          }} />
          <div style={{ fontSize: 9, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{d.label}</div>
        </div>
      ))}
    </div>
  );
};

// ─── Pill Badge (Enterprise) ──────────────────────────────────────────────────
const Badge = ({ status }) => {
  const map = {
    paying:            { label: 'Activo',    bg: 'var(--success-subtle)', color: 'var(--success)' },
    lead:              { label: 'Lead',      bg: 'var(--warning-subtle)',  color: 'var(--warning)' },
    churned:           { label: 'Churned',   bg: 'var(--danger-subtle)',   color: 'var(--danger)' },
    approved:          { label: 'Aprobado',  bg: 'var(--success-subtle)', color: 'var(--success)' },
    pending_clearance: { label: 'En revisión', bg: 'var(--warning-subtle)', color: 'var(--warning)' },
    paid:              { label: 'Pagado',    bg: 'var(--accent-subtle)',  color: 'var(--text-accent)' },
    refunded:          { label: 'Reembolso', bg: 'var(--danger-subtle)',   color: 'var(--danger)' },
    pending:           { label: 'Pendiente', bg: 'var(--warning-subtle)', color: 'var(--warning)' },
    active:            { label: 'Activo',    bg: 'var(--success-subtle)', color: 'var(--success)' },
    pending_approval:  { label: 'Esperando aprobación', bg: 'var(--warning-subtle)', color: 'var(--warning)' },
    suspended:         { label: 'Suspendido',bg: 'var(--danger-subtle)',  color: 'var(--danger)' },
  };
  const s = map[status] || { label: status, bg: 'var(--bg-surface-2)', color: 'var(--text-primary)' };
  return (
    <span className="glass-badge" style={{ background: s.bg, color: s.color, border: '1px solid var(--border)' }}>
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
    <button onClick={copy} className="glass-btn-ghost" style={{
      padding: '8px 14px', borderRadius: 'var(--radius-sm)', fontSize: 12, fontWeight: 700,
      backgroundColor: copied ? 'var(--success-subtle)' : '',
      borderColor: copied ? 'var(--success)' : '',
      color: copied ? 'var(--success)' : 'var(--text-secondary)',
    }}>
      {copied ? '✓ Copiado' : '📋 Copiar'}
    </button>
  );
};

// ─── Materiales de Marketing (11 sep 2026) ─────────────────────────────────────
// Catálogo que sube el SuperAdmin (control de marca) -- cada imagen viene
// con SU link de referido de este partner ya insertado en el texto, listo
// para copiar y pegar donde el partner quiera compartir la oferta.
const MaterialsTab = () => {
  const [assets, setAssets] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch('/api/partners/marketing-assets')
      .then(d => setAssets(d.assets || []))
      .catch(e => setError(e.message));
  }, []);

  if (error) return <p style={{ color: 'var(--danger)', fontSize: 13 }}>{error}</p>;
  if (assets === null) return <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Cargando materiales...</p>;
  if (assets.length === 0) return <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Todavía no hay materiales de marketing disponibles -- volvé a chequear más adelante.</p>;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(260px,1fr))', gap: 20 }}>
      {assets.map(a => (
        <div key={a.id} className="glass-card animate-fade-in" style={{ borderRadius: 'var(--radius-lg)', overflow: 'hidden' }}>
          <img src={a.imageUrl} alt={a.title} style={{ width: '100%', height: 160, objectFit: 'cover', display: 'block' }} />
          <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>{a.title}</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>{a.caption}</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <CopyBtn text={a.caption} />
              <a href={a.imageUrl} download target="_blank" rel="noreferrer" className="glass-btn-ghost" style={{ padding: '8px 14px', borderRadius: 'var(--radius-sm)', fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', textDecoration: 'none' }}>
                ⬇️ Imagen
              </a>
            </div>
          </div>
        </div>
      ))}
    </div>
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
      <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '.08em' }}>{label}</label>
      {options ? (
        <select value={form[key]} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
          className="glass-input"
          style={{ width: '100%', height: 'auto', background: 'var(--bg-surface-2)', color: 'var(--text-primary)' }}>
          {options.map(o => <option key={o.v} value={o.v} style={{ background: 'var(--bg-surface)', color: 'var(--text-primary)' }}>{o.l}</option>)}
        </select>
      ) : (
        <input type={type} value={form[key]} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} required
          className="glass-input"
          style={{ background: 'var(--bg-surface-2)', color: 'var(--text-primary)' }} />
      )}
    </div>
  );

  return (
    <div className="glass-card animate-fade-in" style={{ maxWidth: 540, width: '100%', margin: '0 auto', padding: '32px', borderRadius: 'var(--radius-lg)' }}>
      <h2 style={{ fontSize: 32, fontWeight: 800, marginBottom: 8, letterSpacing: '-0.02em', color: 'var(--text-primary)' }}>
        Únete al <span style={{ color: 'var(--text-accent)' }}>Partner Program</span>
      </h2>
      <p style={{ color: 'var(--text-secondary)', marginBottom: 28, fontSize: 14, lineHeight: 1.6 }}>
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
        {error && <div style={{ padding: '12px 16px', background: 'var(--danger-subtle)', border: '1px solid var(--danger)', borderRadius: 'var(--radius-sm)', color: 'var(--danger)', fontSize: 13 }}>{error}</div>}
        <button type="submit" disabled={loading} className="glass-btn" style={{
          width: '100%', opacity: loading ? 0.6 : 1, letterSpacing: '.05em',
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
    .pd-root * { box-sizing: border-box; margin: 0; padding: 0; }
    .pd-root {
      font-family: var(--font-sans, sans-serif);
      background-color: var(--bg-base);
      color: var(--text-primary);
      min-height: 100vh;
      transition: background-color var(--transition), color var(--transition);
    }
    .pd-tab {
      padding: 10px 20px;
      border-radius: 100px;
      border: 1px solid var(--border);
      background: transparent;
      color: var(--text-secondary);
      cursor: pointer;
      font-size: 13px;
      font-weight: 600;
      transition: var(--transition);
    }
    .pd-tab:hover {
      border-color: var(--border-strong);
      color: var(--text-primary);
    }
    .pd-tab.active {
      background: var(--accent-subtle);
      border-color: var(--accent);
      color: var(--text-accent);
    }
    .pd-table {
      width: 100%;
      border-collapse: collapse;
    }
    .pd-table th {
      text-align: left;
      padding: 14px 16px;
      font-size: 10px;
      font-weight: 700;
      color: var(--text-muted);
      text-transform: uppercase;
      letter-spacing: .12em;
      border-bottom: 1px solid var(--border);
    }
    .pd-table td {
      padding: 14px 16px;
      font-size: 13px;
      color: var(--text-secondary);
      border-bottom: 1px solid var(--border);
    }
    .pd-table tr:hover td {
      background: var(--bg-surface-2);
      color: var(--text-primary);
    }
    
    .animate-fade-in {
      animation: fadeIn 0.4s ease-out forwards;
    }
    @keyframes fadeIn {
      from { opacity: 0; transform: translateY(4px); }
      to { opacity: 1; transform: translateY(0); }
    }
  `;

  // ── Loading ──────────────────────────────────────────────────────────────────
  if (loading) return (
    <div className="pd-root" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh' }}>
      <style>{styles}</style>
      <div style={{ textAlign: 'center' }}>
        <div style={{ width: 40, height: 40, border: '3px solid var(--border)', borderTopColor: 'var(--accent)', borderRadius: '50%', animation: 'spin 1s linear infinite', margin: '0 auto 16px' }} />
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
        <p style={{ color: 'var(--text-muted)', fontSize: 11, letterSpacing: '.2em' }}>CARGANDO PARTNER DASHBOARD</p>
      </div>
    </div>
  );

  // ── Not a partner: show apply form ───────────────────────────────────────────
  if (notPartner || applied) return (
    <div className="pd-root" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', padding: '40px 20px' }}>
      <style>{styles}</style>
      {applied ? (
        <div className="glass-card animate-fade-in" style={{ textAlign: 'center', padding: '40px', borderRadius: 'var(--radius-lg)', maxWidth: 440 }}>
          <div style={{ fontSize: 64, marginBottom: 24 }}>🎉</div>
          <h2 style={{ fontSize: 28, fontWeight: 850, marginBottom: 12, color: 'var(--text-primary)' }}>¡Solicitud enviada!</h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: 14, lineHeight: 1.6 }}>Tu aplicación está en revisión. Te notificaremos por email cuando sea aprobada (generalmente 24-48hs).</p>
        </div>
      ) : (
        <ApplyForm onSuccess={() => setApplied(true)} />
      )}
    </div>
  );

  if (error) return (
    <div className="pd-root" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100vh' }}>
      <style>{styles}</style>
      <div className="glass-card animate-fade-in" style={{ textAlign: 'center', color: 'var(--danger)', padding: '24px 32px', borderRadius: 'var(--radius-md)', border: '1px solid var(--danger)' }}>{error}</div>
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

  const handleLogout = () => {
    localStorage.removeItem('alex_io_token');
    sessionStorage.removeItem('alex_io_token');
    window.location.reload();
  };

  const navItems = [
    { id: 'overview', label: 'Resumen', icon: LayoutDashboard },
    { id: 'clients', label: 'Clientes', icon: Users },
    { id: 'commissions', label: 'Comisiones', icon: CreditCard },
    { id: 'payments', label: 'Pagos y Retiros', icon: TrendingUp },
    { id: 'coupons', label: 'Cupones', icon: Tag },
    { id: 'materials', label: 'Materiales', icon: ImageIcon },
    ...(partner.is_white_label ? [{ id: 'whitelabel', label: 'Mi Marca', icon: Briefcase }] : []),
    ...(partner.type === 'agency' ? [{ id: 'agency', label: 'Panel de Agencia', icon: Building2 }] : []),
  ];

  return (
    <div style={LAYOUT.wrapper}>
      <style>{styles}</style>

      {/* Sidebar */}
      <div style={LAYOUT.sidebar}>
        {/* Logo */}
        <div style={LAYOUT.sidebarLogo}>
          <div style={LAYOUT.sidebarLogoMark}>🤖</div>
          <div style={LAYOUT.sidebarLogoText}>
            ALEX <span style={{ color: 'var(--accent)' }}>IO</span>
          </div>
        </div>

        {/* Navigation */}
        <div style={LAYOUT.sidebarNav}>
          {navItems.map((item) => (
            <NavItem
              key={item.id}
              icon={<item.icon size={16} />}
              label={item.label}
              active={tab === item.id}
              onClick={() => setTab(item.id)}
            />
          ))}
        </div>

        {/* Footer */}
        <div style={LAYOUT.sidebarFooter}>
          <div style={LAYOUT.avatar}>
            {partner.company_name?.charAt(0).toUpperCase() || 'P'}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--sidebar-text-active)', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
              {partner.company_name || 'Partner Account'}
            </span>
            <span style={{ fontSize: 9, color: 'var(--sidebar-text)' }}>{partner.type?.toUpperCase()}</span>
          </div>
          <button
            onClick={handleLogout}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--sidebar-text)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              padding: 4,
              borderRadius: 4,
              transition: 'color var(--t)',
            }}
            onMouseEnter={e => e.currentTarget.style.color = 'var(--danger)'}
            onMouseLeave={e => e.currentTarget.style.color = 'var(--sidebar-text)'}
            title="Cerrar Sesión"
          >
            <LogOut size={16} />
          </button>
        </div>
      </div>

      {/* Content */}
      <div style={LAYOUT.content}>
        {/* Header */}
        <header style={LAYOUT.header}>
          <h2 style={LAYOUT.headerTitle}>
            {navItems.find(i => i.id === tab)?.label || 'Partner Program'}
          </h2>
          
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <ThemeToggle />
            <LanguageSelector />
            <Badge status={partner.status} />
          </div>
        </header>

        {/* Main Content */}
        <main style={LAYOUT.mainPadding}>

        {/* PENDING APPROVAL NOTICE */}
        {partner.status === 'pending_approval' && (
          <div className="glass-card" style={{ padding: '16px 20px', borderRadius: 'var(--radius-md)', border: '1px solid var(--warning)', background: 'var(--warning-subtle)', marginBottom: 32, fontSize: 14, color: 'var(--text-primary)' }}>
            ⏳ <strong style={{ color: 'var(--warning)' }}>Solicitud en revisión.</strong> Estamos verificando tu cuenta. El acceso completo estará disponible cuando el equipo de ALEX IO apruebe tu perfil.
          </div>
        )}

        {/* REFERRAL LINK */}
        <div className="glass-card" style={{ padding: '20px 24px', borderRadius: 'var(--radius-lg)', background: 'var(--accent-subtle)', border: '1px solid var(--border-accent)', marginBottom: 40, display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', boxShadow: 'var(--shadow-accent)' }}>
          <div style={{ flex: 1, minWidth: 240 }}>
            <div style={{ fontSize: 11, color: 'var(--text-accent)', fontWeight: 700, letterSpacing: '.1em', textTransform: 'uppercase', marginBottom: 6 }}>Tu Link de Referidos</div>
            <div style={{ fontFamily: 'var(--font-mono), monospace', fontSize: 13, color: 'var(--text-primary)', wordBreak: 'break-all' }}>{referralLink}</div>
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
            ['materials','🖼️ Materiales'],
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
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 20, marginBottom: 40 }}>
              <StatCard icon="💵" label="MRR Generado" value={`$${metrics.mrr.toFixed(0)}`} sub="Este mes" color="var(--text-accent)" />
              <StatCard icon="📈" label="Comisión Estimada" value={`$${metrics.estimatedCommission.toFixed(0)}`} sub="Pendiente de clearing" color="var(--text-accent)" />
              <StatCard icon="⏳" label="En Revisión" value={`$${metrics.pendingCommission.toFixed(0)}`} sub="Periodo de clearing" color="var(--warning)" />
              <StatCard icon="✅" label="Comisión Pagada" value={`$${metrics.paidCommission.toFixed(0)}`} sub="Total histórico" color="var(--success)" />
              <StatCard icon="👤" label="Clientes Activos" value={metrics.activeClients} sub="Suscripciones vigentes" color="var(--text-accent)" />
              <StatCard icon="📉" label="Churn Rate" value={`${metrics.churnRate}%`} sub="Clientes cancelados" color="var(--danger)" />
              <StatCard icon="🎯" label="Conversión" value={`${metrics.conversionRate}%`} sub="Leads → Pagando" color="var(--info)" />
              <StatCard icon="🖱️" label="Clicks (30d)" value={metrics.totalClicks} sub="Visitas con tu link" color="var(--text-accent)" />
            </div>

            <div className="glass-card animate-fade-in" style={{ padding: '28px', borderRadius: 'var(--radius-lg)' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '.1em', marginBottom: 20 }}>Comisiones — Últimos 6 meses</div>
              <BarChart data={mrrByMonth} />
            </div>
          </>
        )}

        {/* ── CLIENTS ── */}
        {tab === 'clients' && (
          <div className="glass-card animate-fade-in" style={{ borderRadius: 'var(--radius-lg)', overflow: 'hidden' }}>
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
                  <tr><td colSpan={6} style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>Aún no tienes clientes referidos</td></tr>
                ) : referrals.map(r => (
                  <tr key={r.id}>
                    <td style={{ fontFamily: 'var(--font-mono), monospace', fontSize: 11 }}>{r.tenant_id?.slice(0, 12)}…</td>
                    <td>{r.attribution_source}</td>
                    <td><span style={{ fontFamily: 'var(--font-mono), monospace', fontSize: 11, color: 'var(--text-accent)', fontWeight: 600 }}>{r.referral_code}</span></td>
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
          <div className="glass-card animate-fade-in" style={{ borderRadius: 'var(--radius-lg)', overflow: 'hidden' }}>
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
                  <tr><td colSpan={7} style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>Sin comisiones registradas aún</td></tr>
                ) : commissions.map(c => (
                  <tr key={c.id}>
                    <td style={{ fontFamily: 'var(--font-mono), monospace' }}>{c.billing_period}</td>
                    <td style={{ fontFamily: 'var(--font-mono), monospace', fontSize: 11 }}>{c.invoice_id?.slice(0, 16) || '—'}</td>
                    <td>{c.billing_provider}</td>
                    <td>${parseFloat(c.amount).toFixed(2)} {c.currency}</td>
                    <td>{c.commission_rate}%</td>
                    <td style={{ color: 'var(--text-accent)', fontWeight: 700 }}>${parseFloat(c.commission_amount).toFixed(2)}</td>
                    <td><Badge status={c.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* ── PAYOUTS ── */}
        {tab === 'payments' && (
          <div className="glass-card animate-fade-in" style={{ borderRadius: 'var(--radius-lg)', overflow: 'hidden' }}>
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
                  <tr><td colSpan={6} style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>Sin pagos realizados aún</td></tr>
                ) : payouts.map(p => (
                  <tr key={p.id}>
                    <td>{new Date(p.created_at).toLocaleDateString()}</td>
                    <td style={{ fontWeight: 700, color: 'var(--success)' }}>${parseFloat(p.amount).toFixed(2)} {p.currency}</td>
                    <td>{p.payout_provider}</td>
                    <td style={{ fontFamily: 'var(--font-mono), monospace', fontSize: 11 }}>{p.payout_reference || '—'}</td>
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
            <div className="glass-card animate-fade-in" style={{ borderRadius: 'var(--radius-lg)', overflow: 'hidden' }}>
              <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 14, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.08em', color: 'var(--text-secondary)' }}>Mis Cupones de Descuento Activos</span>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>({discountCodes.length} de 3 creados)</span>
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
                    <tr><td colSpan={6} style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>Aún no tienes cupones creados</td></tr>
                  ) : discountCodes.map(c => (
                    <tr key={c.id}>
                      <td style={{ fontFamily: 'var(--font-mono), monospace', fontWeight: 700, color: 'var(--text-accent)' }}>{c.code}</td>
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
              <div className="glass-card animate-fade-in" style={{ padding: 28, borderRadius: 'var(--radius-lg)', maxWidth: 600 }}>
                <h3 style={{ fontSize: 22, fontWeight: 800, marginBottom: 8, color: 'var(--text-primary)', letterSpacing: '-0.01em' }}>Crear Cupón Personalizado</h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: 13, marginBottom: 20, lineHeight: 1.5 }}>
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
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '.05em' }}>Código del Cupón (Ej: CARLOS20, INFLUALEX)</label>
                    <input
                      type="text"
                      value={newCouponCode}
                      onChange={e => setNewCouponCode(e.target.value)}
                      placeholder="MÍNIMO 3 CARACTERES"
                      required
                      className="glass-input"
                      style={{ background: 'var(--bg-surface-2)', color: 'var(--text-primary)' }}
                    />
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '.05em' }}>Porcentaje de Descuento (5% a 25%)</label>
                    <select
                      value={newCouponVal}
                      onChange={e => setNewCouponVal(parseInt(e.target.value))}
                      className="glass-input"
                      style={{ background: 'var(--bg-surface-2)', color: 'var(--text-primary)' }}
                    >
                      <option value={5}>5% de Descuento</option>
                      <option value={10}>10% de Descuento (Recomendado)</option>
                      <option value={15}>15% de Descuento</option>
                      <option value={20}>20% de Descuento</option>
                      <option value={25}>25% de Descuento</option>
                    </select>
                  </div>

                  {couponError && <div style={{ padding: '12px 16px', background: 'var(--danger-subtle)', border: '1px solid var(--danger)', borderRadius: 'var(--radius-sm)', color: 'var(--danger)', fontSize: 13 }}>{couponError}</div>}
                  {couponSuccess && <div style={{ padding: '12px 16px', background: 'var(--success-subtle)', border: '1px solid var(--success)', borderRadius: 'var(--radius-sm)', color: 'var(--success)', fontSize: 13 }}>{couponSuccess}</div>}

                  <button
                    type="submit"
                    disabled={creatingCoupon}
                    className="glass-btn"
                    style={{
                      alignSelf: 'flex-start',
                      opacity: creatingCoupon ? 0.6 : 1,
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

        {tab === 'materials' && <MaterialsTab />}

        {tab === 'whitelabel' && partner.is_white_label && (
          <WhiteLabelSettings partner={partner} subTenants={subTenants} />
        )}
        </main>
      </div>
    </div>
  );
};

export default PartnerDashboard;
