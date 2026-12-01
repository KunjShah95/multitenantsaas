import Link from "next/link";
import { Logo } from "./components/shell";
import { Marquee, MovingBorderLink, Spotlight, TextGenerate } from "./components/fx";

const CONNECTORS = ["OpenStreetMap", "Google Places", "Sample places", "Social listening", "HTTP JSON", "CSV import", "Signed webhooks", "Embeddable forms", "merge()", "fallback()", "pipe()", "retry()", "cache()", "dedupe()"];
const STEPS = [["Normalise", "Phones, domains, names, handles"], ["Suppress", "Hashed do-not-contact check"], ["Dedupe", "Strong keys + geo fuzzy"], ["Score", "Rules with a visible why"], ["Store", "Tenant-isolated by RLS"], ["Log", "Activity, audit, live event"]];

function Preview() {
  const dots: Array<[number, number, number, boolean?]> = [[18, 30, 9], [34, 58, 12], [48, 24, 8], [58, 52, 14, true], [70, 34, 10], [80, 64, 9], [26, 74, 8], [64, 18, 7], [42, 44, 10]];
  return (
    <div className="win" aria-hidden="true">
      <div className="win-bar"><i /><i /><i /><span>leados / finder — fallback(google → osm → sample) · dedupe · limit(25)</span></div>
      <div className="win-body">
        <div className="map" style={{ aspectRatio: "16 / 9" }}>
          <svg viewBox="0 0 100 60" preserveAspectRatio="none" style={{ width: "100%", height: "100%" }}>
            {[1, 2, 3].map((i) => <line key={i} x1="0" x2="100" y1={i * 15} y2={i * 15} stroke="var(--line)" strokeDasharray="1 2" strokeWidth=".2" />)}
            {dots.map(([x, y, r, hot], i) => <circle key={i} cx={x} cy={y * 0.6} r={r / 6} fill={hot ? "var(--accent)" : "var(--blue)"} fillOpacity={hot ? 0.95 : 0.55} style={hot ? { filter: "drop-shadow(0 0 2px var(--accent))" } : undefined} />)}
          </svg>
        </div>
        <div className="trace">
          {[["Google Places", "0", "err"], ["OpenStreetMap", "23", ""], ["Fallback ×3", "23", ""], ["Dedupe", "21", ""], ["Limit 25", "21", ""]].map(([l, n, e]) => (
            <div key={l} className={`trace-row ${e}`} style={{ gridTemplateColumns: "1fr auto" }}><span>{l}{e && <span className="subtle" style={{ color: "var(--red-text)" }}> · no API key</span>}</span><strong className="mono">{n}</strong></div>
          ))}
          <div className="row" style={{ marginTop: 6 }}><span className="score A">84</span><span className="subtle">Harbor Smile Dental · email +15 · phone +10 · rating +8</span></div>
        </div>
      </div>
      <div className="win-fade" />
    </div>
  );
}

