import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useMutation } from 'convex/react';
import { Code, Eye, ListChecks, LoaderCircle, PanelTop, PenLine, Rocket, X } from 'lucide-react';
import { api } from '@/lib/api.js';
import { landingUrls } from '@/lib/site.js';
import { errorText, formatDate } from '@/lib/format.js';
import { Button } from '@/components/ui/button';
import { ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { ShareLink } from './StoreDashboardPage.jsx';
import { QuizPreview } from '@/storefront/Quiz.jsx';
import { CLASSIC_LANDING_ENABLED } from './features.js';
import { hiddenBy, replacedBy, replaceLabel } from './landing-replace.js';
import { customPending } from '../../shared/custom-landing.js';
import { useStoreWorkspace, useTranslatePending } from './StoreWorkspace.jsx';

const TYPES = {
  classic: { title: 'Landing clásica', icon: PanelTop, description: 'Tu página de venta completa, con secciones, testimonios y oferta.', edit: 'landing' },
  custom: { title: 'Landing custom', icon: Code, description: 'Una página de venta en HTML propio, pegada tal cual, con los precios de la tienda.', edit: 'custom' },
  quiz: { title: 'Quiz', icon: ListChecks, description: 'Preguntas y resultados personalizados antes de la compra.', edit: 'quiz' },
};
const typeOf = row => row.template === 'quiz' || row.template === 'custom' ? row.template : 'classic';
// A type the seller cannot set up for now (features.js).
const isOff = type => type === 'classic' && !CLASSIC_LANDING_ENABLED;

export default function LandingsPage() {
  const { storeId } = useParams();
  const rows = useQuery(api.landings.list, { storeId });
  const quiz = useQuery(api.quizzes.get, { storeId });
  const publishClassic = useMutation(api.landings.publish);
  const publishQuiz = useMutation(api.quizzes.publish);
  const publishCustom = useMutation(api.customLandings.publish);
  const unpublish = useMutation(api.landings.unpublish);
  const translatePending = useTranslatePending(useStoreWorkspace().store?.offerId);
  if (rows === undefined || quiz === undefined) return <PageSkeleton label="Cargando landings" />;
  return <LandingsView storeId={storeId} rows={rows} quiz={quiz} address={quiz?.subdomain ?? ''}
    onPublish={async type => {
      // The classic landing and the quiz go live in every language: what is new in them gets
      // translated first. The custom landing is its own HTML per language.
      const note = type === 'custom' ? '' : await translatePending();
      await ({ classic: publishClassic, custom: publishCustom, quiz: publishQuiz })[type]({ storeId });
      return note;
    }}
    onUnpublish={type => unpublish({ storeId, type })} />;
}

// Presentational: receives the landings and the publish actions, so it can be rendered without a backend.
// `address`: the store's subdomain. The landings belong to the offer; the link is the store's.
export function LandingsView({ storeId, rows, quiz, address = '', onPublish, onUnpublish }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState(false);
  const base = `/panel/tiendas/${storeId}`;
  // `action` may return a note for the seller (a language that could not be translated).
  const run = async (key, action) => {
    setBusy(key); setError(''); setNotice('');
    try { setNotice((await action()) || ''); } catch (failure) { setError(errorText(failure, 'No se pudo cambiar la publicación.')); } finally { setBusy(''); }
  };
  const liveCount = rows.filter(row => row.published || row.publicationId || row.customPublicationId).length;
  const total = Object.keys(TYPES).filter(type => !isOff(type)).length;

  return <div className="landings-page">
    <header className="landings-heading">
      <p className="text-xs font-semibold tracking-widest text-primary uppercase">Una oferta · {total === 3 ? 'tres' : 'dos'} recorridos</p>
      <h1 className="text-3xl font-semibold tracking-tight">Landings</h1>
      <p className="max-w-2xl text-sm leading-6 text-muted-foreground">Todas comparten checkout, precios, bonos y entrega. La landing clásica y el quiz son de toda la oferta: se publican una vez y cada tienda los muestra en su idioma. La landing custom es HTML propio de este idioma: mientras está publicada, la dirección de las tiendas en este idioma la muestra en lugar de la clásica, con lo que tus anuncios no cambian de link. Sin landing publicada, la dirección de la tienda abre el quiz.</p>
      <p className="text-sm font-medium">{liveCount === 0 ? 'Ninguna publicada todavía' : liveCount === total ? `Las ${total} están publicadas` : `${liveCount} de ${total} ${liveCount === 1 ? 'publicada' : 'publicadas'}`}</p>
    </header>
    <ErrorAlert>{error}</ErrorAlert>
    {notice && <p className="text-sm leading-6 text-muted-foreground" role="status">{notice}</p>}
    <div className="landings-grid">
      {Object.keys(TYPES).map(type => <LandingCard key={type} type={type} row={rows.find(item => typeOf(item) === type)} replaces={replacedBy(rows, type)} behind={hiddenBy(rows, type)} base={base} address={address} busy={busy}
        previewOpen={type === 'quiz' && preview} canPreviewQuiz={Boolean(quiz?.view)} onTogglePreview={() => setPreview(value => !value)}
        onPublish={() => run(`publish:${type}`, () => onPublish(type))} onUnpublish={() => run(`unpublish:${type}`, async () => { await onUnpublish(type); })} />)}
    </div>
    {preview && quiz?.view && <section className="dashboard-card landings-quiz-preview" aria-labelledby="quiz-preview-title">
      <div className="flex items-center justify-between gap-3 border-b p-4"><h2 id="quiz-preview-title" className="font-semibold">Vista previa del quiz</h2>
        <Button type="button" variant="ghost" size="icon" aria-label="Cerrar vista previa" onClick={() => setPreview(false)}><X aria-hidden="true" /></Button></div>
      <QuizPreview quiz={quiz.preview} view={quiz.view} />
    </section>}
  </div>;
}

function LandingCard({ type, row, replaces, behind, base, address, busy, previewOpen, canPreviewQuiz, onTogglePreview, onPublish, onUnpublish }) {
  const [confirming, setConfirming] = useState(false);
  const config = TYPES[type];
  const Icon = config.icon;
  const live = Boolean(type === 'custom' ? row?.customPublicationId : row?.published || row?.publicationId);
  // The classic and custom landings keep a published copy to compare with their draft.
  const pending = live && (type === 'classic' ? row.draft && JSON.stringify(row.published) !== JSON.stringify(row.draft) : type === 'custom' && customPending(row));
  const off = isOff(type);
  const status = live ? (pending && !off ? 'Publicada · con cambios' : 'Publicada') : off ? 'No disponible' : row ? 'Borrador' : 'Sin configurar';
  // The classic and the custom landing answer at the store's address; the quiz at /quiz.
  const url = row && address ? `${landingUrls(address).path}${type === 'quiz' ? '/quiz' : ''}` : '';
  // The quiz keeps no published copy to compare, so a live quiz never asks to publish.
  const needsPublish = !off && Boolean(row) && (!live || pending);
  const publishing = busy === `publish:${type}`;
  const unpublishing = busy === `unpublish:${type}`;

  return <section className="dashboard-card landing-card" aria-labelledby={`landing-${type}`}>
    <div className="landing-card-head">
      <span className="dashboard-icon"><Icon aria-hidden="true" /></span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5"><h2 id={`landing-${type}`} className="text-lg font-semibold">{config.title}</h2><span className={`landing-status ${live ? 'is-live' : row ? 'is-draft' : ''}`}>{status}</span></div>
        <p className="text-sm leading-6 text-muted-foreground">{config.description}</p>
      </div>
    </div>

    {off && <p className="text-sm leading-6 text-muted-foreground" role="note">No disponible por ahora: todavía no muestra los precios en la moneda de quien visita. Usá el quiz o la landing custom.{live ? ' La que ya publicaste sigue en línea hasta que la despubliques.' : ''}</p>}
    {off && !live ? null : row ? <>
      <ShareLink key={url} label="Link público" url={url} icon={Eye} enabled={live} />
      <div className="landing-card-meta">
        <p>{live
          ? `${row.publishedAt ? `Publicada el ${formatDate(row.publishedAt)}.` : 'Publicada.'}${pending ? ' Hay cambios en el borrador que todavía no se ven en el link.' : ''}`
          : replaces ? 'El link de la tienda muestra ahora la landing clásica. Al publicar esta, pasa a mostrarse en su lugar en las tiendas de este idioma; la clásica sigue publicada para los demás.'
            : behind ? 'En este idioma el link de la tienda muestra la landing custom. Esta se ve en los demás idiomas, y en este cuando despubliques la custom.' : address ? 'El link se activa cuando publicás el borrador.' : 'Esta tienda todavía no tiene dirección pública: definí su subdominio en Configuración.'}</p>
        {live && !confirming && <button type="button" className="landing-card-unpublish" disabled={Boolean(busy)} onClick={() => setConfirming(true)}>Despublicar</button>}
      </div>
    </> : <div className="landing-card-empty">
      <p className="text-sm leading-6">Todavía no configuraste esta experiencia. Empezá a editarla para generar su borrador y su link.</p>
    </div>}

    {!off && <div className="landing-card-actions">
      <div className="flex flex-wrap gap-2">
        <Button asChild variant={needsPublish ? 'outline' : 'default'}><Link to={`${base}/${config.edit}`}><PenLine aria-hidden="true" />{row ? 'Editar' : 'Empezar a configurar'}</Link></Button>
        {row && type !== 'custom' && (type === 'classic'
          ? <Button asChild variant="outline"><Link to={`${base}/vista-previa`}><Eye aria-hidden="true" />Vista previa</Link></Button>
          : <Button type="button" variant="outline" aria-expanded={previewOpen} disabled={!canPreviewQuiz} onClick={onTogglePreview}><Eye aria-hidden="true" />{previewOpen ? 'Ocultar vista previa' : 'Vista previa'}</Button>)}
      </div>
      {row && <Button type="button" variant={needsPublish ? 'default' : 'outline'} disabled={Boolean(busy)} onClick={onPublish}>
        {publishing ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Rocket aria-hidden="true" />}{publishing ? (type === 'custom' ? 'Publicando…' : 'Traduciendo y publicando…') : live ? 'Publicar cambios' : replaces ? replaceLabel(replaces) : 'Publicar'}
      </Button>}
    </div>}

    {live && confirming && <div className="landing-card-confirm" role="alertdialog" aria-labelledby={`unpublish-${type}`}>
      <p id={`unpublish-${type}`} className="text-sm leading-6">¿Despublicar {config.title.toLowerCase()}? {type === 'custom' ? 'Deja de verse en las tiendas de este idioma' : 'Deja de verse en todas las tiendas de la oferta, en cada idioma'}: su link deja de funcionar para tus visitantes. El borrador se conserva y podés volver a publicarlo.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="destructive" disabled={Boolean(busy)} onClick={async () => { await onUnpublish(); setConfirming(false); }}>{unpublishing && <LoaderCircle className="animate-spin" aria-hidden="true" />}{unpublishing ? 'Despublicando…' : 'Sí, despublicar'}</Button>
        <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => setConfirming(false)}>Cancelar</Button>
      </div>
    </div>}
  </section>;
}
