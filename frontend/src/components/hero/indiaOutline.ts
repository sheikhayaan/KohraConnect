/**
 * Simplified accurate latitude/longitude boundary polygon for India
 * (full outline including Ladakh, Jammu & Kashmir, Gujarat, Kanyakumari,
 * East Coast, West Bengal, Sikkim, and all Northeast Seven Sisters)
 * plus exact Open-Meteo station coordinates matching integration/telemetry.py.
 */

export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface ProjectedStation {
  code: string;
  name: string;
  lat: number;
  lon: number;
  x: number;
  z: number;
  color: number;
  badgeClass: string;
}

// Reference center of India map in degrees (roughly central MP)
export const INDIA_CENTER_LAT = 22.8;
export const INDIA_CENTER_LON = 82.6;
// Degrees -> Three.js world units (slightly compressed vertically? No — true cos(22.8°) ratio!)
export const INDIA_SCALE = 1.48;
const COS_LAT = Math.cos((INDIA_CENTER_LAT * Math.PI) / 180);

export function projectLatLon(lat: number, lon: number): { x: number; z: number } {
  return {
    x: (lon - INDIA_CENTER_LON) * INDIA_SCALE * COS_LAT,
    z: -(lat - INDIA_CENTER_LAT) * INDIA_SCALE,
  };
}

/** Convert (lat, lon) to THREE.Shape 2D coords for ExtrudeGeometry rotated -PI/2 around X. */
export function projectLatLonToShape(lat: number, lon: number): { sx: number; sy: number } {
  return {
    sx: (lon - INDIA_CENTER_LON) * INDIA_SCALE * COS_LAT,
    sy: (lat - INDIA_CENTER_LAT) * INDIA_SCALE,
  };
}

/**
 * Counter-clockwise mainland India outline as [lat, lon] pairs.
 * Covers full official Indian cartographic extent from Kanyakumari (8.08°N)
 * to Ladakh/Karakoram (37.05°N) and Gujarat (68.18°E) to Arunachal (97.35°E).
 */
export const INDIA_OUTLINE_LATLON: ReadonlyArray<readonly [number, number]> = [
  // Gujarat — Kutch & Kathiawar (West)
  [23.72, 68.18],
  [22.92, 68.90],
  [22.42, 69.08],
  [21.62, 69.62],
  [20.72, 70.92],
  [21.45, 72.18],
  [22.25, 72.52],
  [21.65, 72.66],
  [20.42, 72.82],
  // Konkan, Goa, Karnataka & Malabar Coast
  [19.07, 72.84],
  [17.65, 73.12],
  [15.49, 73.80],
  [14.22, 74.45],
  [12.87, 74.84],
  [11.25, 75.77],
  [9.93, 76.26],
  [8.49, 76.94],
  // Kanyakumari (Southern Tip)
  [8.08, 77.55],
  // East Coast — Tamil Nadu, Andhra Pradesh, Odisha
  [9.28, 79.12],
  [10.78, 79.84],
  [11.94, 79.83],
  [13.08, 80.28],
  [14.45, 80.18],
  [15.88, 80.82],
  [16.32, 81.75],
  [17.05, 82.38],
  [17.68, 83.28],
  [18.88, 84.56],
  [19.80, 85.85],
  [20.72, 86.95],
  [21.55, 87.38],
  // West Bengal & Sundarbans Delta
  [21.65, 88.22],
  [22.02, 89.08],
  [22.62, 88.95],
  [23.58, 88.78],
  [24.62, 88.18],
  [25.25, 88.95],
  [26.15, 88.88],
  [26.55, 89.78],
  // Bangladesh-Assam border -> Meghalaya -> Tripura -> Mizoram
  [25.95, 89.88],
  [25.22, 90.08],
  [25.12, 91.28],
  [25.10, 92.35],
  [24.62, 92.22],
  [24.18, 91.42],
  [23.38, 91.22],
  [22.95, 91.62],
  [23.62, 91.88],
  [22.98, 92.32],
  [21.95, 92.95],
  [22.12, 93.32],
  // Manipur -> Nagaland -> Arunachal Pradesh (Northeast Seven Sisters)
  [23.85, 94.08],
  [24.95, 94.72],
  [26.12, 94.92],
  [26.95, 95.32],
  [27.28, 96.42],
  [27.88, 97.35],
  [28.58, 96.65],
  [29.18, 96.08],
  [29.40, 94.95],
  [28.88, 93.85],
  [27.95, 92.75],
  [27.80, 91.65],
  // Bhutan northern gap -> Sikkim -> Nepal border
  [26.82, 92.05],
  [26.72, 90.45],
  [26.75, 88.95],
  [27.25, 88.88],
  [28.12, 88.62],
  [27.92, 88.08],
  [27.08, 88.02],
  [26.42, 87.25],
  [26.55, 85.85],
  [27.18, 84.52],
  [27.58, 82.95],
  [28.25, 81.25],
  [28.92, 80.12],
  // Uttarakhand -> Himachal -> Ladakh & Aksai Chin
  [30.22, 80.98],
  [30.85, 80.02],
  [31.48, 78.92],
  [32.42, 78.78],
  [33.15, 79.48],
  [34.25, 79.72],
  [35.25, 79.92],
  [35.92, 79.32],
  [35.95, 77.82],
  [36.98, 75.55],
  [37.05, 74.12],
  [36.68, 72.58],
  // Jammu & Kashmir -> Punjab -> Rajasthan -> back to Gujarat
  [35.85, 72.55],
  [34.82, 73.32],
  [33.85, 73.78],
  [32.72, 74.45],
  [32.02, 74.52],
  [31.12, 74.38],
  [29.95, 73.35],
  [28.25, 71.92],
  [27.08, 69.55],
  [25.68, 70.25],
  [24.48, 70.85],
  [24.15, 69.18],
];

