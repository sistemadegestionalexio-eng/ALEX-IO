import React from 'react';
import { useNavigate } from 'react-router-dom';
import SeoHead from './SeoHead';
import verticalPagesContent from '../data/verticalPagesContent';

// 4 dic 2026: landings de adquisición por vertical/idioma (en/pt), parte
// del día 2 del plan de 8 días -- mismo patrón que ComparisonPage.jsx
// (página standalone, paleta crema/negro/naranja de la marca, sin
// reusar el JSX gigante de LandingPage.jsx) en vez de forzar estas 8
// variantes dentro del componente de la home.
//
// El CTA dice "on WhatsApp"/"no WhatsApp" -- para que sea verdad (y no
// abrir el widget de chat web, que hoy tiene el mensaje de bienvenida
// hardcodeado en español sin importar el idioma del visitante) linkea
// directo al mismo número real de WhatsApp que ya usa WhatsAppFloat.jsx
// en toda la web, con un mensaje pre-cargado en el idioma de la página.
const WHATSAPP_SALES_NUMBER = '541151043050';

// Cada vertical en/pt tiene su par real en el otro idioma (ver pairKey
// en verticalPagesContent.js) -- hreflang solo enlaza esos dos entre sí
// (más la propia página), nunca a una home genérica que no es la misma
// landing en otro idioma.
const PAIR_ROUTE = { en: 'en', pt: 'pt' };

