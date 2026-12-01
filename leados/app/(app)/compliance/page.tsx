"use client";
import { useState } from "react";
import { del, get, post } from "../../lib/api";
import { useApp } from "../../lib/auth";
import { Badge, Button, Card, Empty, Field, PageHead, timeAgo, useAction, useLoad } from "../../components/ui";

interface Sup { id: string; kind: string; reason: string; createdAt: string; ref: string }

export default function Compliance() {
  const { can } = useApp();
  const list = useLoad(async () => (await get<Sup[]>("/compliance/suppressions")).data);
  const audit = useLoad(async () => { try { return (await get<Array<{ id: string; action: string; entityType: string; createdAt: string }>>("/audit")).data; } catch { return []; } });
  const [kind, setKind] = useState("email");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("asked to stop");
  const { busy, run } = useAction();
  const manage = can("compliance:manage");
  return (
    <>
      <PageHead title="Compliance" sub="Trust is a feature. LeadOS stores where every lead came from, why you may contact them, and keeps a hashed do-not-contact list that every import, capture and finder run is checked against." />
      <div className="grid cols-main">
        <div className="stack">
          <Card title="Suppression list" pad={false}>
            {manage && <form className="row" style={{ padding: 14, borderBottom: "1px solid var(--line-subtle)" }} onSubmit={(e) => { e.preventDefault(); run(async () => { await post("/compliance/suppressions", { kind, value, reason }); setValue(""); list.reload(); }, "Added. Matching leads are now do-not-contact."); }}>
              <select aria-label="Kind" className="input" style={{ width: 110 }} value={kind} onChange={(e) => setKind(e.target.value)}><option>email</option><option>domain</option><option>phone</option></select>
              <input aria-label="Value" className="input grow" required placeholder={kind === "email" ? "person@company.com" : kind === "domain" ? "company.com" : "+15125550100"} value={value} onChange={(e) => setValue(e.target.value)} />
              <input aria-label="Reason" className="input" style={{ width: 160 }} value={reason} onChange={(e) => setReason(e.target.value)} />
              <Button variant="primary" type="submit" busy={busy}>Suppress</Button>
            </form>}
            <div className="table-wrap"><table className="table"><thead><tr><th>Type</th><th>Reference</th><th>Reason</th><th>Added</th><th /></tr></thead><tbody>
              {list.data?.map((s) => <tr key={s.id}><td><Badge>{s.kind}</Badge></td><td className="mono subtle">{s.ref}…</td><td>{s.reason}</td><td className="subtle">{timeAgo(s.createdAt)}</td><td>{manage && <Button size="sm" variant="ghost" onClick={() => run(async () => { await del(`/compliance/suppressions/${s.id}`); list.reload(); })}>Remove</Button>}</td></tr>)}
              {list.data && !list.data.length && <tr><td colSpan={5}><Empty title="Nobody suppressed" /></td></tr>}
            </tbody></table></div>
            <p className="subtle" style={{ padding: 14 }}>Values are stored as one-way SHA-256 hashes, so you can keep honouring an opt-out without keeping the person's data.</p>
          </Card>
          <Card title="Recent audit trail">
            <div className="stack">{audit.data?.slice(0, 12).map((a) => <div key={a.id} className="row"><Badge>{a.action}</Badge><span className="subtle">{a.entityType}</span><span className="grow" /><span className="subtle">{timeAgo(a.createdAt)}</span></div>)}{audit.data && !audit.data.length && <p className="subtle">Audit trail is visible to admins.</p>}</div>
          </Card>
        </div>
        <div className="stack">
          <Card title="Built-in guard rails"><ul className="stack" style={{ paddingLeft: 18 }}>
            <li><strong>Provenance</strong>: every lead lists its source connector and data licence.</li>
            <li><strong>Lawful basis</strong>: business listing, legitimate interest, consent or contract — stored with consent text and timestamp.</li>
            <li><strong>One-click unsubscribe</strong> in every email, signed so it can't be forged.</li>
            <li><strong>Erasure (DSAR)</strong>: Erase on a lead hard-deletes it and suppresses its email and phone.</li>
            <li><strong>No scraping</strong>: connectors use official or open APIs. Social posts stay in an inbox until a human promotes them.</li>
            <li><strong>Bot-resistant capture</strong>: honeypot, origin allow-list and per-IP rate limits.</li>
          </ul></Card>
          <Card title="Not legal advice"><p className="subtle">Rules differ by country (GDPR/PECR, CAN-SPAM, CASL, TCPA…). Cold email and calls to individuals are regulated more strictly than B2B contact with business addresses. Take advice before sending at scale.</p></Card>
        </div>
      </div>
    </>
  );
}
