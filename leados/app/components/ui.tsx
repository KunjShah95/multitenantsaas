"use client";
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { useApp } from "../lib/auth";
import { ApiError } from "../lib/api";

export function Button({ variant, size, busy, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "danger" | "ghost"; size?: "sm"; busy?: boolean }) {
  return <button {...p} disabled={p.disabled || busy} className={`btn ${variant ?? ""} ${size ?? ""} ${p.className ?? ""}`}>{busy ? "Working…" : children}</button>;
}
export const Badge = ({ tone, children }: { tone?: "green" | "amber" | "red" | "blue"; children: ReactNode }) => <span className={`badge ${tone ?? ""}`}>{children}</span>;
export const Score = ({ score, grade }: { score: number; grade: string }) => <span className={`score ${grade}`} title={`Grade ${grade}`}>{score}</span>;
export const Card = ({ title, actions, children, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; pad?: boolean }) => (
  <section className="card">
    {title && <div className="card-head"><h2>{title}</h2>{actions}</div>}
    <div className={pad ? "card-pad" : ""}>{children}</div>
  </section>
);
export const PageHead = ({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) => (
  <header className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>{actions && <div className="actions">{actions}</div>}</header>
);
export const Metric = ({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) => (
  <div className="card metric"><div className="label">{label}</div><div className="value">{value}</div>{hint && <div className="hint">{hint}</div>}</div>
);
export const Empty = ({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) => (
  <div className="empty"><h3>{title}</h3>{hint && <p className="subtle">{hint}</p>}{action && <div style={{ marginTop: 12 }}>{action}</div>}</div>
);
export const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="field">{label}{children}</label>;
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="row" style={{ marginBottom: 12 }}><h2 className="grow" style={{ fontSize: 17 }}>{title}</h2><Button variant="ghost" size="sm" onClick={onClose} aria-label="Close">✕</Button></div>
        {children}
      </div>
    </div>
  );
}
export function Toasts() {
  const { toasts } = useApp();
  return <div className="toast-stack" role="status" aria-live="polite">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}</div>;
}
export const Bar = ({ value, hot }: { value: number; hot?: boolean }) => <div className={`bar ${hot ? "hot" : ""}`} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.max(2, Math.min(100, value))}%` }} /></div>;

/** Run an async action with toast-on-error and a busy flag. */
export function useAction() {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const run = async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    setBusy(true);
    try {
      const r = await fn();
      if (ok) toast(ok);
      return r;
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Something went wrong", "error");
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

/** Load data on mount / when deps change. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setError(null);
    fn().then((d) => live && setData(d)).catch((e) => live && setError(e instanceof Error ? e.message : "Failed to load"));
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, loading: data === null && !error, reload: () => setTick((t) => t + 1), setData };
}

export const timeAgo = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};
