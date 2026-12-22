/**
 * 2026 liveries as colour layers for the procedural sprites. Colour blocks, stripes and shapes
 * only — no logos, sponsor names or trademarks.
 *
 * Sources: the teams' 2026 launches as reported by formula1.com, Sky Sports, Motorsport.com and
 * Top Gear (Jan–Feb 2026). Where reports disagree, the dominant colours are used and the detail is
 * noted next to the team. Repaint a team by editing its entry; add one by adding an entry with
 * `match` strings for the provider's team name.
 *
 * Sections are areas of the car, nose to tail: nose (incl. front of the chassis), cockpit,
 * sidepods, engine (engine cover + rear bodywork), rear (rear wing area).
 */
export type Section = 'nose' | 'cockpit' | 'sidepods' | 'engine' | 'rear';

export interface LiveryLayer {
  section: Section;
  color: string;
  /** centre = spine of the car, edges = outer pixels, all = whole section */
  cols?: 'centre' | 'edges' | 'all';
  /** alternate = every other pixel row (stripes), else solid */
  pattern?: 'solid' | 'alternate';
  /** apply to one side only (asymmetric liveries); seen from above, nose up */
  side?: 'left' | 'right';
}

export interface Livery {
  id: string;
  name: string;
  /** substrings of the provider's team name (lower case) */
  match: string[];
  body: string; // main colour (chassis)
  sidepods: string;
  engineCover: string;
  nose: string;
  noseTip?: string;
  frontWing: string;
  rearWing: string;
  endplates: string;
  halo: string;
  mirrors: string;
  floor: string;
  /** accent stripes and contrast zones, painted over the base colours in order */
  layers: LiveryLayer[];
}

