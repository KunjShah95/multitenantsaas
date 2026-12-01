"use client";
import { useMemo, useState } from "react";

export interface MapPoint { id: string; lat: number; lng: number; label: string; score?: number; tone?: "new" | "duplicate" | "suppressed" | "signal" }

/**
 * Dependency-free map: an equirectangular projection onto SVG, scaled by cos(latitude) so
 * distances look right at city scale. (Teaching note: production maps use Web Mercator tiles.)
 */
export function MapView({ points, onSelect, selected }: { points: MapPoint[]; onSelect?: (id: string) => void; selected?: string | null }) {
  const [hover, setHover] = useState<MapPoint | null>(null);
  const view = useMemo(() => {
    if (!points.length) return null;
    const lats = points.map((p) => p.lat), lngs = points.map((p) => p.lng);
    const minLat = Math.min(...lats), maxLat = Math.max(...lats), minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
    const k = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180);
    const w = Math.max((maxLng - minLng) * k, 0.002), h = Math.max(maxLat - minLat, 0.002);
    const pad = 0.12, W = 1000, H = 625;
    const scale = Math.min((W * (1 - 2 * pad)) / w, (H * (1 - 2 * pad)) / h);
    const ox = (W - w * scale) / 2, oy = (H - h * scale) / 2;
    return { x: (lng: number) => ox + (lng - minLng) * k * scale, y: (lat: number) => oy + (maxLat - lat) * scale };
  }, [points]);
  if (!view) return <div className="map" style={{ display: "grid", placeItems: "center" }}><span className="subtle">No mappable results yet</span></div>;
  const color = (p: MapPoint) => (p.tone === "duplicate" ? "var(--amber)" : p.tone === "suppressed" ? "var(--red)" : p.tone === "signal" ? "var(--steel)" : "var(--accent)");
  return (
    <div className="map" role="img" aria-label={`Map of ${points.length} leads`}>
      <svg viewBox="0 0 1000 625" preserveAspectRatio="xMidYMid meet">
        {[1, 2, 3].map((i) => <line key={`h${i}`} x1="0" x2="1000" y1={(625 / 4) * i} y2={(625 / 4) * i} stroke="var(--line)" strokeDasharray="4 6" />)}
        {[1, 2, 3].map((i) => <line key={`v${i}`} y1="0" y2="625" x1={(1000 / 4) * i} x2={(1000 / 4) * i} stroke="var(--line)" strokeDasharray="4 6" />)}
        {points.map((p) => (
          <circle key={p.id} cx={view.x(p.lng)} cy={view.y(p.lat)} r={6 + (p.score ?? 30) / 10} fill={color(p)} fillOpacity={selected === p.id ? 1 : 0.62} stroke={selected === p.id ? "var(--ink)" : "var(--panel)"} strokeWidth={selected === p.id ? 3 : 1.5}
            style={{ cursor: onSelect ? "pointer" : "default" }} onMouseEnter={() => setHover(p)} onMouseLeave={() => setHover(null)} onClick={() => onSelect?.(p.id)} />
        ))}
      </svg>
      {hover && <div className="map-tip" style={{ left: `${(view.x(hover.lng) / 1000) * 100}%`, top: `${(view.y(hover.lat) / 625) * 100}%` }}>{hover.label}{hover.score != null && ` · ${hover.score}`}</div>}
    </div>
  );
}
