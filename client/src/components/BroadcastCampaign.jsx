import React, { useState, useEffect, useRef, useCallback } from "react";
import { Send, Filter, Users, Calendar, Tag, Thermometer, CheckCircle2, AlertTriangle, Loader, Zap, Plus, X, Image as ImageIcon, Video, FileText, Music, Lock, UploadCloud, Clock } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders, getPreferredApiBase } from '../api';
import LeadSearchPanel from './LeadSearchPanel';

// --- Constantes Estéticas ---
const TEMP_COLORS = {
  HOT:  { bg: "rgba(220, 38, 38, 0.15)", border: "rgba(220, 38, 38, 0.4)", text: "#f87171", icon: "🔥" },
  WARM: { bg: "rgba(245, 158, 11, 0.15)", border: "rgba(245, 158, 11, 0.4)", text: "#fbbf24", icon: "🟡" },
  COLD: { bg: "rgba(59, 130, 246, 0.15)", border: "rgba(59, 130, 246, 0.4)", text: "#60a5fa", icon: "❄️" },
};

const MEDIA_ACCEPT = { image: 'image/*', video: 'video/*', audio: 'audio/*', document: '.pdf,.doc,.docx' };
const MAX_VARIANTS = 5;

// 28 octubre 2026: mismo patrón ya resuelto en SandalphonPanel.tsx
// (CLAUDE.md sección 157) -- el progreso de la campaña vivía solo en
// memoria de React (pollRef/campaignIdRef), así que cambiar de pestaña o
// cerrar el navegador perdía la referencia visual, aunque el envío real
// (encolado en Bull/Redis vía campaignQueueService, server/routes/
// leadsAndBroadcast.js) siguiera corriendo en el servidor sin depender
// para nada de que el navegador siga abierto. 48hs de margen -- una
// campaña grande con ritmo de calentamiento lento puede tardar horas en
// terminar de verdad.
const CAMPAIGN_PROGRESS_STORAGE_KEY = 'alexio_active_campaign';
const CAMPAIGN_PROGRESS_MAX_AGE_MS = 48 * 60 * 60 * 1000;

function saveCampaignProgress(p) {
  try {
    if (p) localStorage.setItem(CAMPAIGN_PROGRESS_STORAGE_KEY, JSON.stringify(p));
    else localStorage.removeItem(CAMPAIGN_PROGRESS_STORAGE_KEY);
  } catch { /* localStorage puede fallar (modo privado, etc.) -- no es crítico acá */ }
}

// --- Sub-componentes ---
function TempBadge({ temp }) {
  const c = TEMP_COLORS[temp] || TEMP_COLORS.COLD;
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border"
      style={{ background: c.bg, color: c.text, borderColor: c.border }}>
      {c.icon} {temp}
    </span>
  );
}

function StatChip({ value, label, color, icon: Icon }) {
  return (
    <div className="flex-1 bg-slate-900/40 border border-slate-700/50 rounded-xl p-3 text-center group hover:border-slate-500/50 transition-all">
        <div className="flex justify-center mb-1">
            {Icon && <Icon size={14} className="text-slate-500" />}
        </div>
      <div className="text-xl font-bold" style={{ color: color || '#fff' }}>{value}</div>
      <div className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">{label}</div>
    </div>
  );
}

