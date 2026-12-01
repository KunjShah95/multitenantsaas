"use client";
import Link from "next/link";
import { useState } from "react";
import { del, get, post, put } from "../../lib/api";
import { useApp } from "../../lib/auth";
import { Badge, Button, Card, Empty, Field, Modal, PageHead, useAction, useLoad } from "../../components/ui";

interface Step { offsetDays: number; channel: "email" | "task" | "call" | "dm"; subject?: string; body: string }
interface Seq { id: string; name: string; active: boolean; steps: Step[]; enrollments: Record<string, number> }
interface Task { id: string; title: string; kind: string; body: string | null; dueAt: string | null; leadId: string; leadName: string }

export default function Outreach() {
  const { can } = useApp();
  const seqs = useLoad(async () => (await get<Seq[]>("/sequences")).data);
  const tasks = useLoad(async () => (await get<Task[]>("/tasks")).data);
  const [edit, setEdit] = useState<Seq | "new" | null>(null);
  const [lastRun, setLastRun] = useState<string>("");
  const { busy, run } = useAction();
  return (
    <>
      <PageHead title="Outreach" sub="Sequences send email and create call/DM tasks on a schedule. They stop automatically on reply, unsubscribe, suppression or a won/lost stage." actions={can("outreach:manage") && <><Button busy={busy} onClick={() => run(async () => { const r = await post<{ processed: number; emailsSent: number; tasksCreated: number; stopped: number }>("/outreach/run-due"); setLastRun(`${r.data.processed} due · ${r.data.emailsSent} emails · ${r.data.tasksCreated} tasks · ${r.data.stopped} stopped`); tasks.reload(); seqs.reload(); })}>Run due steps now</Button><Button variant="primary" onClick={() => setEdit("new")}>New sequence</Button></>} />
      {lastRun && <p className="callout" style={{ marginBottom: 16 }}>Last run: {lastRun}. In production, call this endpoint from a scheduler. Emails use the console adapter until a provider is configured.</p>}
      <div className="grid cols-main">
        <div className="stack">
          {seqs.data?.map((s) => (
            <Card key={s.id} title={<>{s.name} {!s.active && <Badge>paused</Badge>}</>} actions={can("outreach:manage") && <><Button size="sm" onClick={() => setEdit(s)}>Edit</Button><Button size="sm" variant="danger" onClick={() => { if (confirm("Delete this sequence and its enrollments?")) run(async () => { await del(`/sequences/${s.id}`); seqs.reload(); }); }}>Delete</Button></>}>
              <ol className="stack" style={{ paddingLeft: 18 }}>{s.steps.map((st, i) => <li key={i}><Badge tone="blue">day {st.offsetDays}</Badge> <Badge>{st.channel}</Badge> {st.subject && <strong>{st.subject}</strong>}<div className="subtle" style={{ whiteSpace: "pre-wrap" }}>{st.body}</div></li>)}</ol>
              <div className="row" style={{ marginTop: 8 }}>{Object.entries(s.enrollments).map(([k, v]) => <Badge key={k} tone={k === "active" ? "green" : undefined}>{v} {k}</Badge>)}{!Object.keys(s.enrollments).length && <span className="subtle">No enrollments yet. Enroll leads from their detail page or auto-enroll from a capture form.</span>}</div>
            </Card>
          ))}
          {seqs.data && !seqs.data.length && <Card><Empty title="No sequences" hint="Create one to automate follow-ups." /></Card>}
        </div>
        <Card title="Open tasks" pad={false}>
          <div className="stack" style={{ padding: 14 }}>{tasks.data?.map((t) => <div key={t.id} className="row"><input type="checkbox" aria-label={`Complete ${t.title}`} onChange={() => run(async () => { await post(`/tasks/${t.id}/complete`); tasks.reload(); })} /><div className="grow"><Link href={`/leads/${t.leadId}`}><strong>{t.title}</strong></Link>{t.body && <div className="subtle">{t.body}</div>}</div><Badge>{t.kind}</Badge></div>)}{tasks.data && !tasks.data.length && <p className="subtle">All caught up.</p>}</div>
        </Card>
      </div>
      {edit && <SeqModal seq={edit === "new" ? null : edit} onClose={() => { setEdit(null); seqs.reload(); }} />}
    </>
  );
}

function SeqModal({ seq, onClose }: { seq: Seq | null; onClose: () => void }) {
  const [name, setName] = useState(seq?.name ?? "");
  const [active, setActive] = useState(seq?.active ?? true);
  const [steps, setSteps] = useState<Step[]>(seq?.steps ?? [{ offsetDays: 0, channel: "email", subject: "Quick idea for {{name}}", body: "Hi {{contact}},\n\n…" }]);
  const { busy, run } = useAction();
  const upd = (i: number, p: Partial<Step>) => setSteps(steps.map((s, j) => (j === i ? { ...s, ...p } : s)));
  return (
    <Modal title={seq ? "Edit sequence" : "New sequence"} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => { const body = { name, active, steps: steps.map((s) => ({ ...s, subject: s.channel === "email" ? s.subject : undefined })) }; if (seq) await put(`/sequences/${seq.id}`, body); else await post("/sequences", body); onClose(); }, "Sequence saved"); }}>
        <div className="row"><Field label="Name"><input className="input" required value={name} onChange={(e) => setName(e.target.value)} /></Field><label className="row"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active</label></div>
        {steps.map((s, i) => (
          <div key={i} className="node">
            <div className="row"><strong>Step {i + 1}</strong><Field label=""><input aria-label="Day offset" className="input" style={{ width: 80 }} type="number" min={0} max={365} value={s.offsetDays} onChange={(e) => upd(i, { offsetDays: Number(e.target.value) })} /></Field><span className="subtle">days after enrolment</span>
              <select aria-label="Channel" className="input" style={{ width: 110 }} value={s.channel} onChange={(e) => upd(i, { channel: e.target.value as Step["channel"] })}><option>email</option><option>task</option><option>call</option><option>dm</option></select><span className="grow" />
              {steps.length > 1 && <Button type="button" size="sm" variant="ghost" aria-label="Remove step" onClick={() => setSteps(steps.filter((_, j) => j !== i))}>✕</Button>}</div>
            {s.channel === "email" && <input aria-label="Subject" className="input" placeholder="Subject" value={s.subject ?? ""} onChange={(e) => upd(i, { subject: e.target.value })} />}
            <textarea aria-label="Body" className="input" required rows={3} value={s.body} onChange={(e) => upd(i, { body: e.target.value })} />
          </div>
        ))}
        <p className="subtle">Merge fields: <code>{"{{name}} {{contact}} {{city}} {{category}}"}</code>. A one-click unsubscribe link is appended to every email automatically.</p>
        <div className="row"><Button type="button" onClick={() => setSteps([...steps, { offsetDays: (steps.at(-1)?.offsetDays ?? 0) + 3, channel: "task", body: "" }])} disabled={steps.length >= 12}>+ Add step</Button><span className="grow" /><Button type="button" onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" busy={busy}>Save</Button></div>
      </form>
    </Modal>
  );
}
