import type { DriverDefinition, TeamDefinition } from './types';

export const TEAMS: TeamDefinition[] = [
  {
    id: 'mclaren',
    name: 'McLaren Formula 1 Team',
    shortName: 'MCL',
    primaryColor: '#FF8000',
    secondaryColor: '#14171D',
    accentColor: '#47C7FC',
    carPaceDelta: 0.0,
    aeroEfficiency: 1.04,
    ersEfficiency: 1.03,
    tyreWearFactor: 0.94,
    pitCrewTime: 2.35,
  },
  {
    id: 'ferrari',
    name: 'Scuderia Ferrari HP',
    shortName: 'FER',
    primaryColor: '#E8002D',
    secondaryColor: '#1A1112',
    accentColor: '#FFF200',
    carPaceDelta: 0.06,
    aeroEfficiency: 1.03,
    ersEfficiency: 1.04,
    tyreWearFactor: 0.96,
    pitCrewTime: 2.45,
  },
  {
    id: 'redbull',
    name: 'Oracle Red Bull Racing',
    shortName: 'RBR',
    primaryColor: '#1E41FF',
    secondaryColor: '#0E1730',
    accentColor: '#FFCC00',
    carPaceDelta: 0.09,
    aeroEfficiency: 1.05,
    ersEfficiency: 1.01,
    tyreWearFactor: 0.97,
    pitCrewTime: 2.25,
  },
  {
    id: 'mercedes',
    name: 'Mercedes-AMG PETRONAS',
    shortName: 'MER',
    primaryColor: '#00D2BE',
    secondaryColor: '#111619',
    accentColor: '#C8D0D8',
    carPaceDelta: 0.14,
    aeroEfficiency: 1.02,
    ersEfficiency: 1.05,
    tyreWearFactor: 0.98,
    pitCrewTime: 2.55,
  },
  {
    id: 'aston',
    name: 'Aston Martin Aramco Honda',
    shortName: 'AST',
    primaryColor: '#006F62',
    secondaryColor: '#0B1D1B',
    accentColor: '#CEDC00',
    carPaceDelta: 0.28,
    aeroEfficiency: 1.01,
    ersEfficiency: 1.02,
    tyreWearFactor: 1.0,
    pitCrewTime: 2.65,
  },
  {
    id: 'williams',
    name: 'Atlassian Williams Racing',
    shortName: 'WIL',
    primaryColor: '#00A0DE',
    secondaryColor: '#09192C',
    accentColor: '#F59E0B',
    carPaceDelta: 0.42,
    aeroEfficiency: 1.02,
    ersEfficiency: 1.01,
    tyreWearFactor: 1.01,
    pitCrewTime: 2.75,
  },
  {
    id: 'alpine',
    name: 'BWT Alpine F1 Team',
    shortName: 'ALP',
    primaryColor: '#FF5AA5',
    secondaryColor: '#0D223A',
    accentColor: '#0090FF',
    carPaceDelta: 0.52,
    aeroEfficiency: 0.99,
    ersEfficiency: 1.0,
    tyreWearFactor: 1.02,
    pitCrewTime: 2.8,
  },
  {
    id: 'rb',
    name: 'Visa Cash App Racing Bulls',
    shortName: 'VCB',
    primaryColor: '#3B6CFF',
    secondaryColor: '#F1F5F9',
    accentColor: '#EF4444',
    carPaceDelta: 0.56,
    aeroEfficiency: 1.0,
    ersEfficiency: 0.99,
    tyreWearFactor: 1.03,
    pitCrewTime: 2.7,
  },
  {
    id: 'haas',
    name: 'MoneyGram Haas F1 Team',
    shortName: 'HAA',
    primaryColor: '#E11D48',
    secondaryColor: '#1E2026',
    accentColor: '#F8FAFC',
    carPaceDelta: 0.65,
    aeroEfficiency: 0.98,
    ersEfficiency: 0.99,
    tyreWearFactor: 1.04,
    pitCrewTime: 2.9,
  },
  {
    id: 'audi',
    name: 'Audi Revolut F1 Factory',
    shortName: 'AUD',
    primaryColor: '#DC2626',
    secondaryColor: '#27272A',
    accentColor: '#D4D4D8',
    carPaceDelta: 0.72,
    aeroEfficiency: 0.97,
    ersEfficiency: 0.98,
    tyreWearFactor: 1.05,
    pitCrewTime: 2.85,
  },
];

