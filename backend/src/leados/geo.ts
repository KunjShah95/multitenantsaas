export interface City {
  key: string;
  name: string;
  region: string;
  country: string;
  lat: number;
  lng: number;
}

/** Tiny built-in gazetteer so the offline connectors can geocode without a network. */
export const CITIES: City[] = [
  { key: "austin", name: "Austin", region: "TX", country: "US", lat: 30.2672, lng: -97.7431 },
  { key: "london", name: "London", region: "England", country: "GB", lat: 51.5072, lng: -0.1276 },
  { key: "berlin", name: "Berlin", region: "Berlin", country: "DE", lat: 52.52, lng: 13.405 },
  { key: "toronto", name: "Toronto", region: "ON", country: "CA", lat: 43.6532, lng: -79.3832 },
];

export function findCity(text: string | undefined): City | undefined {
  if (!text) return undefined;
  const t = text.toLowerCase();
  return CITIES.find((c) => t.includes(c.key));
}

const R = 6371;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
