"use client";
import { useEffect, useState } from "react";
import { get, put } from "../../lib/api";
import { useApp } from "../../lib/auth";
import { Badge, Button, Card, Field, PageHead, useAction, useLoad } from "../../components/ui";
import type { Catalog, ScoreProfile } from "../../lib/types";

type Rule = ScoreProfile["rules"][number];

export default function Scoring() {
  const { can } = useApp();
  const cat = useLoad(async () => (await get<Catalog>("/finder/connectors")).data);
  const cur = useLoad(async () => (await get<ScoreProfile>("/scoring")).data);
  const [p, setP] = useState<ScoreProfile | null>(null);
  const { busy, run } = useAction();
  useEffect(() => { if (cur.data) setP(cur.data); }, [cur.data]);
  if (!p || !cat.data) return <p className="subtle">Loading…</p>;
  const editable = can("finder:configure");
  const upd = (i: number, r: Partial<Rule>) => setP({ ...p, rules: p.rules.map((x, j) => (j === i ? { ...x, ...r } : x)) });
  const fields = cat.data.scoreFields;
  const addRule = () => setP({ ...p, rules: [...p.rules, { id: `rule_${p.rules.length + 1}`, label: "New rule", when: [{ field: "hasPhone", op: "eq", value: true }], points: 10 }] });
  const parseVal = (v: string) => (v === "true" ? true : v === "false" ? false : v !== "" && !isNaN(Number(v)) ? Number(v) : v);
  return (
    <>
      <PageHead title="Lead scoring" sub="A score is a baseline plus the points of every rule that matches. No black box: each lead shows exactly which rules fired. Saving re-scores every lead." actions={editable && <><Button onClick={() => setP(cat.data!.defaultProfile)}>Reset to defaults</Button><Button variant="primary" busy={busy} onClick={() => run(async () => { const r = await put<{ rescored: number }>("/scoring", p); cur.reload(); return r; }, "Saved and re-scored all leads")}>Save & re-score</Button></>} />
      <Card>
        <div className="stack">
          <Field label="Baseline points"><input className="input" style={{ width: 120 }} type="number" min={0} max={100} disabled={!editable} value={p.baseline} onChange={(e) => setP({ ...p, baseline: Number(e.target.value) })} /></Field>
          {p.rules.map((r, i) => {
            const w = r.when[0]!;
            const fd = fields.find((f) => f.field === w.field);
            return (
              <div className="node" key={i}>
                <div className="row">
                  <input aria-label="Rule label" className="input grow" disabled={!editable} value={r.label} onChange={(e) => upd(i, { label: e.target.value })} />
                  <Badge tone={r.points >= 0 ? "green" : "red"}>{r.points >= 0 ? "+" : ""}{r.points}</Badge>
                  {editable && <Button size="sm" variant="ghost" aria-label="Remove rule" onClick={() => setP({ ...p, rules: p.rules.filter((_, j) => j !== i) })}>✕</Button>}
                </div>
                <div className="row">
                  <span className="subtle">When</span>
                  <select aria-label="Field" className="input" style={{ width: 160 }} disabled={!editable} value={w.field} onChange={(e) => upd(i, { when: [{ ...w, field: e.target.value }, ...r.when.slice(1)] })}>{fields.map((f) => <option key={f.field} value={f.field}>{f.field}</option>)}</select>
                  <select aria-label="Operator" className="input" style={{ width: 100 }} disabled={!editable} value={w.op} onChange={(e) => upd(i, { when: [{ ...w, op: e.target.value }, ...r.when.slice(1)] })}>{cat.data!.conditionOps.map((o) => <option key={o}>{o}</option>)}</select>
                  <input aria-label="Value" className="input" style={{ width: 160 }} disabled={!editable || w.op === "exists" || w.op === "missing"} value={Array.isArray(w.value) ? w.value.join(",") : String(w.value ?? "")} onChange={(e) => upd(i, { when: [{ ...w, value: w.op === "in" ? e.target.value.split(",").map((x) => x.trim()) : parseVal(e.target.value) }, ...r.when.slice(1)] })} />
                  <span className="subtle">→</span>
                  <input aria-label="Points" className="input" style={{ width: 80 }} type="number" min={-100} max={100} disabled={!editable} value={r.points} onChange={(e) => upd(i, { points: Number(e.target.value) })} />
                  <span className="subtle">{fd?.hint}{r.when.length > 1 && ` (+${r.when.length - 1} more condition${r.when.length > 2 ? "s" : ""})`}</span>
                </div>
              </div>
            );
          })}
          {editable && <div><Button onClick={addRule} disabled={p.rules.length >= 40}>+ Add rule</Button></div>}
        </div>
      </Card>
    </>
  );
}
