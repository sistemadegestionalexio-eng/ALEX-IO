import React from 'react';
import { useNavigate } from 'react-router-dom';
import SeoHead from './SeoHead';
import { blogPostsList } from '../data/blogPostsContent';

const SITE = 'https://alexio.online';

// new Date('YYYY-MM-DD') parsea como UTC medianoche -- en una zona horaria
// detrás de UTC (ej. Argentina) toLocaleDateString muestra el día anterior.
// Se arma la fecha en horario local en vez de dejar que el string se
// interprete como UTC.
function formatLocalDate(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('es-AR', { year: 'numeric', month: 'long', day: 'numeric' });
}

// Índice del blog -- mismo patrón visual que ComparisonPage.jsx.
const BlogPage = () => {
  const navigate = useNavigate();

  return (
    <div style={{ background: '#F4EDE4', color: '#080808', minHeight: '100vh', fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
      <SeoHead
        title="Blog | ALEX IO"
        description="Notas sobre IA conversacional, WhatsApp Business y lo que aprendimos construyendo ALEX IO."
        canonical={`${SITE}/blog`}
      />

      <style>{`
        .bloglist-wrap{max-width:720px;margin:0 auto;padding:80px 5vw 100px;}
        .bloglist-back{background:none;border:none;color:#6F6A65;font-size:13px;font-weight:700;cursor:pointer;margin-bottom:32px;padding:0;}
        .bloglist-back:hover{color:#FF6A00;}
        .bloglist-h1{font-family:'Outfit',sans-serif;font-weight:900;font-size:clamp(28px,4.2vw,44px);line-height:1.1;letter-spacing:-0.02em;margin-bottom:40px;color:#080808;}
        .bloglist-item{display:block;border-top:1px solid #E2DACF;padding:28px 0;cursor:pointer;text-decoration:none;color:inherit;}
        .bloglist-item:first-of-type{border-top:none;}
        .bloglist-date{font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#6F6A65;margin-bottom:10px;}
        .bloglist-title{font-family:'Outfit',sans-serif;font-weight:800;font-size:22px;margin-bottom:10px;color:#080808;}
        .bloglist-item:hover .bloglist-title{color:#FF6A00;}
        .bloglist-excerpt{font-size:14.5px;line-height:1.7;color:#4A4540;}
      `}</style>

      <div className="bloglist-wrap">
        <button className="bloglist-back" onClick={() => navigate('/')}>← Volver a ALEX IO</button>
        <h1 className="bloglist-h1">Blog</h1>

        {blogPostsList.map((post) => (
          <a className="bloglist-item" key={post.slug} href={`/blog/${post.slug}`} onClick={(e) => { e.preventDefault(); navigate(`/blog/${post.slug}`); }}>
            <div className="bloglist-date">{formatLocalDate(post.publishedDate)}</div>
            <div className="bloglist-title">{post.title}</div>
            <p className="bloglist-excerpt">{post.excerpt}</p>
          </a>
        ))}
      </div>
    </div>
  );
};

export default BlogPage;
