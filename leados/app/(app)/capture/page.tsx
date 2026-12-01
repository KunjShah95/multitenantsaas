"use client";
import { useState } from "react";
import { API_URL, del, get, patch, post } from "../../lib/api";
import { useApp } from "../../lib/auth";
import { Badge, Button, Card, Empty, Field, Modal, PageHead, useAction, useLoad } from "../../components/ui";

interface Form { id: string; name: string; kind: "form" | "webhook"; active: boolean; submissionCount: number; consentText: string | null; allowedOrigins: string[]; publicKey: string; webhookSecret: string; webhookUrl: string; snippet: string | null; tags: string[]; sequenceId: string | null }

export default function Capture() {
  const { toast } = useApp();
  const forms = useLoad(async () => (await get<Form[]>("/capture/forms")).data);
  const seqs = useLoad(async () => (await get<Array<{ id: string; name: string }>>("/sequences")).data);
  const [open, setOpen] = useState<Form | null>(null);
  const [creating, setCreating] = useState(false);
  const { run } = useAction();
  const copy = (t: string) => navigator.clipboard.writeText(t).then(() => toast("Copied"), () => toast("Copy failed", "error"));
  return (
    <>
      <PageHead title="Capture" sub="Turn visitors and social lead ads into leads. Forms collect explicit consent, reject bots, record UTM attribution and drop straight into scoring and sequences." actions={<Button variant="primary" onClick={() => setCreating(true)}>New form or webhook</Button>} />
      <div className="grid cols-2">
        {forms.data?.map((f) => (
          <Card key={f.id} title={<>{f.name} <Badge tone={f.kind === "form" ? "blue" : "amber"}>{f.kind}</Badge></>} actions={<Badge tone={f.active ? "green" : undefined}>{f.active ? "live" : "paused"}</Badge>}>
            <div className="stack">
              <dl className="kv"><dt>Submissions</dt><dd><strong>{f.submissionCount}</strong></dd><dt>Public key</dt><dd className="mono">{f.publicKey}</dd><dt>Origins</dt><dd>{f.allowedOrigins.length ? f.allowedOrigins.join(", ") : "any (set an allow-list for production)"}</dd>{f.consentText && <><dt>Consent</dt><dd>“{f.consentText}”</dd></>}</dl>
              <div className="row"><Button size="sm" onClick={() => setOpen(f)}>{f.kind === "form" ? "Embed & test" : "Webhook setup"}</Button>
                <Button size="sm" onClick={() => run(async () => { await patch(`/capture/forms/${f.id}`, { active: !f.active }); forms.reload(); })}>{f.active ? "Pause" : "Resume"}</Button>
                <Button size="sm" variant="danger" onClick={() => { if (confirm(`Delete "${f.name}"? Its public key stops working.`)) run(async () => { await del(`/capture/forms/${f.id}`); forms.reload(); }); }}>Delete</Button></div>
            </div>
          </Card>
        ))}
      </div>
      {forms.data && !forms.data.length && <Card><Empty title="No capture points yet" hint="Create a form for your website or a webhook for social lead ads." /></Card>}
      {creating && <CreateModal sequences={seqs.data ?? []} onClose={() => { setCreating(false); forms.reload(); }} />}
      {open && (
        <Modal title={open.name} onClose={() => setOpen(null)}>
          {open.kind === "form" ? (
            <div className="stack">
              <p className="subtle">Paste this into any page. It posts JSON to <code>{API_URL}/api/v1/public/forms/…</code> — no backend needed on your site.</p>
              <pre aria-label="Embed snippet">{open.snippet}</pre>
              <Button onClick={() => copy(open.snippet ?? "")}>Copy snippet</Button>
              <h3>Live preview</h3>
              <iframe title="Form preview" sandbox="allow-scripts allow-forms" style={{ width: "100%", height: 340, border: "1px solid var(--line)", borderRadius: 8, background: "#fff" }} srcDoc={`<!doctype html><body style="font-family:system-ui;padding:12px"><style>label{display:block;margin:8px 0;font-size:13px}input,textarea{display:block;width:100%;padding:6px}</style>${open.snippet}`} />
            </div>
          ) : (
            <div className="stack">
              <p className="subtle">POST JSON to the URL below with header <code>X-LeadOS-Signature: sha256=HMAC_SHA256(secret, rawBody)</code>. Accepts flat JSON or Meta-style <code>field_data</code> arrays.</p>
              <Field label="Webhook URL"><input className="input mono" readOnly value={open.webhookUrl} /></Field>
              <Field label="Signing secret"><input className="input mono" readOnly value={open.webhookSecret} /></Field>
              <pre aria-label="curl example">{`BODY='{"full_name":"Pat Lee","email":"pat@example.com","company":"Lee Gym","platform":"instagram","handle":"@leegym","consent":true}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac '${open.webhookSecret}' | sed 's/^.* //')
curl -X POST '${open.webhookUrl}' -H 'Content-Type: application/json' -H "X-LeadOS-Signature: sha256=$SIG" -d "$BODY"`}</pre>
              <p className="callout">Never put the signing secret in browser code. Webhooks are for servers (Zapier, your backend, ad-platform integrations).</p>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}

function CreateModal({ onClose, sequences }: { onClose: () => void; sequences: Array<{ id: string; name: string }> }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"form" | "webhook">("form");
  const [consent, setConsent] = useState("I agree to be contacted about my enquiry.");
  const [origins, setOrigins] = useState("");
  const [seq, setSeq] = useState("");
  const { busy, run } = useAction();
  return (
    <Modal title="New capture point" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); run(async () => { await post("/capture/forms", { name, kind, consentText: kind === "form" && consent.trim() ? consent : null, allowedOrigins: origins.split(/[\s,]+/).filter(Boolean), sequenceId: seq || null }); onClose(); }, "Created"); }}>
        <Field label="Name"><input className="input" required value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Type"><select className="input" value={kind} onChange={(e) => setKind(e.target.value as "form")}><option value="form">Website form</option><option value="webhook">Signed webhook (social lead ads, Zapier)</option></select></Field>
        {kind === "form" && <><Field label="Consent statement (leave blank for none)"><input className="input" value={consent} onChange={(e) => setConsent(e.target.value)} /></Field>
          <Field label="Allowed origins (space/comma separated, e.g. https://example.com)"><input className="input" value={origins} onChange={(e) => setOrigins(e.target.value)} placeholder="https://your-site.com" /></Field></>}
        <Field label="Auto-enroll in sequence"><select className="input" value={seq} onChange={(e) => setSeq(e.target.value)}><option value="">None</option>{sequences.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <div className="row" style={{ justifyContent: "flex-end" }}><Button type="button" onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" busy={busy}>Create</Button></div>
      </form>
    </Modal>
  );
}
