"use client";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useApp } from "../lib/auth";
import { ApiError } from "../lib/api";
import { Logo } from "../components/shell";
import { Button, Field } from "../components/ui";

function Form() {
  const { login, me, ready } = useApp();
  const router = useRouter();
  const next = useSearchParams().get("next");
  const [email, setEmail] = useState("alice@acme.test");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const dest = next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
  useEffect(() => { if (ready && me) router.replace(dest); }, [ready, me, router, dest]);
  return (
    <div className="auth-wrap">
      <form className="card auth-card stack" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr("");
        try { await login(email, password); router.replace(dest); } catch (x) { setErr(x instanceof ApiError ? x.message : "Sign-in failed"); } finally { setBusy(false); }
      }}>
        <Logo />
        <h1 style={{ fontSize: 20 }}>Sign in</h1>
        <Field label="Email"><input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {err && <p role="alert" className="badge red" style={{ whiteSpace: "normal" }}>{err}</p>}
        <Button variant="primary" busy={busy} type="submit">Sign in</Button>
        <p className="subtle">Demo seed users: alice@acme.test (admin), bob@acme.test (rep), erin@acme.test (viewer). Password is in <code>backend/src/db/seed.ts</code>.</p>
      </form>
    </div>
  );
}
export default function SignIn() { return <Suspense><Form /></Suspense>; }
