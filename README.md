# LeadOS — find leads, capture leads, keep them clean

A multi-tenant **lead finder and capture OS** you can read end to end, with a built-in course.

* **Find** — composable map and social *connectors* (`pipe`, `merge`, `fallback`, `retry`, `cache`, `filter`, `dedupe`…): OpenStreetMap, Google Places, an offline sample world, synthetic social listening, and a guarded generic JSON-API connector. Build compositions visually in the **Connector composer**.
* **Capture** — embeddable consent-aware forms (honeypot, origin allow-list, UTM attribution) and HMAC-signed webhooks for social lead ads.
* **Qualify** — normalise → suppress → dedupe → **explainable score** → pipeline stages, tasks and activity timeline.
* **Engage** — sequences (email, call, DM tasks) that stop on reply/unsubscribe/suppression.
* **Stay compliant** — provenance on every lead, lawful basis + consent text, hashed suppression list, one-click unsubscribe, DSAR erasure, audit trail.
* **Learn** — eight lessons in the app whose "Try it" buttons run the real engine.

```
leados/    Next.js 16 web app (dashboard, finder, composer, pipeline, social, capture, outreach, scoring, compliance, learn)
backend/   Express + Drizzle + PostgreSQL (RLS multi-tenancy) — API and the pure-TypeScript LeadOS core in src/leados/
docs/      architecture · connectors · capture & social · security · API · teaching guide · ops
```

## Quick start

```sh
# 1. API (needs Postgres; Neon works — see docs/testing-and-operations.md)
cd backend && cp ../.env.example .env        # fill DATABASE_URL(s) + two generated secrets
npm ci && npm run db:migrate && npm run db:seed && npm run dev      # http://localhost:4000

# 2. Web
cd ../leados && npm ci && NEXT_PUBLIC_API_URL=http://localhost:4000 npm run dev   # http://localhost:3000
```

Sign in as `alice@acme.test` (admin), `bob@acme.test` (rep) or `erin@acme.test` (viewer) — demo password in `backend/src/db/seed.ts`. The offline sample connectors work with no keys or network; they cover Austin, London, Berlin and Toronto.

## Scripts (backend)

| Script | Purpose |
| --- | --- |
| `npm run dev` / `start` | Run the API (`tsx`) |
| `npm run typecheck` · `lint` · `build` | Static checks / compile |
| `npm run test:unit` · `test:contract` | No database needed |
| `npm run test:integration` | Needs Postgres; provisions fresh tenants per run |
| `npm run db:migrate` · `db:seed` | Apply migrations / demo data |
| `npm run build:openapi` | Emit `dist/openapi.json` (also served at `/api/v1/openapi.json`) |

## Data, ethics and licences

Teaching data is synthetic (`.example` domains, fictional phone ranges). Real connectors carry their licence onto each lead (OSM: ODbL; Google: platform terms). LeadOS does not scrape logged-in social content; social data enters via official APIs, inbound lead ads, or people contacting you. See [docs/security-and-compliance.md](docs/security-and-compliance.md). Not legal advice.

## History

This codebase began as DealFlow360, a quote-to-cash SaaS. Its tenancy, auth, RLS, audit, outbox and rate-limit foundation is reused unchanged; the quoting, billing, orders and customer-portal domains were removed (see git history, and migration `0015_leados_drop_quoting.sql`).
