import { Info } from 'lucide-react';
import { Popover } from 'radix-ui';
import { Button } from '@/components/ui/button';

export default function Metric({ label, value, formula, children, featured = false, hint }) {
  return <div className={featured ? 'min-w-0 rounded-xl bg-muted px-4 pb-4 pt-2' : 'min-w-0 border-t pb-2 pt-1'}>
    <dt className="flex items-center justify-between gap-1 text-sm font-medium">
      {label}
      <Popover.Root>
        <Popover.Trigger asChild>
          <Button variant="ghost" size="icon" aria-label={'Cómo interpretar ' + label} className="text-muted-foreground"><Info aria-hidden="true" /></Button>
        </Popover.Trigger>
        <Popover.Portal><Popover.Content sideOffset={4} collisionPadding={12} aria-label={label}
          className="z-50 w-72 max-w-[calc(100vw-1.5rem)] space-y-2 rounded-lg border bg-popover p-4 text-sm leading-5 text-popover-foreground shadow-lg">
          <p className="font-semibold">{formula}</p><p>{children}</p>
          <Popover.Arrow className="fill-popover" />
        </Popover.Content></Popover.Portal>
      </Popover.Root>
    </dt>
    <dd className="break-words text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">{value}</dd>
    {hint && <dd className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">{hint}</dd>}
  </div>;
}
