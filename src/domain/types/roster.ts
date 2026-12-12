export interface TeamDefinition {
  id: string;
  name: string;
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  /** Base chassis & PU performance offset in seconds per lap (0.0 = fastest) */
  carPaceDelta: number;
  /** Active aero efficiency (0.95..1.06) */
  aeroEfficiency: number;
  /** 2026 MGU-K hybrid harvesting efficiency (0.94..1.06) */
  ersEfficiency: number;
  /** Tyre cooling / management factor (0.92..1.08, lower = kinder on tyres) */
  tyreWearFactor: number;
  /** Average stationary pit crew time (s) */
  pitCrewTime: number;
}

export interface DriverDefinition {
  id: string;
  code: string;
  name: string;
  number: number;
  teamId: string;
  /** Driver raw pace skill (80..99) */
  pace: number;
  /** Tyre preservation skill (80..99) */
  tyreManagement: number;
  /** Wet weather skill (80..99) */
  wetSkill: number;
  /** Racecraft / overtaking skill (80..99) */
  racecraft: number;
  /** Consistency (80..99) */
  consistency: number;
}

/** Teams and drivers taking part in a race or league. */
export interface Roster {
  teams: TeamDefinition[];
  drivers: DriverDefinition[];
}
