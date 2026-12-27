import { useState } from 'react';
import { useMutation } from 'convex/react';
import { Megaphone } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useInternalThemeClass } from '@/components/InternalTheme.jsx';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ErrorAlert } from '@/components/Field.jsx';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api.js';
import { spendSource } from '@/lib/ad-spend.js';
import { adDraftFrom, parseAdDraft, sameAsSaved } from '@/lib/ad-totals.js';
import { amountHint, errorText, formatMoney, formatUsd } from '@/lib/format.js';
import { MarketLabel } from '../PanelContext.jsx';

export default function OfferSpendDialog(props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return <Dialog open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
    <DialogPrimitive.Trigger asChild>
      <Button><Megaphone aria-hidden="true" />Cargar gastos</Button>
    </DialogPrimitive.Trigger>
    {open && <SpendForm {...props} busy={busy} setBusy={setBusy} onClose={() => setOpen(false)} />}
  </Dialog>;
}

function SpendForm({ offer, markets, onSaved, onClose, busy, setBusy }) {
  const theme = useInternalThemeClass();
  const save = useMutation(api.adTotals.saveOfferSpend);
  const [drafts, setDrafts] = useState({});
  const [error, setError] = useState('');

  const changes = [];
  const rows = markets.map(market => {
    const { storeId, savedSpend, updatedAt } = market;
    // A market with spend imported from Meta, or marked as running no campaign, has nothing to type.
    if (market.importedSpend != null) return { market, imported: true };
    // A converted amount is for display only. Never write it back as USD.
    const saved = { spend: savedSpend };
    const draft = adDraftFrom(saved);
    const legacy = draft.spend === null;
    const value = drafts[storeId] ?? draft.spend ?? '';
    const { values, invalid } = parseAdDraft({ ...draft, spend: legacy && !value.trim() ? null : value });
    const changed = storeId in drafts && !invalid.length && !sameAsSaved(values, saved);
    if (changed) changes.push({ storeId, spend: values.spend, expectedUpdatedAt: updatedAt });
    return { market, value, legacy, invalid: invalid.length > 0, clearing: changed && !values.spend };
  });
  const canSave = changes.length > 0 && !rows.some(row => row.invalid);

  async function submit(event) {
    event.preventDefault();
    if (busy || !canSave) return;
    setBusy(true);
    setError('');
    try {
      await save({ offerId: offer._id, changes });
      onClose();
      onSaved();
    } catch (cause) {
      setError(errorText(cause, 'No se guardaron los gastos. Volvé a intentar.'));
    } finally {
      setBusy(false);
    }
  }

  return <DialogContent className={theme + ' workspace-theme max-w-lg grid-rows-[auto_minmax(0,1fr)] gap-4 p-5 sm:p-6'} onInteractOutside={event => event.preventDefault()}>
    <div className="min-w-0 space-y-2">
      <DialogTitle className="pr-9 text-xl">Gastos por mercado</DialogTitle>
      <DialogDescription className="text-sm leading-5 [overflow-wrap:anywhere]">
        {offer.name} · Todo el historial
      </DialogDescription>
    </div>
    <form className="grid min-h-0 min-w-0 grid-rows-[auto_minmax(5rem,1fr)_auto] gap-4" onSubmit={submit}>
      <p className="text-sm leading-5">Ingresá el gasto total acumulado en USD. {amountHint('USD')}</p>
      <div className="relative min-h-0 divide-y overflow-y-auto overscroll-contain border-y">
        {rows.map(({ market, value, legacy, invalid, clearing, imported }) => {
          const { storeId, savedSpend } = market;
          if (imported) return <div key={storeId} className="grid grid-cols-[minmax(0,1fr)_44%] items-center gap-x-2 gap-y-1 px-1 py-3">
            <p className="text-sm font-medium [overflow-wrap:anywhere]"><MarketLabel store={market} /></p>
            <p className="text-right text-sm tabular-nums">{formatUsd(market.importedSpend)}<span className="block text-xs text-muted-foreground">{spendSource(market.noCampaigns)}</span></p>
          </div>;
          const hint = invalid ? 'Ingresá un importe válido.' : clearing ? 'Se borrará el gasto guardado.'
            : legacy ? 'Dejá vacío para conservar ' + formatMoney(savedSpend.amount, savedSpend.currency) + '.' : '';
          return <div key={storeId} className="grid grid-cols-[minmax(0,1fr)_44%] items-center gap-x-2 gap-y-1 px-1 py-3">
            <label htmlFor={'spend-' + storeId} className="text-sm font-medium [overflow-wrap:anywhere]">
              <MarketLabel store={market} /><span className="sr-only"> · Gasto en USD</span>
            </label>
            <Input id={'spend-' + storeId} inputMode="decimal" className="text-right tabular-nums"
              placeholder={legacy ? 'En USD' : 'Sin dato'} disabled={busy} value={value} aria-invalid={invalid}
              aria-describedby={hint ? 'hint-' + storeId : undefined}
              onChange={event => { setDrafts({ ...drafts, [storeId]: event.target.value }); setError(''); }} />
            {hint && <p id={'hint-' + storeId} className={'col-span-2 text-right text-xs ' + (invalid || clearing ? 'text-destructive' : 'text-muted-foreground')}>{hint}</p>}
          </div>;
        })}
      </div>
      <div className="space-y-3">
        <ErrorAlert>{error}</ErrorAlert>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancelar</Button>
          <Button type="submit" disabled={busy || !canSave}>{busy ? 'Guardando…' : 'Guardar'}</Button>
        </div>
      </div>
    </form>
  </DialogContent>;
}
