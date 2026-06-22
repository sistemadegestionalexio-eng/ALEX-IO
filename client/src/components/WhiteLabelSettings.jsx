import React, { useState, useEffect } from 'react';

const API = (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) ? window.location.origin : (import.meta.env.VITE_API_URL || 'https://whatsapp-fullstack-ylsx.onrender.com');

export default function WhiteLabelSettings({ partner, subTenants }) {
    const [config, setConfig] = useState({
        brand_name: '',
        logo_url: '',
        brand_color: '#3B82F6',
        custom_domain: ''
    });
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState('');

    useEffect(() => {
        if (partner) {
            setConfig({
                brand_name: partner.white_label_brand_name || '',
                logo_url: partner.white_label_logo_url || '',
                brand_color: partner.white_label_brand_color || '#3B82F6',
                custom_domain: partner.custom_domain || ''
            });
            setLoading(false);
        }
    }, [partner]);

    const handleSave = async (e) => {
        e.preventDefault();
        setSaving(true);
        setMessage('');
        try {
            const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
            // We use the existing partner update endpoint (assuming it exists, or they must use superadmin)
            // Wait, we need an endpoint for the partner to update their own white label config!
            // I'll create a simple fetch to update their profile.
            const res = await fetch(`${API}/api/partners/white-label-config`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify(config)
            });
            if (!res.ok) throw new Error('Error al guardar configuración');
            setMessage({ type: 'success', text: '✅ Configuración guardada correctamente.' });
        } catch (err) {
            setMessage({ type: 'error', text: err.message });
        } finally {
            setSaving(false);
        }
    };

    if (loading) return <div style={{ color: 'white', padding: 20 }}>Cargando...</div>;

    const limitReached = partner?.reseller_package_active_count >= partner?.reseller_package_limit;
    const expiresAt = partner?.reseller_package_expires_at ? new Date(partner.reseller_package_expires_at) : null;
    const daysLeft = expiresAt ? Math.ceil((expiresAt - new Date()) / (1000 * 60 * 60 * 24)) : 0;

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 32 }}>
            
            {/* LÍMITES Y PAQUETE */}
            <div style={{ background: 'rgba(255,255,255,0.02)', padding: 32, borderRadius: 16, border: '1px solid rgba(255,255,255,0.08)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                        <h2 style={{ fontSize: 24, fontWeight: 'bold', color: 'white', marginBottom: 8 }}>Estado de tu Paquete Reseller</h2>
                        <p style={{ color: 'rgba(255,255,255,0.5)', marginBottom: 24, fontSize: 14 }}>
                            Paquete actual: <strong style={{ color: '#C5A028' }}>{partner?.reseller_package || 'Sin asignar'}</strong>
                        </p>
                    </div>
                    <a 
                        href="mailto:admin@alexio.online?subject=Solicitud de Upgrade de Paquete White Label"
                        style={{ 
                            padding: '10px 20px', background: 'rgba(197,160,40,0.15)', color: '#C5A028', 
                            borderRadius: 8, textDecoration: 'none', fontWeight: 'bold', border: '1px solid rgba(197,160,40,0.3)' 
                        }}
                    >
                        Solicitar upgrade de paquete
                    </a>
                </div>

                <div style={{ display: 'flex', gap: 40, marginTop: 10 }}>
                    <div>
                        <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.4)', textTransform: 'uppercase', marginBottom: 4 }}>Uso de Clientes</div>
                        <div style={{ fontSize: 28, fontWeight: 'bold', color: limitReached ? '#ef4444' : '#10b981' }}>
                            {partner?.reseller_package_active_count || 0} <span style={{ fontSize: 18, color: 'rgba(255,255,255,0.3)' }}>/ {partner?.reseller_package_limit || 0}</span>
                        </div>
                    </div>
                    <div>
                        <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.4)', textTransform: 'uppercase', marginBottom: 4 }}>Vencimiento</div>
                        <div style={{ fontSize: 28, fontWeight: 'bold', color: daysLeft < 7 ? '#ef4444' : 'white' }}>
                            {daysLeft > 0 ? `En ${daysLeft} días` : 'Vencido'}
                        </div>
                    </div>
                    <div>
                        <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.4)', textTransform: 'uppercase', marginBottom: 4 }}>Link de Registro (Tu Agencia)</div>
                        <div style={{ fontSize: 16, fontWeight: 'bold', color: '#3B82F6', marginTop: 8 }}>
                            https://alexio.online/#/login?agency={partner?.referral_slug}
                        </div>
                    </div>
                </div>
            </div>

            {/* LISTA DE SUB-TENANTS */}
            <div style={{ background: 'rgba(255,255,255,0.02)', padding: 32, borderRadius: 16, border: '1px solid rgba(255,255,255,0.08)' }}>
                <h2 style={{ fontSize: 24, fontWeight: 'bold', color: 'white', marginBottom: 8 }}>Tus Sub-Tenants (Clientes)</h2>
                <p style={{ color: 'rgba(255,255,255,0.5)', marginBottom: 24, fontSize: 14 }}>
                    Usuarios registrados bajo tu agencia y estado de sus bots.
                </p>

                <table className="pd-table" style={{ width: '100%', textAlign: 'left', borderCollapse: 'collapse' }}>
                    <thead>
                        <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                            <th style={{ padding: 12, color: 'rgba(255,255,255,0.4)' }}>Empresa / Cliente</th>
                            <th style={{ padding: 12, color: 'rgba(255,255,255,0.4)' }}>Email</th>
                            <th style={{ padding: 12, color: 'rgba(255,255,255,0.4)' }}>Plan</th>
                            <th style={{ padding: 12, color: 'rgba(255,255,255,0.4)' }}>Bot Status</th>
                            <th style={{ padding: 12, color: 'rgba(255,255,255,0.4)' }}>Registro</th>
                        </tr>
                    </thead>
                    <tbody>
                        {!subTenants || subTenants.length === 0 ? (
                            <tr><td colSpan={5} style={{ padding: 20, textAlign: 'center', color: 'rgba(255,255,255,0.3)' }}>No tienes clientes registrados aún.</td></tr>
                        ) : subTenants.map(t => (
                            <tr key={t.id} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                                <td style={{ padding: 12, color: 'white' }}>{t.company_name || t.full_name || 'Sin nombre'}</td>
                                <td style={{ padding: 12, color: 'rgba(255,255,255,0.7)' }}>{t.email}</td>
                                <td style={{ padding: 12, color: 'rgba(255,255,255,0.7)' }}>{t.plan}</td>
                                <td style={{ padding: 12 }}>
                                    <span style={{ 
                                        padding: '4px 8px', borderRadius: 100, fontSize: 11, fontWeight: 'bold',
                                        background: t.bot_status === 'connected' ? 'rgba(16,185,129,0.2)' : 'rgba(239,68,68,0.2)',
                                        color: t.bot_status === 'connected' ? '#10b981' : '#ef4444'
                                    }}>
                                        {t.bot_status === 'connected' ? 'ONLINE' : 'OFFLINE'}
                                    </span>
                                </td>
                                <td style={{ padding: 12, color: 'rgba(255,255,255,0.5)', fontSize: 12 }}>{new Date(t.created_at).toLocaleDateString()}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {/* CONFIGURACIÓN VISUAL */}
            <div style={{ maxWidth: 600, background: 'rgba(255,255,255,0.02)', padding: 32, borderRadius: 16, border: '1px solid rgba(255,255,255,0.08)' }}>
                <h2 style={{ fontSize: 24, fontWeight: 'bold', color: 'white', marginBottom: 8 }}>Tu Marca Blanca</h2>
                <p style={{ color: 'rgba(255,255,255,0.5)', marginBottom: 24, fontSize: 14 }}>
                    Personaliza la apariencia del dashboard que verán tus clientes.
                </p>

                {message && (
                    <div style={{
                        padding: 12, borderRadius: 8, marginBottom: 20, fontSize: 14,
                        background: message.type === 'error' ? 'rgba(239,68,68,0.1)' : 'rgba(16,185,129,0.1)',
                        color: message.type === 'error' ? '#EF4444' : '#10B981',
                        border: `1px solid ${message.type === 'error' ? 'rgba(239,68,68,0.3)' : 'rgba(16,185,129,0.3)'}`
                    }}>
                        {message.text}
                    </div>
                )}

                <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                    <div>
                        <label style={{ display: 'block', color: 'rgba(255,255,255,0.7)', fontSize: 13, marginBottom: 6 }}>Nombre de la Marca</label>
                        <input 
                            type="text" 
                            value={config.brand_name}
                            onChange={(e) => setConfig({...config, brand_name: e.target.value})}
                            style={{ width: '100%', padding: '10px 14px', borderRadius: 8, background: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.1)', color: 'white' }}
                            placeholder="Ej: MiAgencia AI"
                        />
                    </div>

                    <div>
                        <label style={{ display: 'block', color: 'rgba(255,255,255,0.7)', fontSize: 13, marginBottom: 6 }}>URL del Logo (PNG/JPG transparente)</label>
                        <input 
                            type="url" 
                            value={config.logo_url}
                            onChange={(e) => setConfig({...config, logo_url: e.target.value})}
                            style={{ width: '100%', padding: '10px 14px', borderRadius: 8, background: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.1)', color: 'white' }}
                            placeholder="https://tudominio.com/logo.png"
                        />
                        {config.logo_url && (
                            <div style={{ marginTop: 10, padding: 10, background: '#1E293B', display: 'inline-block', borderRadius: 8 }}>
                                <img src={config.logo_url} alt="Preview" style={{ height: 40, objectFit: 'contain' }} />
                            </div>
                        )}
                    </div>

                    <div style={{ display: 'flex', gap: 20 }}>
                        <div style={{ flex: 1 }}>
                            <label style={{ display: 'block', color: 'rgba(255,255,255,0.7)', fontSize: 13, marginBottom: 6 }}>Color de Marca (Acentos)</label>
                            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                                <input 
                                    type="color" 
                                    value={config.brand_color}
                                    onChange={(e) => setConfig({...config, brand_color: e.target.value})}
                                    style={{ width: 40, height: 40, padding: 0, border: 'none', borderRadius: 4, cursor: 'pointer', background: 'transparent' }}
                                />
                                <input 
                                    type="text" 
                                    value={config.brand_color}
                                    onChange={(e) => setConfig({...config, brand_color: e.target.value})}
                                    style={{ flex: 1, padding: '10px 14px', borderRadius: 8, background: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.1)', color: 'white' }}
                                />
                            </div>
                        </div>
                    </div>

                    <div>
                        <label style={{ display: 'block', color: 'rgba(255,255,255,0.7)', fontSize: 13, marginBottom: 6 }}>Dominio Personalizado (DNS CNAME apuntando a cname.alexio.online)</label>
                        <input 
                            type="text" 
                            value={config.custom_domain}
                            onChange={(e) => setConfig({...config, custom_domain: e.target.value.toLowerCase().trim()})}
                            style={{ width: '100%', padding: '10px 14px', borderRadius: 8, background: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.1)', color: 'white' }}
                            placeholder="Ej: app.miagencia.com"
                        />
                    </div>

                    <button 
                        type="submit" 
                        disabled={saving}
                        style={{ 
                            marginTop: 10,
                            padding: '12px 24px', 
                            background: '#C5A028', 
                            color: 'white', 
                            border: 'none', 
                            borderRadius: 8, 
                            fontWeight: 'bold',
                            cursor: saving ? 'not-allowed' : 'pointer',
                            opacity: saving ? 0.7 : 1
                        }}
                    >
                        {saving ? 'Guardando...' : 'Guardar Configuración'}
                    </button>
                </form>
            </div>
        </div>
    );
}
