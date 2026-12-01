# API reference (v1)

Base `/api/v1`. Auth: `Authorization: Bearer <accessToken>` from `POST /auth/login` (`{email,password,organizationSlug?}`); `POST /auth/refresh` uses the HttpOnly refresh cookie. Live spec: `GET /api/v1/openapi.json`, UI at `/api/v1/docs`.

| Area | Endpoints | Permission |
| --- | --- | --- |
| Leads | `GET /leads` (q, stage, category, source, minScore, owner=me\|none\|uuid, sort=score\|created\|name, limit≤100, offset) · `POST /leads` · `GET/PATCH/DELETE /leads/:id` (`?erase=true`) · `POST /leads/:id/activities` · `POST /leads/:id/tasks` · `POST /leads/:id/rescore` · `POST /leads/auto-assign` · `POST /leads/import` · `GET /leads-export.csv` | lead:read / lead:write / lead:delete |
| Tasks | `GET /tasks?done=` · `POST /tasks/:id/complete` | lead:read / lead:write |
| Finder | `GET /finder/connectors` · `POST /finder/run` · `GET/POST /finder/recipes` · `PUT/DELETE /finder/recipes/:id` · `GET /finder/runs` | finder:run / finder:configure |
| Social | `GET /signals?status=` · `POST /signals/:id/promote\|dismiss` | lead:read / lead:write |
| Scoring | `GET /scoring` · `PUT /scoring` (re-scores all leads) | finder:configure |
| Capture | `GET/POST /capture/forms` · `PATCH/DELETE /capture/forms/:id` | capture:manage |
| Public | `GET /public/forms/:key` · `POST /public/forms/:key/submit` · `POST /public/webhooks/:key` · `GET/POST /public/unsubscribe` | none (rate limited) |
| Outreach | `GET/POST /sequences` · `PUT/DELETE /sequences/:id` · `POST /leads/:id/enroll` · `POST /outreach/run-due` | outreach:manage |
| Compliance | `GET/POST /compliance/suppressions` · `DELETE /compliance/suppressions/:id` | lead:read / compliance:manage |
| Insights | `GET /insights/overview` · `GET /audit` (admin) · `GET /events` (SSE) | report:view |

`POST /finder/run` body: `{ recipe | recipeId | starter, query: FinderQuery, mode: "preview"|"ingest", consentBasis?, tags? }` → `{ runId, found, stats:{created,merged,suppressed,skipped,signals}, trace[], error, preview[] }`.
