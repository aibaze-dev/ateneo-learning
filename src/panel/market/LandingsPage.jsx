import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useMutation } from 'convex/react';
import { Code, Eye, ListChecks, LoaderCircle, PenLine, Rocket, X } from 'lucide-react';
import { api } from '@/lib/api.js';
import { landingUrls } from '@/lib/site.js';
import { STORE_SECTIONS, storeSectionPath } from '@/lib/panel-routes.js';
import { errorText, formatDate } from '@/lib/format.js';
import { Button } from '@/components/ui/button';
import { ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { ShareLink } from './StoreDashboardPage.jsx';
import { LandingBriefStatus } from './LandingBriefStatus.jsx';
import { QuizPreview } from '@/storefront/Quiz.jsx';
import { customPending } from '../../../shared/custom-landing.js';
import { languageLabel } from '../../../shared/languages.js';
import { isLive } from '../../../shared/landing-rows.js';

// What leads a visitor to the checkout, by the `kind` of its row. `edit` is its editor's section.
const KINDS = {
  custom: { title: 'Landing custom', icon: Code, description: 'Una página de venta en HTML propio, pegada tal cual, con los precios del mercado.', edit: STORE_SECTIONS.custom },
  quiz: { title: 'Quiz', icon: ListChecks, description: 'Preguntas y resultados personalizados antes de la compra.', edit: STORE_SECTIONS.quiz },
};

export default function LandingsPage() {
  const { storeId } = useParams();
  const rows = useQuery(api.landings.list, { storeId });
  const quiz = useQuery(api.quizzes.get, { storeId });
  const publishQuiz = useMutation(api.quizzes.publish);
  const publishCustom = useMutation(api.customLandings.publish);
  const retryBrief = useMutation(api.customLandings.retryBrief);
  const unpublish = useMutation(api.landings.unpublish);
  if (rows === undefined || quiz === undefined) return <PageSkeleton label="Cargando landings" />;
  return <LandingsView storeId={storeId} rows={rows} quiz={quiz} address={quiz?.subdomain ?? ''}
    onRetry={briefId => retryBrief({ storeId, briefId })}
    onPublish={async kind => { await ({ custom: publishCustom, quiz: publishQuiz })[kind]({ storeId }); }}
    onUnpublish={kind => unpublish({ storeId, kind })} />;
}

// Presentational: receives the rows and the publish actions, so it can be rendered without a backend.
// `address`: the store's subdomain. Both rows are this market's own.
export function LandingsView({ storeId, rows, quiz, address = '', onPublish, onUnpublish, onRetry }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [preview, setPreview] = useState(false);
  const run = async (key, action) => {
    setBusy(key); setError('');
    try { await action(); } catch (failure) { setError(errorText(failure, 'No se pudo cambiar la publicación.')); } finally { setBusy(''); }
  };
  const liveCount = rows.filter(isLive).length;
  const total = Object.keys(KINDS).length;

  return <div className="landings-page">
    <header className="landings-heading">
      <p className="text-xs font-semibold tracking-widest text-primary uppercase">Una oferta · dos recorridos</p>
      <h1 className="text-3xl font-semibold tracking-tight">Landings</h1>
      <p className="max-w-2xl text-sm leading-6 text-muted-foreground">Las dos son de este mercado y comparten el checkout de la oferta, los precios, los bonos y la entrega. La landing custom es HTML propio y se muestra en la dirección del mercado. El quiz se abre en /quiz; sin landing custom publicada, la dirección del mercado lleva al quiz.</p>
      <p className="text-sm font-medium">{liveCount === 0 ? 'Ninguna publicada todavía' : liveCount === total ? 'Las dos están publicadas' : '1 de 2 publicada'}</p>
    </header>
    <ErrorAlert>{error}</ErrorAlert>
    <div className="landings-grid">
      {Object.keys(KINDS).map(kind => <LandingCard key={kind} kind={kind} row={rows.find(item => item.kind === kind)} storeId={storeId} address={address} busy={busy} originalName={quiz?.original ? languageLabel(quiz.original) : ''}
        previewOpen={kind === 'quiz' && preview} canPreviewQuiz={Boolean(quiz?.view)} onTogglePreview={() => setPreview(value => !value)}
        onRetry={onRetry} onPublish={() => run(`publish:${kind}`, () => onPublish(kind))} onUnpublish={() => run(`unpublish:${kind}`, async () => { await onUnpublish(kind); })} />)}
    </div>
    {preview && quiz?.view && <section className="dashboard-card landings-quiz-preview" aria-labelledby="quiz-preview-title">
      <div className="flex items-center justify-between gap-3 border-b p-4"><h2 id="quiz-preview-title" className="font-semibold">Vista previa del quiz</h2>
        <Button type="button" variant="ghost" size="icon" aria-label="Cerrar vista previa" onClick={() => setPreview(false)}><X aria-hidden="true" /></Button></div>
      <QuizPreview quiz={quiz.quiz} view={quiz.view} />
    </section>}
  </div>;
}

// `originalName`: the language of the offer's original market, when its quiz can be copied here.
function LandingCard({ kind, row, storeId, address, busy, originalName = '', previewOpen, canPreviewQuiz, onTogglePreview, onPublish, onUnpublish, onRetry }) {
  const [confirming, setConfirming] = useState(false);
  const config = KINDS[kind];
  const Icon = config.icon;
  const live = isLive(row);
  // The custom landing keeps a published copy to compare with its draft; the quiz keeps none,
  // so a live quiz never asks to publish.
  const pending = live && kind === 'custom' && customPending(row);
  const status = live ? (pending ? 'Publicada · con cambios' : 'Publicada') : row ? 'Borrador' : 'Sin configurar';
  // The custom landing answers at the store's address; the quiz at /quiz.
  const url = row && address ? `${landingUrls(address).path}${kind === 'quiz' ? '/quiz' : ''}` : '';
  const needsPublish = Boolean(row) && (!live || pending);
  const publishing = busy === `publish:${kind}`;
  const unpublishing = busy === `unpublish:${kind}`;

  return <section className="dashboard-card landing-card" aria-labelledby={`landing-${kind}`}>
    <div className="landing-card-head">
      <span className="dashboard-icon"><Icon aria-hidden="true" /></span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5"><h2 id={`landing-${kind}`} className="text-lg font-semibold">{config.title}</h2><span className={`landing-status ${live ? 'is-live' : row ? 'is-draft' : ''}`}>{status}</span></div>
        <p className="text-sm leading-6 text-muted-foreground">{config.description}</p>
      </div>
    </div>

    {row ? <>
      <ShareLink key={url} label="Link público" url={url} icon={Eye} enabled={live} />
      <div className="landing-card-meta">
        <p>{live
          ? `${row.publishedAt ? `Publicada el ${formatDate(row.publishedAt)}.` : 'Publicada.'}${pending ? ' Hay cambios en el borrador que todavía no se ven en el link.' : ''}`
          : address ? 'El link se activa cuando publicás el borrador.' : 'Este mercado todavía no tiene dirección pública: definí su subdominio en Configuración.'}</p>
        {live && !confirming && <button type="button" className="landing-card-unpublish" disabled={Boolean(busy)} onClick={() => setConfirming(true)}>Despublicar</button>}
      </div>
      {live && kind === 'custom' && row.briefStatus && <LandingBriefStatus key={row.landingBriefId} row={row} onRetry={onRetry} />}
    </> : <div className="landing-card-empty">
      <p className="text-sm leading-6">{kind === 'quiz' && originalName ? `Todavía no configuraste el quiz de este mercado. Al editarlo podés partir del de ${originalName}, traducido.` : 'Todavía no configuraste esta experiencia. Empezá a editarla para generar su borrador y su link.'}</p>
    </div>}

    <div className="landing-card-actions">
      <div className="flex flex-wrap gap-2">
        <Button asChild variant={needsPublish ? 'outline' : 'default'}><Link to={storeSectionPath(storeId, config.edit)}><PenLine aria-hidden="true" />{row ? 'Editar' : 'Empezar a configurar'}</Link></Button>
        {row && kind === 'quiz' && <Button type="button" variant="outline" aria-expanded={previewOpen} disabled={!canPreviewQuiz} onClick={onTogglePreview}><Eye aria-hidden="true" />{previewOpen ? 'Ocultar vista previa' : 'Vista previa'}</Button>}
      </div>
      {row && <Button type="button" variant={needsPublish ? 'default' : 'outline'} disabled={Boolean(busy)} onClick={onPublish}>
        {publishing ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Rocket aria-hidden="true" />}{publishing ? 'Publicando…' : live ? 'Publicar cambios' : 'Publicar'}
      </Button>}
    </div>

    {live && confirming && <div className="landing-card-confirm" role="alertdialog" aria-labelledby={`unpublish-${kind}`}>
      <p id={`unpublish-${kind}`} className="text-sm leading-6">¿Despublicar {config.title.toLowerCase()}? Deja de verse en este mercado: su link deja de funcionar para tus visitantes. El borrador se conserva y podés volver a publicarlo.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="destructive" disabled={Boolean(busy)} onClick={async () => { await onUnpublish(); setConfirming(false); }}>{unpublishing && <LoaderCircle className="animate-spin" aria-hidden="true" />}{unpublishing ? 'Despublicando…' : 'Sí, despublicar'}</Button>
        <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => setConfirming(false)}>Cancelar</Button>
      </div>
    </div>}
  </section>;
}
