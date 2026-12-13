import { ArrowUpRight, Layers3, Orbit, Sparkles } from 'lucide-react';
import { Navigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useAction, useConvexAuth, useQuery } from 'convex/react';
import AuthPanel from '../components/AuthPanel.jsx';
import brand from '../config/brandData.json';
import { api } from '../lib/api.js';
import { panelPath } from '../lib/panel-routes.js';
import { InternalTheme, ThemeToggle } from '../components/InternalTheme.jsx';

export default function AccessPage() {
  const { isAuthenticated } = useConvexAuth();
  const user = useQuery(api.auth.getCurrentUser, isAuthenticated ? {} : 'skip');
  const checkAccess = useAction(api.access.check);
  const [allowed, setAllowed] = useState(null);
  useEffect(() => {
    let live = true;
    checkAccess({}).then(result => live && setAllowed(result === true), () => live && setAllowed(false));
    return () => { live = false; };
  }, [checkAccess]);
  if (user?.isAdmin) return <Navigate to={panelPath} replace />;
  // Outside ADMIN_ALLOWED_IPS the root stays empty. The server also refuses sign-in there.
  if (!allowed) return null;

  return <InternalTheme><main className="auth-layout">
    <aside className="auth-story" aria-label="Bienvenida">
      <div className="auth-brand">
        {brand.logoUrl ? <img src={brand.logoUrl} alt={brand.name} style={{ width: 64, height: 48, objectFit: 'contain' }} /> : <span className="auth-brand-mark" aria-hidden="true"><Layers3 size={22} strokeWidth={1.7} /></span>}
        <span>{brand.shortName}<span className="auth-brand-dot">.</span></span>
      </div>

      <div className="auth-story-content">
        <p className="auth-eyebrow"><span /> UN NUEVO PUNTO DE PARTIDA</p>
        <h2>Grandes ideas.<br />Un espacio para<br /><span>hacerlas realidad.</span></h2>
        <p className="auth-story-description">Tu próximo capítulo empieza acá.<br />Entrá y seguí construyendo lo que viene.</p>

        <div className="auth-illustration" aria-hidden="true">
          <div className="auth-orbit auth-orbit-outer" />
          <div className="auth-orbit auth-orbit-inner" />
          <div className="auth-orbit-axis" />
          <div className="auth-orbit-center"><Layers3 size={42} strokeWidth={1.25} /></div>
          <span className="auth-orbit-node auth-orbit-node-one"><Sparkles size={21} strokeWidth={1.5} /></span>
          <span className="auth-orbit-node auth-orbit-node-two"><Orbit size={23} strokeWidth={1.5} /></span>
          <span className="auth-orbit-point" />
          <span className="auth-illustration-caption">DE LA IDEA A LA ACCIÓN <ArrowUpRight size={13} /></span>
        </div>
      </div>

      <div className="auth-story-footer"><span>Hecho para lo que viene.</span><span>Una idea a la vez.</span></div>
    </aside>

    <section className="auth-content" aria-label="Acceso a tu cuenta">
      <div className="flex items-center justify-end gap-4">
        <div className="auth-content-top flex-1"><span>TU ESPACIO DE TRABAJO</span><span className="auth-content-rule" /></div>
        <ThemeToggle />
      </div>
      <div className="auth-form-container"><AuthPanel headingAs="h1" /></div>
      <p className="auth-content-footer">El siguiente paso empieza con vos.</p>
    </section>
  </main></InternalTheme>;
}
