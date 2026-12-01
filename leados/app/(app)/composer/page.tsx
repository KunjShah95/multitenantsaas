"use client";
import { useState } from "react";
import { del, get, post, put } from "../../lib/api";
import { useApp } from "../../lib/auth";
import { Badge, Button, Card, Field, PageHead, useAction, useLoad } from "../../components/ui";
import { TracePanel } from "../../components/trace";
import type { Catalog, Recipe, RunResult } from "../../lib/types";

const WRAPPERS = ["dedupe", "filter", "tag", "set", "limit", "retry", "cache", "rateLimit"] as const;
const DOCS: Record<string, string> = {
  source: "A leaf: one connector produces raw leads.",
  merge: "Runs children in parallel and unions results. One child failing doesn't sink the rest.",
  fallback: "Tries children in order; uses the first that returns results.",
  dedupe: "Collapses duplicates (domain, email, phone, social, name+geo) and fills gaps.",
  filter: "Keeps leads matching all conditions, e.g. hasPhone = true.",
  tag: "Adds tags to every lead.",
  set: "Overrides category/country/city — a field-mapping step.",
  limit: "Caps the number of leads.",
  retry: "Re-runs on failure with exponential backoff.",
  cache: "Memoises results for N seconds to save API quota.",
  rateLimit: "Enforces a minimum gap between calls.",
};

type Node = Recipe & { of?: Node | Node[] };
const defaultFor = (op: string, inner?: Node): Node => {
  switch (op) {
    case "merge": case "fallback": return { op, of: inner ? [inner] : [{ op: "source", connector: "sample.places" }] };
    case "filter": return { op, of: inner!, where: [{ field: "hasEmail", op: "eq", value: true }] };
    case "tag": return { op, of: inner!, tags: ["campaign"] };
    case "set": return { op, of: inner!, fields: { category: "" } };
    case "limit": return { op, of: inner!, n: 25 };
    case "retry": return { op, of: inner!, attempts: 3 };
    case "cache": return { op, of: inner!, ttlSeconds: 300 };
    case "rateLimit": return { op, of: inner!, minIntervalMs: 500 };
    default: return { op: "dedupe", of: inner! };
  }
};

function NodeEditor({ node, onChange, onRemove, connectors, depth = 0 }: { node: Node; onChange: (n: Node) => void; onRemove?: () => void; connectors: string[]; depth?: number }) {
  const children = Array.isArray(node.of) ? node.of : node.of ? [node.of] : [];
  const setChild = (i: number, c: Node) => onChange({ ...node, of: Array.isArray(node.of) ? node.of.map((x, j) => (j === i ? c : x)) : c });
  const num = (k: string, label: string, min = 0, max = 100000) => <Field label={label}><input className="input" type="number" min={min} max={max} value={Number(node[k] ?? 0)} onChange={(e) => onChange({ ...node, [k]: Number(e.target.value) })} /></Field>;
  return (
    <div className="node">
      <div className="row"><span className="node-op">{node.op}</span><span className="subtle grow">{DOCS[node.op]}</span>
        {depth > 0 || onRemove ? <Button size="sm" variant="ghost" onClick={onRemove} aria-label={`Remove ${node.op}`}>✕</Button> : null}
      </div>
      {node.op === "source" && <Field label="Connector"><select className="input" value={String(node.connector)} onChange={(e) => onChange({ ...node, connector: e.target.value })}>{connectors.map((c) => <option key={c}>{c}</option>)}</select></Field>}
      {node.op === "source" && node.connector === "http.json" && <Field label="Params (JSON)"><textarea className="input mono" rows={4} defaultValue={JSON.stringify(node.params ?? { url: "https://api.example.org/businesses", itemsPath: "data", fieldMap: { name: "title" } }, null, 2)} onBlur={(e) => { try { onChange({ ...node, params: JSON.parse(e.target.value) }); } catch { /* keep */ } }} /></Field>}
      {node.op === "limit" && num("n", "Max leads", 1, 200)}
      {node.op === "retry" && num("attempts", "Attempts", 1, 5)}
      {node.op === "cache" && num("ttlSeconds", "TTL seconds", 1, 3600)}
      {node.op === "rateLimit" && num("minIntervalMs", "Min gap (ms)", 0, 10000)}
      {node.op === "tag" && <Field label="Tags (comma separated)"><input className="input" value={((node.tags as string[]) ?? []).join(",")} onChange={(e) => onChange({ ...node, tags: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) })} /></Field>}
      {node.op === "set" && <div className="grid cols-3">{(["category", "city", "country"] as const).map((k) => <Field key={k} label={k}><input className="input" value={String((node.fields as Record<string, string>)?.[k] ?? "")} onChange={(e) => { const f = { ...(node.fields as Record<string, string>), [k]: e.target.value }; if (!e.target.value) delete f[k]; onChange({ ...node, fields: f }); }} /></Field>)}</div>}
      {node.op === "filter" && <FilterEditor node={node} onChange={onChange} />}
      {children.length > 0 && <div className="node-children">
        {children.map((c, i) => <NodeEditor key={i} depth={depth + 1} node={c} connectors={connectors} onChange={(n) => setChild(i, n)}
          onRemove={Array.isArray(node.of) ? (node.of.length > 1 ? () => onChange({ ...node, of: (node.of as Node[]).filter((_, j) => j !== i) }) : undefined) : () => onChange(c.of && !Array.isArray(c.of) ? (c.of as Node) : c)} />)}
        {Array.isArray(node.of) && <Button size="sm" onClick={() => onChange({ ...node, of: [...(node.of as Node[]), { op: "source", connector: "sample.places" }] })}>+ Add source</Button>}
      </div>}
      <div className="row"><span className="subtle">Wrap with:</span>{WRAPPERS.map((w) => <Button key={w} size="sm" variant="ghost" onClick={() => onChange(defaultFor(w, node))}>{w}</Button>)}
        {node.op === "source" && <Button size="sm" variant="ghost" onClick={() => onChange(defaultFor("fallback", node))}>fallback</Button>}{node.op === "source" && <Button size="sm" variant="ghost" onClick={() => onChange(defaultFor("merge", node))}>merge</Button>}</div>
    </div>
  );
}