export const DRIVERS: DriverDefinition[] = [
  { id: 'nor', code: 'NOR', name: 'Lando Norris', number: 4, teamId: 'mclaren', pace: 96, tyreManagement: 93, wetSkill: 92, racecraft: 92, consistency: 94 },
  { id: 'pia', code: 'PIA', name: 'Oscar Piastri', number: 81, teamId: 'mclaren', pace: 95, tyreManagement: 94, wetSkill: 90, racecraft: 94, consistency: 95 },
  { id: 'lec', code: 'LEC', name: 'Charles Leclerc', number: 16, teamId: 'ferrari', pace: 97, tyreManagement: 92, wetSkill: 91, racecraft: 93, consistency: 92 },
  { id: 'ham', code: 'HAM', name: 'Lewis Hamilton', number: 44, teamId: 'ferrari', pace: 94, tyreManagement: 97, wetSkill: 98, racecraft: 96, consistency: 95 },
  { id: 'ver', code: 'VER', name: 'Max Verstappen', number: 1, teamId: 'redbull', pace: 99, tyreManagement: 96, wetSkill: 99, racecraft: 97, consistency: 98 },
  { id: 'had', code: 'HAD', name: 'Isack Hadjar', number: 6, teamId: 'redbull', pace: 89, tyreManagement: 86, wetSkill: 87, racecraft: 88, consistency: 86 },
  { id: 'rus', code: 'RUS', name: 'George Russell', number: 63, teamId: 'mercedes', pace: 94, tyreManagement: 92, wetSkill: 92, racecraft: 91, consistency: 94 },
  { id: 'ant', code: 'ANT', name: 'Kimi Antonelli', number: 12, teamId: 'mercedes', pace: 91, tyreManagement: 87, wetSkill: 90, racecraft: 89, consistency: 87 },
  { id: 'alo', code: 'ALO', name: 'Fernando Alonso', number: 14, teamId: 'aston', pace: 93, tyreManagement: 96, wetSkill: 95, racecraft: 97, consistency: 96 },
  { id: 'str', code: 'STR', name: 'Lance Stroll', number: 18, teamId: 'aston', pace: 85, tyreManagement: 86, wetSkill: 90, racecraft: 84, consistency: 84 },
  { id: 'sai', code: 'SAI', name: 'Carlos Sainz', number: 55, teamId: 'williams', pace: 93, tyreManagement: 93, wetSkill: 91, racecraft: 93, consistency: 94 },
  { id: 'alb', code: 'ALB', name: 'Alexander Albon', number: 23, teamId: 'williams', pace: 90, tyreManagement: 91, wetSkill: 89, racecraft: 89, consistency: 91 },
  { id: 'gas', code: 'GAS', name: 'Pierre Gasly', number: 10, teamId: 'alpine', pace: 89, tyreManagement: 89, wetSkill: 90, racecraft: 88, consistency: 89 },
  { id: 'col', code: 'COL', name: 'Franco Colapinto', number: 43, teamId: 'alpine', pace: 88, tyreManagement: 86, wetSkill: 87, racecraft: 88, consistency: 86 },
  { id: 'law', code: 'LAW', name: 'Liam Lawson', number: 30, teamId: 'rb', pace: 88, tyreManagement: 87, wetSkill: 88, racecraft: 89, consistency: 87 },
  { id: 'tsu', code: 'TSU', name: 'Yuki Tsunoda', number: 22, teamId: 'rb', pace: 89, tyreManagement: 86, wetSkill: 87, racecraft: 88, consistency: 87 },
  { id: 'oco', code: 'OCO', name: 'Esteban Ocon', number: 31, teamId: 'haas', pace: 88, tyreManagement: 90, wetSkill: 91, racecraft: 87, consistency: 90 },
  { id: 'bea', code: 'BEA', name: 'Oliver Bearman', number: 87, teamId: 'haas', pace: 87, tyreManagement: 86, wetSkill: 87, racecraft: 88, consistency: 86 },
  { id: 'hul', code: 'HUL', name: 'Nico Hülkenberg', number: 27, teamId: 'audi', pace: 89, tyreManagement: 89, wetSkill: 90, racecraft: 88, consistency: 91 },
  { id: 'bor', code: 'BOR', name: 'Gabriel Bortoleto', number: 5, teamId: 'audi', pace: 87, tyreManagement: 87, wetSkill: 86, racecraft: 87, consistency: 88 },
];

export const DEFAULT_TEAMS: TeamDefinition[] = TEAMS.map((t) => ({ ...t }));
export const DEFAULT_DRIVERS: DriverDefinition[] = DRIVERS.map((d) => ({ ...d }));

let activeTeams: TeamDefinition[] = DEFAULT_TEAMS.map((t) => ({ ...t }));
let activeDrivers: DriverDefinition[] = DEFAULT_DRIVERS.map((d) => ({ ...d }));

export function getActiveTeams(): TeamDefinition[] {
  return activeTeams;
}

export function getActiveDrivers(): DriverDefinition[] {
  return activeDrivers;
}

export function setActiveRoster(teams: TeamDefinition[], drivers: DriverDefinition[]): void {
  if (teams.length > 0) {
    activeTeams = teams.map((t) => ({ ...t }));
  }
  if (drivers.length > 0) {
    activeDrivers = drivers.map((d) => ({ ...d }));
  }
}

export function resetDefaultRoster(): void {
  activeTeams = DEFAULT_TEAMS.map((t) => ({ ...t }));
  activeDrivers = DEFAULT_DRIVERS.map((d) => ({ ...d }));
}

export function getTeamById(id: string): TeamDefinition {
  return activeTeams.find((t) => t.id === id) ?? activeTeams[0];
}

export function getDriverById(id: string): DriverDefinition {
  return activeDrivers.find((d) => d.id === id) ?? activeDrivers[0];
}

export const F1_POINTS_TABLE = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

