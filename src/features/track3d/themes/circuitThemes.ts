

export type TreeSpecies = 'broadleaf' | 'poplar' | 'conifer' | 'shrub';

/** How a circuit's surroundings are planted. */
export interface ForestSpec {
  /** Average distance between trees, in metres. */
  spacing: number;
  /** Share of the land covered by trees (0..1); the rest are clearings. */
  cover: number;
  species: Array<{ kind: Exclude<TreeSpecies, 'shrub'>; weight: number }>;
  /** Hedge density along the barriers (0..1). */
  shrubs: number;
  /** Leaf tints (sRGB): each tree takes a random colour between the two. */
  leaf: [string, string];
  /** Share of trees in blossom and their colour (Mexico's jacarandas). */
  blossom?: { share: number; color: string };
}

/** Grass palette (sRGB): shaded, sunlit and dry patches. */
export type GrassPalette = [string, string, string];

export interface CircuitVisualTheme {
  forest?: ForestSpec;
  grass: GrassPalette;
  runoffPrimary: string;
  runoffStripe: string;
  kerbColors: [string, string] | [string, string, string];
  isStreetCircuit?: boolean;
  hillLowColor: string;
  hillHighColor: string;
  hillHeight: number;
  hasSea?: boolean;
  hasCitySkyline?: boolean;
  hasHangars?: boolean;
  /** The ground beyond the barriers is city paving, not grass (`grass` then holds stone tones). */
  pavedGround?: boolean;
  /** Raced after dark under floodlights. */
  night?: boolean;
}

const CIRCUIT_THEMES: Record<string, CircuitVisualTheme> = {
  mexico: {
    grass: ['#5c7a34', '#82994a', '#a39a5c'],
    forest: {
      spacing: 15,
      cover: 0.44,
      species: [{ kind: 'broadleaf', weight: 1 }],
      shrubs: 0.5,
      leaf: ['#5f8238', '#8fa552'],
      blossom: { share: 0.24, color: '#a88fd8' },
    },
    runoffPrimary: '#0e4d7a',
    runoffStripe: '#147a4c',
    // Iconic Autódromo Hermanos Rodríguez Mexican tricolor kerbs!
    kerbColors: ['#0b6e45', '#d6dde4', '#b02228'],
    hillLowColor: '#364d3c',
    hillHighColor: '#5c7282',
    hillHeight: 68,
    hasCitySkyline: true,
  },
  silverstone: {
    grass: ['#557a30', '#7fa048', '#a7a565'],
    forest: {
      spacing: 17,
      cover: 0.36,
      species: [{ kind: 'broadleaf', weight: 4 }, { kind: 'poplar', weight: 1 }],
      shrubs: 0.8,
      leaf: ['#4f7430', '#88a24a'],
    },
    runoffPrimary: '#1d4375',
    runoffStripe: '#991b1b',
    kerbColors: ['#1e2430', '#d6dde4'],
    hillLowColor: '#325233',
    hillHighColor: '#4c694b',
    hillHeight: 24,
    hasHangars: true,
  },
  monza: {
    // Parco di Monza: the track runs inside a walled royal park of oaks, hornbeams and poplars.
    grass: ['#40601f', '#64833a', '#8b8a50'],
    forest: {
      spacing: 8.2,
      cover: 0.66,
      species: [
        { kind: 'broadleaf', weight: 6 },
        { kind: 'poplar', weight: 2 },
        { kind: 'conifer', weight: 1 },
      ],
      shrubs: 0.7,
      leaf: ['#3f6126', '#7c9440'],
    },
    runoffPrimary: '#14532d',
    runoffStripe: '#b91c1c',
    // Iconic Italian tricolor kerbs at Temple of Speed
    kerbColors: ['#157347', '#d6dde4', '#b02228'],
    hillLowColor: '#33502f',
    hillHighColor: '#7d8fa0',
    hillHeight: 62,
  },
  spa: {
    // Ardennes: dense spruce forest over the hills.
    grass: ['#476b2b', '#6d8f3f', '#8b8b52'],
    forest: {
      spacing: 9.5,
      cover: 0.64,
      species: [{ kind: 'conifer', weight: 5 }, { kind: 'broadleaf', weight: 2 }],
      shrubs: 0.6,
      leaf: ['#3f6636', '#6f9148'],
    },
    runoffPrimary: '#7f1d1d',
    runoffStripe: '#ca8a04',
    // Iconic Belgian Red & Yellow Spa-Francorchamps kerbs!
    kerbColors: ['#aa2424', '#d4a31c'],
    hillLowColor: '#213d26',
    hillHighColor: '#395545',
    hillHeight: 74,
  },
  interlagos: {
    grass: ['#547c2f', '#7ea244', '#a08f55'],
    forest: {
      spacing: 14,
      cover: 0.46,
      species: [{ kind: 'broadleaf', weight: 1 }],
      shrubs: 0.8,
      leaf: ['#457a30', '#8cab45'],
    },
    runoffPrimary: '#14613a',
    runoffStripe: '#ca8a04',
    // Iconic Brazilian Green / Yellow / White Interlagos kerbs!
    kerbColors: ['#147842', '#d4a61a', '#d6dde4'],
    hillLowColor: '#2e4e34',
    hillHighColor: '#4f6457',
    hillHeight: 44,
    hasCitySkyline: true,
  },
  monaco: {
    // Quays and squares: Monaco has no lawns beside the track.
    grass: ['#7d8085', '#a3a4a2', '#b3ab9c'],
    pavedGround: true,
    forest: {
      spacing: 19,
      cover: 0.34,
      species: [{ kind: 'broadleaf', weight: 3 }, { kind: 'conifer', weight: 1 }],
      shrubs: 0.35,
      leaf: ['#53743a', '#88994e'],
    },
    runoffPrimary: '#334155',
    runoffStripe: '#991b1b',
    kerbColors: ['#aa2424', '#d6dde4'],
    isStreetCircuit: true,
    hillLowColor: '#6b7268',
    hillHighColor: '#8b8f86',
    hillHeight: 82,
    hasSea: true,
    hasCitySkyline: true,
  },
  singapore: {
    grass: ['#4f7c33', '#76a046', '#8f9450'],
    runoffPrimary: '#1e3a5f',
    runoffStripe: '#b91c1c',
    // Marina Bay red & white street kerbs
    kerbColors: ['#b91c1c', '#e5e7eb'],
    isStreetCircuit: true,
    hillLowColor: '#3d4a3f',
    hillHighColor: '#59665b',
    hillHeight: 20,
    hasSea: true,
    hasCitySkyline: true,
    night: true,
  },
};

export function getCircuitVisualTheme(circuitId: string): CircuitVisualTheme {
  return CIRCUIT_THEMES[circuitId] ?? CIRCUIT_THEMES.mexico;
}

/** Whether the race is drawn at night. The flat "Limpio" style is always a daylight diorama. */
export function isNightRace(circuitId: string, clean = false): boolean {
  return !clean && Boolean(CIRCUIT_THEMES[circuitId]?.night);
}
