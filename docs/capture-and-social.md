# Capture and social

## Forms
Create in **Capture** (`POST /api/v1/capture/forms`). You get a public key `pk_…` and an embed snippet. The snippet POSTs JSON to `POST /api/v1/public/forms/:key/submit`.

Server-side checks: field validation against the form definition (unknown fields dropped), hidden `_hp` honeypot (bots get a fake success and nothing is stored), consent required when `consentText` is set, optional `allowedOrigins`, per-IP rate limit, 20 kB body cap. Stored: lead (`primarySource=capture:form`, tags, `contactName`), consent basis `consent` + text + timestamp, UTM attribution (`utm_*`, page, referrer). Optional auto-enrolment into a sequence.

## Webhooks
`POST /api/v1/public/webhooks/:key` with `X-LeadOS-Signature: sha256=HMAC_SHA256(secret, rawBody)`. Accepts flat JSON or Meta-style `field_data: [{name, values}]`. Recognised keys: `full_name|name|first_name+last_name`, `email`, `phone|phone_number`, `company|company_name`, `website`, `city`, `message`, `platform`, `handle`, `consent`. Signature failures return 401 without touching the database. Keep the secret server-side only.

## Social signals
`sample.social` (or any social connector) emits records whose `signals[]` hold public posts. The ingest pipeline scores each post (`signals.ts`: regex weights for needs, recommendation requests, switching, budget, urgency, local intent; negative weights for "not looking" and spam) and stores it in `social_signals`. A person promotes a signal to a lead (basis: legitimate interest) or dismisses it.

### Ground rules
* Use official APIs, open data, inbound lead ads, or people contacting you. Do **not** scrape logged-in pages, private groups or profiles.
* Teaching data is synthetic by design.
* To plug in an official JSON search API, use `http.json` with a field map; the operator allow-lists the host and provides secrets as `CONNECTOR_SECRET_*` env vars.
