"use client";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useApp } from "../lib/auth";
import { ApiError } from "../lib/api";
import { Logo } from "../components/shell";
import { Button, Field } from "../components/ui";
import { Spotlight } from "../components/fx";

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
    <main className="auth-split">
      <Spotlight className="auth-art">
        <Logo />
        <blockquote>Know where every lead came from — and <span className="grad-text">why you may contact them.</span></blockquote>
        <p className="subtle">Composable connectors · inbound capture · explainable scoring · compliance by construction.</p>
      </Spotlight>
      <div className="auth-form-wrap">
        <form className="card auth-card stack" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true); setErr("");
          try { await login(email, password); router.replace(dest); } catch (x) { setErr(x instanceof ApiError ? x.message : "Sign-in failed"); } finally { setBusy(false); }
        }}>
          <h1 style={{ fontSize: 24 }}>Welcome back</h1>
          <p className="subtle">Sign in to your workspace.</p>
          <Field label="Email"><input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Password"><input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          {err && <p role="alert" className="badge red" style={{ whiteSpace: "normal" }}>{err}</p>}
          <Button variant="primary" busy={busy} type="submit">Sign in</Button>
          <p className="subtle">Demo users: alice@acme.test (admin), bob@acme.test (rep), erin@acme.test (viewer). Password: see <code>backend/src/db/seed.ts</code>.</p>
        </form>
      </div>
    </main>
  );
}
export default function SignIn() { return <Suspense><Form /></Suspense>; }
