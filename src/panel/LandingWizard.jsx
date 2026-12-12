import { useState } from 'react';
import { useAction } from 'convex/react';
import { ArrowLeft, ArrowRight, LoaderCircle, Sparkles, X } from 'lucide-react';
import { api } from '@/lib/api.js';
import { errorText } from '@/lib/format.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { NativeSelect } from '@/components/ui/native-select';
import { ErrorAlert, Field } from '@/components/Field.jsx';
import LandingJsonImport from './LandingJsonImport.jsx';

const QUESTIONS = [
  { key: 'audience', label: '¿Para quién es tu ebook?', hint: 'Contá quién lo compra: edad, situación, nivel de experiencia.', placeholder: 'Personas de 25 a 40 años que cobran un sueldo y nunca invirtieron', required: true },
  { key: 'problem', label: '¿Qué problema le resuelve?', hint: 'Lo que hoy le molesta, le preocupa o no le sale.', placeholder: 'No llegan a fin de mes, no saben por dónde empezar y les da miedo perder plata', required: true },
  { key: 'result', label: '¿Qué logra después de leerlo?', hint: 'El cambio concreto y lo que encuentra adentro.', placeholder: 'Arman un presupuesto, un fondo de emergencia y hacen su primera inversión con un paso a paso', required: true },
  { key: 'differentiator', label: '¿Qué lo hace distinto? (opcional)', hint: 'Tu método, tu experiencia o lo que no ofrecen otros. Solo datos reales: se usan tal cual.', placeholder: 'Sin tecnicismos, con plantillas listas y ejemplos reales' },
  { key: 'about', label: '¿Quién está detrás del producto? (opcional)', hint: 'Contá quiénes son y por qué lo crearon: lo usamos para la sección Quiénes somos. Solo datos reales. Si lo dejás vacío, escribimos una presentación breve con el nombre de la tienda, sin inventar trayectoria.', placeholder: 'Somos un equipo de tres docentes que desde 2021 ayuda a personas a ordenar sus finanzas' },
];
const TONES = { cercano: 'Cercano', profesional: 'Profesional', energico: 'Enérgico' };
const EMPTY = { audience: '', problem: '', result: '', differentiator: '', about: '', tone: 'cercano', guaranteeDays: '' };
const LAST = QUESTIONS.length;

