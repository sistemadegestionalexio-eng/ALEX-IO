import React from 'react';
import { useNavigate } from 'react-router-dom';
import SeoHead from './SeoHead';
import blogPostsContent from '../data/blogPostsContent';

// Ver mismo fix en BlogPage.jsx -- evita que la fecha se muestre un día
// antes por la interpretación UTC de 'YYYY-MM-DD'.
function formatLocalDate(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('es-AR', { year: 'numeric', month: 'long', day: 'numeric' });
}

// Mismo patrón visual que ComparisonPage.jsx (paleta/fuentes de
// LandingPage.jsx) -- estilos propios, sin duplicar el CSS de la home.
const BlogPostPage = ({ slug }) => {
  const navigate = useNavigate();
  const post = blogPostsContent[slug];

  if (!post) return null;

  return (
    <div style={{ background: '#F4EDE4', color: '#080808', minHeight: '100vh', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
      <SeoHead
        title={post.seo.title}
        description={post.seo.description}
        canonical={post.seo.canonical}
        locale={post.lang}
        jsonLd={{
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: post.title,
          datePublished: post.publishedDate,
          description: post.excerpt,
          author: { '@type': 'Organization', name: 'ALEX IO' },
          publisher: { '@type': 'Organization', name: 'ALEX IO' },
          mainEntityOfPage: post.seo.canonical
        }}
      />

      <style>{`
        .blog-wrap{max-width:720px;margin:0 auto;padding:80px 5vw 100px;}
        .blog-back{background:none;border:none;color:#6F6A65;font-size:13px;font-weight:700;cursor:pointer;margin-bottom:32px;padding:0;}
        .blog-back:hover{color:#FF6A00;}
        .blog-date{font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#6F6A65;margin-bottom:16px;}
        .blog-h1{font-family:'Outfit',sans-serif;font-weight:900;font-size:clamp(26px,3.8vw,40px);line-height:1.15;letter-spacing:-0.02em;margin-bottom:28px;color:#080808;}
        .blog-p{font-size:16px;line-height:1.8;color:#4A4540;margin-bottom:20px;}
        .blog-cta-btn{display:inline-block;margin-top:24px;padding:16px 34px;background:#FF6A00;color:#F4EDE4;border:none;border-radius:100px;font-size:13px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;cursor:pointer;}
        .blog-cta-btn:hover{background:#e05f00;}
      `}</style>

      <div className="blog-wrap">
        <button className="blog-back" onClick={() => navigate('/blog')}>← Volver al blog</button>

        <div className="blog-date">{formatLocalDate(post.publishedDate)}</div>
        <h1 className="blog-h1">{post.title}</h1>

        {post.body.map((paragraph, i) => (
          <p className="blog-p" key={i}>{paragraph}</p>
        ))}

        <button className="blog-cta-btn" onClick={() => window.dispatchEvent(new CustomEvent('open-alex-chat'))}>
          Probar ALEX IO
        </button>
      </div>
    </div>
  );
};

export default BlogPostPage;
