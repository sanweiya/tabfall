import * as React from 'react';

function normalizeHex(raw: string): string | null {
  const value = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(value)) {
    const [, r, g, b] = value;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return null;
}

export function Field(props: {
  label?: React.ReactNode;
  hint?: React.ReactNode;
  htmlFor?: string;
  children: React.ReactNode;
  className?: string;
}): React.ReactElement {
  return (
    <div className={`tf-field ${props.className ?? ''}`}>
      {props.label !== undefined && (
        <label className="tf-label" htmlFor={props.htmlFor}>{props.label}</label>
      )}
      <div className="tf-field-body">{props.children}</div>
      {props.hint && <p className="tf-hint">{props.hint}</p>}
    </div>
  );
}

export function CollapsibleGroup(props: {
  title: string;
  badge?: string;
  action?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}): React.ReactElement {
  const [open, setOpen] = React.useState(props.defaultOpen ?? true);
  return (
    <section className={`tf-group ${open ? 'is-open' : 'is-collapsed'}`}>
      <div className="tf-group-head">
        <button
          type="button"
          className="tf-group-toggle"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
        >
          <span className={`tf-group-chevron ${open ? 'is-open' : ''}`} aria-hidden="true">{Icons.chevron}</span>
          <h3>{props.title}</h3>
          {!open && props.badge && <span className="tf-group-badge">{props.badge}</span>}
        </button>
        {props.action && <div className="tf-group-action">{props.action}</div>}
      </div>
      {open && <div className="tf-group-body">{props.children}</div>}
    </section>
  );
}

export function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  defaultValue?: number;
  onChange: (value: number) => void;
  hint?: React.ReactNode;
  disabled?: boolean;
  display?: (value: number) => string;
}): React.ReactElement {
  const id = React.useId();
  const reset = () => {
    if (props.defaultValue !== undefined && !props.disabled) props.onChange(props.defaultValue);
  };
  return (
    <Field label={props.label} hint={props.hint} htmlFor={id}>
      <div className="tf-slider-row">
        <input
          id={id}
          className="tf-range"
          type="range"
          min={props.min}
          max={props.max}
          step={props.step ?? 1}
          value={props.value}
          disabled={props.disabled}
          title={props.defaultValue !== undefined ? '双击恢复默认' : undefined}
          onDoubleClick={reset}
          onChange={(event) => props.onChange(Number(event.target.value))}
          style={{ '--fill': `${Math.max(0, Math.min(100, ((props.value - props.min) / (props.max - props.min || 1)) * 100))}%` } as React.CSSProperties}
        />
        <span
          className={`tf-value ${props.defaultValue !== undefined ? 'is-resettable' : ''}`}
          title={props.defaultValue !== undefined ? '双击恢复默认' : undefined}
          onDoubleClick={reset}
        >
          {props.display ? props.display(props.value) : `${Number(props.value.toFixed(2))}${props.unit ?? ''}`}
        </span>
      </div>
    </Field>
  );
}

