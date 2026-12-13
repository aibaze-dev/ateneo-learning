import { BookOpen, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';

// Deliverables without `kind` are documents: the form treats them that way too.
export function deliverableCounts(deliverables = []) {
  const links = deliverables.filter(item => item.kind === 'link').length;
  return { files: deliverables.length - links, links, total: deliverables.length };
}

export function deliverableSummary(deliverables = []) {
  const { files, links, total } = deliverableCounts(deliverables);
  if (total === 0) return 'Sin entregables';
  const parts = [];
  if (files) parts.push(files === 1 ? '1 documento' : `${files} documentos`);
  if (links) parts.push(links === 1 ? '1 enlace' : `${links} enlaces`);
  return parts.join(' · ');
}

// Cover image or a typographic placeholder that keeps the grid balanced.
export function CoverArt({ src, title, variant = 'book', className }) {
  const Icon = variant === 'book' ? BookOpen : Sparkles;
  return <div className={cn('product-cover', `is-${variant}`, className)}>
    {src
      ? <img src={src} alt="" loading="lazy" />
      : <div className="product-cover-fallback" aria-hidden="true"><Icon strokeWidth={1.4} /><span>{title || (variant === 'book' ? 'Tu ebook' : 'Herramienta')}</span></div>}
  </div>;
}

export function SectionHeading({ step, icon: Icon, title, description, id }) {
  return <div className="flex items-start gap-4">
    <span className="product-step" aria-hidden="true">{Icon ? <Icon /> : step}</span>
    <div className="min-w-0 space-y-1">
      <h2 id={id} className="text-lg font-semibold tracking-tight">{title}</h2>
      {description && <p className="text-sm leading-6 text-muted-foreground">{description}</p>}
    </div>
  </div>;
}
