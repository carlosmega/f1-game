

export interface CircuitVisualTheme {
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
}

const CIRCUIT_THEMES: Record<string, CircuitVisualTheme> = {
  mexico: {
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
    runoffPrimary: '#1d4375',
    runoffStripe: '#991b1b',
    kerbColors: ['#1e2430', '#d6dde4'],
    hillLowColor: '#325233',
    hillHighColor: '#4c694b',
    hillHeight: 24,
    hasHangars: true,
  },
  monza: {
    runoffPrimary: '#14532d',
    runoffStripe: '#b91c1c',
    // Iconic Italian tricolor kerbs at Temple of Speed
    kerbColors: ['#157347', '#d6dde4', '#b02228'],
    hillLowColor: '#254229',
    hillHighColor: '#667a8a',
    hillHeight: 46,
  },
  spa: {
    runoffPrimary: '#7f1d1d',
    runoffStripe: '#ca8a04',
    // Iconic Belgian Red & Yellow Spa-Francorchamps kerbs!
    kerbColors: ['#aa2424', '#d4a31c'],
    hillLowColor: '#213d26',
    hillHighColor: '#395545',
    hillHeight: 74,
  },
  interlagos: {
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
  },
};

export function getCircuitVisualTheme(circuitId: string): CircuitVisualTheme {
  return CIRCUIT_THEMES[circuitId] ?? CIRCUIT_THEMES.mexico;
}
