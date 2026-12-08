"use client";
// Shared primitives. Pages never hand-roll card, button or field styles.
// Rules: no borders, shadows, gradients or dividers; radius 8-12px; weights 400 and 600 only; 44px+ tap targets.
import { Minus, Plus, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Card({ children, className, as: Tag = "div" }: { children: React.ReactNode; className?: string; as?: "div" | "section" | "li" }) {
  return <Tag className={cx("rounded-[var(--radius-card)] bg-card p-4", className)}>{children}</Tag>;
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "md" | "lg"; icon?: React.ReactNode; full?: boolean };
export function Button({ variant = "primary", size = "md", icon, full, className, children, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-control)] px-4 font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        size === "lg" ? "h-14 text-[17px]" : "h-11 text-base",
        full && "w-full",
        variant === "primary" && "bg-ink text-white active:bg-[#3d2752]",
        variant === "secondary" && "bg-accent-soft text-ink active:bg-[#dcd3ff]",
        variant === "ghost" && "bg-transparent text-accent px-2",
        variant === "danger" && "bg-urgent-soft text-[#9a2f08]",
        className,
      )}
    >
      {icon}
      {children}
    </button>
  );
}

export function IconButton({ label, icon, onClick, className }: { label: string; icon: React.ReactNode; onClick?: () => void; className?: string }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={cx("inline-flex h-11 w-11 items-center justify-center rounded-full bg-card text-ink active:bg-accent-soft", className)}>
      {icon}
    </button>
  );
}

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold">{label}</label>
      {children(id)}
      {error ? <p className="text-sm text-urgent" role="alert">{error}</p> : hint ? <p className="text-sm text-muted">{hint}</p> : null}
    </div>
  );
}

export const inputClass = "h-12 w-full rounded-[var(--radius-control)] bg-field px-3 text-base outline-none placeholder:text-muted focus:bg-[#FCE7D6]";

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(inputClass, props.className)} />;
}

export function Stepper({ value, onChange, min = 0, max = 100000, label, step = 1 }: { value: number; onChange: (n: number) => void; min?: number; max?: number; label: string; step?: number }) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  return (
    <div className="flex items-center gap-2" role="group" aria-label={label}>
      <button type="button" aria-label={`Less ${label}`} onClick={() => onChange(clamp(value - step))} disabled={value <= min}
        className="flex h-11 w-11 items-center justify-center rounded-full bg-accent-soft disabled:opacity-40"><Minus size={18} /></button>
      <input inputMode="numeric" aria-label={label} value={value}
        onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, "")); if (Number.isFinite(n)) onChange(clamp(n)); }}
        className="h-11 w-16 rounded-[var(--radius-control)] bg-field text-center text-base font-semibold outline-none" />
      <button type="button" aria-label={`More ${label}`} onClick={() => onChange(clamp(value + step))} disabled={value >= max}
        className="flex h-11 w-11 items-center justify-center rounded-full bg-accent-soft disabled:opacity-40"><Plus size={18} /></button>
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label, multi }: {
  options: [T, string][]; value: T | T[]; onChange: (v: T | T[]) => void; label: string; multi?: boolean;
}) {
  const on = (o: T) => (Array.isArray(value) ? value.includes(o) : value === o);
  return (
    <div role={multi ? "group" : "radiogroup"} aria-label={label} className="flex flex-wrap gap-2">
      {options.map(([o, text]) => (
        <button key={o} type="button" role={multi ? "checkbox" : "radio"} aria-checked={on(o)}
          onClick={() => {
            if (!multi) return onChange(o);
            const cur = value as T[];
            onChange(cur.includes(o) ? cur.filter((x) => x !== o) : [...cur, o]);
          }}
          className={cx("h-11 rounded-full px-4 text-base", on(o) ? "bg-ink text-white font-semibold" : "bg-field text-ink")}>
          {text}
        </button>
      ))}
    </div>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const niceDate = (s: string) => {
  const d = new Date(`${s}T12:00:00`);
  const today = iso(new Date());
  const tomorrow = iso(new Date(Date.now() + 86400000));
  if (s === today) return "Today";
  if (s === tomorrow) return "Tomorrow";
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
};
// Custom picker: quick chips for the common choices, then a 7-day strip that can page forward and back.
export function DatePicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [start, setStart] = useState(() => { const d = new Date(); d.setDate(d.getDate() - 1); return d; });
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  const shift = (n: number) => setStart((s) => { const d = new Date(s); d.setDate(d.getDate() + n); return d; });
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1">
        <button type="button" aria-label="Earlier dates" onClick={() => shift(-7)} className="h-11 w-9 shrink-0 rounded-full text-muted">‹</button>
        <div className="grid flex-1 grid-cols-7 gap-1">
          {days.map((d) => {
            const v = iso(d);
            const sel = v === value;
            return (
              <button key={v} type="button" aria-pressed={sel} aria-label={d.toDateString()} onClick={() => onChange(v)}
                className={cx("flex h-14 flex-col items-center justify-center rounded-[var(--radius-control)]", sel ? "bg-ink text-white" : "bg-field")}>
                <span className="text-xs">{d.toLocaleDateString(undefined, { weekday: "short" })}</span>
                <span className="font-semibold">{d.getDate()}</span>
              </button>
            );
          })}
        </div>
        <button type="button" aria-label="Later dates" onClick={() => shift(7)} className="h-11 w-9 shrink-0 rounded-full text-muted">›</button>
      </div>
      <p className="text-sm text-muted">{value ? `${niceDate(value)} · ${new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })}` : "Pick a date"}</p>
    </div>
  );
}

