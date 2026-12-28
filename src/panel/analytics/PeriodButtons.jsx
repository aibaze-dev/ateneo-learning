import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils.js';

// The buttons that choose the period of a report. Each period is [key, name, short name]. The
// chosen one keeps its colors under the pointer: the hover of a ghost button would hide its text.
const chosen = 'aria-pressed:bg-foreground aria-pressed:text-background aria-pressed:hover:bg-foreground aria-pressed:hover:text-background dark:aria-pressed:hover:bg-foreground';
export default function PeriodButtons({ label, periods, value, onChange, className }) {
  return <div role="group" aria-label={label} className={cn('max-w-full flex-wrap gap-0.5 rounded-xl border bg-muted/50 p-1', className)}>{periods.map(([key, name, short]) =>
    <Button key={key} variant="ghost" aria-label={name} aria-pressed={value === key} className={'h-11 rounded-lg px-3 text-xs ' + chosen} onClick={() => onChange(key)}>{short ?? name}</Button>
  )}</div>;
}
