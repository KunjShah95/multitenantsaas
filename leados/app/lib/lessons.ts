import type { Recipe } from "./types";

export interface Try { label: string; recipe: Recipe; query: { category?: string; location?: { text: string }; limit?: number }; show?: "trace" | "leads" | "signals" | "score" }
export interface Step { heading: string; body: string[]; code?: string; callout?: { tone?: "warn"; text: string }; tryIt?: Try }
export interface Lesson { slug: string; title: string; minutes: number; summary: string; steps: Step[]; goal: string }

const AUSTIN = { text: "Austin" };

export const LESSONS: Lesson[] = [
  {
    slug: "lead-lifecycle",
    title: "1. The life of a lead",
    minutes: 8,
    goal: "Follow one record from connector to scored lead.",
    summary: "Every lead walks through the same six doors. Learn them once and the whole system makes sense.",
    steps: [
      { heading: "Six doors, always in the same order", body: ["A connector emits a RawLead. LeadOS then runs it through: normalise → suppression check → dedupe → score → store → log activity.", "That single pipeline (ingestLeads in the backend) is used by the finder, CSV import, manual entry, capture forms, webhooks and social promotion. One door means one set of rules and one place to audit."], code: "RawLead ─▶ normalizeLead ─▶ isSuppressed ─▶ findDuplicate ─▶ scoreFacts ─▶ INSERT/MERGE ─▶ activity" },
      { heading: "Try it: preview one lead", body: ["Press run. The preview executes the whole pipeline in memory and writes nothing. Look at the first result's score breakdown."], tryIt: { label: "Preview dentists in Austin", recipe: { op: "limit", n: 5, of: { op: "source", connector: "sample.places" } }, query: { category: "dentist", location: AUSTIN }, show: "leads" } },
      { heading: "Provenance travels with the data", body: ["Each lead keeps a sources[] list: which connector, when, and under what licence. That is what lets you answer \"where did you get my details?\" in seconds."] },
    ],
  },
  {
    slug: "map-connectors",
    title: "2. Map connectors",
    minutes: 10,
    goal: "Understand what a map connector is and how they differ.",
    summary: "OpenStreetMap, Google Places and an offline sample all answer the same question in different ways.",
    steps: [
      { heading: "One interface, many maps", body: ["A connector is just: run(query, ctx) → Promise<RawLead[]>. The query is always the same shape (category, location, radius, limit), so connectors are interchangeable.", "sample.places is deterministic and offline. osm.overpass geocodes with Nominatim then queries Overpass for nearby POIs. google.places calls the Places API (New) text search with a field mask."], code: "interface Connector {\n  id: string; kind: 'map' | 'social' | 'composite' | 'http';\n  run(query: FinderQuery, ctx: ConnectorContext): Promise<RawLead[]>;\n}" },
      { heading: "Try it: the offline map connector", body: ["Run it, then open the Lead finder to see the same results on a map. Notice every lead has lat/lng and a synthetic-data licence."], tryIt: { label: "Cafes in Berlin", recipe: { op: "source", connector: "sample.places" }, query: { category: "cafe", location: { text: "Berlin" }, limit: 8 }, show: "leads" } },
      { heading: "Real maps need responsibility", body: ["OpenStreetMap data is ODbL, which requires attribution and a polite request rate. Google's terms limit how long you may store place data (place IDs are the exception). LeadOS records the licence on each lead so you can honour both."], callout: { tone: "warn", text: "osm.overpass needs outbound network access; if your environment blocks it the trace will show the error, and that is a useful lesson in fallbacks (lesson 3)." } },
    ],
  },
  {
    slug: "composition",
    title: "3. Composing connectors",
    minutes: 12,
    goal: "Combine sources with merge, fallback and pipe.",
    summary: "The map-connector idea: small pieces that snap together like function composition.",
    steps: [
      { heading: "Everything returns a Connector", body: ["merge(a, b) runs both in parallel and unions the results. fallback(a, b) uses b only if a throws or returns nothing. pipe(source, d1, d2) applies decorators left to right.", "Because the output of each is itself a Connector, you can nest them to any depth, just like f(g(h(x)))."], code: "const finder = pipe(\n  fallback(google, merge(osm, sample)),\n  dedupeLeads(), limit(25)\n);" },
      { heading: "Try it: fallback in action", body: ["Google Places has no API key here, so it fails. Watch the trace: the failure is recorded, the fallback moves on, and you still get leads."], tryIt: { label: "Google → sample fallback", recipe: { op: "fallback", of: [{ op: "source", connector: "google.places" }, { op: "source", connector: "sample.places" }] }, query: { category: "gym", location: { text: "London" }, limit: 6 }, show: "trace" } },
      { heading: "Try it: merge two sources", body: ["Merging the same connector twice doubles the raw count. Hold that thought for the next lesson."], tryIt: { label: "Merge sample + sample", recipe: { op: "merge", of: [{ op: "source", connector: "sample.places" }, { op: "source", connector: "sample.places" }] }, query: { category: "gym", location: { text: "London" }, limit: 6 }, show: "trace" } },
      { heading: "Your turn", body: ["Open the Connector composer, wrap a source in retry → cache → limit and run it. Each wrapper shows up in the trace."] },
    ],
  },
  {
    slug: "decorators",
    title: "4. Decorators: filter, limit, cache, retry",
    minutes: 8,
    goal: "Shape results and protect upstream APIs.",
    summary: "Decorators wrap a connector and change how it behaves without touching its code.",
    steps: [
      { heading: "Why decorators", body: ["retry smooths over flaky APIs. cache saves quota. rateLimit keeps you inside provider limits. filter and limit shape the output. tag and set annotate leads.", "Each is a function Connector → Connector, so you can reorder them. Order matters: cache(retry(x)) caches successes only; retry(cache(x)) retries cache misses."] },
      { heading: "Try it: filter then limit", body: ["Keep only gyms that have a phone number, then take the first four."], tryIt: { label: "Gyms with phone, max 4", recipe: { op: "limit", n: 4, of: { op: "filter", label: "has phone", where: [{ field: "hasPhone", op: "eq", value: true }], of: { op: "source", connector: "sample.places" } } }, query: { category: "gym", location: AUSTIN }, show: "trace" } },
    ],
  },
  {
    slug: "normalize-dedupe",
    title: "5. Normalising and de-duplicating",
    minutes: 10,
    goal: "See why the same business appears twice, and how LeadOS merges it.",
    summary: "Real data is messy. Clean it, derive keys, and match records without false merges.",
    steps: [
      { heading: "Normalise first", body: ["Phones become E.164 (+15125550142), websites become bare domains, names lose legal suffixes (\"Acme LLC\" → \"acme\"), social URLs become platform + handle.", "Normalising first is what makes comparison cheap: dedupe becomes set overlap on keys like d:acme.example, e:hi@acme.example, p:+1512…"] },
      { heading: "Strong keys vs fuzzy matching", body: ["Shared domain, email, phone or social handle is a strong match. Otherwise two records within ~300 m whose names score ≥ 0.9 on Jaro-Winkler are treated as the same place.", "A distance guard prevents false merges between two \"Smile Dental\" clinics in different cities."] },
      { heading: "Try it: same source twice, with and without dedupe", body: ["Run both and compare the Dedupe row in the trace: the count drops back to the real number of unique businesses."], tryIt: { label: "Merge ×2 then Dedupe", recipe: { op: "dedupe", of: { op: "merge", of: [{ op: "source", connector: "sample.places" }, { op: "source", connector: "sample.places" }] } }, query: { category: "salon", location: { text: "Toronto" }, limit: 10 }, show: "trace" } },
    ],
  },
  {
    slug: "scoring",
    title: "6. Explainable scoring",
    minutes: 8,
    goal: "Read a score and change the rules that produce it.",
    summary: "A score you can't explain is a score nobody trusts.",
    steps: [
      { heading: "Rules, not magic", body: ["score = baseline + sum(points of rules that match), clamped to 0–100. Each rule is a list of conditions (field, op, value) plus points. Grades: A ≥ 75, B ≥ 55, C ≥ 35, else D.", "Because the breakdown is stored with the lead, a rep can see exactly why a lead is hot."] },
      { heading: "Try it: inspect a breakdown", body: ["Run the preview and look at the score breakdown of the first lead. Then open Scoring, add a rule such as \"rating ≥ 4.5 → +20\", save, and watch every lead re-score."], tryIt: { label: "Score some accountants", recipe: { op: "limit", n: 3, of: { op: "source", connector: "sample.places" } }, query: { category: "accountant", location: AUSTIN }, show: "score" } },
    ],
  },
  {
    slug: "social-signals",
    title: "7. Social listening, responsibly",
    minutes: 10,
    goal: "Turn public intent into a lead without crossing a line.",
    summary: "Intent detection with plain regex, plus the ethics that make it acceptable.",
    steps: [
      { heading: "Signals are not leads", body: ["A social post that says \"anyone recommend a dentist?\" is a signal. LeadOS puts it in an inbox with an intent score and lets a human promote it, recording legitimate interest as the basis.", "Intent is regex weights you can read: need statements, recommendation requests, urgency, budget words add points; \"not looking\" and spam phrases subtract."] },
      { heading: "Try it: score intent", body: ["These posts are synthetic. See which phrases matched and how the score reflects them."], tryIt: { label: "Listen for dentist posts in Austin", recipe: { op: "source", connector: "sample.social" }, query: { category: "dentist", location: AUSTIN, limit: 8 }, show: "signals" } },
      { heading: "Real platforms", body: ["Use each platform's official API or inbound lead ads (a signed webhook, lesson 8). Do not scrape logged-in pages or private groups: it breaks terms, and often privacy law. For an official JSON search API, the http.json connector maps its fields to RawLead and is off until an operator allow-lists the host."], callout: { tone: "warn", text: "LeadOS ships synthetic social data on purpose, so you can learn the mechanics without touching real people." } },
    ],
  },
  {
    slug: "capture-and-compliance",
    title: "8. Capture, outreach and compliance",
    minutes: 12,
    goal: "Collect inbound leads safely and contact them respectfully.",
    summary: "Forms, signed webhooks, sequences, unsubscribe and erasure.",
    steps: [
      { heading: "Inbound capture", body: ["A capture form has a public key (pk_…). The embed posts JSON to /api/v1/public/forms/:key/submit. The server validates against the field definitions, rejects honeypot hits silently, requires consent when a statement is configured, optionally checks the Origin allow-list, and stores UTM attribution.", "For social lead ads or Zapier, use a webhook: the sender signs the raw body with HMAC-SHA256 and sends X-LeadOS-Signature. We compare in constant time."], code: "X-LeadOS-Signature: sha256=hex(HMAC_SHA256(secret, rawBody))" },
      { heading: "Outreach that behaves", body: ["Sequences run on a schedule. Before every email the engine re-checks suppression, do-not-contact and stage; replies, unsubscribes, and won/lost stages stop the sequence. Every email carries a signed one-click unsubscribe link."] },
      { heading: "Compliance by construction", body: ["Suppression values are stored only as hashes. Erasing a lead hard-deletes it and suppresses its email and phone, so it won't reappear on the next import. Open Compliance to try it."], callout: { text: "Exercise: create a form in Capture, submit the embed's preview, then find the lead and see its attribution, consent text and score breakdown." } },
    ],
  },
];