function FilterEditor({ node, onChange }: { node: Node; onChange: (n: Node) => void }) {
  const w = ((node.where as Array<{ field: string; op: string; value?: unknown }>) ?? [])[0] ?? { field: "hasEmail", op: "eq", value: true };
  const set = (p: Partial<typeof w>) => onChange({ ...node, where: [{ ...w, ...p }] });
  return <div className="grid cols-3">
    <Field label="Field"><select className="input" value={w.field} onChange={(e) => set({ field: e.target.value })}>{["hasEmail", "hasPhone", "hasWebsite", "rating", "reviewCount", "category", "city", "country", "tags"].map((f) => <option key={f}>{f}</option>)}</select></Field>
    <Field label="Operator"><select className="input" value={w.op} onChange={(e) => set({ op: e.target.value })}>{["eq", "neq", "gte", "lte", "contains", "exists", "missing"].map((f) => <option key={f}>{f}</option>)}</select></Field>
    <Field label="Value"><input className="input" value={String(w.value ?? "")} onChange={(e) => { const v = e.target.value; set({ value: v === "true" ? true : v === "false" ? false : v !== "" && !isNaN(Number(v)) ? Number(v) : v }); }} /></Field>
  </div>;
}

export default function Composer() {
  const { can } = useApp();
  const cat = useLoad(async () => (await get<Catalog>("/finder/connectors")).data);
  const saved = useLoad(async () => (await get<Array<{ id: string; name: string; recipe: Recipe }>>("/finder/recipes")).data);
  const [tree, setTree] = useState<Node>({ op: "dedupe", of: { op: "merge", of: [{ op: "source", connector: "sample.places" }, { op: "source", connector: "osm.overpass" }] } });
  const [name, setName] = useState("My recipe");
  const [category, setCategory] = useState("cafe");
  const [city, setCity] = useState("Austin");
  const [res, setRes] = useState<RunResult | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const { busy, run } = useAction();
  const connectors = [...(cat.data?.connectors.map((c) => c.id) ?? []), "http.json"].filter((v, i, a) => a.indexOf(v) === i);
  return (
    <>
      <PageHead title="Connector composer" sub="Build a lead source out of small pieces. Every node is a connector, and decorators like dedupe, retry and cache wrap other connectors, exactly like function composition." />
      <div className="grid cols-main">
        <div className="stack">
          <Card title="Recipe"><NodeEditor node={tree} onChange={setTree} connectors={connectors} /></Card>
          <Card title="As JSON (what gets stored and sent to the API)"><pre aria-label="Recipe JSON">{JSON.stringify(tree, null, 2)}</pre></Card>
        </div>
        <div className="stack">
          <Card title="Try it">
            <div className="stack">
              <Field label="Category"><input className="input" value={category} onChange={(e) => setCategory(e.target.value)} /></Field>
              <Field label="City"><input className="input" value={city} onChange={(e) => setCity(e.target.value)} /></Field>
              <Button variant="primary" busy={busy} onClick={() => run(async () => setRes((await post<RunResult>("/finder/run", { recipe: tree, mode: "preview", query: { category, location: { text: city }, limit: 40 } })).data))}>Run preview</Button>
              {res && <><div className="row"><Badge tone="green">{res.stats.created} new</Badge><Badge tone="amber">{res.stats.merged} dup</Badge><Badge>{res.found} found</Badge></div><TracePanel trace={res.trace} error={res.error} /></>}
            </div>
          </Card>
          {can("finder:configure") && <Card title="Save">
            <div className="stack"><Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
              <div className="row"><Button busy={busy} onClick={() => run(async () => { const r = savedId ? await put<{ id: string }>(`/finder/recipes/${savedId}`, { name, recipe: tree }) : await post<{ id: string }>("/finder/recipes", { name, recipe: tree }); setSavedId(r.data.id); saved.reload(); }, "Recipe saved")}>{savedId ? "Update" : "Save recipe"}</Button>{savedId && <Button variant="ghost" onClick={() => setSavedId(null)}>Save as new</Button>}</div></div>
          </Card>}
          <Card title="Saved recipes"><div className="stack">{saved.data?.map((r) => <div key={r.id} className="row"><button className="btn ghost sm grow" style={{ justifyContent: "flex-start" }} onClick={() => { setTree(r.recipe as Node); setName(r.name); setSavedId(r.id); }}>{r.name}</button>{can("finder:configure") && <Button size="sm" variant="ghost" aria-label={`Delete ${r.name}`} onClick={() => run(async () => { await del(`/finder/recipes/${r.id}`); if (savedId === r.id) setSavedId(null); saved.reload(); })}>✕</Button>}</div>)}{saved.data && !saved.data.length && <p className="subtle">None yet.</p>}</div></Card>
          <Card title="Starters"><div className="stack">{cat.data?.starters.map((s) => <button key={s.key} className="btn sm" style={{ justifyContent: "flex-start" }} onClick={() => { setTree(s.recipe as Node); setName(s.name); setSavedId(null); }} title={s.description}>{s.name}</button>)}</div></Card>
        </div>
      </div>
    </>
  );
}
