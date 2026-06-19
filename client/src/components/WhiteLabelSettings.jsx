import React, { useState, useEffect } from 'react';

const API = import.meta.env.VITE_API_URL || 'https://whatsapp-fullstack-ylsx.onrender.com';

export default function WhiteLabelSettings() {
    const [config, setConfig] = useState({
        brand_name: '',
        logo_url: '',
        primary_color: '#3B82F6',
        secondary_color: '#1E293B',
        support_email: '',
        custom_domain: ''
    });
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState('');

    useEffect(() => {
        loadConfig();
    }, []);

    const loadConfig = async () => {
        try {
            const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
            const res = await fetch(`${API}/api/partners/white-label-config`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            if (!res.ok) throw new Error('Error cargando configuración');
            const data = await res.json();
            setConfig({
                brand_name: data.white_label_brand_name || '',
                logo_url: data.white_label_logo_url || '',
                primary_color: data.white_label_primary_color || '#3B82F6',
                secondary_color: data.white_label_secondary_color || '#1E293B',
                support_email: data.white_label_support_email || '',
                custom_domain: data.custom_domain || ''
            });
        } catch (err) {
            setMessage({ type: 'error', text: err.message });
        } finally {
            setLoading(false);
        }
    };

    const handleSave = async (e) => {
        e.preventDefault();
        setSaving(true);
        setMessage('');
        try {
            const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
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

    return (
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
                        <div style={{ marginTop: 10, padding: 10, background: config.secondary_color, display: 'inline-block', borderRadius: 8 }}>
                            <img src={config.logo_url} alt="Preview" style={{ height: 40, objectFit: 'contain' }} />
                        </div>
                    )}
                </div>

                <div style={{ display: 'flex', gap: 20 }}>
                    <div style={{ flex: 1 }}>
                        <label style={{ display: 'block', color: 'rgba(255,255,255,0.7)', fontSize: 13, marginBottom: 6 }}>Color Primario (Acentos)</label>
                        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                            <input 
                                type="color" 
                                value={config.primary_color}
                                onChange={(e) => setConfig({...config, primary_color: e.target.value})}
                                style={{ width: 40, height: 40, padding: 0, border: 'none', borderRadius: 4, cursor: 'pointer', background: 'transparent' }}
                            />
                            <input 
                                type="text" 
                                value={config.primary_color}
                                onChange={(e) => setConfig({...config, primary_color: e.target.value})}
                                style={{ flex: 1, padding: '10px 14px', borderRadius: 8, background: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.1)', color: 'white' }}
                            />
                        </div>
                    </div>
                    <div style={{ flex: 1 }}>
                        <label style={{ display: 'block', color: 'rgba(255,255,255,0.7)', fontSize: 13, marginBottom: 6 }}>Color Secundario (Fondo menú)</label>
                        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                            <input 
                                type="color" 
                                value={config.secondary_color}
                                onChange={(e) => setConfig({...config, secondary_color: e.target.value})}
                                style={{ width: 40, height: 40, padding: 0, border: 'none', borderRadius: 4, cursor: 'pointer', background: 'transparent' }}
                            />
                            <input 
                                type="text" 
                                value={config.secondary_color}
                                onChange={(e) => setConfig({...config, secondary_color: e.target.value})}
                                style={{ flex: 1, padding: '10px 14px', borderRadius: 8, background: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.1)', color: 'white' }}
                            />
                        </div>
                    </div>
                </div>

                <div>
                    <label style={{ display: 'block', color: 'rgba(255,255,255,0.7)', fontSize: 13, marginBottom: 6 }}>Email de Soporte (Para tus clientes)</label>
                    <input 
                        type="email" 
                        value={config.support_email}
                        onChange={(e) => setConfig({...config, support_email: e.target.value})}
                        style={{ width: '100%', padding: '10px 14px', borderRadius: 8, background: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.1)', color: 'white' }}
                        placeholder="soporte@miagencia.com"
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
    );
}
