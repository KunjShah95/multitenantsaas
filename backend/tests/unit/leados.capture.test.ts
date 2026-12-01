import { describe, it, expect } from "vitest";
import { CaptureError, DEFAULT_FIELDS, buildEmbedSnippet, normalizeWebhookPayload, signBody, submissionToLead, validateSubmission, verifySignature, unsubscribeSig, verifyUnsubscribe } from "../../src/leados/capture.js";
import { parseCsv, toCsv, csvCell } from "../../src/leados/csv.js";
import { renderTemplate, stepsSchema } from "../../src/leados/service/outreach.service.js";

describe("capture validation", () => {
  it("enforces required, type and drops unknown fields", () => {
    expect(() => validateSubmission(DEFAULT_FIELDS, { email: "a@b.co" })).toThrow(CaptureError);
    expect(() => validateSubmission(DEFAULT_FIELDS, { name: "A", email: "nope" })).toThrow(/valid email/);
    expect(() => validateSubmission(DEFAULT_FIELDS, { name: "A", email: "a@b.co", phone: "abc" })).toThrow(/valid phone/);
    const v = validateSubmission(DEFAULT_FIELDS, { name: " A ", email: "a@b.co", is_admin: "true" });
    expect(v).toEqual({ name: "A", email: "a@b.co" });
    expect(() => validateSubmission([{ name: "plan", label: "Plan", type: "select", required: true, options: ["a"] }], { plan: "b" })).toThrow(/invalid choice/);
  });
  it("maps answers to a lead, keeping custom answers in notes", () => {
    const { lead, contactName } = submissionToLead({ name: "Pat", email: "p@x.example", company: "X Ltd", message: "hi", budget: "5k" }, "capture:form", { nowIso: "2026-01-01T00:00:00Z" });
    expect(lead.name).toBe("X Ltd");
    expect(contactName).toBe("Pat");
    expect(lead.notes).toBe("hi\nbudget: 5k");
    expect(lead.source.connector).toBe("capture:form");
  });
});

describe("webhooks", () => {
  it("normalises flat and field_data payloads", () => {
    const a = normalizeWebhookPayload({ first_name: "Ann", last_name: "Lee", Email: "ann@x.example", phone_number: "+15125550100", platform: "Instagram", handle: "@AnnGym", consent: true, id: 7 });
    expect(a).toMatchObject({ platform: "instagram", handle: "anngym", consent: true, externalId: "7" });
    expect(a.values).toMatchObject({ name: "Ann Lee", email: "ann@x.example", phone: "+15125550100" });
    const b = normalizeWebhookPayload({ field_data: [{ name: "full_name", values: ["Bo"] }, { name: "email", values: ["not-an-email"] }, { name: "company_name", values: ["Bo Co"] }] });
    expect(b.values).toEqual({ name: "Bo", company: "Bo Co" });
    expect(() => normalizeWebhookPayload({ foo: 1 })).toThrow(CaptureError);
    expect(() => normalizeWebhookPayload("str")).toThrow();
  });
  it("verifies HMAC signatures in constant time and rejects tampering", () => {
    const body = Buffer.from('{"a":1}');
    const sig = signBody("s3cret", body);
    expect(verifySignature("s3cret", body, sig)).toBe(true);
    expect(verifySignature("s3cret", Buffer.from('{"a":2}'), sig)).toBe(false);
    expect(verifySignature("other", body, sig)).toBe(false);
    expect(verifySignature("s3cret", body, undefined)).toBe(false);
    expect(verifySignature("s3cret", body, "sha256=short")).toBe(false);
  });
  it("unsubscribe signatures bind tenant and lead", () => {
    const sig = unsubscribeSig("pepper", "t1", "l1");
    expect(verifyUnsubscribe("pepper", "t1", "l1", sig)).toBe(true);
    expect(verifyUnsubscribe("pepper", "t1", "l2", sig)).toBe(false);
    expect(verifyUnsubscribe("pepper", "t1", "l1", "x")).toBe(false);
  });
  it("embed snippet escapes labels and includes honeypot + consent", () => {
    const html = buildEmbedSnippet("https://api.example", "pk_abc", [{ name: "name", label: '<img src=x onerror=1>', type: "text", required: true }], "I <3 consent", "Thanks");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img");
    expect(html).toContain('name="_hp"');
    expect(html).toContain('name="consent"');
  });
});

describe("csv", () => {
  it("parses quotes, escaped quotes, CRLF and blank lines", () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\n\n1,2')).toEqual([["a", "b"], ["x, y", 'say "hi"'], ["1", "2"]]);
    expect(() => parseCsv("a\n".repeat(20), 5)).toThrow(/exceeds/);
  });
  it("neutralises formula injection and quotes when exporting", () => {
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("@x")).toBe("'@x");
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(toCsv(["h"], [["+cmd"]])).toBe("h\r\n'+cmd\r\n");
  });
});

describe("outreach templates", () => {
  it("renders merge fields and blanks unknown ones", () => {
    expect(renderTemplate("Hi {{ contact }} at {{name}} {{nope}}!", { contact: "Sam", name: "Acme" })).toBe("Hi Sam at Acme !");
  });
  it("validates step definitions", () => {
    expect(stepsSchema.safeParse([{ offsetDays: 0, channel: "email", body: "x" }]).success).toBe(true);
    expect(stepsSchema.safeParse([{ offsetDays: -1, channel: "email", body: "x" }]).success).toBe(false);
    expect(stepsSchema.safeParse([]).success).toBe(false);
  });
});