export function StatusDot({ tone, text }: { tone: "done" | "progress" | "urgent" | "idle"; text: string }) {
  const color = { done: "bg-done", progress: "bg-accent", urgent: "bg-urgent", idle: "bg-[#c9b8c9]" }[tone];
  return (
    <span className="inline-flex items-center gap-2 text-sm">
      <span className={cx("h-[7px] w-[7px] shrink-0 rounded-full", color)} aria-hidden />
      <span className={tone === "done" ? "font-semibold text-done" : tone === "urgent" ? "text-[#b03c0e]" : "text-ink"}>{text}</span>
    </span>
  );
}

export function EmptyState({ sentence, action }: { sentence: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-4 px-4 py-12 text-center">
      <p className="text-base text-muted">{sentence}</p>
      {action}
    </div>
  );
}

export function Avatar({ name }: { name: string }) {
  const initials = name.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();
  return <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold">{initials || "?"}</span>;
}

export function ErrorLine({ text }: { text?: string | null }) {
  if (!text) return null;
  return <p role="alert" className="text-sm text-[#b03c0e]">{text}</p>;
}

// Bottom sheet for phones. Closes on Esc, the scrim, or the close button. Sized to its content.
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    ref.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Close" className="absolute inset-0 bg-[#2a183866]" onClick={onClose} />
      <div ref={ref} tabIndex={-1} className="relative max-h-[85dvh] w-full max-w-[var(--container-app)] overflow-y-auto rounded-t-[14px] bg-page px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 outline-none">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[#e2c9b4]" aria-hidden />
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-xl font-semibold">{title}</h2>
          <IconButton label="Close" icon={<X size={20} />} onClick={onClose} />
        </div>
        {children}
      </div>
    </div>
  );
}

export function InlineConfirm({ question, confirmLabel, onConfirm, onCancel }: { question: string; confirmLabel: string; onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="flex flex-col gap-3 rounded-[var(--radius-card)] bg-urgent-soft p-4">
      <p className="font-semibold">{question}</p>
      <div className="flex gap-2">
        <Button variant="primary" onClick={onConfirm}>{confirmLabel}</Button>
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
