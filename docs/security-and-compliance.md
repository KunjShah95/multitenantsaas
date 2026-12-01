# Security and compliance

## Tenancy
Every tenant table has `tenant_id` and **forced row-level security** (`tenant_id = current_setting('app.tenant_id')`). Services run inside `withTenantTransaction`, which does `SET LOCAL app.tenant_id`. The runtime DB role must be `NOBYPASSRLS` and must not own tables. Cross-tenant IDs return `404`. Tests: `tests/integration/tenancy.test.ts`, plus isolation checks in `leados.test.ts`.

## Roles
| Role | Can |
| --- | --- |
| admin | everything, incl. delete/erase, audit log, members |
| manager | read/write leads, configure finder/scoring/capture/outreach, compliance |
| rep | read/write leads, run finder, outreach, reports |
| viewer | read leads and reports only |

## Threat notes (and the guard for each)
| Risk | Guard |
| --- | --- |
| SSRF via user-supplied connector URLs | `http.json` is off unless `HTTP_CONNECTOR_ALLOWED_HOSTS` is set; https only, no IPs/internal hosts/credentials, allow-list match, `redirect: error`, 10 s timeout. |
| Secret exfiltration through connector headers | Connectors receive a **whitelisted** env; header env refs must start with `CONNECTOR_SECRET_`. |
| Bot spam on public forms | Honeypot, origin allow-list, per-IP rate limit, body size cap, consent gate. |
| Forged webhooks | HMAC-SHA256 over the raw body, constant-time compare. |
| Forged unsubscribe links | HMAC over tenant+lead using `SESSION_PEPPER`; GET confirms, POST acts (RFC 8058 friendly). |
| CSV formula injection | Exports prefix `'` to cells starting with `= + - @`. |
| Recipe/DoS abuse | Zod-validated recipes, depth ≤ 8, ≤ 40 nodes, per-IP API rate limit, limits ≤ 200. |
| Prototype pollution in condition paths | `__proto__`/`constructor`/`prototype` segments are ignored. |
| Duplicate-key enumeration | Dedupe keys are internal and never returned by the API. |

## Compliance features
* **Provenance** on every lead (`sources[]` with connector, timestamp, licence).
* **Lawful basis** stored per lead with consent text and time.
* **Suppression list**: SHA-256 hashes only; checked on finder, import, manual, capture and sequence send; adding a value halts matching leads.
* **Unsubscribe** link in every email, which suppresses the address and stops sequences.
* **Erasure**: `DELETE /leads/:id?erase=true` hard-deletes and suppresses email and phone.
* **Audit trail** for create/update/import/erase/suppression/recipe/scoring changes.

This is engineering guidance, not legal advice. GDPR/PECR, CAN-SPAM, CASL and TCPA differ by country and by whether you contact businesses or individuals.
