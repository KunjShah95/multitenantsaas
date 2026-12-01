"use client";
import Link from "next/link";
import { useState } from "react";
import { downloadCsv, get, post } from "../../lib/api";
import { useApp } from "../../lib/auth";
import { Badge, Button, Card, Empty, Field, Modal, PageHead, Score, useAction, useLoad } from "../../components/ui";
import { STAGES, type Lead } from "../../lib/types";

export default function Leads() {
  const { can } = useApp();
  const [q, setQ] = useState("");
  const [stage, setStage] = useState("");
  const [minScore, setMinScore] = useState("");
  const [offset, setOffset] = useState(0);
  const [showImport, setShowImport] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const { run } = useAction();
  const list = useLoad(() => get<Lead[]>("/leads", { q, stage, minScore, limit: 25, offset, sort: "score" }), [q, stage, minScore, offset]);
  const total = list.data?.page?.total ?? 0;
  return (
    <>
      <PageHead title="All leads" sub="Search, filter and open any lead. Scores are explainable; sources are tracked on every record." actions={<>
        {can("lead:read") && <Button onClick={() => run(() => downloadCsv("/leads-export.csv", "leads.csv"))}>Export CSV</Button>}
        {can("lead:write") && <><Button onClick={() => setShowImport(true)}>Import CSV</Button><Button variant="primary" onClick={() => setShowAdd(true)}>Add lead</Button></>}
      </>} />
      <Card pad={false}>
        <div className="row" style={{ padding: 12, borderBottom: "1px solid var(--line-subtle)" }}>
          <input className="input grow" style={{ maxWidth: 320 }} type="search" aria-label="Search leads" placeholder="Search name, email, domain, city…" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
          <select className="input" style={{ width: 140 }} aria-label="Stage" value={stage} onChange={(e) => { setStage(e.target.value); setOffset(0); }}><option value="">All stages</option>{STAGES.map((s) => <option key={s}>{s}</option>)}</select>
          <select className="input" style={{ width: 140 }} aria-label="Minimum score" value={minScore} onChange={(e) => { setMinScore(e.target.value); setOffset(0); }}><option value="">Any score</option><option value="35">35+ (C)</option><option value="55">55+ (B)</option><option value="75">75+ (A)</option></select>
          <span className="subtle">{total} leads</span>
        </div>
        {list.error ? <Empty title="Couldn't load leads" hint={list.error} /> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>Lead</th><th>Contact</th><th>Source</th><th>Stage</th><th style={{ textAlign: "right" }}>Score</th></tr></thead><tbody>
            {list.data?.data.map((l) => (
              <tr key={l.id}>
                <td><Link href={`/leads/${l.id}`}><strong>{l.name}</strong></Link>{l.doNotContact && <> <Badge tone="red">DNC</Badge></>}<div className="subtle">{[l.city, l.category].filter(Boolean).join(" · ") || "—"}</div></td>
                <td className="subtle">{l.email ?? "—"}<br />{l.phone ?? "—"}</td>
                <td><span className="mono subtle">{l.primarySource}</span></td>
                <td><Badge tone={l.stage === "won" ? "green" : l.stage === "lost" ? "red" : "blue"}>{l.stage}</Badge></td>
                <td style={{ textAlign: "right" }}><Score score={l.score} grade={l.grade} /></td>
              </tr>
            ))}
            {list.data && !list.data.data.length && <tr><td colSpan={5}><Empty title="No leads match" hint="Adjust filters or run the lead finder." /></td></tr>}
          </tbody></table></div>
        )}
        <div className="row" style={{ padding: 12, justifyContent: "space-between" }}>
          <Button size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 25))}>← Previous</Button>
          <span className="subtle">{total ? `${offset + 1}–${Math.min(offset + 25, total)} of ${total}` : ""}</span>
          <Button size="sm" disabled={offset + 25 >= total} onClick={() => setOffset(offset + 25)}>Next →</Button>
        </div>
      </Card>
      {showImport && <ImportModal onClose={() => { setShowImport(false); list.reload(); }} />}
      {showAdd && <AddModal onClose={() => { setShowAdd(false); list.reload(); }} />}
    </>
  );
}

function AddModal({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({ name: "", contactName: "", email: "", phone: "", website: "", city: "", country: "", category: "" });
  const { busy, run } = useAction();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title="Add a lead" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => { const clean = Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim())); await post("/leads", clean); onClose(); }, "Lead saved (duplicates are merged automatically)"); }}>
        <div className="grid cols-2">
          <Field label="Business name *"><input className="input" required value={f.name} onChange={set("name")} /></Field>
          <Field label="Contact name"><input className="input" value={f.contactName} onChange={set("contactName")} /></Field>
          <Field label="Email"><input className="input" type="email" value={f.email} onChange={set("email")} /></Field>
          <Field label="Phone (+country code)"><input className="input" value={f.phone} onChange={set("phone")} /></Field>
          <Field label="Website"><input className="input" value={f.website} onChange={set("website")} /></Field>
          <Field label="Category"><input className="input" value={f.category} onChange={set("category")} /></Field>
          <Field label="City"><input className="input" value={f.city} onChange={set("city")} /></Field>
          <Field label="Country (ISO-2)"><input className="input" maxLength={2} value={f.country} onChange={set("country")} /></Field>
        </div>
        <div className="row" style={{ justifyContent: "flex-end" }}><Button type="button" onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" busy={busy}>Save</Button></div>
      </form>
    </Modal>
  );
}

function ImportModal({ onClose }: { onClose: () => void }) {
  const [csv, setCsv] = useState("name,email,phone,city,country\nHarbor Bakery,hello@harbor.example,+1 512 555 0123,Austin,US");
  const [out, setOut] = useState<{ rows: number; created: number; merged: number; suppressed: number; skipped: number } | null>(null);
  const { busy, run } = useAction();
  const call = (dryRun: boolean) => run(async () => { const r = await post<typeof out>("/leads/import", { csv, dryRun, consentBasis: "legitimate_interest" }); setOut(r.data); });
  return (
    <Modal title="Import leads from CSV" onClose={onClose}>
      <div className="stack">
        <p className="subtle">Header row required with a <code>name</code> column. Optional: email, phone, website, city, country, category, contactName, notes. Duplicates are merged and suppressed contacts are skipped.</p>
        <label className="field">CSV<textarea className="input mono" rows={8} value={csv} onChange={(e) => setCsv(e.target.value)} /></label>
        <input type="file" accept=".csv,text/csv" aria-label="Choose CSV file" onChange={async (e) => { const f = e.target.files?.[0]; if (f && f.size < 2_000_000) setCsv(await f.text()); }} />
        {out && <div className="row"><Badge tone="green">{out.created} new</Badge><Badge tone="amber">{out.merged} merged</Badge><Badge tone="red">{out.suppressed} suppressed</Badge><Badge>{out.skipped} skipped</Badge></div>}
        <div className="row" style={{ justifyContent: "flex-end" }}><Button onClick={() => call(true)} busy={busy}>Dry run</Button><Button variant="primary" onClick={() => call(false)} busy={busy}>Import</Button></div>
      </div>
    </Modal>
  );
}
