"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { get, post } from "../../lib/api";
import { useApp } from "../../lib/auth";
import { Badge, Button, Card, Empty, Field, PageHead, Score, useAction, useLoad } from "../../components/ui";
import { MapView } from "../../components/mapview";
import { TracePanel } from "../../components/trace";
import type { Catalog, Recipe, RunResult } from "../../lib/types";

interface SavedRecipe { id: string; name: string; description: string | null; recipe: Recipe }

export default function Finder() {
  const { can, toast } = useApp();
  const cat = useLoad(async () => (await get<Catalog>("/finder/connectors")).data);
  const saved = useLoad(async () => (await get<SavedRecipe[]>("/finder/recipes")).data);
  const [recipeKey, setRecipeKey] = useState("starter:local-basics");
  const [category, setCategory] = useState("dentist");
  const [city, setCity] = useState("Austin");
  const [radius, setRadius] = useState(5);
  const [limit, setLimit] = useState(30);
  const [result, setResult] = useState<RunResult | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const { busy, run } = useAction();

  const body = (mode: "preview" | "ingest") => {
    const [kind, id] = recipeKey.split(":") as ["starter" | "saved", string];
    const c = cat.data?.sampleCities.find((x) => x.name.toLowerCase() === city.trim().toLowerCase());
    return { ...(kind === "starter" ? { starter: id } : { recipeId: id }), mode, query: { category: category.trim() || undefined, location: { text: city.trim() || undefined, ...(c && radius ? { lat: c.lat, lng: c.lng } : {}), radiusKm: radius }, limit } };
  };

  const points = useMemo(() => (result?.preview ?? []).map((p, i) => ({ p, i })).filter((x) => x.p.lat != null && x.p.lng != null).map(({ p, i }) => ({ id: String(i), lat: p.lat!, lng: p.lng!, label: p.name, score: p.score, tone: p.status })), [result]);
  const selected = sel != null ? result?.preview[Number(sel)] : null;

  return (
    <>
      <PageHead title="Lead finder" sub="Pick a recipe (a composition of connectors), preview what it finds, then add the good ones to your pipeline. Nothing is saved until you click Add." actions={<Link className="btn" href="/composer">Build a recipe →</Link>} />
      <Card>
        <form className="grid cols-4" onSubmit={(e) => { e.preventDefault(); run(async () => { const r = await post<RunResult>("/finder/run", body("preview")); setResult(r.data); setSel(null); }); }}>
          <Field label="Recipe">
            <select className="input" value={recipeKey} onChange={(e) => setRecipeKey(e.target.value)}>
              <optgroup label="Starters">{cat.data?.starters.map((s) => <option key={s.key} value={`starter:${s.key}`}>{s.name}</option>)}</optgroup>
              {!!saved.data?.length && <optgroup label="Saved">{saved.data.map((s) => <option key={s.id} value={`saved:${s.id}`}>{s.name}</option>)}</optgroup>}
            </select>
          </Field>
          <Field label="Category"><input className="input" list="cats" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="dentist, cafe, gym…" /><datalist id="cats">{[...(cat.data?.sampleCategories ?? []), ...(cat.data?.osmCategories ?? [])].filter((v, i, a) => a.indexOf(v) === i).map((c) => <option key={c} value={c} />)}</datalist></Field>
          <Field label="Location"><input className="input" list="cities" value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" /><datalist id="cities">{cat.data?.sampleCities.map((c) => <option key={c.key} value={c.name} />)}</datalist></Field>
          <div className="row" style={{ alignItems: "flex-end" }}>
            <Field label="Radius km"><input className="input" type="number" min={0.5} max={50} step={0.5} value={radius} onChange={(e) => setRadius(Number(e.target.value))} style={{ width: 90 }} /></Field>
            <Field label="Max"><input className="input" type="number" min={1} max={200} value={limit} onChange={(e) => setLimit(Number(e.target.value))} style={{ width: 80 }} /></Field>
            <Button variant="primary" type="submit" busy={busy}>Preview</Button>
          </div>
        </form>
        {cat.data && <p className="subtle" style={{ marginTop: 10 }}>Connectors: {cat.data.connectors.map((c) => <Badge key={c.id} tone={c.available ? "green" : undefined}>{c.id}{c.available ? "" : " (needs setup)"}</Badge>)} The offline sample connectors cover Austin, London, Berlin and Toronto.</p>}
      </Card>

      {!result ? <div style={{ marginTop: 16 }}><Card><Empty title="Nothing previewed yet" hint="Choose a recipe and press Preview. You'll see a map, scored results and a step-by-step trace." /></Card></div> : (
        <div className="grid" style={{ marginTop: 16 }}>
          <div className="grid cols-main">
            <Card title={`Map · ${points.length} located`}>
              <MapView points={points} selected={sel} onSelect={setSel} />
              <p className="subtle" style={{ marginTop: 8 }}>Dot size = score. <span style={{ color: "var(--accent)" }}>■</span> new <span style={{ color: "var(--amber)" }}>■</span> already in your CRM <span style={{ color: "var(--red)" }}>■</span> suppressed.</p>
            </Card>
            <div className="stack">
              <Card title="Run summary" actions={can("lead:write") && <Button variant="primary" size="sm" busy={busy} disabled={!!result.error || !result.found} onClick={() => run(async () => { const r = await post<RunResult>("/finder/run", body("ingest")); setResult(r.data); toast(`Added ${r.data.stats.created} new, merged ${r.data.stats.merged}, ${r.data.stats.signals} to inbox`); }, undefined)}>Add to pipeline</Button>}>
                <div className="row"><Badge tone="green">{result.stats.created} new</Badge><Badge tone="amber">{result.stats.merged} duplicates</Badge><Badge tone="red">{result.stats.suppressed} suppressed</Badge><Badge>{result.stats.signals} signals</Badge></div>
                <p className="subtle" style={{ marginTop: 8 }}>{result.found} raw results from connectors.</p>
              </Card>
              <Card title="Execution trace"><TracePanel trace={result.trace} error={result.error} /></Card>
            </div>
          </div>
          <div className="grid cols-main">
            <Card title="Results" pad={false}>
              <div className="table-wrap"><table className="table"><thead><tr><th>Business</th><th>Contact</th><th>Status</th><th style={{ textAlign: "right" }}>Score</th></tr></thead><tbody>
                {result.preview.map((p, i) => (
                  <tr key={i} onClick={() => setSel(String(i))} style={{ cursor: "pointer", background: sel === String(i) ? "var(--accent-soft)" : undefined }}>
                    <td><strong>{p.name}</strong><div className="subtle">{p.category} · {p.city}</div></td>
                    <td className="subtle">{p.email ?? "—"}<br />{p.phone ?? "—"}</td>
                    <td><Badge tone={p.status === "new" ? "green" : p.status === "duplicate" ? "amber" : p.status === "suppressed" ? "red" : undefined}>{p.status}</Badge></td>
                    <td style={{ textAlign: "right" }}><Score score={p.score} grade={p.grade} /></td>
                  </tr>
                ))}
                {!result.preview.length && <tr><td colSpan={4}><Empty title="No results" hint={result.error ?? "Try a different category or location."} /></td></tr>}
              </tbody></table></div>
            </Card>
            <Card title={selected ? selected.name : "Why this score?"}>
              {selected ? (
                <div className="stack">
                  <div className="stack">{selected.scoreBreakdown.map((b) => <div key={b.ruleId} className="row"><span className="grow">{b.label}</span><Badge tone={b.points >= 0 ? "green" : "red"}>{b.points > 0 ? "+" : ""}{b.points}</Badge></div>)}</div>
                  <p className="subtle">Source: <span className="mono">{selected.source.connector}</span>{selected.source.license && <> · {selected.source.license}</>}</p>
                  {selected.signalsDetail.map((s, i) => <p key={i} className="callout">“{s.text}” <br /><span className="subtle">{s.platform} @{s.handle} · intent {s.intent}: {s.matched.join(", ") || "no signals"}</span></p>)}
                </div>
              ) : <p className="subtle">Click a row or a map dot to see the score breakdown and data provenance.</p>}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