export const LIVERIES: Livery[] = [
  {
    id: 'mercedes',
    name: 'Mercedes',
    match: ['mercedes'],
    // W17: black and silver with a striped ("zebra") pattern, turquoise accents
    body: '#c5c9cf',
    sidepods: '#17181b',
    engineCover: '#17181b',
    nose: '#c5c9cf',
    noseTip: '#00d7b6',
    frontWing: '#17181b',
    rearWing: '#17181b',
    endplates: '#00d7b6',
    halo: '#17181b',
    mirrors: '#c5c9cf',
    floor: '#101113',
    layers: [
      { section: 'sidepods', color: '#c5c9cf', cols: 'edges', pattern: 'alternate' },
      { section: 'engine', color: '#00d7b6', cols: 'centre' },
    ],
  },
  {
    id: 'ferrari',
    name: 'Ferrari',
    match: ['ferrari'],
    // SF-26: gloss red, white accent around the cockpit, black carbon wings
    body: '#d40e1a',
    sidepods: '#d40e1a',
    engineCover: '#d40e1a',
    nose: '#d40e1a',
    noseTip: '#f4f4f1',
    frontWing: '#d40e1a',
    rearWing: '#161616',
    endplates: '#161616',
    halo: '#161616',
    mirrors: '#d40e1a',
    floor: '#121212',
    layers: [
      { section: 'cockpit', color: '#f4f4f1', cols: 'edges' },
      { section: 'engine', color: '#a50b14', cols: 'centre' },
    ],
  },
  {
    id: 'mclaren',
    name: 'McLaren',
    match: ['mclaren'],
    // MCL40: papaya and anthracite
    body: '#ff8000',
    sidepods: '#25282d',
    engineCover: '#ff8000',
    nose: '#ff8000',
    noseTip: '#25282d',
    frontWing: '#25282d',
    rearWing: '#25282d',
    endplates: '#ff8000',
    halo: '#25282d',
    mirrors: '#25282d',
    floor: '#16181b',
    layers: [{ section: 'sidepods', color: '#ff8000', cols: 'edges' }],
  },
  {
    id: 'red_bull',
    name: 'Red Bull Racing',
    match: ['red bull'],
    // RB22: gloss heritage blue, more Ford blue, white base panels, red and yellow accents
    body: '#1d3a8a',
    sidepods: '#1d3a8a',
    engineCover: '#f1f1ee',
    nose: '#1d3a8a',
    noseTip: '#f6c500',
    frontWing: '#1d3a8a',
    rearWing: '#1d3a8a',
    endplates: '#d8202f',
    halo: '#14204a',
    mirrors: '#f1f1ee',
    floor: '#0f1630',
    layers: [
      { section: 'sidepods', color: '#d8202f', cols: 'edges' },
      { section: 'engine', color: '#1d3a8a', cols: 'edges' },
    ],
  },
  {
    id: 'racing_bulls',
    name: 'Racing Bulls',
    match: ['racing bulls', 'rb f1', 'visa', 'vcarb'],
    // VCARB 03: white with blue (Ford partnership) accents and a red nose tip
    body: '#f2f3f5',
    sidepods: '#1a4fd1',
    engineCover: '#f2f3f5',
    nose: '#f2f3f5',
    noseTip: '#d32a2a',
    frontWing: '#1a4fd1',
    rearWing: '#1a4fd1',
    endplates: '#d32a2a',
    halo: '#1a4fd1',
    mirrors: '#1a4fd1',
    floor: '#141a2c',
    layers: [{ section: 'engine', color: '#1a4fd1', cols: 'centre' }],
  },
  {
    id: 'aston_martin',
    name: 'Aston Martin',
    match: ['aston'],
    // AMR26: British racing green with lime accents
    body: '#0b4d3c',
    sidepods: '#0b4d3c',
    engineCover: '#0b4d3c',
    nose: '#0b4d3c',
    noseTip: '#cedc00',
    frontWing: '#0b4d3c',
    rearWing: '#0b4d3c',
    endplates: '#cedc00',
    halo: '#0a0f0d',
    mirrors: '#cedc00',
    floor: '#08120f',
    layers: [{ section: 'sidepods', color: '#cedc00', cols: 'edges' }],
  },
  {
    id: 'williams',
    name: 'Williams',
    match: ['williams'],
    // FW48: glossy dark blue with a lighter blue
    body: '#0b2a6b',
    sidepods: '#0b2a6b',
    engineCover: '#0b2a6b',
    nose: '#0b2a6b',
    noseTip: '#3fb6ff',
    frontWing: '#0b2a6b',
    rearWing: '#0b2a6b',
    endplates: '#3fb6ff',
    halo: '#0b2a6b',
    mirrors: '#3fb6ff',
    floor: '#071a42',
    layers: [{ section: 'engine', color: '#3fb6ff', cols: 'edges' }],
  },
  {
    id: 'audi',
    name: 'Audi',
    match: ['audi', 'sauber'],
    // R26: titanium silver, black, red detailing
    body: '#b8bcc2',
    sidepods: '#1a1a1c',
    engineCover: '#1a1a1c',
    nose: '#b8bcc2',
    noseTip: '#e00f2f',
    frontWing: '#1a1a1c',
    rearWing: '#1a1a1c',
    endplates: '#e00f2f',
    halo: '#e00f2f',
    mirrors: '#b8bcc2',
    floor: '#121214',
    layers: [{ section: 'sidepods', color: '#b8bcc2', cols: 'edges' }],
  },
  {
    id: 'alpine',
    name: 'Alpine',
    match: ['alpine'],
    // A526: blue and pink, similar to 2025
    body: '#0a63c9',
    sidepods: '#0a63c9',
    engineCover: '#0a63c9',
    nose: '#0a63c9',
    noseTip: '#f05aa6',
    frontWing: '#111318',
    rearWing: '#111318',
    endplates: '#f05aa6',
    halo: '#111318',
    mirrors: '#f05aa6',
    floor: '#0b0d12',
    layers: [
      { section: 'sidepods', color: '#f05aa6', cols: 'edges' },
      { section: 'engine', color: '#f05aa6', cols: 'centre' },
    ],
  },
  {
    id: 'haas',
    name: 'Haas',
    match: ['haas'],
    // VF-26: white base with red accents and black
    body: '#f3f3f1',
    sidepods: '#f3f3f1',
    engineCover: '#1b1b1d',
    nose: '#f3f3f1',
    noseTip: '#e1251b',
    frontWing: '#1b1b1d',
    rearWing: '#1b1b1d',
    endplates: '#e1251b',
    halo: '#1b1b1d',
    mirrors: '#e1251b',
    floor: '#131315',
    layers: [{ section: 'sidepods', color: '#e1251b', cols: 'edges' }],
  },
  {
    id: 'cadillac',
    name: 'Cadillac',
    match: ['cadillac'],
    // debut livery: split black/white — one side mostly black, the other mostly white
    body: '#141416',
    sidepods: '#141416',
    engineCover: '#141416',
    nose: '#141416',
    noseTip: '#f2f2f0',
    frontWing: '#141416',
    rearWing: '#141416',
    endplates: '#f2f2f0',
    halo: '#f2f2f0',
    mirrors: '#f2f2f0',
    floor: '#0e0e10',
    layers: [
      { section: 'cockpit', color: '#f2f2f0', side: 'right' },
      { section: 'sidepods', color: '#f2f2f0', side: 'right' },
      { section: 'engine', color: '#f2f2f0', side: 'right' },
    ],
  },
];

/** Livery for a provider team name; unknown teams get a plain scheme from the provider's colour. */
export function liveryFor(teamName: string, fallbackColor: string): Livery {
  const name = teamName.toLowerCase();
  const hit = LIVERIES.find((l) => l.match.some((m) => name.includes(m)));
  if (hit) return hit;
  const dark = shade(fallbackColor, -0.45);
  return {
    id: `team:${name || fallbackColor}`,
    name: teamName || 'Team',
    match: [],
    body: fallbackColor,
    sidepods: fallbackColor,
    engineCover: fallbackColor,
    nose: fallbackColor,
    frontWing: dark,
    rearWing: dark,
    endplates: fallbackColor,
    halo: dark,
    mirrors: dark,
    floor: '#121214',
    layers: [],
  };
}

/** Lighten (amount > 0) or darken (< 0) a hex colour. */
export function shade(hex: string, amount: number) {
  const v = parseInt(hex.slice(1), 16);
  const ch = (c: number) => Math.round(amount >= 0 ? c + (255 - c) * amount : c * (1 + amount));
  const r = ch((v >> 16) & 255), g = ch((v >> 8) & 255), b = ch(v & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}
