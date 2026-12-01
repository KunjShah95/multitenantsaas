# LeadOS documentation

LeadOS is a multi-tenant **lead finder and capture OS** with a built-in course on how it works.

| Doc | Read it to… |
| --- | --- |
| [architecture.md](architecture.md) | Understand the layers, the one ingest pipeline, and the folder layout. |
| [connectors.md](connectors.md) | Learn the connector interface, composition (`pipe`, `merge`, `fallback`…), recipes, and how to write your own connector. |
| [capture-and-social.md](capture-and-social.md) | Embed forms, receive signed webhooks, and run social listening responsibly. |
| [security-and-compliance.md](security-and-compliance.md) | Tenancy/RLS, roles, threat model, consent, suppression, erasure. |
| [api.md](api.md) | Call the REST API (`/api/v1`). A live OpenAPI spec is served at `/api/v1/openapi.json`. |
| [teaching-guide.md](teaching-guide.md) | Run LeadOS as a course: lesson map, exercises, extension projects. |
| [testing-and-operations.md](testing-and-operations.md) | Run the tests, set up Postgres/Neon, deploy, schedule outreach. |
| [runbooks/](runbooks/) | Operational procedures (deploy/rollback, migration repair, outbox replay, session revocation, Neon backup/restore). |
