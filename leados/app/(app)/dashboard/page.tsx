"use client";
import Link from "next/link";
import { get, post } from "../../lib/api";
import { useApp } from "../../lib/auth";
import { Badge, Bar, Button, Card, Empty, Metric, PageHead, Score, timeAgo, useAction, useLoad } from "../../components/ui";
import type { Lead, Signal } from "../../lib/types";

interface Overview {
  totals: { total: number; avg: number; withEmail: number; withPhone: number; unowned: number; dnc: number };
  funnel: Array<{ stage: string; count: number }>;
  sources: Array<{ k: string; c: number; avg: number }>;
  categories: Array<{ k: string; c: number }>;
  grades: Array<{ grade: string; count: number }>;
  daily: Array<{ d: string; c: number }>;
  signals: { c: number; hot: number };
  forms: Array<{ id: string; name: string; kind: string; submissions: number }>;
  tasks: { open: number; overdue: number };
}

function Spark({ data }: { data: Array<{ d: string; c: number }> }) {
  if (!data.length) return <p className="subtle">No leads in the last 30 days.</p>;
  const max = Math.max(...data.map((d) => d.c), 1);
  return (
    <svg viewBox={`0 0 ${Math.max(data.length, 30) * 20} 60`} preserveAspectRatio="xMinYMid meet" style={{ width: "100%", height: 80 }} role="img" aria-label="Leads added per day, last 30 days">
      {data.map((d, i) => <rect key={d.d} x={i * 20 + 3} width="14" y={60 - (d.c / max) * 56} height={(d.c / max) * 56} rx="3" fill="var(--accent)"><title>{d.d}: {d.c}</title></rect>)}
    </svg>
  );
}

export default function Dashboard() {
  const { can } = useApp();
  const ov = useLoad(async () => (await get<Overview>("/insights/overview")).data);
  const top = useLoad(async () => (await get<Lead[]>("/leads", { sort: "score", limit: 6 })).data);
  const sig = useLoad(async () => (await get<Signal[]>("/signals")).data.slice(0, 4));
  const { busy, run } = useAction();
  const o = ov.data;
  if (ov.error) return <Empty title="Couldn't load the dashboard" hint={ov.error} />;
  if (!o) return <p className="subtle">Loading…</p>;
  const maxStage = Math.max(...o.funnel.map((f) => f.count), 1);
  return (
    <>
      <PageHead title="Dashboard" sub="Where your pipeline stands today." actions={<>
        <Link className="btn" href="/finder">Find leads</Link>
        {can("lead:write") && <Button busy={busy} onClick={() => run(async () => { const r = await post<{ assigned: number }>("/leads/auto-assign", { minScore: 40 }); ov.reload(); return r; }, "Assigned unowned leads round-robin")}>Auto-assign</Button>}
      </>} />
      <div className="grid cols-4" style={{ marginBottom: 16 }}>
        <Metric label="Leads" value={o.totals.total} hint={`${o.totals.unowned} unassigned`} />
        <Metric label="Avg score" value={o.totals.avg} hint={`${o.grades.find((g) => g.grade === "A")?.count ?? 0} grade-A leads`} />
        <Metric label="Hot signals" value={o.signals.hot} hint={`${o.signals.c} in inbox`} />
        <Metric label="Open tasks" value={o.tasks.open} hint={o.tasks.overdue ? `${o.tasks.overdue} overdue` : "none overdue"} />
      </div>
      <div className="grid cols-main">
        <div className="stack">
          <Card title="Funnel">
            <div className="stack">{o.funnel.map((f) => (
              <div key={f.stage} className="row"><span style={{ width: 90, textTransform: "capitalize" }}>{f.stage}</span><div className="grow"><Bar value={(f.count / maxStage) * 100} /></div><strong className="mono" style={{ width: 36, textAlign: "right" }}>{f.count}</strong></div>
            ))}</div>
          </Card>
          <Card title="Leads added, last 30 days"><Spark data={o.daily} /></Card>
          <Card title="Best leads right now" actions={<Link href="/leads">View all</Link>} pad={false}>
            {top.data?.length ? <div className="table-wrap"><table className="table"><tbody>{top.data.map((l) => (
              <tr key={l.id}><td><Link href={`/leads/${l.id}`}><strong>{l.name}</strong></Link><div className="subtle">{l.city ?? "—"} · {l.category ?? "uncategorised"}</div></td><td><Badge>{l.stage}</Badge></td><td style={{ textAlign: "right" }}><Score score={l.score} grade={l.grade} /></td></tr>
            ))}</tbody></table></div> : <Empty title="No leads yet" hint="Run the lead finder to populate your pipeline." action={<Link className="btn primary" href="/finder">Open lead finder</Link>} />}
          </Card>
        </div>
        <div className="stack">
          <Card title="Where leads come from">
            <div className="stack">{o.sources.map((s) => <div key={s.k} className="row"><span className="grow mono">{s.k}</span><Badge>avg {s.avg}</Badge><strong className="mono">{s.c}</strong></div>)}{!o.sources.length && <p className="subtle">Nothing yet.</p>}</div>
          </Card>
          <Card title="Social inbox" actions={<Link href="/social">Open</Link>}>
            <div className="stack">{sig.data?.map((s) => <div key={s.id}><div className="row"><Badge tone={s.intent >= 70 ? "red" : "amber"}>{s.intent} intent</Badge><span className="subtle">{s.platform} · @{s.handle}</span></div><p style={{ marginTop: 4 }}>{s.text}</p></div>)}{sig.data && !sig.data.length && <p className="subtle">Inbox is clear.</p>}</div>
          </Card>
          <Card title="Capture"><div className="stack">{o.forms.map((f) => <div key={f.id} className="row"><span className="grow">{f.name}</span><Badge tone="blue">{f.kind}</Badge><strong className="mono">{f.submissions}</strong></div>)}{!o.forms.length && <p className="subtle">No forms yet.</p>}</div></Card>
          <Card title="Data quality"><dl className="kv"><dt>With email</dt><dd>{o.totals.withEmail} / {o.totals.total}</dd><dt>With phone</dt><dd>{o.totals.withPhone} / {o.totals.total}</dd><dt>Do-not-contact</dt><dd>{o.totals.dnc}</dd><dt>Updated</dt><dd>{timeAgo(new Date().toISOString())}</dd></dl></Card>
        </div>
      </div>
    </>
  );
}