// A few questions that write the landing copy; the page then saves it as a draft.
export default function LandingWizard({ storeId, content, hasContent, disabled, onApply }) {
  const generate = useAction(api.landingWizard.generate);
  const [open, setOpen] = useState(!hasContent);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Focus follows the steps, but the page does not steal focus when it first loads.
  const [moved, setMoved] = useState(false);

  const set = (key, value) => setAnswers(current => ({ ...current, [key]: value }));
  const go = next => { setMoved(true); setError(''); setStep(next); };

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    if (step < LAST) return go(step + 1);
    setBusy(true); setError('');
    try {
      const { guaranteeDays, ...rest } = answers;
      await onApply(await generate({ storeId, answers: { ...rest, ...(guaranteeDays === '' ? {} : { guaranteeDays: Number(guaranteeDays) }) } }));
      setOpen(false); setStep(0);
    } catch (failure) { setError(errorText(failure, 'No se pudo generar la landing. Volvé a intentar.')); }
    finally { setBusy(false); }
  }

  if (!open) return <section className="landing-tool">
    <h2><Sparkles aria-hidden="true" />Generá tu landing con IA</h2>
    <p>Respondé {LAST + 1} preguntas para crear un borrador que podés revisar antes de publicar.</p>
    <div className="landing-tool-actions">
      <Button type="button" disabled={disabled} onClick={() => { setMoved(true); setOpen(true); }}>{hasContent ? 'Volver a generar' : 'Empezar'}<ArrowRight aria-hidden="true" /></Button>
      <LandingJsonImport storeId={storeId} content={content} hasContent={hasContent} disabled={disabled} onApply={onApply} />
    </div>
  </section>;

  const question = QUESTIONS[step];
  return <form className="landing-wizard" onSubmit={submit} aria-busy={busy}>
    <div className="landing-wizard-header">
      <div><h2>Generá tu landing con IA</h2><span aria-live="polite">Paso {step + 1} de {LAST + 1}</span></div>
      <Button type="button" variant="ghost" size="icon" aria-label="Cerrar asistente" disabled={busy} onClick={() => setOpen(false)}><X aria-hidden="true" /></Button>
    </div>
    <div className="landing-wizard-progress" role="progressbar" aria-valuemin={1} aria-valuemax={LAST + 1} aria-valuenow={step + 1} aria-label="Avance del asistente"><span style={{ width: `${(step + 1) / (LAST + 1) * 100}%` }} /></div>
    {question
      ? <Field key={question.key} label={question.label} hint={question.hint}>{ids => <Textarea {...ids} value={answers[question.key]} onChange={event => set(question.key, event.target.value)} placeholder={question.placeholder} maxLength={600} required={question.required} disabled={busy} autoFocus={moved} />}</Field>
      : <>
        <Field label="Tono de los textos">{ids => <NativeSelect {...ids} autoFocus value={answers.tone} onChange={event => set('tone', event.target.value)} disabled={busy}>{Object.entries(TONES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</NativeSelect>}</Field>
        <Field label="Días de garantía (opcional)" hint="Si lo dejás vacío, no escribimos ninguna garantía.">{ids => <Input {...ids} type="number" min="1" max="365" step="1" value={answers.guaranteeDays} onChange={event => set('guaranteeDays', event.target.value)} disabled={busy} />}</Field>
        <p className="text-xs leading-6 text-muted-foreground">La IA escribe todas las secciones de la landing: encabezado, portada, introducción, antes y después, problemas, bonos, método, quiénes somos, qué viene adentro, kit, testimonios, comparación, garantía, preguntas, cierre, promoción, avisos y post-compra. Usa también el nombre, la descripción, los bonos y el producto post-compra activo de esta tienda. También deja escritas las secciones opcionales (tarjetas destacadas, oferta con contador, bonos en tarjetas, resumen de valor y sello de riesgo cero): quedan apagadas hasta que las actives en su formulario. Crea 4 testimonios de ejemplo editables; al volver a generar se reemplazan y los que cargaste a mano se conservan.</p>
        <p className="text-xs leading-6 text-muted-foreground">No genera fotos ni videos: “Antes y después” queda escrita y se publica cuando subís su foto; “Qué viene adentro”, cuando subís su foto o su video. Se conservan tus fotos, métricas, cupos, precios, color, enlaces, el video subido y las opciones que activaste o apagaste. {hasContent ? 'Los textos actuales de esas secciones se reemplazan. ' : ''}Al terminar la guardamos como borrador{hasContent ? ', junto con los cambios sin guardar del formulario' : ''}; no se publica hasta que vos lo decidas.</p>
      </>}
    <ErrorAlert>{error}</ErrorAlert>
    <div className="landing-wizard-alt"><span>¿Preferís usar otro chat de IA? Copiá nuestro prompt y pegá el JSON que te devuelva.</span><LandingJsonImport storeId={storeId} content={content} hasContent={hasContent} disabled={busy || disabled} onApply={onApply} variant="ghost" /></div>
    <div className="flex flex-wrap justify-between gap-3">
      <Button type="button" variant="ghost" disabled={busy || step === 0} onClick={() => go(step - 1)}><ArrowLeft aria-hidden="true" />Anterior</Button>
      <Button type="submit" disabled={busy}>{step < LAST ? <>Siguiente<ArrowRight aria-hidden="true" /></> : <>{busy ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}{busy ? 'Generando la landing…' : 'Generar landing'}</>}</Button>
    </div>
  </form>;
}
