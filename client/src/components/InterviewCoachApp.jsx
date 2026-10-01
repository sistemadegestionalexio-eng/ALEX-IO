import React, { useState, useEffect, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { fetchWithApiFallback } from '../api';

// 1 oct 2026: vista de alumno para el tenant "coach de entrevistas
// laborales" -- clon de StudentApp.jsx (tutor de idiomas). Mismo criterio:
// NO pasa por SaasDashboard.jsx, JWT de alumno propio (role STUDENT),
// guardado bajo una key distinta a la del tutor para que un mismo alumno
// pueda tener sesión activa en los dos productos a la vez sin pisarse.
const STUDENT_TOKEN_KEY = 'alex_io_coach_token';
const TRACKS = [
  { code: 'general', label: 'General' },
  { code: 'ventas', label: 'Ventas' },
  { code: 'tech', label: 'Tecnología' },
  { code: 'atencion_cliente', label: 'Atención al cliente' },
];

function getStudentAuthHeaders() {
  const token = localStorage.getItem(STUDENT_TOKEN_KEY);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function studentFetch(path, options = {}) {
  const res = await fetchWithApiFallback(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...getStudentAuthHeaders(), ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

function LoginScreen({ tenantId, onLoggedIn }) {
  const [step, setStep] = useState('email');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [pendingId, setPendingId] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleStart = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { res, data } = await studentFetch('/api/interview-coach/auth/start', {
        method: 'POST',
        body: JSON.stringify({ tenantId, email: email.trim(), name: name.trim() || undefined }),
      });
      if (!res.ok) throw new Error(data?.error || 'No se pudo enviar el código');
      setPendingId(data.pendingId);
      setStep('otp');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerify = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { res, data } = await studentFetch('/api/interview-coach/auth/verify', {
        method: 'POST',
        body: JSON.stringify({ pendingId, code: code.trim() }),
      });
      if (!res.ok) throw new Error(data?.error || 'Código incorrecto');
      localStorage.setItem(STUDENT_TOKEN_KEY, data.token);
      onLoggedIn();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F4EDE4', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
      <div style={{ width: '100%', maxWidth: '380px', padding: '32px', background: '#fff', borderRadius: '20px', boxShadow: '0 20px 40px rgba(0,0,0,0.08)' }}>
        <h1 style={{ fontSize: '22px', fontWeight: 800, marginBottom: '8px', color: '#080808' }}>
          {step === 'email' ? 'Ingresá con tu email' : 'Revisá tu email'}
        </h1>
        <p style={{ fontSize: '13px', color: '#6F6A65', marginBottom: '24px' }}>
          {step === 'email' ? 'Te mandamos un código de 6 dígitos para entrar.' : `Te mandamos un código a ${email}.`}
        </p>

        {step === 'email' ? (
          <form onSubmit={handleStart}>
            <input
              type="text" placeholder="Tu nombre" value={name} onChange={(e) => setName(e.target.value)}
              style={{ width: '100%', padding: '12px 14px', marginBottom: '10px', borderRadius: '10px', border: '1px solid #E2DACF', fontSize: '14px' }}
            />
            <input
              type="email" required placeholder="tu@email.com" value={email} onChange={(e) => setEmail(e.target.value)}
              style={{ width: '100%', padding: '12px 14px', marginBottom: '14px', borderRadius: '10px', border: '1px solid #E2DACF', fontSize: '14px' }}
            />
            <button type="submit" disabled={loading} style={{ width: '100%', padding: '13px', borderRadius: '10px', border: 'none', background: '#FF6A00', color: '#fff', fontWeight: 700, fontSize: '14px', cursor: 'pointer', opacity: loading ? 0.6 : 1 }}>
              {loading ? 'Enviando...' : 'Mandarme el código'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerify}>
            <input
              type="text" required maxLength={6} placeholder="123456" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              style={{ width: '100%', padding: '12px 14px', marginBottom: '14px', borderRadius: '10px', border: '1px solid #E2DACF', fontSize: '20px', letterSpacing: '6px', textAlign: 'center' }}
            />
            <button type="submit" disabled={loading} style={{ width: '100%', padding: '13px', borderRadius: '10px', border: 'none', background: '#FF6A00', color: '#fff', fontWeight: 700, fontSize: '14px', cursor: 'pointer', opacity: loading ? 0.6 : 1 }}>
              {loading ? 'Verificando...' : 'Entrar'}
            </button>
          </form>
        )}
        {error && <p style={{ color: '#dc2626', fontSize: '13px', marginTop: '12px' }}>{error}</p>}
      </div>
    </div>
  );
}

function ChatView() {
  const [track, setTrack] = useState('general');
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState(null);
  const bottomRef = useRef(null);

  const loadProgress = async (t) => {
    const { res, data } = await studentFetch(`/api/interview-coach/chat/progress?track=${encodeURIComponent(t)}`);
    if (res.ok) setProgress(data);
  };

  useEffect(() => { loadProgress(track); setMessages([]); }, [track]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  const handleSend = async (e) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending) return;
    setMessages((prev) => [...prev, { role: 'user', content: text }]);
    setInput('');
    setSending(true);
    try {
      const { res, data } = await studentFetch('/api/interview-coach/chat/message', {
        method: 'POST',
        body: JSON.stringify({ message: text, track }),
      });
      if (!res.ok) throw new Error(data?.error || 'Error');
      setMessages((prev) => [...prev, { role: 'assistant', content: data.reply }]);
      loadProgress(track);
    } catch (err) {
      setMessages((prev) => [...prev, { role: 'assistant', content: `⚠️ ${err.message}` }]);
    } finally {
      setSending(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', background: '#F4EDE4', fontFamily: "'Plus Jakarta Sans', sans-serif", display: 'flex' }}>
      <div style={{ width: '280px', background: '#080808', color: '#fff', padding: '24px 20px', flexShrink: 0 }}>
        <h2 style={{ fontSize: '14px', fontWeight: 800, letterSpacing: '0.04em', marginBottom: '16px' }}>MI PROGRESO</h2>
        <select value={track} onChange={(e) => setTrack(e.target.value)} style={{ width: '100%', padding: '8px', borderRadius: '8px', marginBottom: '20px', border: 'none' }}>
          {TRACKS.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
        </select>
        {progress?.currentRound && (
          <div style={{ marginBottom: '20px' }}>
            <p style={{ fontSize: '11px', color: '#FF6A00', fontWeight: 700, marginBottom: '4px' }}>RONDA ACTUAL ({progress.currentRound.difficulty_tier})</p>
            <p style={{ fontSize: '14px', fontWeight: 700 }}>{progress.currentRound.title}</p>
            <p style={{ fontSize: '11px', color: 'rgba(255,255,255,0.55)', marginTop: '4px' }}>{progress.completedCount} rondas completadas</p>
          </div>
        )}
        {progress?.recentMistakes?.length > 0 && (
          <div>
            <p style={{ fontSize: '11px', color: '#FF6A00', fontWeight: 700, marginBottom: '8px' }}>A MEJORAR</p>
            {progress.recentMistakes.slice(0, 5).map((m, i) => (
              <div key={i} style={{ marginBottom: '10px', fontSize: '12px', background: 'rgba(255,255,255,0.06)', padding: '8px', borderRadius: '8px' }}>
                <p style={{ textDecoration: 'line-through', color: 'rgba(255,255,255,0.5)' }}>{m.original_text}</p>
                <p style={{ color: '#4ade80' }}>{m.corrected_text}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', padding: '24px', maxWidth: '760px', margin: '0 auto' }}>
        <div style={{ flex: 1, overflowY: 'auto', marginBottom: '16px' }}>
          {messages.map((m, i) => (
            <div key={i} style={{ marginBottom: '12px', textAlign: m.role === 'user' ? 'right' : 'left' }}>
              <span style={{ display: 'inline-block', padding: '10px 14px', borderRadius: '14px', maxWidth: '80%', fontSize: '14px', background: m.role === 'user' ? '#FF6A00' : '#fff', color: m.role === 'user' ? '#fff' : '#080808' }}>
                {m.content}
              </span>
            </div>
          ))}
          <div ref={bottomRef} />
        </div>
        <form onSubmit={handleSend} style={{ display: 'flex', gap: '8px' }}>
          <input
            value={input} onChange={(e) => setInput(e.target.value)} placeholder="Escribí tu respuesta..."
            style={{ flex: 1, padding: '12px 14px', borderRadius: '10px', border: '1px solid #E2DACF', fontSize: '14px' }}
          />
          <button type="submit" disabled={sending} style={{ padding: '12px 22px', borderRadius: '10px', border: 'none', background: '#FF6A00', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: sending ? 0.6 : 1 }}>
            {sending ? '...' : 'Enviar'}
          </button>
        </form>
      </div>
    </div>
  );
}

export default function InterviewCoachApp() {
  const { tenantId } = useParams();
  const [loggedIn, setLoggedIn] = useState(!!localStorage.getItem(STUDENT_TOKEN_KEY));

  if (!tenantId) return <p style={{ padding: '40px', textAlign: 'center' }}>Falta el ID del tenant en la URL.</p>;
  if (!loggedIn) return <LoginScreen tenantId={tenantId} onLoggedIn={() => setLoggedIn(true)} />;
  return <ChatView />;
}
