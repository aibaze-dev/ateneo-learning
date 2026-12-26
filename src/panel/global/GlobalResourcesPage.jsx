import { Link } from 'react-router-dom';
import { ArrowRight, BarChart3, Languages, LayoutGrid, Mail, Megaphone } from 'lucide-react';
import { globalAnalyticsPath, globalMetaAdsPath, globalRecoveryPath, languagesPath, offersPath } from '@/lib/panel-routes.js';

export const globalResources = [
  { path: globalAnalyticsPath, label: 'Analíticas generales', icon: BarChart3, description: 'Consultá el balance en USD de todo Ateneo y compará la rentabilidad de tus ofertas y mercados.' },
  { path: globalMetaAdsPath, label: 'Meta Ads', icon: Megaphone, description: 'Revisá si el gasto de Meta se está importando bien y a qué mercado va cada campaña.' },
  { path: globalRecoveryPath, label: 'Recuperación de ventas', icon: Mail, description: 'Revisá carritos y post-compras, envíos pendientes e ingresos recuperados en todo Ateneo o por oferta.' },
  { path: languagesPath, label: 'Idiomas', icon: Languages, description: 'Mirá en qué idiomas pueden vender tus mercados y qué hace falta para agregar otro.' },
  { path: offersPath, label: 'Ofertas', icon: LayoutGrid, description: 'Entrá a una oferta para gestionar sus productos y sus mercados, o creá una nueva.' },
];

export default function GlobalResourcesPage() {
  return <section aria-labelledby="global-title" className="space-y-6">
    <div>
      <h1 id="global-title" className="text-3xl font-semibold tracking-tight">Recursos globales</h1>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">Desde acá ves lo que cruza todas tus ofertas y sus mercados.</p>
    </div>
    <ul className="grid gap-4 sm:grid-cols-2">
      {globalResources.map(({ path, label, icon: Icon, description }) => <li key={path}>
        <Link to={path} className="group flex h-full flex-col items-start rounded-xl border bg-card p-5 transition-colors hover:border-primary">
          <span className="dashboard-icon"><Icon aria-hidden="true" /></span>
          <h2 className="mt-5 flex w-full items-center justify-between gap-3 text-lg font-semibold">{label}<ArrowRight className="size-4 shrink-0" aria-hidden="true" /></h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">{description}</p>
        </Link>
      </li>)}
    </ul>
  </section>;
}
