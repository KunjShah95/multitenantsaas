import type { TraceEntry } from "../lib/types";

export function TracePanel({ trace, error }: { trace: TraceEntry[]; error?: string | null }) {
  if (!trace.length) return <p className="subtle">Run something to see how each connector and decorator transformed the data.</p>;
  return (
    <div className="trace" aria-label="Execution trace">
      {trace.map((t, i) => (
        <div key={i} className={`trace-row ${t.error ? "err" : ""}`}>
          <span><strong>{t.label}</strong>{t.note && <span className="subtle"> · {t.note}</span>}{t.error && <span className="subtle" style={{ color: "var(--red-text)" }}> · {t.error}</span>}</span>
          <span className="subtle mono">{t.inCount != null ? `${t.inCount} →` : ""}</span>
          <span className="mono"><strong>{t.outCount}</strong></span>
          <span className="subtle mono">{t.ms}ms</span>
        </div>
      ))}
      {error && <p className="badge red" style={{ whiteSpace: "normal" }}>Run failed: {error}</p>}
    </div>
  );
}
