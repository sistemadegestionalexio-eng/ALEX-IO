import React, { useState } from 'react';

/* ── NavItem para sidebar ─────────────────────────── */
export function NavItem({ icon, label, active, onClick, badge, collapsed=false }) {
  const [hov, setHov] = useState(false);
  return (
    <button onClick={onClick}
      title={collapsed ? label : undefined}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        display:'flex', alignItems:'center', gap:10,
        justifyContent: collapsed ? 'center' : 'flex-start',
        width:'100%', padding: collapsed ? '8px 0' : '8px 14px',
        margin:'1px 0',
        border:'none', borderLeft: active
          ? '3px solid var(--sidebar-accent)'
          : '3px solid transparent',
        background: active
          ? 'var(--sidebar-bg-active)'
          : hov ? 'var(--sidebar-bg-hover)' : 'transparent',
        color: active ? 'var(--sidebar-text-active)' : 'var(--sidebar-text)',
        fontSize:12.5, fontWeight: active ? 600 : 400,
        cursor:'pointer', textAlign:'left',
        transition:'all var(--t)',
        fontFamily:'var(--font-sans)',
      }}
    >
      <span style={{ fontSize:16, lineHeight:1 }}>{icon}</span>
      {!collapsed && <span style={{ flex:1 }}>{label}</span>}
      {!collapsed && badge && (
        <span style={{
          background:'var(--accent)', color:'white',
          fontSize:10, fontWeight:700,
          padding:'1px 6px', borderRadius:'var(--radius-full)',
        }}>{badge}</span>
      )}
      {!collapsed && active && (
        <span style={{
          width:5, height:5, borderRadius:'50%',
          background:'var(--accent)', flexShrink:0
        }}/>
      )}
    </button>
  );
}

/* ── Card ─────────────────────────────────────────── */
export function Card({ children, style={}, hover=false, accent=false }) {
  const [hov, setHov] = useState(false);
  return (
    <div
      onMouseEnter={() => hover && setHov(true)}
      onMouseLeave={() => hover && setHov(false)}
      style={{
        background:'var(--bg-surface)',
        border:`1px solid ${accent ? 'var(--border-accent)' : 'var(--border)'}`,
        borderRadius:'var(--radius-lg)',
        boxShadow: hov ? 'var(--shadow-md)'
          : accent ? 'var(--shadow-accent)' : 'var(--shadow-sm)',
        transition:'box-shadow var(--t), border-color var(--t)',
        animation:'fadeIn 200ms ease',
        ...style,
      }}
    >{children}</div>
  );
}

/* ── StatCard ─────────────────────────────────────── */
export function StatCard({ label, value, delta, icon, accent=false, prefix='', suffix='' }) {
  return (
    <Card hover accent={accent} style={{ padding:'16px 18px' }}>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start' }}>
        <div>
          <p style={{
            fontSize:10, fontWeight:700, letterSpacing:'0.07em',
            textTransform:'uppercase', color:'var(--text-muted)',
            margin:'0 0 8px',
          }}>{label}</p>
          <p style={{
            fontSize:26, fontWeight:800, lineHeight:1, margin:0,
            letterSpacing:'-0.5px',
            color: accent ? 'var(--accent)' : 'var(--text-primary)',
          }}>{prefix}{value}{suffix}</p>
          {delta !== undefined && (
            <p style={{
              fontSize:11, margin:'5px 0 0', fontWeight:500,
              color: delta >= 0 ? 'var(--success)' : 'var(--danger)',
            }}>
              {delta >= 0 ? '↑' : '↓'} {Math.abs(delta)}% vs ayer
            </p>
          )}
        </div>
        {icon && (
          <div style={{
            width:38, height:38, borderRadius:'var(--radius-md)',
            background: accent ? 'var(--accent-subtle)' : 'var(--bg-surface-2)',
            display:'flex', alignItems:'center', justifyContent:'center',
            fontSize:18, flexShrink:0,
          }}>{icon}</div>
        )}
      </div>
    </Card>
  );
}

/* ── Button ───────────────────────────────────────── */
export function Button({ children, variant='primary', size='md', icon, loading, ...props }) {
  const sizes = {
    xs:{ fontSize:11, padding:'4px 9px',  gap:4, radius:'var(--radius-sm)' },
    sm:{ fontSize:12, padding:'5px 11px', gap:5, radius:'var(--radius-sm)' },
    md:{ fontSize:13, padding:'7px 14px', gap:7, radius:'var(--radius-md)' },
    lg:{ fontSize:14, padding:'9px 18px', gap:8, radius:'var(--radius-md)' },
  };
  const vs = {
    primary:   { bg:'var(--accent)',       color:'white',                   border:'none',                       shadow:'var(--shadow-accent)' },
    secondary: { bg:'var(--bg-surface)',   color:'var(--text-secondary)',    border:'1px solid var(--border)',    shadow:'var(--shadow-xs)' },
    ghost:     { bg:'transparent',         color:'var(--text-secondary)',    border:'1px solid transparent',      shadow:'none' },
    danger:    { bg:'var(--danger-bg)',    color:'var(--danger)',            border:'1px solid var(--danger-border)', shadow:'none' },
    success:   { bg:'var(--success-bg)',   color:'var(--success)',           border:'1px solid var(--success-border)', shadow:'none' },
    orange:    { bg:'var(--accent-subtle)',color:'var(--accent)',            border:'1px solid var(--accent-border)', shadow:'none' },
  };
  const s = sizes[size] || sizes.md;
  const v = vs[variant] || vs.primary;
  return (
    <button {...props} disabled={loading || props.disabled} style={{
      display:'inline-flex', alignItems:'center', justifyContent:'center',
      gap:s.gap, fontSize:s.fontSize, padding:s.padding,
      borderRadius:s.radius, fontFamily:'var(--font-sans)', fontWeight:500,
      cursor: loading ? 'wait' : 'pointer',
      opacity: (loading || props.disabled) ? 0.6 : 1,
      transition:'all var(--t)',
      background:v.bg, color:v.color, border:v.border, boxShadow:v.shadow,
      ...props.style,
    }}>
      {loading ? '⏳' : (icon && <span style={{fontSize:'1em'}}>{icon}</span>)}
      {children}
    </button>
  );
}

