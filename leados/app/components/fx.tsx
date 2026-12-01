"use client";
import Link from "next/link";
import { useEffect, useRef, type ReactNode, type PointerEvent } from "react";

/** Hero signature: a radial glow that follows the cursor. Falls back to a static glow without a pointer. */
export function Spotlight({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--sx", `${e.clientX - r.left}px`);
    el.style.setProperty("--sy", `${e.clientY - r.top}px`);
    el.style.setProperty("--spot-o", "0.9");
  };
  return (
    <div ref={ref} className={`spot ${className}`} onPointerMove={move} onPointerLeave={() => ref.current?.style.setProperty("--spot-o", "0.55")}>
      <div className="glow-blob" aria-hidden="true" />
      <div className="grid-bg" aria-hidden="true" />
      {children}
    </div>
  );
}

/** Words blur+fade in one after another. Text stays in the DOM (screen readers read the whole sentence). */
export function TextGenerate({ text, highlight }: { text: string; highlight?: string }) {
  const words = text.split(" ");
  return (
    <span aria-label={text}>
      {words.map((w, i) => (
        <span key={i} aria-hidden="true" className={`tg-word ${highlight && w.replace(/[^\w]/g, "") === highlight ? "grad-text" : ""}`} style={{ ["--i" as string]: i }}>{w}{i < words.length - 1 ? " " : ""}</span>
      ))}
    </span>
  );
}

export function MovingBorderLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="moving-border"><span className="btn">{children}</span></Link>;
}

export function Marquee({ items }: { items: string[] }) {
  const all = [...items, ...items];
  return (
    <div className="marquee" aria-label={items.join(", ")}>
      <div className="marquee-track" aria-hidden="true">{all.map((t, i) => <span key={i} className="marquee-item">{t}</span>)}</div>
    </div>
  );
}

/** One delegated listener feeds --mx/--my to every glow surface (cards, bento cells). */
export function useGlowPointer() {
  useEffect(() => {
    const h = (e: globalThis.PointerEvent) => {
      const t = (e.target as HTMLElement | null)?.closest<HTMLElement>(".card, .bento-cell");
      if (!t) return;
      const r = t.getBoundingClientRect();
      t.style.setProperty("--mx", `${e.clientX - r.left}px`);
      t.style.setProperty("--my", `${e.clientY - r.top}px`);
    };
    document.addEventListener("pointermove", h, { passive: true });
    return () => document.removeEventListener("pointermove", h);
  }, []);
}

export function GlowPointer() {
  useGlowPointer();
  return null;
}
