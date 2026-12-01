"use client";
import Link from "next/link";
import { notFound, useParams } from "next/navigation";
import { useState } from "react";
import { post } from "../../../lib/api";
import { Badge, Button, Card, PageHead, Score, useAction } from "../../../components/ui";
import { TracePanel } from "../../../components/trace";
import { LESSONS, type Try } from "../../../lib/lessons";
import type { RunResult } from "../../../lib/types";

function TryPanel({ t }: { t: Try }) {
  const [res, setRes] = useState<RunResult | null>(null);
  const { busy, run } = useAction();
  const first = res?.preview[0];
  return (
    <div className="card card-pad stack" style={{ background: "var(--panel-soft)" }}>
      <div className="row"><Button variant="primary" busy={busy} onClick={() => run(async () => setRes((await post<RunResult>("/finder/run", { recipe: t.recipe, mode: "preview", query: t.query })).data))}>▶ {t.label}</Button><span className="subtle">preview only — nothing is saved</span></div>
      <details><summary className="subtle" style={{ cursor: "pointer" }}>Recipe JSON</summary><pre>{JSON.stringify(t.recipe, null, 2)}</pre></details>
      {res && (
        <>
          <div className="row"><Badge>{res.found} raw</Badge><Badge tone="green">{res.stats.created} new</Badge><Badge tone="amber">{res.stats.merged} duplicate</Badge><Badge>{res.stats.signals} signals</Badge></div>
          {(t.show === "trace" || !t.show) && <TracePanel trace={res.trace} error={res.error} />}
          {t.show === "leads" && <>
            <div className="table-wrap"><table className="table"><tbody>{res.preview.slice(0, 6).map((p, i) => <tr key={i}><td><strong>{p.name}</strong><div className="subtle">{p.city} · {p.source.connector}</div></td><td className="subtle">{p.email ?? "no email"}<br />{p.phone ?? "no phone"}</td><td style={{ textAlign: "right" }}><Score score={p.score} grade={p.grade} /></td></tr>)}</tbody></table></div>
            <TracePanel trace={res.trace} error={res.error} />
          </>}
          {t.show === "score" && first && <div className="stack"><strong>{first.name}</strong>{first.scoreBreakdown.map((b) => <div key={b.ruleId} className="row"><span className="grow">{b.label}</span><Badge tone={b.points >= 0 ? "green" : "red"}>{b.points > 0 ? "+" : ""}{b.points}</Badge></div>)}<div className="row"><strong className="grow">Total</strong><Score score={first.score} grade={first.grade} /></div></div>}
          {t.show === "signals" && <div className="stack">{res.preview.flatMap((p) => p.signalsDetail.map((s) => ({ ...s, name: p.name }))).sort((a, b) => b.intent - a.intent).slice(0, 6).map((s, i) => <div key={i} className="callout"><div className="row"><Badge tone={s.intent >= 70 ? "red" : s.intent >= 40 ? "amber" : undefined}>intent {s.intent}</Badge><span className="subtle">{s.platform}</span></div>“{s.text}”<div className="subtle">{s.matched.join(" · ") || "no intent phrases matched"}</div></div>)}</div>}
        </>
      )}
    </div>
  );
}

export default function LessonPage() {
  const { slug } = useParams<{ slug: string }>();
  const idx = LESSONS.findIndex((l) => l.slug === slug);
  const lesson = LESSONS[idx];
  const [done, setDone] = useState(false);
  if (!lesson) return notFound();
  const next = LESSONS[idx + 1];
  const finish = () => {
    try { const d = new Set<string>(JSON.parse(localStorage.getItem("leados-lessons") ?? "[]")); d.add(lesson.slug); localStorage.setItem("leados-lessons", JSON.stringify([...d])); } catch { /* ignore */ }
    setDone(true);
  };
  return (
    <>
      <PageHead title={lesson.title} sub={<>{lesson.summary} <Badge>{lesson.minutes} min</Badge></>} actions={<Link className="btn" href="/learn">All lessons</Link>} />
      <div className="callout" style={{ marginBottom: 16 }}><strong>Goal:</strong> {lesson.goal}</div>
      <Card pad={false}>
        {lesson.steps.map((s, i) => (
          <div key={i} className="lesson-step">
            <h2 style={{ fontSize: 16 }}>{s.heading}</h2>
            {s.body.map((p, j) => <p key={j}>{p}</p>)}
            {s.code && <pre>{s.code}</pre>}
            {s.callout && <p className={`callout ${s.callout.tone ?? ""}`}>{s.callout.text}</p>}
            {s.tryIt && <TryPanel t={s.tryIt} />}
          </div>
        ))}
      </Card>
      <div className="row" style={{ marginTop: 16 }}>
        <Button variant={done ? undefined : "primary"} onClick={finish} disabled={done}>{done ? "✓ Marked complete" : "Mark lesson complete"}</Button>
        {next && <Link className="btn" href={`/learn/${next.slug}`}>Next: {next.title} →</Link>}
      </div>
    </>
  );
}
