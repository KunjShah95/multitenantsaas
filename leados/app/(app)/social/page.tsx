"use client";
import Link from "next/link";
import { useState } from "react";
import { get, post } from "../../lib/api";
import { useApp } from "../../lib/auth";
import { Badge, Bar, Button, Card, Empty, Field, PageHead, timeAgo, useAction, useLoad } from "../../components/ui";
import type { Catalog, RunResult, Signal } from "../../lib/types";

export default function Social() {
  const { can } = useApp();
  const [status, setStatus] = useState("new");
  const cat = useLoad(async () => (await get<Catalog>("/finder/connectors")).data);
  const list = useLoad(async () => (await get<Signal[]>("/signals", { status })).data, [status]);
  const [category, setCategory] = useState("dentist");
  const [city, setCity] = useState("Austin");
  const { busy, run } = useAction();
  return (
    <>
      <PageHead title="Social signals" sub="Public posts that sound like buying intent, ranked by an explainable score. Signals are not leads until a human promotes them, so you decide what's appropriate to contact." />
      <div className="callout warn" style={{ marginBottom: 16 }}><strong>Teaching mode uses synthetic posts.</strong> Real social data must come from the platform's official API or from people contacting you. LeadOS never scrapes logged-in content or private profiles. See the Learn → Social lesson for how to wire an official API with the HTTP JSON connector.</div>
      {can("finder:run") && <Card><form className="row" onSubmit={(e) => { e.preventDefault(); run(async () => { const r = await post<RunResult>("/finder/run", { starter: "social-listening", mode: "ingest", query: { category, location: { text: city }, limit: 20 } }); list.reload(); return r; }, "Listening run complete — check the inbox"); }}>
        <Field label="Looking for people asking about"><input className="input" value={category} onChange={(e) => setCategory(e.target.value)} list="sc" /></Field>
        <datalist id="sc">{cat.data?.sampleCategories.map((c) => <option key={c} value={c} />)}</datalist>
        <Field label="Near"><input className="input" value={city} onChange={(e) => setCity(e.target.value)} /></Field>
        <div style={{ alignSelf: "flex-end" }}><Button variant="primary" type="submit" busy={busy}>Run social listening</Button></div>
      </form></Card>}
      <div className="chips" style={{ margin: "16px 0" }} role="group" aria-label="Status filter">{["new", "promoted", "dismissed"].map((s) => <button key={s} className="chip" aria-pressed={status === s} onClick={() => setStatus(s)}>{s}</button>)}</div>
      <div className="stack">
        {list.data?.map((s) => (
          <article key={s.id} className="card card-pad stack">
            <div className="row"><Badge>{s.platform}</Badge><strong>{s.displayName ?? s.handle}</strong><span className="subtle">@{s.handle}{s.postedAt && ` · ${timeAgo(s.postedAt)}`}</span><span className="grow" /><Badge tone={s.intent >= 70 ? "red" : s.intent >= 40 ? "amber" : undefined}>intent {s.intent}</Badge></div>
            <p>{s.text}</p>
            <Bar value={s.intent} hot={s.intent >= 70} />
            <div className="row"><span className="subtle">Why: {s.matched.length ? s.matched.join(" · ") : "no intent phrases matched"}</span><span className="grow" />
              {s.leadId && <Link className="btn sm" href={`/leads/${s.leadId}`}>Open lead</Link>}
              {s.status === "new" && can("lead:write") && <><Button size="sm" onClick={() => run(async () => { await post(`/signals/${s.id}/dismiss`); list.reload(); })}>Dismiss</Button><Button size="sm" variant="primary" onClick={() => run(async () => { await post(`/signals/${s.id}/promote`); list.reload(); }, "Promoted to a lead")}>Promote to lead</Button></>}
            </div>
          </article>
        ))}
        {list.data && !list.data.length && <Card><Empty title="Nothing here" hint={status === "new" ? "Run social listening to fill the inbox." : undefined} /></Card>}
      </div>
    </>
  );
}