/* ── Badge ────────────────────────────────────────── */
export function Badge({ children, variant='default', dot=false }) {
  const vs = {
    default: { bg:'var(--bg-surface-2)', color:'var(--text-muted)',      border:'var(--border)'         },
    orange:  { bg:'var(--accent-subtle)', color:'var(--accent)',          border:'var(--accent-border)'  },
    success: { bg:'var(--success-bg)',    color:'var(--success)',         border:'var(--success-border)' },
    danger:  { bg:'var(--danger-bg)',     color:'var(--danger)',          border:'var(--danger-border)'  },
    warning: { bg:'var(--warning-bg)',    color:'var(--warning)',         border:'var(--warning-border)' },
    info:    { bg:'var(--info-bg)',       color:'var(--info)',            border:'var(--info-border)'    },
    dark:    { bg:'var(--text-primary)',  color:'white',                  border:'transparent'           },
  };
  const v = vs[variant] || vs.default;
  return (
    <span style={{
      display:'inline-flex', alignItems:'center', gap:5,
      padding:'2px 8px', borderRadius:'var(--radius-full)',
      fontSize:10.5, fontWeight:700,
      background:v.bg, color:v.color, border:`1px solid ${v.border}`,
    }}>
      {dot && (
        <span style={{
          width:5, height:5, borderRadius:'50%', background:v.color,
          animation: variant==='success' ? 'pulse 2s infinite' : 'none',
        }}/>
      )}
      {children}
    </span>
  );
}

/* ── Table ────────────────────────────────────────── */
export function Table({ headers, rows, loading=false, empty='Sin datos' }) {
  return (
    <div style={{ overflowX:'auto' }}>
      <table style={{ width:'100%', borderCollapse:'collapse' }}>
        <thead>
          <tr style={{ background:'var(--bg-surface-2)', borderBottom:`2px solid var(--border)` }}>
            {headers.map((h,i) => (
              <th key={i} style={{
                padding:'9px 14px', textAlign:'left',
                fontSize:10.5, fontWeight:700, letterSpacing:'0.07em',
                textTransform:'uppercase', color:'var(--text-muted)',
              }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading ? Array(4).fill(0).map((_,i) => (
            <tr key={i}>
              {headers.map((_,j) => (
                <td key={j} style={{ padding:'11px 14px' }}>
                  <div style={{
                    height:13, borderRadius:4, width: j===0 ? '55%' : '75%',
                    background:'var(--bg-surface-2)',
                    animation:'skeleton 1.5s ease-in-out infinite',
                  }}/>
                </td>
              ))}
            </tr>
          )) : rows.length === 0 ? (
            <tr><td colSpan={headers.length} style={{
              padding:'36px', textAlign:'center', color:'var(--text-muted)', fontSize:13,
            }}>{empty}</td></tr>
          ) : rows.map((row,i) => (
            <tr key={i}
              style={{ borderBottom:`1px solid var(--border)`, transition:'background var(--t)' }}
              onMouseEnter={e => e.currentTarget.style.background='var(--bg-surface-2)'}
              onMouseLeave={e => e.currentTarget.style.background='transparent'}
            >
              {row.map((cell,j) => (
                <td key={j} style={{
                  padding:'11px 14px', fontSize:13,
                  color: j===0 ? 'var(--text-primary)' : 'var(--text-secondary)',
                  fontWeight: j===0 ? 600 : 400,
                }}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ── Skeleton ─────────────────────────────────────── */
export function Skeleton({ width='100%', height=14, radius=4, style={} }) {
  return (
    <div style={{
      width, height, borderRadius:radius,
      background:'var(--bg-surface-2)',
      animation:'skeleton 1.5s ease-in-out infinite',
      ...style,
    }}/>
  );
}

/* ── PageHeader ───────────────────────────────────── */
export function PageHeader({ title, subtitle, actions }) {
  return (
    <div style={{
      display:'flex', justifyContent:'space-between', alignItems:'flex-start',
      marginBottom:20, paddingBottom:16, borderBottom:`1px solid var(--border)`,
    }}>
      <div>
        <h1 style={{ fontSize:18, fontWeight:800, color:'var(--text-primary)', margin:0, letterSpacing:'-0.3px' }}>
          {title}
        </h1>
        {subtitle && (
          <p style={{ fontSize:12, color:'var(--text-muted)', margin:'3px 0 0' }}>{subtitle}</p>
        )}
      </div>
      {actions && <div style={{ display:'flex', gap:8 }}>{actions}</div>}
    </div>
  );
}
