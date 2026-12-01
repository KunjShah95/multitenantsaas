"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useApp } from "../lib/auth";
import { BookOpen, FileInput, Gauge, KanbanSquare, MapPin, Radio, Send, ShieldCheck, SlidersHorizontal, Users, Workflow, type LucideIcon } from "lucide-react";
import { Button, Toasts } from "./ui";

export const Logo = () => (
  <Link href="/" className="logo" aria-label="LeadOS home">
    <span className="logo-mark" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><circle cx="12" cy="10" r="3.2" /><path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11z" /></svg></span>
    <span className="logo-word">Lead<em style={{ marginLeft: 0 }}>OS</em></span>
  </Link>
);

const NAV: Array<{ title: string; items: Array<{ href: string; label: string; perm?: string; icon: LucideIcon }> }> = [
  { title: "Overview", items: [{ href: "/dashboard", label: "Dashboard", icon: Gauge }, { href: "/pipeline", label: "Pipeline", icon: KanbanSquare }, { href: "/leads", label: "All leads", icon: Users }] },
  { title: "Find", items: [{ href: "/finder", label: "Lead finder", icon: MapPin }, { href: "/composer", label: "Connector composer", icon: Workflow }, { href: "/social", label: "Social signals", icon: Radio }] },
  { title: "Capture & engage", items: [{ href: "/capture", label: "Capture forms", perm: "capture:manage", icon: FileInput }, { href: "/outreach", label: "Outreach", icon: Send }, { href: "/scoring", label: "Scoring", icon: SlidersHorizontal }] },
  { title: "Trust", items: [{ href: "/compliance", label: "Compliance", icon: ShieldCheck }] },
  { title: "Teaching", items: [{ href: "/learn", label: "Learn LeadOS", icon: BookOpen }] },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { me, ready, can, logout, theme, setTheme } = useApp();
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => { if (ready && !me) router.replace("/signin"); }, [ready, me, router]);
  if (!ready || !me) return <div className="auth-wrap"><p className="subtle">Loading…</p></div>;
  const initials = (me.user.name ?? me.user.email).split(/[\s@.]/).filter(Boolean).slice(0, 2).map((s) => s[0]!.toUpperCase()).join("");
  return (
    <div className="app">
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="topbar">
        <Button variant="ghost" className="menu-btn" aria-label="Toggle navigation" aria-expanded={open} onClick={() => setOpen((o) => !o)}>☰</Button>
        <Logo />
        <span className="subtle org-name" style={{ marginLeft: 8 }}>{me.organization.name}</span>
        <div className="topbar-right">
          <select className="input" style={{ width: 96 }} aria-label="Theme" value={theme} onChange={(e) => setTheme(e.target.value as typeof theme)}>
            <option value="system">Auto</option><option value="light">Light</option><option value="dark">Dark</option>
          </select>
          <span className="badge blue role-badge">{me.membership.role}</span>
          <span className="avatar" title={me.user.email}>{initials}</span>
          <Button size="sm" onClick={logout}>Sign out</Button>
        </div>
      </header>
      <div className="shell">
        <nav className={`sidebar ${open ? "open" : ""}`} aria-label="Main">
          {NAV.map((g) => (
            <div key={g.title}>
              <div className="side-title">{g.title}</div>
              {g.items.filter((i) => !i.perm || can(i.perm)).map((i) => (
                <Link key={i.href} href={i.href} className="side-link" aria-current={path === i.href || path.startsWith(i.href + "/") ? "page" : undefined}><i.icon size={16} aria-hidden="true" />{i.label}</Link>
              ))}
            </div>
          ))}
        </nav>
        <main id="main" className="main">{children}</main>
      </div>
      <Toasts />
    </div>
  );
}