export default function Home() {
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="topbar lp-nav">
        <Logo />
        <nav className="topbar-right" aria-label="Site">
          <a className="btn ghost sm hide-sm" href="#features">Features</a>
          <a className="btn ghost sm hide-sm" href="#flow">How it works</a>
          <Link className="btn ghost sm" href="/signin?next=/learn">Learn</Link>
          <Link className="btn primary sm" href="/signin">Sign in</Link>
        </nav>
      </header>
      <main id="main">
        <Spotlight>
          <section className="lp-wrap lp-hero">
            <span className="pill"><i /> Open source · teaches as it runs</span>
            <h1><TextGenerate text="Find leads. Capture leads. Keep them clean." highlight="clean" /></h1>
            <p className="lede">A multi-tenant lead operating system you can read end to end: composable map and social connectors, inbound capture, explainable scoring, polite outreach — and eight lessons that run the real engine.</p>
            <div className="row" style={{ justifyContent: "center", gap: 14 }}>
              <MovingBorderLink href="/signin">Open the demo workspace →</MovingBorderLink>
              <Link className="btn lg" href="/signin?next=/learn">Start learning</Link>
            </div>
            <Preview />
          </section>
        </Spotlight>

        <div className="lp-wrap" style={{ marginTop: 20 }}><Marquee items={CONNECTORS} /></div>

        <section id="features" className="lp-wrap lp-section" aria-labelledby="f-h">
          <div className="kicker">Everything in one OS</div>
          <h2 id="f-h">Six jobs. One pipeline. Zero black boxes.</h2>
          <p className="sub">Every lead — found, imported, captured or promoted from social — walks through the same door, so the rules and the audit trail live in one place.</p>
          <div className="bento" style={{ marginTop: 32 }}>
            <article className="bento-cell span-4">
              <h3>Composable connectors</h3>
              <p>Maps, social and any JSON API snap together like function composition. One failing source never sinks the run, and every step shows up in the trace.</p>
              <pre className="viz" aria-label="Composition example">{`pipe(
  fallback(google, merge(osm, sample)),
  dedupeLeads(), limit(25)
)`}</pre>
            </article>
            <article className="bento-cell span-2">
              <h3>Explainable scores</h3><p>Every point is a rule you can read and edit.</p>
              <div className="viz stack" aria-hidden="true">{[["Reachable by email", 15], ["Has phone", 10], ["Rating 4.2+", 8], ["Buying intent 70+", 30]].map(([l, p]) => <div key={l} className="row"><span className="grow subtle">{l}</span><span className="badge green">+{p}</span></div>)}</div>
            </article>
            <article className="bento-cell span-2">
              <h3>Capture OS</h3><p>Forms with consent, honeypots and UTM attribution; HMAC-signed webhooks for lead ads.</p>
              <div className="viz stack" aria-hidden="true"><div className="input" style={{ opacity: .7 }} /><div className="input" style={{ opacity: .5 }} /><span className="btn primary sm" style={{ alignSelf: "flex-start" }}>Send</span></div>
            </article>
            <article className="bento-cell span-2">
              <h3>Social intent inbox</h3><p>Posts ranked by buying intent. A human decides who gets promoted.</p>
              <div className="viz stack" aria-hidden="true">{[92, 71, 38].map((v) => <div key={v} className="bar" style={{ height: 9 }}><i style={{ width: `${v}%`, background: v > 70 ? "var(--accent)" : "var(--faint)" }} /></div>)}</div>
            </article>
            <article className="bento-cell span-2">
              <h3>Outreach that behaves</h3><p>Stops on reply, unsubscribe or suppression. Always one click to opt out.</p>
              <div className="viz row" aria-hidden="true"><span className="badge blue">day 0 email</span><span className="badge">day 3 DM</span><span className="badge">day 6 call</span></div>
            </article>
            <article className="bento-cell span-3">
              <h3>Compliance by construction</h3><p>Provenance on every lead, lawful basis with consent text, hashed suppression, one-click erasure and an audit trail.</p>
              <div className="viz row" aria-hidden="true"><span className="badge green">SHA-256 suppression</span><span className="badge green">DSAR erase</span><span className="badge green">RLS tenancy</span></div>
            </article>
            <article className="bento-cell span-3">
              <h3>Built to teach</h3><p>Eight hands-on lessons. Each “Try it” runs a live, write-nothing preview so students watch normalise, dedupe and score happen.</p>
              <div className="viz"><Link className="btn sm" href="/signin?next=/learn">Browse the lessons →</Link></div>
            </article>
          </div>
        </section>

        <section id="flow" className="lp-wrap lp-section" aria-labelledby="s-h">
          <div className="kicker">The one pipeline</div>
          <h2 id="s-h">Six doors every lead walks through.</h2>
          <ol className="steps" style={{ listStyle: "none" }}>
            {STEPS.map(([t, d], i) => <li key={t} className="step"><b>{i + 1}</b><h3>{t}</h3><p>{d}</p></li>)}
          </ol>
        </section>

        <section className="lp-wrap lp-section">
          <div className="cta-band">
            <div className="grid-bg" aria-hidden="true" />
            <h2 style={{ margin: "0 auto", maxWidth: "18ch" }}>Run it, read it, then <span className="grad-text">make it yours.</span></h2>
            <p className="sub" style={{ margin: "14px auto 26px" }}>The sample world works offline — no keys, no network, no real people involved.</p>
            <MovingBorderLink href="/signin">Open the demo workspace →</MovingBorderLink>
          </div>
          <footer className="lp-foot"><span>LeadOS — find, capture, qualify, engage, comply.</span><span>Synthetic teaching data · not legal advice</span></footer>
        </section>
      </main>
    </>
  );
}
