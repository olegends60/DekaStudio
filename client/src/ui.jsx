import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

export const cx = (...a) => a.filter(Boolean).join(' ');

export function Console({ title, right, children, className }) {
  return (
    <section className={cx('overflow-hidden rounded-xl border border-ink-700 bg-ink-900/80 shadow-xl shadow-black/30', className)}>
      <header className="flex items-center gap-3 border-b border-ink-700 bg-ink-850 px-4 py-2.5">
        <span className="flex gap-1.5">
          <i className="h-2.5 w-2.5 rounded-full bg-danger/80" />
          <i className="h-2.5 w-2.5 rounded-full bg-warn/80" />
          <i className="h-2.5 w-2.5 rounded-full bg-accent/80" />
        </span>
        <span className="font-mono text-xs text-ink-300">{title}</span>
        <div className="ml-auto flex items-center gap-2">{right}</div>
      </header>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

const variants = {
  primary: 'bg-accent text-black hover:bg-accent-600 font-semibold',
  ghost: 'border border-ink-700 bg-ink-850 text-zinc-200 hover:border-ink-500',
  danger: 'border border-danger/40 bg-danger/10 text-danger hover:bg-danger/20',
  subtle: 'text-ink-300 hover:text-white',
};
export function Button({ variant = 'primary', className, loading, children, ...p }) {
  return (
    <button
      {...p}
      disabled={p.disabled || loading}
      className={cx('inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-sm transition disabled:cursor-not-allowed disabled:opacity-50', variants[variant], className)}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

export const Spinner = ({ className }) => (
  <span className={cx('inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent', className)} />
);

const tones = {
  green: 'bg-accent/10 text-accent border-accent/30',
  yellow: 'bg-warn/10 text-warn border-warn/30',
  red: 'bg-danger/10 text-danger border-danger/30',
  blue: 'bg-info/10 text-info border-info/30',
  gray: 'bg-ink-800 text-ink-300 border-ink-700',
};
export const Badge = ({ tone = 'gray', children, className }) => (
  <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[11px] uppercase tracking-wide', tones[tone], className)}>{children}</span>
);

export const STATUS = {
  QUEUED: ['En cola', 'gray'], DOWNLOADING: ['Descargando', 'blue'], PROCESSING: ['Procesando', 'blue'],
  UPLOADING: ['Subiendo', 'blue'], UPLOADED: ['Subido', 'green'], UPLOAD_FAILED: ['Subida fallida', 'red'],
  COMPLETED: ['Completado', 'green'], FAILED: ['Fallido', 'red'], CANCELLED: ['Cancelado', 'gray'],
};
export const MOD = { PENDING: ['Moderación pendiente', 'yellow'], ACCEPTED: ['Aceptado', 'green'], REJECTED: ['Rechazado', 'red'] };
export const StatusBadge = ({ s }) => { const [l, t] = STATUS[s] || [s, 'gray']; return <Badge tone={t}>{l}</Badge>; };
export const ModBadge = ({ s }) => { if (!s) return <span className="text-ink-500">—</span>; const [l, t] = MOD[s] || [s, 'gray']; return <Badge tone={t}>{l}</Badge>; };

export function Field({ label, hint, children }) {
  return (
    <label className="block">
      {label && <span className="label">{label}</span>}
      {children}
      {hint && <p className="hint">{hint}</p>}
    </label>
  );
}

export function Modal({ open, onClose, title, children, footer, wide }) {
  useEffect(() => {
    if (!open) return;
    const h = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={cx('max-h-[90vh] w-full overflow-auto rounded-xl border border-ink-700 bg-ink-900 shadow-2xl scroll-thin', wide ? 'max-w-3xl' : 'max-w-lg')}>
        <div className="flex items-center justify-between border-b border-ink-700 px-5 py-3">
          <h3 className="font-semibold">{title}</h3>
          <button onClick={onClose} className="text-ink-500 hover:text-white" aria-label="Cerrar">✕</button>
        </div>
        <div className="space-y-4 p-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-ink-700 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Confirm({ open, title, body, confirmLabel = 'Confirmar', danger, onConfirm, onClose, requireWord }) {
  const [busy, setBusy] = useState(false);
  const [word, setWord] = useState('');
  useEffect(() => { if (open) setWord(''); }, [open]);
  return (
    <Modal open={open} onClose={onClose} title={title}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <Button variant={danger ? 'danger' : 'primary'} loading={busy} disabled={requireWord && word !== requireWord}
          onClick={async () => { setBusy(true); try { await onConfirm(); onClose(); } finally { setBusy(false); } }}>{confirmLabel}</Button>
      </>}>
      <div className="text-sm text-ink-300">{body}</div>
      {requireWord && (
        <Field label={`Escribe ${requireWord} para confirmar`}><input className="input" value={word} onChange={(e) => setWord(e.target.value)} /></Field>
      )}
    </Modal>
  );
}

export function Pagination({ page, pages, onPage }) {
  if (pages <= 1) return null;
  return (
    <div className="mt-4 flex items-center justify-center gap-3 text-sm">
      <Button variant="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>Anterior</Button>
      <span className="font-mono text-ink-300">Página {page} de {pages}</span>
      <Button variant="ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>Siguiente</Button>
    </div>
  );
}

export function Empty({ title, hint, action }) {
  return (
    <div className="rounded-lg border border-dashed border-ink-700 px-6 py-10 text-center">
      <p className="font-medium">{title}</p>
      {hint && <p className="mt-1 text-sm text-ink-500">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Tabs({ value, onChange, items }) {
  return (
    <div className="inline-flex rounded-lg border border-ink-700 bg-ink-850 p-1">
      {items.map(([v, l]) => (
        <button key={v} onClick={() => onChange(v)} className={cx('rounded-md px-3 py-1.5 text-sm transition', value === v ? 'bg-ink-700 text-white' : 'text-ink-300 hover:text-white')}>{l}</button>
      ))}
    </div>
  );
}

export const PageHeader = ({ title, subtitle, right }) => (
  <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
    <div>
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      {subtitle && <p className="mt-1 max-w-2xl text-sm text-ink-300">{subtitle}</p>}
    </div>
    {right}
  </div>
);

// ---------- toasts ----------
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [list, setList] = useState([]);
  const id = useRef(0);
  const push = useCallback((msg, tone = 'green') => {
    const i = ++id.current;
    setList((l) => [...l, { i, msg, tone }]);
    setTimeout(() => setList((l) => l.filter((t) => t.i !== i)), tone === 'red' ? 7000 : 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="fixed bottom-4 right-4 z-[60] flex w-80 flex-col gap-2">
        {list.map((t) => (
          <div key={t.i} className={cx('rounded-lg border px-4 py-3 text-sm shadow-lg backdrop-blur', tones[t.tone])}>{t.msg}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// ---------- helpers ----------
export function usePoll(fn, ms, deps = []) {
  useEffect(() => {
    let alive = true;
    const tick = async () => { if (alive) await fn(); };
    tick();
    const t = setInterval(tick, ms);
    return () => { alive = false; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export const fmtBytes = (b) => {
  if (b == null) return '—';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(i ? 1 : 0)} ${u[i]}`;
};
export const fmtDate = (s) => (s ? new Date(s).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
export function ago(s) {
  if (!s) return '—';
  const m = Math.round((Date.now() - new Date(s)) / 60000);
  if (m < 1) return 'justo ahora';
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} d`;
}
export const fmtDur = (s) => (s == null ? '—' : s < 60 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`);
export const copy = (t) => navigator.clipboard?.writeText(t);
