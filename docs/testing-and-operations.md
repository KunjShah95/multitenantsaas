# Testing and operations

## Tests (backend, Vitest)
```sh
cd backend
npm run typecheck && npm run lint
npm run test:unit        # pure core + connectors (mocked fetch/clock) — no DB
npm run test:contract    # error envelope, 401s, headers — no DB
npm run test:integration # needs Postgres; each run provisions fresh tenants, so it is repeatable
```
Integration setup: any Postgres 15+. Create a database, a non-superuser `app_runtime` role (`NOBYPASSRLS`; see `src/db/roles.sql`), set `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `RUNTIME_DATABASE_URL`, `JWT_ACCESS_SECRET`, `SESSION_PEPPER`, run `npm run db:migrate && npm run db:seed`, and `GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO app_runtime`.

Frontend: `cd leados && npm run typecheck && npm run build`.

## Postgres on Neon
Create a Neon project, use the **pooled** string for `DATABASE_URL` (API) and the **direct** string for `DATABASE_URL_UNPOOLED` (migrations/CI). Keep secrets out of Git. See `runbooks/07-neon-backup-restore.md`.

## Scheduling outreach
`POST /api/v1/outreach/run-due` processes due sequence steps for the caller's tenant. In production call it every few minutes from cron, a queue worker or a scheduled job per tenant. Email uses the console adapter until you implement `EmailAdapter` (`src/integrations/email`) for your provider; the unsubscribe link base is `PUBLIC_API_URL`.

## Config reference
`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `JWT_ACCESS_SECRET`, `SESSION_PEPPER`, `APP_ORIGIN` (CORS for the web app), `PUBLIC_API_URL`, optional `GOOGLE_PLACES_API_KEY`, `OSM_USER_AGENT`, `OVERPASS_URL`, `HTTP_CONNECTOR_ALLOWED_HOSTS`, `CONNECTOR_SECRET_*`. Frontend: `NEXT_PUBLIC_API_URL`.

## Production checklist
Distinct high-entropy secrets · runtime role without BYPASSRLS · `allowedOrigins` on every public form · allow-list only hosts you trust for `http.json` · real email provider + SPF/DKIM · a scheduler for `run-due` · error tracking · backups tested (runbook 07).
