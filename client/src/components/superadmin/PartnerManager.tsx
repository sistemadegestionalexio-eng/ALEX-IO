import React, { useState, useEffect } from 'react';
import api from '../../api';
import { getAuthHeaders, getPreferredApiBase } from '../../api';
import CreatePartnerModal from './CreatePartnerModal';

// Materiales de Marketing para partners (11 sep 2026) -- catálogo de
// imágenes de oferta que SOLO el SuperAdmin sube (decisión explícita del
// dueño: control de marca, no cada partner por su cuenta). Cada partner
// las ve desde su propio dashboard con SU link ya insertado en el
// caption -- esto no toca el motor de atribución, ya funciona solo.
function MarketingAssetsManager() {
    const [assets, setAssets] = useState([]);
    const [loading, setLoading] = useState(true);
    const [uploading, setUploading] = useState(false);
    const [title, setTitle] = useState('');
    const [captionTemplate, setCaptionTemplate] = useState('');
    const [file, setFile] = useState(null);

    const fetchAssets = async () => {
        setLoading(true);
        try {
            const { data } = await api.get('/api/admin/marketing-assets');
            setAssets(data.assets || []);
        } catch (err) {
            console.error('Error fetching marketing assets:', err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { fetchAssets(); }, []);

    const handleUpload = async () => {
        if (!file || !title.trim() || !captionTemplate.trim()) {
            alert('Completá título, texto (usá {{link}} donde va el link del partner) y elegí una imagen.');
            return;
        }
        setUploading(true);
        try {
            const formData = new FormData();
            formData.append('image', file);
            formData.append('title', title.trim());
            formData.append('captionTemplate', captionTemplate.trim());

            const apiBase = getPreferredApiBase();
            const res = await fetch(`${apiBase}/api/admin/marketing-assets`, {
                method: 'POST',
                headers: { ...getAuthHeaders() }, // sin Content-Type: el browser arma el boundary multipart solo
                body: formData,
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data?.error || 'No se pudo subir la imagen');

            setTitle('');
            setCaptionTemplate('');
            setFile(null);
            await fetchAssets();
        } catch (err) {
            alert(err.message || 'Error subiendo el material');
        } finally {
            setUploading(false);
        }
    };

    const handleToggleActive = async (asset) => {
        try {
            await api.patch(`/api/admin/marketing-assets/${asset.id}`, { active: !asset.active });
            await fetchAssets();
        } catch (err) {
            alert('Error: ' + (err.response?.data?.error || err.message));
        }
    };

    const handleDelete = async (asset) => {
        if (!window.confirm(`¿Borrar "${asset.title}"? Los partners van a dejar de verla.`)) return;
        try {
            await api.delete(`/api/admin/marketing-assets/${asset.id}`);
            await fetchAssets();
        } catch (err) {
            alert('Error: ' + (err.response?.data?.error || err.message));
        }
    };

    return (
        <div className="bg-slate-800 rounded-lg border border-slate-700 p-6 mt-6">
            <div className="mb-4">
                <h2 className="text-xl font-bold text-white">Materiales de Marketing para Partners</h2>
                <p className="text-sm text-slate-400">Imágenes de oferta que los partners ven en su dashboard, cada uno con SU propio link ya insertado en el texto para copiar. Usá <code className="text-amber-400">{'{{link}}'}</code> en el texto donde querés que aparezca.</p>
            </div>

            <div className="bg-slate-900 rounded-lg p-4 mb-6 flex flex-col gap-3 md:flex-row md:items-end">
                <div className="flex-1">
                    <label className="block text-xs text-slate-400 mb-1">Título</label>
                    <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Ej: Oferta de lanzamiento" className="w-full bg-slate-800 border border-slate-600 rounded px-2 py-1.5 text-sm text-white outline-none" />
                </div>
                <div className="flex-1">
                    <label className="block text-xs text-slate-400 mb-1">Texto para copiar (con {'{{link}}'})</label>
                    <input value={captionTemplate} onChange={e => setCaptionTemplate(e.target.value)} placeholder="Mirá esta oferta de ALEX IO 👇 {{link}}" className="w-full bg-slate-800 border border-slate-600 rounded px-2 py-1.5 text-sm text-white outline-none" />
                </div>
                <div>
                    <label className="block text-xs text-slate-400 mb-1">Imagen</label>
                    <input type="file" accept="image/*" onChange={e => setFile(e.target.files?.[0] || null)} className="text-xs text-slate-300" />
                </div>
                <button onClick={handleUpload} disabled={uploading} className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 rounded text-white text-sm font-medium disabled:opacity-50 whitespace-nowrap">
                    {uploading ? 'Subiendo...' : '+ Subir'}
                </button>
            </div>

            {loading ? (
                <div className="text-center py-6 text-slate-400 text-sm">Cargando...</div>
            ) : assets.length === 0 ? (
                <p className="text-center py-6 text-slate-500 text-sm">Todavía no subiste ningún material.</p>
            ) : (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    {assets.map(a => (
                        <div key={a.id} className={`rounded-lg border p-2 ${a.active ? 'border-slate-600' : 'border-slate-800 opacity-50'}`}>
                            <img src={a.image_url} alt={a.title} className="w-full h-28 object-cover rounded mb-2" />
                            <p className="text-xs font-semibold text-white truncate">{a.title}</p>
                            <p className="text-[10px] text-slate-500 truncate">{a.caption_template}</p>
                            <div className="flex gap-2 mt-2">
                                <button onClick={() => handleToggleActive(a)} className="flex-1 text-[10px] px-2 py-1 rounded bg-slate-700 hover:bg-slate-600 text-white">
                                    {a.active ? 'Desactivar' : 'Activar'}
                                </button>
                                <button onClick={() => handleDelete(a)} className="text-[10px] px-2 py-1 rounded bg-rose-900/50 hover:bg-rose-900 text-rose-300">
                                    Borrar
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

const PartnerManager = () => {
    const [partners, setPartners] = useState([]);
    const [loading, setLoading] = useState(true);
    const [actionLoading, setActionLoading] = useState(null);
    const [showCreateModal, setShowCreateModal] = useState(false);

    const fetchPartners = async () => {
        setLoading(true);
        try {
            const { data } = await api.get('/api/superadmin/partners');
            setPartners(data.partners || []);
        } catch (err) {
            console.error('Error fetching partners:', err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchPartners();
    }, []);

    const handleAction = async (partnerId, action, value) => {
        setActionLoading(partnerId);
        try {
            await api.post('/api/superadmin/partner-action', { partnerId, action, value });
            await fetchPartners();
        } catch (err) {
            alert('Error updating partner: ' + (err.response?.data?.error || err.message));
        } finally {
            setActionLoading(null);
        }
    };

    return (
        <>
        <div className="bg-slate-800 rounded-lg border border-slate-700 p-6">
            <div className="flex justify-between items-center mb-6">
                <div>
                    <h2 className="text-xl font-bold text-white">Gestión de Partners y Agencias</h2>
                    <p className="text-sm text-slate-400">Aprueba solicitudes y asigna roles de Marca Blanca (Reseller).</p>
                </div>
                <div className="flex gap-3">
                    <button onClick={() => setShowCreateModal(true)} className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 rounded text-white flex items-center gap-2 text-sm font-medium">
                        <span>+</span> Crear Partner
                    </button>
                    <button onClick={fetchPartners} className="px-4 py-2 bg-slate-700 hover:bg-slate-600 rounded text-white flex items-center gap-2 text-sm">
                        <span>↻</span> Actualizar
                    </button>
                </div>
            </div>

            {loading ? (
                <div className="text-center py-10 text-slate-400">Cargando partners...</div>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm text-slate-300">
                        <thead className="bg-slate-900 text-slate-400">
                            <tr>
                                <th className="px-4 py-3">Empresa / Nombre</th>
                                <th className="px-4 py-3">Email Pago</th>
                                <th className="px-4 py-3">Slug / Link</th>
                                <th className="px-4 py-3 text-center">Tipo (Rol)</th>
                                <th className="px-4 py-3 text-center">Estado</th>
                                <th className="px-4 py-3">Fecha Alta</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-700">
                            {partners.length === 0 ? (
                                <tr><td colSpan="6" className="text-center py-8 text-slate-500">No hay partners registrados.</td></tr>
                            ) : partners.map(p => (
                                <tr key={p.id} className="hover:bg-slate-750">
                                    <td className="px-4 py-3 font-medium text-white">{p.company_name}</td>
                                    <td className="px-4 py-3 text-xs">{p.payout_email}</td>
                                    <td className="px-4 py-3 text-xs font-mono text-amber-400">{p.referral_slug}</td>
                                    <td className="px-4 py-3 text-center">
                                        <select 
                                            value={p.type} 
                                            onChange={(e) => handleAction(p.id, 'set_type', e.target.value)}
                                            disabled={actionLoading === p.id}
                                            className="bg-slate-900 border border-slate-600 rounded px-2 py-1 text-xs text-white outline-none"
                                        >
                                            <option value="affiliate">Afiliado Normal</option>
                                            <option value="agency">Agencia</option>
                                            <option value="reseller">Reseller (Marca Blanca)</option>
                                        </select>
                                    </td>
                                    <td className="px-4 py-3 text-center">
                                        <select 
                                            value={p.status} 
                                            onChange={(e) => handleAction(p.id, 'set_status', e.target.value)}
                                            disabled={actionLoading === p.id}
                                            className={`bg-slate-900 border border-slate-600 rounded px-2 py-1 text-xs outline-none ${p.status === 'active' ? 'text-emerald-400' : p.status === 'pending_approval' ? 'text-amber-400' : 'text-rose-400'}`}
                                        >
                                            <option value="pending_approval">Pendiente de aprobación</option>
                                            <option value="active">Activo</option>
                                            <option value="suspended">Suspendido</option>
                                        </select>
                                    </td>
                                    <td className="px-4 py-3 text-xs">{new Date(p.created_at).toLocaleDateString()}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {showCreateModal && (
                <CreatePartnerModal 
                    onClose={() => setShowCreateModal(false)}
                    onSuccess={() => {
                        setShowCreateModal(false);
                        fetchPartners();
                    }}
                    defaultType="agency"
                />
            )}
        </div>
        <MarketingAssetsManager />
        </>
    );
};

export default PartnerManager;