// Exact coordinates matching integration/telemetry.py STATION_COORDS
export const INDIA_STATIONS: ReadonlyArray<ProjectedStation> = [
  {
    code: 'NDLS',
    name: 'New Delhi',
    lat: 28.6431,
    lon: 77.2197,
    ...projectLatLon(28.6431, 77.2197),
    color: 0x38bdf8,
    badgeClass: 'border-sky-400/60 text-sky-200 bg-sky-950/85',
  },
  {
    code: 'CNB',
    name: 'Kanpur Central',
    lat: 26.4539,
    lon: 80.3510,
    ...projectLatLon(26.4539, 80.3510),
    color: 0xf43f5e,
    badgeClass: 'border-rose-400/65 text-rose-200 bg-rose-950/85',
  },
  {
    code: 'LKO',
    name: 'Lucknow',
    lat: 26.8318,
    lon: 80.9191,
    ...projectLatLon(26.8318, 80.9191),
    color: 0xf59e0b,
    badgeClass: 'border-amber-400/60 text-amber-200 bg-amber-950/85',
  },
  {
    code: 'PRYJ',
    name: 'Prayagraj Jn',
    lat: 25.4426,
    lon: 81.8295,
    ...projectLatLon(25.4426, 81.8295),
    color: 0xf59e0b,
    badgeClass: 'border-amber-400/60 text-amber-200 bg-amber-950/85',
  },
  {
    code: 'BSB',
    name: 'Varanasi Jn',
    lat: 25.3267,
    lon: 82.9862,
    ...projectLatLon(25.3267, 82.9862),
    color: 0x10b981,
    badgeClass: 'border-emerald-400/65 text-emerald-200 bg-emerald-950/85',
  },
  {
    code: 'PNBE',
    name: 'Patna Jn',
    lat: 25.6030,
    lon: 85.1376,
    ...projectLatLon(25.6030, 85.1376),
    color: 0x38bdf8,
    badgeClass: 'border-sky-400/60 text-sky-200 bg-sky-950/85',
  },
];

// Real corridor arcs requested: NDLS–CNB, CNB–BSB, NDLS–LKO, LKO–BSB, CNB–PRYJ, PRYJ–BSB, BSB–PNBE
export const INDIA_CORRIDOR_LINKS: ReadonlyArray<readonly [string, string, number]> = [
  ['NDLS', 'CNB', 0x38bdf8],
  ['CNB', 'BSB', 0xf43f5e],
  ['NDLS', 'LKO', 0xf59e0b],
  ['LKO', 'BSB', 0xf59e0b],
  ['CNB', 'PRYJ', 0xf59e0b],
  ['PRYJ', 'BSB', 0x10b981],
  ['BSB', 'PNBE', 0x38bdf8],
];
