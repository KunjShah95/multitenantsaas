"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { get, patch } from "../../lib/api";
import { useApp } from "../../lib/auth";
import { Badge, PageHead, Score, useAction } from "../../components/ui";
import { STAGES, type Lead, type Stage } from "../../lib/types";

export default function Pipeline() {
  const { can } = useApp();
  const [leads, setLeads] = useState<Lead[]>([]);
  const [over, setOver] = useState<Stage | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const { run } = useAction();
  useEffect(() => { get<Lead[]>("/leads", { limit: 100, sort: "score" }).then((r) => setLeads(r.data)).catch(() => undefined); }, []);
  const move = (id: string, stage: Stage) => {
    const prev = leads;
    setLeads((ls) => ls.map((l) => (l.id === id ? { ...l, stage } : l)));
    run(async () => { try { await patch(`/leads/${id}`, { stage }); } catch (e) { setLeads(prev); throw e; } });
  };
  return (
    <>
      <PageHead title="Pipeline" sub={can("lead:write") ? "Drag cards between stages — or use the stage menu on a card for keyboard access. Top 100 leads by score." : "Read-only view. Top 100 leads by score."} />
      <div className="kanban">
        {STAGES.map((s) => {
          const items = leads.filter((l) => l.stage === s);
          return (
            <section key={s} className={`lane ${over === s ? "over" : ""}`} aria-label={`${s} stage`}
              onDragOver={(e) => { if (can("lead:write")) { e.preventDefault(); setOver(s); } }} onDragLeave={() => setOver(null)}
              onDrop={() => { setOver(null); if (drag) { const cur = leads.find((l) => l.id === drag); if (cur && cur.stage !== s) move(drag, s); } setDrag(null); }}>
              <h3><span>{s}</span><Badge>{items.length}</Badge></h3>
              {items.map((l) => (
                <div key={l.id} className="lead-card" draggable={can("lead:write")} onDragStart={() => setDrag(l.id)}>
                  <div className="row"><Link className="grow" href={`/leads/${l.id}`}><strong>{l.name}</strong></Link><Score score={l.score} grade={l.grade} /></div>
                  <span className="subtle">{[l.city, l.category].filter(Boolean).join(" · ")}</span>
                  {can("lead:write") && <select className="input" style={{ height: 28, fontSize: 12 }} aria-label={`Move ${l.name}`} value={l.stage} onChange={(e) => move(l.id, e.target.value as Stage)}>{STAGES.map((x) => <option key={x}>{x}</option>)}</select>}
                </div>
              ))}
            </section>
          );
        })}
      </div>
    </>
  );
}
