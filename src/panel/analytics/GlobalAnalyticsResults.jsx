import { useQuery } from 'convex/react';
import { api } from '@/lib/api.js';
import { EmptyState, PageSkeleton } from '@/components/Field.jsx';
import PeriodAnalytics from './PeriodAnalytics.jsx';
import StoreComparison from './StoreComparison.jsx';
import StoreTrends from './StoreTrends.jsx';

export default function GlobalAnalyticsResults({ data }) {
  const stores = useQuery(api.stores.list, {});
  if (stores === undefined) return <PageSkeleton label="Cargando mercados del informe" />;
  if (!data.total.views && !data.total.purchases) return <EmptyState title="Sin actividad en este período">
    <p>Cuando se registren visitas o pagos en tus mercados, aparecerán acá.</p>
  </EmptyState>;

  return <div className="space-y-6">
    <StoreComparison stores={stores} data={data} />
    <StoreTrends stores={stores} data={data} />
    <PeriodAnalytics data={data} />
  </div>;
}
