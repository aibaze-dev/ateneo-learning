import { useRef, useState } from 'react';
import { Field } from '@/components/Field.jsx';
import { Input } from '@/components/ui/input';
import { EMAIL_MAX, EMAIL_PATTERN } from '../../shared/limits.js';
import { useInvalidField } from './reveal.js';

const domains = ['gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com', 'icloud.com'];

export function emailSuggestions(value) {
  const [local, prefix = '', extra] = value.split('@');
  if (!local || extra !== undefined || /\s/.test(value)) return [];
  return domains
    .filter(domain => domain.startsWith(prefix.toLowerCase()) && domain.length > prefix.length && local.length + 1 + domain.length <= EMAIL_MAX)
    .slice(0, 3)
    .map(domain => ({ domain, email: `${local}@${domain}` }));
}

// `invalid` shows the message without waiting for a submit: the editor's preview of that state.
export function CheckoutEmail({ copy, formId, value, onChange, disabled, hint, invalid = false }) {
  const input = useRef(null);
  const [open, setOpen] = useState(false);
  const wrong = useInvalidField();
  const suggestions = open && !disabled ? emailSuggestions(value) : [];
  function dismiss() {
    input.current.focus({ preventScroll: true });
    setOpen(false);
  }
  return <Field label={copy.emailLabel} hint={hint} error={wrong.invalid || invalid ? copy.emailError : ''} className="min-w-0">{ids =>
    <div onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={event => {
        if (event.key === 'Escape' && suggestions.length) {
          event.preventDefault();
          event.stopPropagation();
          dismiss();
        }
      }}>
      {/* The same rule the checkout applies before charging, so a wrong address stops here. */}
      <Input {...ids} ref={input} form={formId} type="email" name="email" autoComplete="email" required maxLength={EMAIL_MAX}
        pattern={EMAIL_PATTERN.source} placeholder={copy.emailPlaceholder} value={value} disabled={disabled} onFocus={() => setOpen(true)}
        onInvalid={wrong.onInvalid} onChange={event => { onChange(event.target.value); setOpen(true); wrong.clear(); }} />
      {suggestions.length > 0 && <div className="flex flex-wrap gap-x-1 pt-1">
        {suggestions.map(({ domain, email }) => <button key={domain} type="button" aria-label={email}
          className="group flex h-11 items-center rounded-lg text-xs focus-visible:outline-2 focus-visible:outline-ring"
          onMouseDown={event => event.preventDefault()} onClick={() => { onChange(email); wrong.clear(); dismiss(); }}>
          <span className="rounded-full border bg-card px-1.5 py-1.5 group-hover:border-ring group-hover:bg-accent group-focus-visible:bg-accent">@{domain}</span>
        </button>)}
      </div>}
    </div>}
  </Field>;
}
