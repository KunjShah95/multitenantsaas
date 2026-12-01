"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { del, get, patch, post } from "../../../lib/api";
import { useApp } from "../../../lib/auth";
import { Badge, Button, Card, Empty, Field, PageHead, Score, timeAgo, useAction, useLoad } from "../../../components/ui";
import { STAGES, type LeadDetail } from "../../../lib/types";

export default function LeadPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = useApp();
  const d = useLoad(async () => (await get<LeadDetail>(`/leads/${id}`)).data, [id]);
  const seqs = useLoad(async () => (await get<Array<{ id: string; name: string; active: boolean }>>("/sequences")).data);
  const { busy, run } = useAction();
  const [note, setNote] = useState("");
  const [task, setTask] = useState("");
  const [seq, setSeq] = useState("");
  const l = d.data;
  if (d.error) return <Empty title="Lead not found" hint={d.error} action={<Link className="btn" href="/leads">Back to leads</Link>} />;
  if (!l) return <p className="subtle">Loading…</p>;
  const write = can("lead:write");
  const act = (fn: () => Promise<unknown>, ok?: string) => run(async () => { await fn(); d.reload(); }, ok);
  return (
    <>
      <PageHead title={l.name} sub={<>{[l.contactName, l.category, l.city, l.country].filter(Boolean).join(" · ")} <Score score={l.score} grade={l.grade} /> {l.doNotContact && <Badge tone="red">Do not contact</Badge>}</>} actions={<>
        <select className="input" aria-label="Stage" disabled={!write} value={l.stage} onChange={(e) => act(() => patch(`/leads/${id}`, { stage: e.target.value }))}>{STAGES.map((s) => <option key={s}>{s}</option>)}</select>
        {can("lead:delete") && <Button variant="danger" onClick={() => { if (confirm("Erase this lead permanently and suppress its email and phone? This cannot be undone.")) run(async () => { await del(`/leads/${id}`, { erase: "true" }); router.replace("/leads"); }, "Lead erased"); }}>Erase (DSAR)</Button>}
      </>} />
      <div className="grid cols-main">
        <div className="stack">
          <Card title="Activity">
            {write && <form className="row" style={{ marginBottom: 14 }} onSubmit={(e) => { e.preventDefault(); if (note.trim()) act(async () => { await post(`/leads/${id}/activities`, { type: "note", body: note }); setNote(""); }); }}>
              <input className="input grow" aria-label="Add a note" placeholder="Add a note…" value={note} onChange={(e) => setNote(e.target.value)} /><Button type="submit" busy={busy}>Add note</Button>
              <Button type="button" title="Logs a reply and stops any running sequence" onClick={() => act(() => post(`/leads/${id}/activities`, { type: "email_reply", body: "Replied" }), "Reply logged — sequences stopped")}>Log reply</Button>
            </form>}
            <ul className="timeline">{l.activities.map((a) => <li key={a.id}><div className="row"><Badge>{a.type.replace("_", " ")}</Badge><span className="subtle">{timeAgo(a.createdAt)}</span></div>{a.body && <p style={{ marginTop: 2 }}>{a.body}</p>}</li>)}</ul>
          </Card>
          {!!l.signals.length && <Card title="Social signals">{l.signals.map((s) => <p key={s.id} className="callout" style={{ marginBottom: 8 }}>“{s.text}”<br /><span className="subtle">{s.platform} @{s.handle} · intent {s.intent} · {s.matched.join(", ")}</span></p>)}</Card>}
        </div>
        <div className="stack">
          <Card title="Details"><dl className="kv">
            <dt>Email</dt><dd>{l.email ?? "—"}</dd><dt>Phone</dt><dd>{l.phone ?? "—"}</dd><dt>Website</dt><dd>{l.website ? <a href={l.website} target="_blank" rel="noreferrer noopener">{l.domain}</a> : "—"}</dd>
            <dt>Address</dt><dd>{l.address ?? "—"}</dd><dt>Social</dt><dd>{Object.entries(l.social).map(([p, h]) => <Badge key={p}>{p}: @{h}</Badge>) || "—"}{!Object.keys(l.social).length && "—"}</dd>
            <dt>Tags</dt><dd>{l.tags.map((t) => <Badge key={t}>{t}</Badge>)}{!l.tags.length && "—"}</dd>
            <dt>Consent</dt><dd>{l.consentBasis.replace(/_/g, " ")}{l.consentText && <div className="subtle">“{l.consentText}”</div>}</dd>
            <dt>Sources</dt><dd>{l.sources.map((s, i) => <div key={i} className="subtle mono">{s.connector}{s.license ? ` · ${s.license}` : ""}</div>)}</dd>
            {!!Object.keys(l.attribution).length && <><dt>Attribution</dt><dd className="mono subtle">{Object.entries(l.attribution).map(([k, v]) => `${k}=${String(v)}`).join(" ")}</dd></>}
          </dl></Card>
          <Card title="Why this score"><div className="stack">{l.scoreBreakdown.map((b) => <div key={b.ruleId} className="row"><span className="grow">{b.label}</span><Badge tone={b.points >= 0 ? "green" : "red"}>{b.points > 0 ? "+" : ""}{b.points}</Badge></div>)}</div></Card>
          <Card title="Tasks">
            <div className="stack">{l.tasks.map((t) => <div key={t.id} className="row"><input type="checkbox" aria-label={`Complete ${t.title}`} checked={!!t.doneAt} disabled={!!t.doneAt || !write} onChange={() => act(() => post(`/tasks/${t.id}/complete`))} /><span className="grow" style={{ textDecoration: t.doneAt ? "line-through" : undefined }}>{t.title}{t.body && <div className="subtle">{t.body}</div>}</span><Badge>{t.kind}</Badge></div>)}{!l.tasks.length && <p className="subtle">No tasks.</p>}</div>
            {write && <form className="row" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); if (task.trim()) act(async () => { await post(`/leads/${id}/tasks`, { title: task }); setTask(""); }); }}><input className="input grow" aria-label="New task" placeholder="New task…" value={task} onChange={(e) => setTask(e.target.value)} /><Button type="submit">Add</Button></form>}
          </Card>
          {can("outreach:manage") && <Card title="Outreach">
            {l.enrollments.map((e) => <div key={e.id} className="row"><span className="grow">{seqs.data?.find((s) => s.id === e.sequenceId)?.name ?? "Sequence"}</span><Badge tone={e.status === "active" ? "green" : undefined}>{e.status}{e.stopReason ? ` (${e.stopReason})` : ""}</Badge></div>)}
            <form className="row" style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); if (seq) act(() => post(`/leads/${id}/enroll`, { sequenceId: seq }), "Enrolled"); }}>
              <Field label=""><select className="input" aria-label="Sequence" value={seq} onChange={(e) => setSeq(e.target.value)}><option value="">Choose a sequence…</option>{seqs.data?.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
              <Button type="submit" disabled={!seq || l.doNotContact}>Enroll</Button>
            </form>
          </Card>}
        </div>
      </div>
    </>
  );
}
