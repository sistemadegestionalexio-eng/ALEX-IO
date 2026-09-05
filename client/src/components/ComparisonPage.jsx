import React from 'react';
import { useNavigate } from 'react-router-dom';
import SeoHead from './SeoHead';
import comparisonPagesContent, { masterFaq } from '../data/comparisonPagesContent';

// Reusa el mismo naming/paleta que LandingPage.jsx (naranja ALEX IO
// #FF6A00, crema/negro), sin duplicar todo el CSS de la home -- estilos
// mínimos, propios de esta página.
const ComparisonPage = ({ pageKey }) => {
  const navigate = useNavigate();
  const page = comparisonPagesContent[pageKey];

  if (!page) return null;

  const faqItems = page.faqIndexes.map(i => masterFaq[i]);

  return (
    <div style={{ background: '#F4EDE4', color: '#080808', minHeight: '100vh', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
      <SeoHead
        title={page.seo.title}
        description={page.seo.description}
        canonical={page.seo.canonical}
        jsonLd={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: faqItems.map(item => ({
            '@type': 'Question',
            name: item.q,
            acceptedAnswer: { '@type': 'Answer', text: item.a }
          }))
        }}
      />

      <style>{`
        .cmp-wrap{max-width:820px;margin:0 auto;padding:80px 5vw 100px;}
        .cmp-back{background:none;border:none;color:#6F6A65;font-size:13px;font-weight:700;cursor:pointer;margin-bottom:32px;padding:0;}
        .cmp-back:hover{color:#FF6A00;}
        .cmp-h1{font-family:'Outfit',sans-serif;font-weight:900;font-size:clamp(28px,4.2vw,44px);line-height:1.1;letter-spacing:-0.02em;margin-bottom:24px;color:#080808;}
        .cmp-intro{font-size:16px;line-height:1.75;color:#4A4540;margin-bottom:40px;}
        .cmp-point{margin-bottom:28px;}
        .cmp-feature{border-left:3px solid #FF6A00;padding:4px 0 4px 20px;}
        .cmp-feature h3{font-size:17px;font-weight:800;margin-bottom:8px;color:#080808;}
        .cmp-feature p{font-size:14px;line-height:1.7;color:#4A4540;}
        .cmp-tie{background:#EDE4D6;border-radius:14px;padding:20px 24px;}
        .cmp-tie h3{font-size:14px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;margin-bottom:8px;color:#6F6A65;}
        .cmp-tie p{font-size:14px;line-height:1.7;color:#4A4540;}
        .cmp-pair{display:grid;grid-template-columns:1fr 1fr;gap:14px;background:#fff;border:1px solid #E2DACF;border-radius:14px;padding:16px 20px;}
        .cmp-pair-no{font-size:13px;color:#6F6A65;line-height:1.55;}
        .cmp-pair-si{font-size:13px;color:#080808;font-weight:600;line-height:1.55;}
        @media (max-width: 640px){ .cmp-pair{grid-template-columns:1fr;} }
        .cmp-closing{font-size:19px;font-weight:800;color:#080808;margin:36px 0;}
        .cmp-price{font-size:15px;font-weight:700;color:#080808;background:#EDE4D6;border-radius:14px;padding:18px 22px;margin:36px 0;}
        .cmp-cta-btn{display:inline-block;margin-top:16px;padding:16px 34px;background:#FF6A00;color:#F4EDE4;border:none;border-radius:100px;font-size:13px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;cursor:pointer;}
        .cmp-cta-btn:hover{background:#e05f00;}
        .cmp-faq{margin-top:56px;border-top:1px solid #E2DACF;padding-top:32px;}
        .cmp-faq h2{font-size:22px;font-weight:900;margin-bottom:20px;color:#080808;}
        .cmp-faq-item{margin-bottom:20px;}
        .cmp-faq-item h3{font-size:15px;font-weight:800;margin-bottom:6px;color:#080808;}
        .cmp-faq-item p{font-size:13.5px;line-height:1.7;color:#4A4540;}
      `}</style>

      <div className="cmp-wrap">
        <button className="cmp-back" onClick={() => navigate('/')}>← Volver a ALEX IO</button>

        <h1 className="cmp-h1">{page.h1}</h1>
        <p className="cmp-intro">{page.intro}</p>

        {page.points.map((point, i) => (
          <div className="cmp-point" key={i}>
            {point.type === 'pair' && (
              <div className="cmp-pair">
                <div className="cmp-pair-no">❌ {point.no}</div>
                <div className="cmp-pair-si">✅ {point.si}</div>
              </div>
            )}
            {point.type === 'feature' && (
              <div className="cmp-feature">
                <h3>{point.title}</h3>
                <p>{point.body}</p>
              </div>
            )}
            {point.type === 'tie' && (
              <div className="cmp-tie">
                <h3>{point.title}</h3>
                <p>{point.body}</p>
              </div>
            )}
          </div>
        ))}

        {page.closing && <p className="cmp-closing">{page.closing}</p>}
        {page.finalParagraph && <p className="cmp-intro">{page.finalParagraph}</p>}
        {page.priceLine && <p className="cmp-price">{page.priceLine}</p>}

        <button className="cmp-cta-btn" onClick={() => window.dispatchEvent(new CustomEvent('open-alex-chat'))}>
          Empezar ahora
        </button>

        <div className="cmp-faq" id="preguntas-frecuentes">
          <h2>Preguntas frecuentes</h2>
          {faqItems.map((item, i) => (
            <div className="cmp-faq-item" key={i}>
              <h3>{item.q}</h3>
              <p>{item.a}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export default ComparisonPage;