const VerticalLandingPage = ({ pageKey }) => {
  const navigate = useNavigate();
  const page = verticalPagesContent[pageKey];
  if (!page) return null;

  const [, slug] = pageKey.split('/');
  const siblingLang = page.lang === 'en' ? 'pt' : 'en';
  const siblingEntry = Object.entries(verticalPagesContent).find(
    ([key, p]) => p.pairKey === page.pairKey && p.lang === siblingLang
  );
  const alternates = [
    { hreflang: page.lang, href: page.seo.canonical },
    ...(siblingEntry ? [{ hreflang: siblingLang, href: `https://alexio.online/${siblingEntry[0]}` }] : [])
  ];

  const waHref = `https://wa.me/${WHATSAPP_SALES_NUMBER}?text=${encodeURIComponent(page.waMessage)}`;

  return (
    <div style={{ background: '#F4EDE4', color: '#080808', minHeight: '100vh', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
      <SeoHead
        title={page.seo.title}
        description={page.seo.description}
        canonical={page.seo.canonical}
        locale={page.lang}
        alternates={alternates}
        jsonLd={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: page.faq.map(item => ({
            '@type': 'Question',
            name: item.q,
            acceptedAnswer: { '@type': 'Answer', text: item.a }
          }))
        }}
      />

      <style>{`
        .vlp-wrap{max-width:900px;margin:0 auto;padding:80px 5vw 100px;}
        .vlp-back{background:none;border:none;color:#6F6A65;font-size:13px;font-weight:700;cursor:pointer;margin-bottom:32px;padding:0;}
        .vlp-back:hover{color:#FF6A00;}
        .vlp-h1{font-family:'Outfit',sans-serif;font-weight:900;font-size:clamp(28px,4.4vw,46px);line-height:1.1;letter-spacing:-0.02em;margin-bottom:20px;color:#080808;}
        .vlp-sub{font-size:17px;line-height:1.65;color:#4A4540;margin-bottom:32px;max-width:640px;}
        .vlp-cta-btn{display:inline-flex;align-items:center;gap:10px;padding:16px 34px;background:#25D366;color:#fff;border:none;border-radius:100px;font-size:14px;font-weight:800;letter-spacing:.02em;cursor:pointer;text-decoration:none;}
        .vlp-cta-btn:hover{filter:brightness(0.95);}
        .vlp-benefits{margin:48px 0;display:grid;gap:18px;}
        .vlp-benefit{display:flex;gap:16px;align-items:flex-start;background:#fff;border:1px solid #E2DACF;border-radius:14px;padding:18px 22px;}
        .vlp-benefit-icon{font-size:22px;line-height:1;flex-shrink:0;}
        .vlp-benefit-text{font-size:14.5px;line-height:1.6;color:#2A2622;}
        .vlp-section-title{font-size:22px;font-weight:900;margin:52px 0 16px;color:#080808;}
        .vlp-meta-intro{font-size:14.5px;line-height:1.7;color:#4A4540;margin-bottom:24px;}
        .vlp-meta-row{display:grid;grid-template-columns:140px 1fr 1fr;gap:16px;background:#fff;border:1px solid #E2DACF;border-radius:14px;padding:18px 20px;margin-bottom:12px;}
        .vlp-meta-tema{font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;color:#6F6A65;align-self:center;}
        .vlp-meta-col-label{font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;}
        .vlp-meta-col-meta .vlp-meta-col-label{color:#9b958d;}
        .vlp-meta-col-alexio .vlp-meta-col-label{color:#FF6A00;}
        .vlp-meta-col p{font-size:13px;line-height:1.6;color:#4A4540;margin:0;}
        .vlp-meta-col-alexio p{color:#080808;font-weight:600;}
        .vlp-meta-nota{font-size:11.5px;color:#9b958d;margin-top:8px;font-style:italic;}
        @media (max-width: 720px){ .vlp-meta-row{grid-template-columns:1fr;} .vlp-meta-tema{margin-bottom:4px;} }
        .vlp-pricing-intro{font-size:14.5px;color:#4A4540;margin-bottom:24px;}
        .vlp-plans{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;}
        .vlp-plan{background:#fff;border:1px solid #E2DACF;border-radius:16px;padding:24px 20px;}
        .vlp-plan h3{font-size:16px;font-weight:900;margin-bottom:4px;color:#080808;}
        .vlp-plan .vlp-price{font-size:20px;font-weight:900;color:#FF6A00;margin-bottom:14px;}
        .vlp-plan ul{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:8px;}
        .vlp-plan li{font-size:12.5px;line-height:1.5;color:#2A2622;padding-left:18px;position:relative;}
        .vlp-plan li::before{content:'✓';position:absolute;left:0;color:#FF6A00;font-weight:800;}
        .vlp-pricing-nota{font-size:11.5px;color:#9b958d;margin-top:16px;font-style:italic;}
        @media (max-width: 720px){ .vlp-plans{grid-template-columns:1fr;} }
        .vlp-faq-item{margin-bottom:20px;}
        .vlp-faq-item h3{font-size:15px;font-weight:800;margin-bottom:6px;color:#080808;}
        .vlp-faq-item p{font-size:13.5px;line-height:1.7;color:#4A4540;margin:0;}
        .vlp-cta-bottom{text-align:center;margin-top:56px;padding-top:40px;border-top:1px solid #E2DACF;}
      `}</style>

      <div className="vlp-wrap">
        <button className="vlp-back" onClick={() => navigate('/')}>{page.backLabel}</button>

        <h1 className="vlp-h1">{page.hero.headline}</h1>
        <p className="vlp-sub">{page.hero.sub}</p>
        <a className="vlp-cta-btn" href={waHref} target="_blank" rel="noopener noreferrer">{page.ctaText}</a>

        <div className="vlp-benefits">
          {page.benefits.map((b, i) => (
            <div className="vlp-benefit" key={i}>
              <span className="vlp-benefit-icon">{b.icon}</span>
              <span className="vlp-benefit-text">{b.text}</span>
            </div>
          ))}
        </div>

        <h2 className="vlp-section-title">{page.comparisonMeta.titulo}</h2>
        <p className="vlp-meta-intro">{page.comparisonMeta.intro}</p>
        {page.comparisonMeta.filas.map((row, i) => (
          <div className="vlp-meta-row" key={i}>
            <div className="vlp-meta-tema">{row.tema}</div>
            <div className="vlp-meta-col vlp-meta-col-meta">
              <div className="vlp-meta-col-label">Meta</div>
              <p>{row.meta}</p>
            </div>
            <div className="vlp-meta-col vlp-meta-col-alexio">
              <div className="vlp-meta-col-label">ALEX IO</div>
              <p>{row.alexio}</p>
            </div>
          </div>
        ))}
        <p className="vlp-meta-nota">{page.comparisonMeta.nota}</p>

        <h2 className="vlp-section-title">{page.pricing.titulo}</h2>
        <p className="vlp-pricing-intro">{page.pricing.intro}</p>
        <div className="vlp-plans">
          {page.pricing.planes.map((plan, i) => (
            <div className="vlp-plan" key={i}>
              <h3>{plan.nombre}</h3>
              <div className="vlp-price">{plan.precio}</div>
              <ul>
                {plan.incluye.map((f, j) => <li key={j}>{f}</li>)}
              </ul>
            </div>
          ))}
        </div>
        <p className="vlp-pricing-nota">{page.pricing.nota}</p>

        <h2 className="vlp-section-title">FAQ</h2>
        {page.faq.map((item, i) => (
          <div className="vlp-faq-item" key={i}>
            <h3>{item.q}</h3>
            <p>{item.a}</p>
          </div>
        ))}

        <div className="vlp-cta-bottom">
          <a className="vlp-cta-btn" href={waHref} target="_blank" rel="noopener noreferrer">{page.ctaText}</a>
        </div>
      </div>
    </div>
  );
};

export default VerticalLandingPage;
