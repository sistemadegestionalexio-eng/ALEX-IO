import React, { useState, useEffect } from 'react';

const API = (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) ? window.location.origin : (import.meta.env.VITE_API_URL || 'https://whatsapp-fullstack-ylsx.onrender.com');

export default function AgencySubPanel({ partner }) {
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  // Branding settings state
  const [logoUrl, setLogoUrl] = useState(partner.logo_url || '');
  const [brandColor, setBrandColor] = useState(partner.brand_color || '#06b6d4');
  const [customDomain, setCustomDomain] = useState(partner.custom_domain || '');
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    fetchClients();
  }, []);

  const fetchClients = async () => {
    try {
      const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
      const res = await fetch(`${API}/api/agency/clients`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Error al cargar clientes');
      const data = await res.json();
      setClients(data.clients || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
      const res = await fetch(`${API}/api/agency/settings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ logo_url: logoUrl, brand_color: brandColor, custom_domain: customDomain })
      });
      if (!res.ok) throw new Error('Error al guardar ajustes');
      alert('Ajustes de marca guardados exitosamente.');
    } catch (err) {
      alert(err.message);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleLoginAs = (tenantId) => {
    // In a real scenario, this would request an impersonation token from the backend
    // For now we simulate it if we rely on SuperAdmin rights, or we just alert
    alert(`Próximamente: Iniciar sesión automáticamente en el dashboard del cliente ${tenantId}`);
  };

  if (loading) return <div style={{ color: 'white' }}>Cargando sub-panel...</div>;
  if (error) return <div style={{ color: '#ef4444' }}>{error}</div>;

  return (
    <div style={{ marginTop: 32 }}>
      <h2 style={{ fontSize: 24, fontWeight: 800, color: '#fff', marginBottom: 24 }}>Panel de Agencia (Marca Blanca)</h2>
      
      {/* BRANDING SETTINGS */}
      <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 12, padding: 24, marginBottom: 32 }}>
        <h3 style={{ fontSize: 18, color: '#fff', marginBottom: 16 }}>Configuración de Marca Blanca</h3>
        <form onSubmit={handleSaveSettings} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={{ color: 'rgba(255,255,255,0.7)', fontSize: 13 }}>URL del Logo (PNG/SVG)</label>
            <input type="text" value={logoUrl} onChange={e => setLogoUrl(e.target.value)} placeholder="https://..." style={{ padding: 10, background: '#000', border: '1px solid #333', color: '#fff', borderRadius: 8 }} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={{ color: 'rgba(255,255,255,0.7)', fontSize: 13 }}>Color Principal (Hex)</label>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <input type="color" value={brandColor} onChange={e => setBrandColor(e.target.value)} style={{ width: 40, height: 40, padding: 0, background: 'none', border: 'none', cursor: 'pointer' }} />
              <input type="text" value={brandColor} onChange={e => setBrandColor(e.target.value)} style={{ padding: 10, background: '#000', border: '1px solid #333', color: '#fff', borderRadius: 8, flex: 1 }} />
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, gridColumn: 'span 2' }}>
            <label style={{ color: 'rgba(255,255,255,0.7)', fontSize: 13 }}>Dominio Personalizado (Ej. app.miagencia.com)</label>
            <input type="text" value={customDomain} onChange={e => setCustomDomain(e.target.value)} placeholder="Opcional. Si no tienes uno, usa el link base con tu código de referido." style={{ padding: 10, background: '#000', border: '1px solid #333', color: '#fff', borderRadius: 8 }} />
            <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)' }}>Tus clientes verán tu marca al entrar a: {customDomain ? `https://${customDomain}` : `https://app.alex.io/#/login?agency=${partner.referral_slug}`}</span>
          </div>
          <div style={{ gridColumn: 'span 2', textAlign: 'right' }}>
            <button type="submit" disabled={savingSettings} style={{ padding: '10px 20px', background: brandColor, color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer', fontWeight: 'bold' }}>
              {savingSettings ? 'Guardando...' : 'Guardar Diseño'}
            </button>
          </div>
        </form>
      </div>

      {/* CLIENTS TABLE */}
      <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 12, padding: 24 }}>
        <h3 style={{ fontSize: 18, color: '#fff', marginBottom: 16 }}>Mis Clientes y Bots ({clients.length})</h3>
        {clients.length === 0 ? (
          <p style={{ color: 'rgba(255,255,255,0.5)' }}>Aún no tienes clientes. Comparte tu link de referido para comenzar.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 14 }}>
              <thead>
                <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.5)' }}>
                  <th style={{ padding: '12px 8px', fontWeight: 500 }}>Cliente</th>
                  <th style={{ padding: '12px 8px', fontWeight: 500 }}>Estado</th>
                  <th style={{ padding: '12px 8px', fontWeight: 500 }}>Bots Activos</th>
                  <th style={{ padding: '12px 8px', fontWeight: 500 }}>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {clients.map(c => (
                  <tr key={c.tenantId} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                    <td style={{ padding: '12px 8px', color: '#fff' }}>
                      <div style={{ fontWeight: 'bold' }}>{c.name}</div>
                      <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)' }}>{c.email}</div>
                    </td>
                    <td style={{ padding: '12px 8px' }}>
                      <span style={{ padding: '4px 8px', background: c.status === 'paying' ? 'rgba(16,185,129,0.2)' : 'rgba(255,255,255,0.1)', color: c.status === 'paying' ? '#10b981' : '#fff', borderRadius: 4, fontSize: 12 }}>
                        {c.status}
                      </span>
                    </td>
                    <td style={{ padding: '12px 8px' }}>
                      {c.bots.length === 0 ? (
                        <span style={{ color: 'rgba(255,255,255,0.4)' }}>Sin bots</span>
                      ) : (
                        c.bots.map(b => (
                          <div key={b.instanceId} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                            <div style={{ width: 8, height: 8, borderRadius: '50%', background: b.status === 'online' ? '#10b981' : '#ef4444' }} />
                            <span style={{ color: '#fff', fontSize: 12 }}>{b.botName || b.instanceId}</span>
                          </div>
                        ))
                      )}
                    </td>
                    <td style={{ padding: '12px 8px' }}>
                      <button onClick={() => handleLoginAs(c.tenantId)} style={{ padding: '6px 12px', background: 'rgba(255,255,255,0.1)', border: 'none', borderRadius: 6, color: '#fff', cursor: 'pointer', fontSize: 12 }}>
                        Gestionar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
