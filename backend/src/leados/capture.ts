import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { RawLead, SocialPlatform } from "./types.js";
import { SOCIAL_PLATFORMS } from "./types.js";

export const FIELD_TYPES = ["text", "email", "phone", "textarea", "select"] as const;
export const RESERVED = ["name", "email", "phone", "company", "website", "city", "message"] as const;

export const formFieldSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/, "lowercase letters, digits, underscore"),
  label: z.string().min(1).max(80),
  type: z.enum(FIELD_TYPES),
  required: z.boolean().default(false),
  options: z.array(z.string().max(80)).max(20).optional(),
});
export type FormField = z.infer<typeof formFieldSchema>;

export const DEFAULT_FIELDS: FormField[] = [
  { name: "name", label: "Your name", type: "text", required: true },
  { name: "email", label: "Email", type: "email", required: true },
  { name: "phone", label: "Phone", type: "phone", required: false },
  { name: "company", label: "Company", type: "text", required: false },
  { name: "message", label: "How can we help?", type: "textarea", required: false },
];

export const newPublicKey = () => `pk_${randomBytes(18).toString("base64url")}`;
export const newWebhookSecret = () => `whsec_${randomBytes(24).toString("base64url")}`;

export class CaptureError extends Error {
  constructor(public readonly field: string | null, message: string) {
    super(message);
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Validate a submission against the form definition. Unknown fields are dropped, never stored. */
export function validateSubmission(fields: FormField[], body: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const raw = body[f.name];
    const v = typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : "";
    if (!v) {
      if (f.required) throw new CaptureError(f.name, `${f.label} is required`);
      continue;
    }
    const max = f.type === "textarea" ? 2000 : 300;
    if (v.length > max) throw new CaptureError(f.name, `${f.label} is too long`);
    if (f.type === "email" && !EMAIL_RE.test(v)) throw new CaptureError(f.name, `${f.label} must be a valid email`);
    if (f.type === "phone" && !/^[+()\d\s.-]{6,25}$/.test(v)) throw new CaptureError(f.name, `${f.label} must be a valid phone`);
    if (f.type === "select" && f.options && !f.options.includes(v)) throw new CaptureError(f.name, `${f.label} has an invalid choice`);
    out[f.name] = v;
  }
  return out;
}

/** Map validated answers onto a lead. Custom (non-reserved) answers are appended to notes. */
export function submissionToLead(values: Record<string, string>, connector: "capture:form" | "capture:webhook", extra: { url?: string; externalId?: string; social?: RawLead["social"]; nowIso: string; country?: string }): { lead: RawLead; contactName: string | null } {
  const person = values.name ?? null;
  const company = values.company ?? null;
  const custom = Object.entries(values).filter(([k]) => !(RESERVED as readonly string[]).includes(k)).map(([k, v]) => `${k}: ${v}`);
  const notes = [values.message, ...custom].filter(Boolean).join("\n") || undefined;
  const lead: RawLead = {
    name: company ?? person ?? values.email ?? "Unknown",
    email: values.email,
    phone: values.phone,
    website: values.website,
    city: values.city,
    country: extra.country,
    social: extra.social,
    notes,
    tags: ["inbound"],
    source: { connector, externalId: extra.externalId, url: extra.url, fetchedAt: extra.nowIso },
  };
  return { lead, contactName: company ? person : null };
}

/** Normalise the many shapes social/ads platforms POST at a webhook into flat answers. */
export function normalizeWebhookPayload(body: unknown): { values: Record<string, string>; platform?: SocialPlatform; handle?: string; consent: boolean; externalId?: string } {
  if (!body || typeof body !== "object") throw new CaptureError(null, "Payload must be a JSON object");
  const b = body as Record<string, unknown>;
  const flat: Record<string, string> = {};
  const fieldData = Array.isArray(b.field_data) ? b.field_data : Array.isArray(b.fields) ? b.fields : null;
  if (fieldData) {
    for (const f of fieldData) {
      if (f && typeof f === "object") {
        const o = f as { name?: unknown; values?: unknown; value?: unknown };
        const v = Array.isArray(o.values) ? o.values[0] : o.value;
        if (typeof o.name === "string" && (typeof v === "string" || typeof v === "number")) flat[o.name.toLowerCase()] = String(v);
      }
    }
  } else {
    for (const [k, v] of Object.entries(b)) if (typeof v === "string" || typeof v === "number") flat[k.toLowerCase()] = String(v);
  }
  const first = flat.first_name ?? "";
  const last = flat.last_name ?? "";
  const values: Record<string, string> = {};
  const name = flat.full_name ?? flat.name ?? ([first, last].filter(Boolean).join(" ") || undefined);
  const put = (k: string, v: string | undefined) => {
    if (v && v.trim()) values[k] = v.trim().slice(0, 1000);
  };
  put("name", name);
  put("email", flat.email ?? flat.work_email);
  put("phone", flat.phone ?? flat.phone_number ?? flat.mobile);
  put("company", flat.company ?? flat.company_name ?? flat.business_name);
  put("website", flat.website);
  put("city", flat.city);
  put("message", flat.message ?? flat.comments ?? flat.notes);
  if (values.email && !EMAIL_RE.test(values.email)) delete values.email;
  const platformRaw = typeof b.platform === "string" ? b.platform.toLowerCase() : undefined;
  const platform = platformRaw && (SOCIAL_PLATFORMS as readonly string[]).includes(platformRaw) ? (platformRaw as SocialPlatform) : undefined;
  const handle = typeof b.handle === "string" ? b.handle.replace(/^@/, "").toLowerCase().slice(0, 60) : undefined;
  const consent = b.consent === true || flat.consent === "true" || flat.consent === "yes";
  const externalId = typeof b.id === "string" || typeof b.id === "number" ? String(b.id).slice(0, 80) : typeof b.leadgen_id === "string" ? b.leadgen_id.slice(0, 80) : undefined;
  if (!values.email && !values.phone && !values.name) throw new CaptureError(null, "Payload had no recognisable name, email or phone");
  return { values, platform, handle, consent, externalId };
}

export function signBody(secret: string, raw: Buffer | string): string {
  return `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
}

export function verifySignature(secret: string, raw: Buffer, header: string | undefined): boolean {
  if (!header) return false;
  const expected = Buffer.from(signBody(secret, raw));
  const got = Buffer.from(header.trim());
  return expected.length === got.length && timingSafeEqual(expected, got);
}

// ── Unsubscribe tokens ────────────────────────────────────────────────────────
export const unsubscribeSig = (pepper: string, tenantId: string, leadId: string) => createHmac("sha256", pepper).update(`unsub:${tenantId}:${leadId}`).digest("hex");

export function verifyUnsubscribe(pepper: string, tenantId: string, leadId: string, sig: string): boolean {
  const a = Buffer.from(unsubscribeSig(pepper, tenantId, leadId));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ── Embeddable snippet ────────────────────────────────────────────────────────
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function buildEmbedSnippet(apiBase: string, publicKey: string, fields: FormField[], consentText: string | null, successMessage: string): string {
  const inputs = fields
    .map((f) => {
      const req = f.required ? " required" : "";
      const label = `<label>${esc(f.label)}`;
      if (f.type === "textarea") return `  ${label}<textarea name="${f.name}" rows="3"${req}></textarea></label>`;
      if (f.type === "select") return `  ${label}<select name="${f.name}"${req}>${(f.options ?? []).map((o) => `<option>${esc(o)}</option>`).join("")}</select></label>`;
      const type = f.type === "email" ? "email" : f.type === "phone" ? "tel" : "text";
      return `  ${label}<input name="${f.name}" type="${type}"${req}></label>`;
    })
    .join("\n");
  const consent = consentText ? `\n  <label><input type="checkbox" name="consent" required> ${esc(consentText)}</label>` : "";
  return `<form id="leados-${publicKey}" novalidate>
${inputs}${consent}
  <input name="_hp" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">
  <button type="submit">Send</button>
  <p role="status"></p>
</form>
<script>
(function(){
  var f=document.getElementById("leados-${publicKey}"),s=f.querySelector("[role=status]");
  f.addEventListener("submit",function(e){e.preventDefault();
    var d=Object.fromEntries(new FormData(f).entries());
    if(d.consent!==undefined)d.consent=true;
    d.utm=Object.fromEntries(new URLSearchParams(location.search));d.page=location.href;
    fetch(${JSON.stringify(`${apiBase}/api/v1/public/forms/${publicKey}/submit`)},{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d)})
    .then(function(r){return r.json()}).then(function(j){s.textContent=j.data?${JSON.stringify(successMessage)}:(j.error&&j.error.message)||"Something went wrong";if(j.data)f.reset()})
    .catch(function(){s.textContent="Network error"});
  });
})();
</script>`;
}
