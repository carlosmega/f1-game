import type { EngineeringState } from './engineering';
import type { DriverDefinition, TeamDefinition } from './roster';

export interface SeasonStandingEntry {
  driverId: string;
  code: string;
  name: string;
  teamId: string;
  teamName: string;
  teamColor: string;
  points: number;
  wins: number;
  podiums: number;
}

export interface SeasonSaveData {
  id: string;
  name: string;
  updatedAt: number;
  playerTeamId: string;
  currentRound: number;
  calendarCircuitIds: string[];
  standings: SeasonStandingEntry[];
  completedRaces: Array<{
    round: number;
    circuitId: string;
    winnerCode: string;
    playerResults: Array<{ code: string; position: number; points: number }>;
  }>;
  /** Car engineering R&D progress, budget, wind tunnel hours & circuit setup. */
  engineering?: EngineeringState;
}

export interface CustomLeagueConfig {
  id: string;
  name: string;
  updatedAt: number;
  calendarCircuitIds: string[];
  teams: TeamDefinition[];
  drivers: DriverDefinition[];
}