export function Toggle(props: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: React.ReactNode;
}): React.ReactElement {
  return (
    <label className="tf-toggle">
      <span className="tf-toggle-label">
        <span>{props.label}</span>
        {props.hint && <small>{props.hint}</small>}
      </span>
      <input
        type="checkbox"
        checked={props.checked}
        onChange={(event) => props.onChange(event.target.checked)}
      />
      <span className="tf-switch" aria-hidden="true"><span /></span>
    </label>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  title?: string;
}

export function Segmented<T extends string>(props: {
  label?: string;
  value: T;
  options: SegmentOption<T>[];
  onChange: (value: T) => void;
  hint?: React.ReactNode;
}): React.ReactElement {
  return (
    <Field label={props.label} hint={props.hint}>
      <div className="tf-segmented" role="group">
        {props.options.map((option) => (
          <button
            key={option.value}
            type="button"
            title={option.title}
            className={option.value === props.value ? 'is-active' : ''}
            onClick={() => props.onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </Field>
  );
}

export function Select<T extends string | number>(props: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  hint?: React.ReactNode;
  disabled?: boolean;
}): React.ReactElement {
  const id = React.useId();
  return (
    <Field label={props.label} hint={props.hint} htmlFor={id}>
      <select
        id={id}
        className="tf-select"
        value={String(props.value)}
        disabled={props.disabled}
        onChange={(event) => {
          const raw = event.target.value;
          const found = props.options.find((option) => String(option.value) === raw);
          if (found) props.onChange(found.value);
        }}
      >
        {props.options.map((option) => (
          <option key={String(option.value)} value={String(option.value)}>{option.label}</option>
        ))}
      </select>
    </Field>
  );
}

export function ColorField(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: React.ReactNode;
}): React.ReactElement {
  const id = React.useId();
  const safePickerValue = normalizeHex(props.value) ?? '#3ee8ff';
  const [draft, setDraft] = React.useState(props.value);
  const focusedRef = React.useRef(false);

  React.useEffect(() => {
    if (!focusedRef.current) setDraft(props.value);
  }, [props.value]);

  return (
    <Field label={props.label} hint={props.hint} htmlFor={id}>
      <div className="tf-color-row">
        <input
          id={id}
          className="tf-color"
          type="color"
          value={safePickerValue}
          onChange={(event) => {
            setDraft(event.target.value);
            props.onChange(event.target.value);
          }}
        />
        <input
          className="tf-input tf-hex"
          type="text"
          value={draft}
          spellCheck={false}
          maxLength={7}
          onFocus={() => { focusedRef.current = true; }}
          onBlur={() => {
            focusedRef.current = false;
            const parsed = normalizeHex(draft);
            if (parsed) {
              setDraft(parsed);
              if (parsed !== props.value.toLowerCase()) props.onChange(parsed);
            } else {
              setDraft(props.value);
            }
          }}
          onChange={(event) => {
            const raw = event.target.value;
            setDraft(raw);
            const parsed = normalizeHex(raw);
            if (parsed) props.onChange(parsed);
          }}
        />
      </div>
    </Field>
  );
}

export function TextInput(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: React.ReactNode;
}): React.ReactElement {
  const id = React.useId();
  return (
    <Field label={props.label} hint={props.hint} htmlFor={id}>
      <input
        id={id}
        className="tf-input"
        type="text"
        value={props.value}
        placeholder={props.placeholder}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </Field>
  );
}

export function NumberInput(props: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
  suffix?: string;
}): React.ReactElement {
  const id = React.useId();
  const formatted = Number.isFinite(props.value) ? String(props.value) : '';
  const [draft, setDraft] = React.useState(formatted);
  const focusedRef = React.useRef(false);
  const cancelBlurRef = React.useRef(false);

  React.useEffect(() => {
    if (!focusedRef.current) setDraft(formatted);
  }, [formatted]);

  const clampAndSnap = (raw: number): number => {
    let next = raw;
    if (props.min !== undefined) next = Math.max(props.min, next);
    if (props.max !== undefined) next = Math.min(props.max, next);
    if (props.step && props.step > 0) {
      const base = props.min ?? 0;
      next = base + Math.round((next - base) / props.step) * props.step;
      if (props.min !== undefined) next = Math.max(props.min, next);
      if (props.max !== undefined) next = Math.min(props.max, next);
    }
    return next;
  };

  return (
    <Field label={props.label} htmlFor={id}>
      <div className="tf-number-row">
        <input
          id={id}
          className="tf-input"
          type="number"
          inputMode="numeric"
          value={draft}
          min={props.min}
          max={props.max}
          step={props.step ?? 1}
          onFocus={() => {
            focusedRef.current = true;
            cancelBlurRef.current = false;
          }}
          onBlur={() => {
            focusedRef.current = false;
            if (cancelBlurRef.current) {
              cancelBlurRef.current = false;
              setDraft(formatted);
              return;
            }
            const trimmed = draft.trim();
            const parsed = Number(trimmed);
            if (trimmed === '' || !Number.isFinite(parsed)) {
              setDraft(formatted);
              return;
            }
            const next = clampAndSnap(parsed);
            setDraft(String(next));
            if (next !== props.value) props.onChange(next);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.currentTarget.blur();
            } else if (event.key === 'Escape') {
              cancelBlurRef.current = true;
              setDraft(formatted);
              event.currentTarget.blur();
            }
          }}
          onChange={(event) => {
            const raw = event.target.value;
            setDraft(raw);
            const trimmed = raw.trim();
            if (trimmed === '') return;
            const parsed = Number(trimmed);
            if (!Number.isFinite(parsed)) return;
            const inMin = props.min === undefined || parsed >= props.min;
            const inMax = props.max === undefined || parsed <= props.max;
            // Only emit live updates when already inside the valid range so
            // intermediate digits (e.g. typing "2" on the way to "2560") never
            // get clamped mid-keystroke.
            if (inMin && inMax) props.onChange(parsed);
          }}
        />
        {props.suffix && <span className="tf-suffix">{props.suffix}</span>}
      </div>
    </Field>
  );
}

