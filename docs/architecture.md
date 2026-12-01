# Architecture

```
 Next.js app (leados/)  ──HTTPS/JSON──▶  Express API (backend/)  ──▶  PostgreSQL (Neon) + RLS
   Dashboard · Finder · Composer           routes → services → repositories(Drizzle)
   Pipeline · Social · Capture             └─ leados/ core (pure TypeScript, no I/O)
   Outreach · Scoring · Learn                  connectors · normalize · dedupe · scoring · signals
```

## Layers

| Layer | Lives in | Rule |
| --- | --- | --- |
| **Core** | `backend/src/leados/*.ts`, `connectors/` | Pure functions and connector objects. No database, no Express. Everything is unit-tested with injected `fetch`, clock and sleep. |
| **Services** | `backend/src/leados/service/` | Take a tenant-scoped transaction and implement use-cases (`ingestLeads`, `runDueEnrollments`). |
| **Routes** | `backend/src/api/v1/*.routes.ts` | Validate with Zod, authorise, open a tenant transaction, call services, serialise the error envelope. |
| **Foundation** | `backend/src/{auth,db,shared,middleware}` | Tenancy, auth, audit, outbox, idempotency, rate limits, request IDs. |
| **Web** | `leados/app/` | Next.js App Router; in-memory access token + HttpOnly refresh cookie; every page calls the real API. |

## The one ingest pipeline

Every way a lead can enter (finder, CSV import, manual form, capture form, webhook, promoted social signal) goes through `ingestLeads()`:

```
RawLead → normalizeLead → isSuppressed → (signal-only? → inbox) → findDuplicate → scoreFacts → INSERT | MERGE → activity + outbox event
```

* **normalize**: phone → E.164, website → domain, name → comparable key, social URL → platform+handle, bad geo/rating dropped.
* **suppress**: SHA-256 hashes of email/domain/phone are checked first; suppressed contacts never enter.
* **signal-only**: records with social posts but no website/email/phone/geo are *signals*, held in an inbox until a person promotes them.
* **dedupe**: strong key overlap (domain, email, phone, social, name+city) via a GIN-indexed `dedupe_keys` array, else ≤300 m + Jaro-Winkler ≥ 0.9.
* **score**: baseline + matching rule points (per-tenant profile), stored with a breakdown.
* **events**: an `outbox_events` row is written and broadcast over SSE (`GET /api/v1/events`).

## Data model (tenant-scoped, RLS enforced)

`leads`, `lead_activities`, `lead_tasks`, `finder_recipes`, `finder_runs`, `capture_forms`, `social_signals`, `sequences`, `sequence_enrollments`, `suppressions`, `scoring_profiles`, plus the foundation tables (`organizations`, `users`, `memberships`, `sessions`, `invitations`, `audit_events`, `outbox_events`, `idempotency_keys`).
`capture_keys` (public key → tenant, webhook secret) is the single table deliberately **without** RLS: unauthenticated capture endpoints must resolve a tenant from a public key. It contains no personal data.

## Error envelope

`{ "error": { "code": "UNPROCESSABLE", "message": "…", "details": …, "requestId": "req_…" } }` with `x-request-id` on every response. Lists return `{ data, page }`.

## Local development

```sh
cd backend && cp ../.env.example .env && npm ci && npm run db:migrate && npm run db:seed && npm run dev   # :4000
cd leados  && npm ci && NEXT_PUBLIC_API_URL=http://localhost:4000 npm run dev                          # :3000
```
Sign in as `alice@acme.test` (admin), `bob@acme.test` (rep) or `erin@acme.test` (viewer); the demo password is in `backend/src/db/seed.ts`.