export default function BroadcastCampaign({ instanceId, instanceName }) {
  // Filtros
  const [selectedBot, setSelectedBot]   = useState(instanceId || "all");
  const [selectedTemp, setSelectedTemp] = useState("all");
  const [selectedTag, setSelectedTag]   = useState("all");
  const [dateFrom, setDateFrom]         = useState("");
  const [dateTo, setDateTo]             = useState("");

  // Leads
  const [leads, setLeads]               = useState([]);
  const [loading, setLoading]           = useState(false);
  const [checked, setChecked]           = useState(new Set());
  const [bots, setBots]                 = useState([]);
  const [tags, setTags]                 = useState([]);

  // Mensaje -- lista de variantes (1 sep 2026: mandar el mismo texto exacto
  // a muchos destinatarios también dispara bloqueos de WhatsApp, así que
  // en vez de un solo mensaje se rota entre varias redacciones).
  const [variants, setVariants]         = useState([""]);
  const [activeVariantIndex, setActiveVariantIndex] = useState(0);
  const variantRefs                     = useRef([]);
  const [mediaType, setMediaType]       = useState("image");
  const [mediaUrl, setMediaUrl]         = useState("");
  const [mediaFileName, setMediaFileName] = useState("");
  const [mediaUploading, setMediaUploading] = useState(false);
  const mediaFileInputRef               = useRef(null);

  // Tiempos de envío (anti-ban) -- visibles y configurables por el usuario,
  // con ramp de calentamiento para líneas nuevas/frías (1 sep 2026).
  const [delayConfig, setDelayConfig]   = useState(null); // null mientras carga
  const [warmupMessagesSent, setWarmupMessagesSent] = useState(null);
  const [delaySaving, setDelaySaving]   = useState(false);

  // Campaña
  const [preflight, setPreflight]       = useState(null); // null | "loading" | "ok" | "error"
  const [preflightMsg, setPreflightMsg] = useState("");
  const [sending, setSending]           = useState(false);
  const [progress, setProgress]         = useState(null); // { sent, total, nextDelay, failed }
  const [showImport, setShowImport]     = useState(false);
  const [isTemplate, setIsTemplate]     = useState(false);
  const [warning, setWarning]           = useState("");
  const pollRef                         = useRef(null);
  const campaignIdRef                   = useRef(null);
  const fileInputRef                    = useRef(null);

  // Addon pago aparte (13 julio 2026) -- null mientras se resuelve, para
  // no mostrar el candado ni el builder por un instante antes de saber.
  const [purchased, setPurchased] = useState(null);

  // "Plan Closer" (2 sep 2026, ver CLAUDE.md sección 128) -- tope gratis
  // de leads + paywall de $19/campaña o convertirse en afiliado, en vez
  // del sistema de créditos comprados por lead que usa el resto de los
  // tenants.
  const [closerInfo, setCloserInfo]     = useState(null); // { closerMode, closerFreeCampaignUsed, closerFreeLeadsUsed, closerFreeLeadCap, closerPaidCampaignCredits }
  const [closerPaywall, setCloserPaywall] = useState(null); // datos del 402 -- null = modal cerrado
  const [closerPhone, setCloserPhone]   = useState("");
  const [closerEmail, setCloserEmail]   = useState("");
  const [closerActionLoading, setCloserActionLoading] = useState(null); // null | 'mercadopago' | 'paypal' | 'affiliate'
  const [closerActionError, setCloserActionError] = useState("");

  useEffect(() => {
    const loadPurchaseStatus = async () => {
        try {
            const { data } = await fetchJsonWithApiFallback("/api/saas/campaigns/status", { headers: getAuthHeaders() });
            setPurchased(!!data.purchased);
            if (data.closerMode) setCloserInfo(data);
        } catch (e) {
            console.error("Error loading campaigns addon status", e);
            setPurchased(false);
        }
    };
    loadPurchaseStatus();
  }, []);

  // Envía el teléfono+mail de contacto (pedido explícito del dueño, para
  // seguimiento comercial) antes de cualquiera de los 2 caminos del
  // paywall -- se guarda sin importar cuál elija después.
  const submitCloserContact = async () => {
    await fetchJsonWithApiFallback("/api/saas/campaigns/closer-contact", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      body: JSON.stringify({ phone: closerPhone.trim(), email: closerEmail.trim() }),
    });
  };

  const handleCloserPay = async (provider) => {
    setCloserActionError("");
    setCloserActionLoading(provider);
    try {
      await submitCloserContact();
      const { response, data } = await fetchJsonWithApiFallback("/api/billing/buy-credits", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ credits: "closer_pass", provider }),
      });
      if (response.ok && data.url) {
        window.location.href = data.url;
      } else {
        setCloserActionError(data.error || "No se pudo iniciar el pago.");
        setCloserActionLoading(null);
      }
    } catch (e) {
      setCloserActionError("No se pudo contactar al servidor.");
      setCloserActionLoading(null);
    }
  };

  const handleCloserAffiliate = async () => {
    setCloserActionError("");
    setCloserActionLoading("affiliate");
    try {
      await submitCloserContact();
      window.location.href = "/partners";
    } catch (e) {
      setCloserActionError("No se pudo contactar al servidor.");
      setCloserActionLoading(null);
    }
  };

  // --- Cargar datos iniciales ---
  useEffect(() => {
    const loadInit = async () => {
        try {
            const { data: botsData } = await fetchJsonWithApiFallback("/api/saas/bots", { headers: getAuthHeaders() });
            setBots(botsData.bots || []);

            const { data: tagsData } = await fetchJsonWithApiFallback("/api/saas/leads/tags", { headers: getAuthHeaders() });
            setTags(tagsData.tags || []);
        } catch (e) { console.error("Error loading broadcast data", e); }
    };
    loadInit();
  }, []);

  useEffect(() => {
    const currentBot = bots.find(b => b.id === selectedBot);
    if (currentBot?.provider === 'meta' && !isTemplate) {
      setWarning("Meta requiere Templates aprobados para iniciar conversaciones.");
    } else {
      setWarning("");
    }
  }, [selectedBot, isTemplate, bots]);

  // El anti-ban solo aplica a Baileys (los proveedores de API oficial no lo
  // necesitan) -- un bot sin `provider` seteado se asume Baileys, mismo
  // criterio que usa el backend (`config.provider || 'baileys'`).
  const currentBotProvider = bots.find(b => b.id === selectedBot)?.provider;
  const showAntiBanPanel = selectedBot === "all" || !currentBotProvider || currentBotProvider === "baileys";

  // --- Cargar config de tiempos de envío (anti-ban / warm-up) ---
  useEffect(() => {
    if (!showAntiBanPanel) return;
    const loadDelayConfig = async () => {
      try {
        const instanceParam = selectedBot !== "all" ? `?instanceId=${encodeURIComponent(selectedBot)}` : "";
        const { data } = await fetchJsonWithApiFallback(`/api/saas/campaigns/delay-config${instanceParam}`, {
          headers: getAuthHeaders()
        });
        setDelayConfig(data.config);
        setWarmupMessagesSent(data.warmupMessagesSent ?? null);
      } catch (e) {
        console.error("Error loading delay config", e);
        setDelayConfig({ coldLineMode: false, steadyMinSeconds: 35, steadyMaxSeconds: 60, warmupStages: [] });
      }
    };
    loadDelayConfig();
  }, [selectedBot, showAntiBanPanel]);

  const saveDelayConfig = async () => {
    setDelaySaving(true);
    try {
      const { response, data } = await fetchJsonWithApiFallback("/api/saas/campaigns/delay-config", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify(delayConfig),
      });
      if (response.ok && data.success) {
        setDelayConfig(data.config);
      } else {
        alert(data.error || "No se pudo guardar la configuración de tiempos.");
      }
    } catch (e) {
      alert("Falló la conexión al guardar los tiempos.");
    } finally {
      setDelaySaving(false);
    }
  };

  const updateWarmupStage = (idx, field, value) => {
    setDelayConfig(prev => {
      const stages = [...prev.warmupStages];
      stages[idx] = { ...stages[idx], [field]: value };
      return { ...prev, warmupStages: stages };
    });
  };

  // --- Tope diario de destinatarios únicos (canales oficiales: YCloud/
  // Meta/360dialog/Telnyx) -- 22 oct 2026, pedido explícito del dueño.
  // Mismo criterio inverso al panel anti-ban de arriba: solo se muestra
  // cuando el bot seleccionado NO es Baileys.
  const showOfficialCapPanel = currentBotProvider && currentBotProvider !== "baileys";
  const [officialCap, setOfficialCap] = useState(200);
  const [officialCapUsage, setOfficialCapUsage] = useState(null);
  const [officialCapSaving, setOfficialCapSaving] = useState(false);

  useEffect(() => {
    if (!showOfficialCapPanel) return;
    const loadOfficialCap = async () => {
      try {
        const instanceParam = selectedBot !== "all" ? `?instanceId=${encodeURIComponent(selectedBot)}` : "";
        const { data } = await fetchJsonWithApiFallback(`/api/saas/campaigns/official-channel-cap${instanceParam}`, {
          headers: getAuthHeaders()
        });
        setOfficialCap(data.cap ?? 200);
        setOfficialCapUsage(data.uniqueRecipientsLast24h ?? null);
      } catch (e) {
        console.error("Error loading official channel cap", e);
      }
    };
    loadOfficialCap();
  }, [selectedBot, showOfficialCapPanel]);

  const saveOfficialCap = async () => {
    setOfficialCapSaving(true);
    try {
      const { response, data } = await fetchJsonWithApiFallback("/api/saas/campaigns/official-channel-cap", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ cap: officialCap }),
      });
      if (response.ok && data.success) {
        setOfficialCap(data.cap);
      } else {
        alert(data.error || "No se pudo guardar el tope diario.");
      }
    } catch (e) {
      alert("Falló la conexión al guardar el tope diario.");
    } finally {
      setOfficialCapSaving(false);
    }
  };

  // --- Buscar leads con filtros ---
  const fetchLeads = useCallback(async () => {
    setLoading(true);
    setChecked(new Set());
    try {
      const params = new URLSearchParams();
      if (selectedBot  !== "all") params.set("bot",  selectedBot);
      if (selectedTemp !== "all") params.set("temp", selectedTemp);
      if (selectedTag  !== "all") params.set("tag",  selectedTag);
      if (dateFrom) params.set("from", dateFrom);
      if (dateTo)   params.set("to",   dateTo);

      const { data } = await fetchJsonWithApiFallback(`/api/saas/leads?${params.toString()}`, { headers: getAuthHeaders() });
      setLeads(data.leads || []);
    } catch (err) {
      console.error("Error al cargar leads:", err);
    } finally {
      setLoading(false);
    }
  }, [selectedBot, selectedTemp, selectedTag, dateFrom, dateTo]);

  useEffect(() => { fetchLeads(); }, [fetchLeads]);

  // --- Selección de leads ---
  const toggleLead = (phone) => {
    setChecked(prev => {
      const next = new Set(prev);
      next.has(phone) ? next.delete(phone) : next.add(phone);
      return next;
    });
  };

  const toggleAll = () => {
    if (checked.size === leads.length) {
      setChecked(new Set());
    } else {
      setChecked(new Set(leads.map(l => l.phone)));
    }
  };

  // 28 octubre 2026: borrar los leads ya contactados para poder cargar
  // otro listado sin que se mezclen con los viejos.
  const [deleting, setDeleting] = useState(false);
  const handleDeleteSelected = async () => {
    if (checked.size === 0) return;
    if (!window.confirm(`¿Borrar ${checked.size} lead(s) de la base? Esto no se puede deshacer.`)) return;

    const ids = leads.filter(l => checked.has(l.phone)).map(l => l.id);
    setDeleting(true);
    try {
      const { response, data } = await fetchJsonWithApiFallback('/api/saas/leads/bulk', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ ids })
      });
      if (response.ok) {
        fetchLeads();
      } else {
        alert(`Error al borrar: ${data?.error || 'desconocido'}`);
      }
    } catch (err) {
      alert('Fallo de conexión al borrar.');
    } finally {
      setDeleting(false);
    }
  };

  // --- Insertar variable en la variante activa ---
  const insertVar = (variable) => {
    const idx = activeVariantIndex;
    const ta  = variantRefs.current[idx];
    if (!ta) return;
    const start = ta.selectionStart;
    const end   = ta.selectionEnd;
    setVariants(prev => {
      const next = [...prev];
      next[idx] = next[idx].slice(0, start) + variable + next[idx].slice(end);
      return next;
    });
    setTimeout(() => {
      ta.selectionStart = ta.selectionEnd = start + variable.length;
      ta.focus();
    }, 0);
  };

  // --- Variantes de mensaje ---
  const updateVariant = (idx, value) => {
    setVariants(prev => prev.map((v, i) => (i === idx ? value : v)));
  };
  const addVariant = () => {
    setVariants(prev => (prev.length >= MAX_VARIANTS ? prev : [...prev, ""]));
  };
  const removeVariant = (idx) => {
    setVariants(prev => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  };

  // --- Subir archivo real para el adjunto multimedia ---
  const handleMediaFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMediaUploading(true);
    const formData = new FormData();
    formData.append("file", file);
    try {
      const apiBase = getPreferredApiBase();
      const res = await fetch(`${apiBase}/api/saas/upload-media`, {
        method: "POST",
        headers: { ...getAuthHeaders() }, // sin Content-Type: el browser arma el boundary multipart solo
        body: formData,
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setMediaUrl(data.url);
        setMediaFileName(file.name);
      } else {
        alert(data.error || "Error subiendo el archivo.");
      }
    } catch (err) {
      alert("Falló la conexión al subir el archivo.");
    } finally {
      setMediaUploading(false);
      e.target.value = "";
    }
  };

  const clearMedia = () => {
    setMediaUrl("");
    setMediaFileName("");
  };

  // --- Preflight ---
  const runPreflight = async () => {
    setPreflight("loading");
    setPreflightMsg("");
    try {
      const { response, data } = await fetchJsonWithApiFallback("/api/saas/broadcast/preflight", {
        method:  "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body:    JSON.stringify({ instanceId: selectedBot === "all" ? instanceId : selectedBot, mediaUrl, mediaType }),
      });
      if (response.ok && data.valid) {
        setPreflight("ok");
        setPreflightMsg(data.message || "Instancia conectada y lista.");
      } else {
        setPreflight("error");
        setPreflightMsg(data.error || "Error en preflight.");
      }
    } catch {
      setPreflight("error");
      setPreflightMsg("No se pudo contactar al servidor.");
    }
  };

  // --- Lanzar campaña ---
  const startCampaign = async () => {
    const selectedPhones = Array.from(checked);
    const nonEmptyVariants = variants.map(v => v.trim()).filter(Boolean);

    if (selectedPhones.length === 0) {
      alert("Seleccioná al menos un lead.");
      return;
    }
    if (nonEmptyVariants.length === 0) {
      alert("El mensaje no puede estar vacío.");
      return;
    }

    setSending(true);
    setProgress({ sent: 0, total: selectedPhones.length, failed: 0 });

    try {
      const { response, data } = await fetchJsonWithApiFallback("/api/saas/broadcast", {
        method:  "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body:    JSON.stringify({
          instanceId: selectedBot === "all" ? instanceId : selectedBot,
          recipients: selectedPhones.map(p => {
            const lead = leads.find(l => l.phone === p);
            return {
              phone: p,
              name: lead?.name || 'cliente',
              temp: lead?.temp || 'COLD',
              tag: lead?.tag || ''
            };
          }),
          message: nonEmptyVariants[0],
          variants: nonEmptyVariants,
          isTemplate,
          mediaType:  mediaUrl ? mediaType : null,
          mediaUrl:   mediaUrl || null,
        }),
      });
      
      if (response.ok && data.success) {
        campaignIdRef.current = data.campaignId;
        saveCampaignProgress({ id: data.campaignId, startedAt: Date.now() });
        pollStatus();
      } else if (data.code === "CLOSER_PAYWALL") {
        setCloserPaywall(data);
        setSending(false);
      } else {
        alert(data.error || "Error al lanzar campaña");
        setSending(false);
      }
    } catch (err) {
      console.error("Error al lanzar campaña:", err);
      setSending(false);
    }
  };

  // --- Polling de status ---
  const handleImportCSV = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      const text = event.target.result;
      const lines = text.split('\n').filter(l => l.trim());
      // 27 octubre 2026: antes asumía SIEMPRE "telefono,nombre,etiqueta" en ese
      // orden exacto y descartaba la primera línea dando por hecho que era un
      // encabezado -- un CSV real sin encabezado (ej. exportado de Google
      // Sheets/Contactos con "nombre,telefono") perdía su primer lead y el
      // resto se importaba con el teléfono y el nombre invertidos, lo que el
      // backend terminaba filtrando por completo (teléfono con 0 dígitos
      // reales) sin dar ningún error visible -- "no me dejó" era literal: 0
      // leads importados pese al diálogo de confirmación. Ahora detecta cuál
      // columna es el teléfono por contenido (7+ dígitos), sin importar el
      // orden -- y de paso una fila sin ningún campo que parezca teléfono
      // (el caso real de una fila de encabezado) se descarta sola, sin
      // necesitar asumir que la primera línea siempre lo es.
      const looksLikePhone = (s) => (s || '').replace(/\D/g, '').length >= 7;
      const importedLeads = lines.map(line => {
        const [c0, c1, c2] = line.split(',').map(s => s?.trim());
        let phone, name;
        if (looksLikePhone(c0) && !looksLikePhone(c1)) {
          phone = c0; name = c1;
        } else if (looksLikePhone(c1) && !looksLikePhone(c0)) {
          phone = c1; name = c0;
        } else if (looksLikePhone(c0)) {
          // ambos parecen teléfono (caso raro) -- conserva el orden esperado de siempre
          phone = c0; name = c1;
        } else {
          return null; // ni c0 ni c1 parecen teléfono -- probablemente el encabezado
        }
        return { phone, name, tags: c2 ? [c2] : ['Importado_CSV'] };
      }).filter(Boolean).filter(l => l.phone);

      if (importedLeads.length === 0) {
        alert("No se encontraron datos válidos. Cada línea necesita al menos un teléfono real (7+ dígitos) -- con o sin nombre, en cualquier orden de columnas.");
        return;
      }

      if (selectedBot === "all") {
        alert("Elegí un Bot Origen específico (arriba) antes de importar -- cada lead importado queda asociado a ese bot.");
        return;
      }

      if (window.confirm(`¿Importar ${importedLeads.length} leads a la base de datos?`)) {
        try {
          const { response, data } = await fetchJsonWithApiFallback('/api/saas/leads/bulk', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
            body: JSON.stringify({ leads: importedLeads, instanceId: selectedBot })
          });
          if (response.ok) {
            alert(`Éxito: ${data.count} leads importados.`);
            fetchLeads();
          } else {
            alert(`Error: ${data.error}`);
          }
        } catch (err) {
          alert("Fallo de conexión al importar.");
        }
      }
    };
    reader.readAsText(file);
    e.target.value = ""; // Reset
  };

  // --- Polling de status ---
  const pollStatus = () => {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const { data } = await fetchJsonWithApiFallback(`/api/saas/broadcast/status/${campaignIdRef.current}`, {
            headers: getAuthHeaders()
        });
        setProgress({ 
            sent: data.sent, 
            total: data.total, 
            failed: data.failed, 
            progress: data.progress,
            status: data.status
        });
        if (data.status === "finished") {
          clearInterval(pollRef.current);
          setSending(false);
          saveCampaignProgress(null);
        }
      } catch (e) {
        console.warn("Poll error", e);
      }
    }, 5000);
  };

  // Retoma el polling de una campaña que ya estaba corriendo si el
  // componente se vuelve a montar (cambio de pestaña, refresh, volver a
  // entrar) -- igual que ya hace SandalphonPanel.tsx para sus jobs async.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(CAMPAIGN_PROGRESS_STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved?.id || Date.now() - saved.startedAt > CAMPAIGN_PROGRESS_MAX_AGE_MS) {
        saveCampaignProgress(null);
        return;
      }
      campaignIdRef.current = saved.id;
      setSending(true);
      setProgress({ sent: 0, total: 0, failed: 0 });
      pollStatus();
    } catch { /* localStorage con datos corruptos -- se ignora, no bloquea la pantalla */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current); }, []);

  const countByTemp = (t) => leads.filter(l => l.temp === t).length;
  const pct = progress ? progress.progress : 0;

  if (purchased === null) {
    return (
      <div className="rounded-3xl bg-slate-900 border border-white/5 shadow-2xl p-10 text-center">
        <Loader className="animate-spin text-indigo-500 mx-auto" size={24} />
      </div>
    );
  }

  if (!purchased) {
    return (
      <div className="rounded-3xl bg-slate-900 border border-white/5 shadow-2xl overflow-hidden opacity-80">
        <div className="p-6 flex items-center gap-4">
          <div className="p-3 rounded-2xl bg-white/5 text-slate-500">
            <Lock size={20} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-black text-slate-400 uppercase tracking-[0.2em]">Campañas de Growth</h2>
              <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest bg-white/5 text-slate-500 border border-white/10">Bloqueado</span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Addon pago. Disponible según tu plan o contactá a soporte para activación.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500">

      {/* Paywall del Plan Closer -- 2 sep 2026, ver CLAUDE.md sección 128 */}
      {closerPaywall && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-black/70">
          <div className="relative w-full max-w-md bg-slate-900 border border-white/10 rounded-3xl shadow-2xl p-8">
            <button
              onClick={() => setCloserPaywall(null)}
              className="absolute top-4 right-4 text-slate-500 hover:text-white"
              aria-label="Cerrar"
            >
              <X size={18} />
            </button>
            <h2 className="text-lg font-black text-white mb-2">Ya usaste tu campaña gratis</h2>
            <p className="text-sm text-slate-400 mb-5">
              Tu campaña de prueba gratis ya se envió. Para seguir mandando campañas,
              pagá $19 por esta campaña o aplicá para convertirte en afiliado de ALEX IO.
            </p>

            <div className="space-y-3 mb-5">
              <input
                type="tel"
                placeholder="Tu teléfono de contacto"
                value={closerPhone}
                onChange={(e) => setCloserPhone(e.target.value)}
                className="w-full px-4 py-2.5 bg-slate-800 border border-slate-700 rounded-xl text-sm text-white focus:outline-none focus:border-fuchsia-500"
              />
              <input
                type="email"
                placeholder="Tu email de contacto"
                value={closerEmail}
                onChange={(e) => setCloserEmail(e.target.value)}
                className="w-full px-4 py-2.5 bg-slate-800 border border-slate-700 rounded-xl text-sm text-white focus:outline-none focus:border-fuchsia-500"
              />
            </div>

            {closerActionError && (
              <p className="text-xs text-red-400 mb-4">{closerActionError}</p>
            )}

            {(() => {
              const contactMissing = !closerPhone.trim() || !closerEmail.trim();
              const btnDisabled = contactMissing || !!closerActionLoading;
              return (
                <div className="space-y-2">
                  {/* 22 oct 2026: MercadoPago oculto a pedido explícito del
                      dueño -- "solo cobramos por pay o transferencia, el
                      resto ocultarlos". handleCloserPay("mercadopago") sigue
                      intacto en el backend para el día que se reactive. */}
                  <button
                    onClick={() => handleCloserPay("paypal")}
                    disabled={btnDisabled}
                    className="w-full py-2.5 rounded-xl text-sm font-bold bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white transition-all"
                  >
                    {closerActionLoading === "paypal" ? "Redirigiendo..." : "Pagar $19 con PayPal"}
                  </button>
                  <button
                    onClick={handleCloserAffiliate}
                    disabled={btnDisabled}
                    className="w-full py-2.5 rounded-xl text-sm font-bold bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-white border border-slate-700 transition-all"
                  >
                    {closerActionLoading === "affiliate" ? "Redirigiendo..." : "Aplicar como afiliado en vez de pagar"}
                  </button>
                  {contactMissing && (
                    <p className="text-[11px] text-slate-500 text-center pt-1">
                      Completá teléfono y email para continuar.
                    </p>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Header Interactivo */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-fuchsia-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-fuchsia-500/20">
            <Send size={20} className="text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
                <h2 className="text-xl font-bold text-white tracking-tight">Campaña de Growth</h2>
                <span className="text-[9px] bg-fuchsia-500/20 text-fuchsia-400 px-1.5 py-0.5 rounded border border-fuchsia-500/30 font-bold">v2.1.5-LEADS</span>
            </div>
            <p className="text-xs text-slate-400">Automatiza el seguimiento y rescate de leads capturados por IA.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
            <span className="text-[10px] font-bold px-2 py-1 rounded bg-slate-800 text-slate-400 border border-slate-700 uppercase tracking-widest">Enterprise Engine</span>
        </div>
      </div>

      {/* Buscador de Leads -- negocios locales (Google Maps) / perfiles profesionales (LinkedIn) */}
      <LeadSearchPanel selectedBot={selectedBot} onImported={fetchLeads} />

      {/* Panel de Filtros y Leads */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-slate-800 bg-slate-900/30 flex items-center justify-between">
            <div className="flex items-center gap-2">
                <Filter size={16} className="text-fuchsia-400" />
                <span className="text-sm font-bold text-slate-200">Filtrar Base de Datos</span>
            </div>
            <div className="flex items-center gap-4">
                <input type="file" ref={fileInputRef} onChange={handleImportCSV} accept=".csv" className="hidden" />
                <button onClick={() => fileInputRef.current?.click()} className="text-[10px] font-bold text-indigo-400 hover:text-indigo-300 transition-colors uppercase tracking-widest flex items-center gap-1">
                    <Plus size={12} /> Importar Base (CSV)
                </button>
                <button onClick={fetchLeads} className="text-[10px] font-bold text-fuchsia-400 hover:text-fuchsia-300 transition-colors uppercase tracking-widest">Refrescar</button>
            </div>
        </div>
        
        <div className="p-5 space-y-4">
            {/* Filtros Grid */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="space-y-1">
                    <label className="text-[10px] font-bold text-slate-500 uppercase flex items-center gap-1"><Users size={10} /> Bot Origen</label>
                    <select value={selectedBot} onChange={e => setSelectedBot(e.target.value)} className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-slate-200 focus:border-fuchsia-500 outline-none transition-all">
                        <option value="all">Todos los bots</option>
                        {bots.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                </div>
                <div className="space-y-1">
                    <label className="text-[10px] font-bold text-slate-500 uppercase flex items-center gap-1"><Calendar size={10} /> Desde</label>
                    <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-slate-200 focus:border-fuchsia-500 outline-none transition-all" />
                </div>
                <div className="space-y-1">
                    <label className="text-[10px] font-bold text-slate-500 uppercase flex items-center gap-1"><Tag size={10} /> Etiqueta</label>
                    <select value={selectedTag} onChange={e => setSelectedTag(e.target.value)} className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-slate-200 focus:border-fuchsia-500 outline-none transition-all">
                        <option value="all">Todas</option>
                        {tags.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                </div>
                <div className="space-y-1">
                    <label className="text-[10px] font-bold text-slate-500 uppercase flex items-center gap-1"><Thermometer size={10} /> Temperatura</label>
                    <div className="flex gap-1">
                        {["all", "HOT", "WARM", "COLD"].map(t => (
                            <button key={t} onClick={() => setSelectedTemp(t)} className={`flex-1 py-2 text-[9px] font-bold rounded border transition-all ${selectedTemp === t ? 'bg-fuchsia-600/20 border-fuchsia-500 text-fuchsia-400' : 'bg-slate-950 border-slate-700 text-slate-500 hover:border-slate-500'}`}>
                                {t === 'all' ? 'TODOS' : t}
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            {/* Estadísticas de Filtrado */}
            <div className="flex gap-3">
                <StatChip value={countByTemp("HOT")}  label="Hot Leads"  color={TEMP_COLORS.HOT.text} />
                <StatChip value={countByTemp("WARM")} label="Warm" color={TEMP_COLORS.WARM.text} />
                <StatChip value={countByTemp("COLD")} label="Cold" color={TEMP_COLORS.COLD.text} />
                <StatChip value={checked.size} label="Seleccionados" color="#a855f7" icon={CheckCircle2} />
            </div>

            {/* Tabla de Selección */}
            <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-950/30">
                <div className="grid grid-cols-[40px_1fr_1.5fr_100px_1fr] gap-4 p-3 bg-slate-900/50 text-[10px] font-bold text-slate-500 uppercase tracking-widest border-b border-slate-800">
                    <div className="flex justify-center">
                        <input type="checkbox" checked={leads.length > 0 && checked.size === leads.length} onChange={toggleAll} className="accent-fuchsia-500" />
                    </div>
                    <span>Teléfono</span>
                    <span>Nombre del Lead</span>
                    <span className="text-center">Temp</span>
                    <span>Etiqueta</span>
                </div>
                
                <div className="max-h-60 overflow-y-auto custom-scrollbar">
                    {loading ? (
                        <div className="p-10 flex flex-col items-center gap-3 opacity-50">
                            <Loader className="animate-spin text-fuchsia-500" size={24} />
                            <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">Analizando Leads...</span>
                        </div>
                    ) : leads.length > 0 ? (
                        leads.map(lead => (
                            <div key={lead.phone} onClick={() => toggleLead(lead.phone)} className={`grid grid-cols-[40px_1fr_1.5fr_100px_1fr] gap-4 p-3 items-center border-b border-slate-800/50 text-xs transition-colors cursor-pointer ${checked.has(lead.phone) ? 'bg-fuchsia-500/5' : 'hover:bg-slate-800/30'}`}>
                                <div className="flex justify-center">
                                    <input type="checkbox" checked={checked.has(lead.phone)} readOnly className="accent-fuchsia-500" />
                                </div>
                                <span className="font-mono text-slate-400">+{lead.phone}</span>
                                <span className="font-medium text-slate-200">{lead.name || 'Sin nombre'}</span>
                                <div className="flex justify-center">
                                    <TempBadge temp={lead.temp} />
                                </div>
                                <span className="text-slate-500 truncate">{lead.tag || '—'}</span>
                            </div>
                        ))
                    ) : (
                        <div className="p-10 text-center">
                            <p className="text-xs text-slate-500">No se encontraron leads con estos filtros.</p>
                        </div>
                    )}
                </div>
            </div>

            <div className="flex gap-2">
                <button onClick={toggleAll} className="flex-1 py-2.5 rounded-xl text-xs font-bold bg-fuchsia-500/10 border border-fuchsia-500/30 text-fuchsia-400 hover:bg-fuchsia-500/20 transition-all">
                    {checked.size === leads.length ? 'Deseleccionar todos' : `Seleccionar los ${leads.length} leads filtrados`}
                </button>
                <button
                    onClick={handleDeleteSelected}
                    disabled={checked.size === 0 || deleting}
                    title="Borrá los leads ya contactados para cargar otro listado sin que se mezclen"
                    className="px-4 py-2.5 rounded-xl text-xs font-bold bg-red-500/10 border border-red-500/30 text-red-400 hover:bg-red-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                >
                    {deleting ? 'Borrando...' : `Borrar seleccionados (${checked.size})`}
                </button>
            </div>
        </div>
      </div>

      {/* Sección de Mensaje y Configuración de Envío */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Editor de Mensaje */}
        <div className="bg-slate-900/50 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2"><Zap size={12} className="text-amber-400" /> Contenido del Mensaje</label>
                <div className="flex gap-1">
                    {["{nombre}", "{bot}", "{etiqueta}"].map(v => (
                        <button key={v} onClick={() => insertVar(v)} className="text-[9px] font-bold px-2 py-1 rounded bg-slate-800 text-slate-400 hover:text-white transition-all border border-slate-700">{v}</button>
                    ))}
                </div>
            </div>
            <div className="space-y-2">
                {variants.map((v, idx) => (
                    <div key={idx} className="relative">
                        <textarea
                            ref={el => { variantRefs.current[idx] = el; }}
                            value={v}
                            onFocus={() => setActiveVariantIndex(idx)}
                            onChange={e => updateVariant(idx, e.target.value)}
                            placeholder={idx === 0 ? "Hola {nombre}, un gusto saludarte. Soy {bot}..." : `Variante ${idx + 1} -- redacción distinta para no repetir el mismo texto`}
                            className="w-full h-24 bg-slate-950 border border-slate-700 rounded-xl p-3 pr-9 text-sm text-slate-200 placeholder-slate-600 focus:border-fuchsia-500 outline-none transition-all resize-none"
                        />
                        {variants.length > 1 && (
                            <button onClick={() => removeVariant(idx)} title="Quitar variante" className="absolute top-2 right-2 text-slate-500 hover:text-red-400 transition-colors">
                                <X size={14} />
                            </button>
                        )}
                    </div>
                ))}
                {variants.length < MAX_VARIANTS && (
                    <button onClick={addVariant} className="w-full py-2 rounded-lg text-[10px] font-bold bg-slate-800/60 border border-slate-700 text-slate-400 hover:text-fuchsia-400 hover:border-fuchsia-500/40 transition-all flex items-center justify-center gap-1">
                        <Plus size={12} /> Agregar variante ({variants.length}/{MAX_VARIANTS})
                    </button>
                )}
                {variants.length > 1 && (
                    <p className="text-[10px] text-slate-500 leading-relaxed">
                        Cada destinatario recibe una variante distinta, rotando en orden -- mandar el mismo texto exacto a muchos también dispara bloqueos de WhatsApp.
                    </p>
                )}
            </div>

            <div className="space-y-2">
                <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Adjunto Multimedia</label>
                <div className="flex gap-2">
                    <select value={mediaType} onChange={e => setMediaType(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-slate-200 outline-none focus:border-fuchsia-500">
                        <option value="image">Imagen</option>
                        <option value="video">Video</option>
                        <option value="audio">Audio</option>
                        <option value="document">PDF</option>
                    </select>
                    <input type="file" ref={mediaFileInputRef} onChange={handleMediaFileChange} accept={MEDIA_ACCEPT[mediaType]} className="hidden" />
                    <button onClick={() => mediaFileInputRef.current?.click()} disabled={mediaUploading} className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-slate-800 border border-slate-700 text-slate-300 hover:border-fuchsia-500/50 transition-all disabled:opacity-60">
                        {mediaUploading ? <Loader size={13} className="animate-spin" /> : <UploadCloud size={13} />}
                        {mediaUploading ? "Subiendo..." : "Subir archivo"}
                    </button>
                </div>
                {mediaFileName ? (
                    <div className="flex items-center justify-between bg-slate-950 border border-slate-700 rounded-lg px-3 py-2">
                        <span className="text-[11px] text-emerald-400 font-mono truncate">{mediaFileName}</span>
                        <button onClick={clearMedia} title="Quitar archivo" className="text-slate-500 hover:text-red-400 transition-colors"><X size={13} /></button>
                    </div>
                ) : (
                    <input type="text" value={mediaUrl} onChange={e => setMediaUrl(e.target.value)} placeholder="...o pegar una URL pública del archivo" className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-slate-200 outline-none focus:border-fuchsia-500" />
                )}
            </div>
            <div className="flex items-center gap-4 pt-2">
                <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={isTemplate} onChange={e => setIsTemplate(e.target.checked)} className="accent-fuchsia-500" />
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">¿Es un Template oficial?</span>
                </label>
                {warning && <span className="text-[9px] font-bold text-amber-500 animate-pulse">{warning}</span>}
            </div>
        </div>

        {/* Panel de Control y Anti-ban */}
        <div className="space-y-4">
            <div className="bg-slate-900/50 border border-slate-800 rounded-2xl p-5 space-y-4">
                {showAntiBanPanel && delayConfig ? (
                    <div className="bg-amber-900/20 border border-amber-600/30 rounded-xl p-4 space-y-3">
                        <h4 className="text-xs font-bold text-amber-500 uppercase tracking-wider flex items-center gap-2">
                            <Clock size={14} /> Tiempos de envío (Anti-Ban)
                        </h4>

                        <label className="flex items-center gap-2 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={delayConfig.coldLineMode}
                                onChange={e => setDelayConfig(prev => ({ ...prev, coldLineMode: e.target.checked }))}
                                className="accent-amber-500"
                            />
                            <span className="text-[11px] font-bold text-amber-200/90">Esta línea es nueva / fría (recomendado en números recién conectados)</span>
                        </label>

                        {delayConfig.coldLineMode && (
                            <div className="bg-black/20 rounded-lg p-3 space-y-2">
                                <p className="text-[9px] text-amber-200/60 uppercase tracking-widest font-bold">Ritmo de calentamiento (bajando de a poco)</p>
                                {delayConfig.warmupStages.map((stage, idx) => (
                                    <div key={idx} className="flex items-center gap-2 text-[11px] text-amber-100/80">
                                        <span>Primeros</span>
                                        <input
                                            type="number" min={1} value={stage.untilMessageCount}
                                            onChange={e => updateWarmupStage(idx, 'untilMessageCount', Number(e.target.value))}
                                            className="w-14 bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-center text-slate-200"
                                        />
                                        <span>msjs cada</span>
                                        <input
                                            type="number" min={1} value={Math.round(stage.delaySeconds / 60)}
                                            onChange={e => updateWarmupStage(idx, 'delaySeconds', Number(e.target.value) * 60)}
                                            className="w-12 bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-center text-slate-200"
                                        />
                                        <span>min</span>
                                    </div>
                                ))}
                                {warmupMessagesSent !== null && selectedBot !== "all" && (
                                    <p className="text-[10px] text-emerald-400 font-bold pt-1">
                                        Esta línea ya mandó {warmupMessagesSent} mensaje(s) de campaña.
                                    </p>
                                )}
                            </div>
                        )}

                        <div className="flex items-center gap-2 text-[11px] text-amber-100/80 flex-wrap">
                            <span>Ritmo normal (línea ya calentada):</span>
                            <input
                                type="number" min={1} value={delayConfig.steadyMinSeconds}
                                onChange={e => setDelayConfig(prev => ({ ...prev, steadyMinSeconds: Number(e.target.value) }))}
                                className="w-14 bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-center text-slate-200"
                            />
                            <span>a</span>
                            <input
                                type="number" min={1} value={delayConfig.steadyMaxSeconds}
                                onChange={e => setDelayConfig(prev => ({ ...prev, steadyMaxSeconds: Number(e.target.value) }))}
                                className="w-14 bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-center text-slate-200"
                            />
                            <span>seg</span>
                        </div>

                        <button onClick={saveDelayConfig} disabled={delaySaving} className="w-full py-2 rounded-lg text-[11px] font-bold bg-amber-600/20 border border-amber-500/40 text-amber-400 hover:bg-amber-600/30 transition-all disabled:opacity-60">
                            {delaySaving ? "Guardando..." : "Guardar tiempos"}
                        </button>
                    </div>
                ) : showAntiBanPanel ? (
                    <div className="bg-amber-900/20 border border-amber-600/30 rounded-xl p-4 flex gap-3">
                        <Loader size={16} className="text-amber-500 animate-spin shrink-0 mt-1" />
                        <p className="text-[10px] text-amber-200/70">Cargando tiempos de envío...</p>
                    </div>
                ) : null}

                {showOfficialCapPanel && (
                    <div className="bg-sky-900/20 border border-sky-600/30 rounded-xl p-4 space-y-3">
                        <p className="text-[11px] font-bold text-sky-300 uppercase tracking-wide">
                            Tope diario de WhatsApp (línea oficial)
                        </p>
                        <p className="text-[10px] text-sky-200/70">
                            Meta limita las cuentas nuevas a 250 destinatarios únicos por día para
                            proteger la reputación del número. Dejamos el tope en {officialCap} por
                            seguridad -- subilo acá cuando confirmes en tu WhatsApp Manager que ya
                            escalaste de tier (2.000 / 10.000 / 100.000).
                        </p>
                        {officialCapUsage !== null && selectedBot !== "all" && (
                            <p className="text-[10px] text-sky-300/80">
                                Usados en las últimas 24hs: <strong>{officialCapUsage} / {officialCap}</strong>
                            </p>
                        )}
                        <div className="flex items-center gap-2 text-[11px] text-slate-300">
                            <span>Tope:</span>
                            <input
                                type="number" min={1} value={officialCap}
                                onChange={e => setOfficialCap(Number(e.target.value))}
                                className="w-20 bg-slate-950 border border-slate-700 rounded px-1.5 py-1 text-center text-slate-200"
                            />
                            <span>destinatarios únicos / día</span>
                        </div>
                        <button onClick={saveOfficialCap} disabled={officialCapSaving} className="w-full py-2 rounded-lg text-[11px] font-bold bg-sky-600/20 border border-sky-500/40 text-sky-400 hover:bg-sky-600/30 transition-all disabled:opacity-60">
                            {officialCapSaving ? "Guardando..." : "Guardar tope"}
                        </button>
                    </div>
                )}

                {preflight && (
                    <div className={`p-3 rounded-xl border text-xs font-bold flex items-center gap-2 ${preflight === 'ok' ? 'bg-green-900/20 border-green-500/30 text-green-400' : 'bg-red-900/20 border-red-500/30 text-red-400'}`}>
                        {preflight === 'ok' ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                        {preflightMsg}
                    </div>
                )}

                {closerInfo?.closerMode && (
                    <p className="text-[10px] text-slate-500 text-center -mb-1">
                        {closerInfo.closerFreeCampaignUsed
                            ? 'Ya usaste tu campaña de prueba gratis'
                            : 'Tenés 1 campaña de prueba gratis disponible'}
                        {closerInfo.closerPaidCampaignCredits > 0 ? ` · ${closerInfo.closerPaidCampaignCredits} pase(s) pago(s) disponible(s)` : ''}
                    </p>
                )}
                <div className="grid grid-cols-2 gap-3">
                    <button onClick={runPreflight} disabled={preflight === 'loading'} className="py-3 rounded-xl text-xs font-bold bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700 transition-all flex items-center justify-center gap-2">
                        {preflight === 'loading' ? <Loader className="animate-spin" size={14} /> : <CheckCircle2 size={14} />}
                        Validar Conector
                    </button>
                    <button onClick={startCampaign} disabled={sending || checked.size === 0} className={`py-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all shadow-lg ${sending || checked.size === 0 ? 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed' : 'bg-gradient-to-r from-fuchsia-600 to-indigo-600 text-white shadow-fuchsia-500/20 hover:scale-[1.02]'}`}>
                        {sending ? <Loader className="animate-spin" size={14} /> : <Send size={14} />}
                        {sending ? 'Campaña en curso...' : `Lanzar (${checked.size})`}
                    </button>
                </div>
            </div>

            {/* Monitor de Progreso */}
            {progress && (
                <div className="bg-slate-900/50 border border-slate-800 rounded-2xl p-5 space-y-3 animate-in slide-in-from-bottom-4">
                    <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">
                            {progress.status === 'finished' ? '✓ Campaña Finalizada' : '⏳ Procesando Envíos...'}
                        </span>
                        <span className="text-sm font-bold text-fuchsia-400">{pct}%</span>
                    </div>
                    <div className="w-full h-2 bg-slate-950 rounded-full overflow-hidden border border-slate-800">
                        <div className="h-full bg-gradient-to-r from-fuchsia-600 to-indigo-600 transition-all duration-1000 ease-out" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="flex justify-between text-[11px] font-bold">
                        <span className="text-green-400">Enviados: {progress.sent}</span>
                        {progress.failed > 0 && <span className="text-red-400">Fallidos: {progress.failed}</span>}
                        <span className="text-slate-400">Total: {progress.total}</span>
                    </div>
                </div>
            )}
        </div>
      </div>

        {/* Estilos para el scrollbar */}
        <style dangerouslySetInnerHTML={{ __html: `
            .custom-scrollbar::-webkit-scrollbar { width: 4px; }
            .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
            .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.1); border-radius: 10px; }
            .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.2); }
        `}} />
    </div>
  );
}