export function IconButton(props: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
  disabled?: boolean;
  title?: string;
}): React.ReactElement {
  return (
    <button
      type="button"
      className={`tf-icon-btn ${props.className ?? ''}`}
      aria-label={props.label}
      title={props.title ?? props.label}
      onClick={props.onClick}
      disabled={props.disabled}
    >
      {props.children}
    </button>
  );
}

export function Icon(props: { path: React.ReactNode; size?: number }): React.ReactElement {
  return (
    <svg
      width={props.size ?? 18}
      height={props.size ?? 18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {props.path}
    </svg>
  );
}

export const Icons = {
  play: <Icon path={<path d="M8 5.5v13l10-6.5z" fill="currentColor" stroke="none" />} />,
  pause: <Icon path={<><rect x="7" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none" /><rect x="13.5" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none" /></>} />,
  restart: <Icon path={<><path d="M4 5v5h5" /><path d="M5.5 9A7 7 0 1 1 5 15" /></>} />,
  stepBack: <Icon path={<><path d="m11 17-5-5 5-5" /><path d="m18 17-5-5 5-5" /></>} />,
  stepForward: <Icon path={<><path d="m13 17 5-5-5-5" /><path d="m6 17 5-5-5-5" /></>} />,
  upload: <Icon path={<><path d="M12 16V4m0 0L7 9m5-5 5 5" /><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></>} />,
  download: <Icon path={<><path d="M12 4v12m0 0 5-5m-5 5-5-5" /><path d="M4 18v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1" /></>} />,
  music: <Icon path={<><path d="M9 18V5l10-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="16" cy="16" r="3" /></>} />,
  sliders: <Icon path={<><path d="M4 7h7M15 7h5M4 17h4M12 17h8" /><circle cx="13" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></>} />,
  spark: <Icon path={<><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /><path d="M18.5 16.5v4M16.5 18.5h4" /></>} />,
  video: <Icon path={<><rect x="3" y="6" width="12" height="12" rx="2" /><path d="m15 10 5-3v10l-5-3" /></>} />,
  layout: <Icon path={<><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 4v16M8 10h12" /></>} />,
  palette: <Icon path={<><path d="M12 3a9 9 0 1 0 0 18h1.2a2 2 0 0 0 1.5-3.3 2 2 0 0 1 1.5-3.3H18a3 3 0 0 0 3-3A9 9 0 0 0 12 3Z" /><circle cx="7.5" cy="10" r="1" fill="currentColor" /><circle cx="10.5" cy="6.8" r="1" fill="currentColor" /><circle cx="15" cy="7.2" r="1" fill="currentColor" /></>} />,
  uploadCloud: <Icon size={30} path={<><path d="M6.5 18a4.5 4.5 0 0 1-.2-9A6 6 0 0 1 18 10.5a3.8 3.8 0 0 1-.5 7.5" /><path d="M12 21V11m0 0-3.5 3.5M12 11l3.5 3.5" /></>} />,
  close: <Icon path={<><path d="m6 6 12 12M18 6 6 18" /></>} />,
  reset: <Icon path={<><path d="M4 4v6h6" /><path d="M5.5 10A7 7 0 1 1 5 15" /></>} />,
  eye: <Icon path={<><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" /><circle cx="12" cy="12" r="2.6" /></>} />,
  chevron: <Icon path={<path d="m6 9.5 6 6 6-6" />} />,
  volume: <Icon path={<><path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M18.5 6a8.5 8.5 0 0 1 0 12" /></>} />,
  volumeMuted: <Icon path={<><path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="m22 9-6 6M16 9l6 6" /></>} />,
  panelRight: <Icon path={<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></>} />,
  copy: <Icon path={<><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>} />,
};
