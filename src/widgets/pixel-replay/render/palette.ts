/**
 * The pixel palette — used only inside the canvas. A small fixed set of colours per theme, so the
 * track reads as 16-bit art: light theme = day race, dark theme = night race (lit asphalt, dark
 * grass). The UI around the canvas uses the site's tokens, never these.
 */
export interface PixelPalette {
  grass: [string, string, string]; // mowed stripes A / B, noise
  grassDark: string;
  asphalt: [string, string]; // base, noise
  asphaltRunoff: string;
  line: string;
  kerbRed: string;
  kerbWhite: string;
  gravel: [string, string];
  pit: string;
  fence: string;
  fencePost: string;
  tree: [string, string, string]; // canopy dark / mid / light
  standRoof: string;
  standSeat: [string, string];
  crowd: [string, string, string];
  shadow: string; // car shadow, rgba
  labelBg: string;
  labelText: string;
  leader: string;
  trailAlpha: number;
  hud: string;
  hudText: string;
}

export const DAY: PixelPalette = {
  grass: ['#4f9a3a', '#5aa842', '#467f33'],
  grassDark: '#3a6c2b',
  asphalt: ['#5b5e66', '#53565d'],
  asphaltRunoff: '#6a6d74',
  line: '#f4f4f1',
  kerbRed: '#d8202f',
  kerbWhite: '#f4f4f1',
  gravel: ['#d8c79a', '#c9b682'],
  pit: '#676a71',
  fence: '#2f333a',
  fencePost: '#9aa0a8',
  tree: ['#2c5a25', '#3c7a2f', '#5c9d43'],
  standRoof: '#c9ccd2',
  standSeat: ['#2f5fa8', '#3a6fbf'],
  crowd: ['#e8d2b0', '#c0392b', '#f1c40f'],
  shadow: 'rgba(0,0,0,0.35)',
  labelBg: '#15151e',
  labelText: '#f4f4f1',
  leader: '#f6c500',
  trailAlpha: 0.9,
  hud: 'rgba(21,21,30,0.78)',
  hudText: '#f4f4f1',
};

export const NIGHT: PixelPalette = {
  grass: ['#1f3a1c', '#244320', '#1a3118'],
  grassDark: '#142713',
  asphalt: ['#3b3e45', '#35383e'],
  asphaltRunoff: '#44474e',
  line: '#e9e9e4',
  kerbRed: '#b91c2b',
  kerbWhite: '#dcdcd6',
  gravel: ['#8a7d5e', '#7c7053'],
  pit: '#45484f',
  fence: '#111317',
  fencePost: '#5d636b',
  tree: ['#0f2410', '#183318', '#24472a'],
  standRoof: '#5f646c',
  standSeat: ['#1f3f74', '#284c86'],
  crowd: ['#8e7f69', '#7a2a24', '#9a8320'],
  shadow: 'rgba(0,0,0,0.5)',
  labelBg: '#0e1013',
  labelText: '#f4f4f1',
  leader: '#f6c500',
  trailAlpha: 1,
  hud: 'rgba(14,16,19,0.82)',
  hudText: '#f4f4f1',
};

/** "#rrggbb" → 0xAABBGGRR for direct Uint32 writes into ImageData (little-endian). */
export function abgr(hex: string, alpha = 255) {
  const v = parseInt(hex.slice(1), 16);
  const r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
  return ((alpha << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

/** Compound colours as on the real tyre walls. */
export const COMPOUND_COLOR: Record<string, string> = {
  SOFT: '#e10600',
  MEDIUM: '#f6c500',
  HARD: '#f4f4f1',
  INTERMEDIATE: '#2ea043',
  WET: '#1f6feb',
  UNKNOWN: '#6b6f78',
};
