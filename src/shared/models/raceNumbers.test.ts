import { describe, expect, it } from 'vitest';
import { DEFAULT_DRIVERS } from '../../domain/roster/roster';
import { TEAM_CAR_MODELS } from './teamCarModels';
import { carriesOwnPrint, letteringText, NUMBER_SHEETS, sheetTile } from './raceNumbers';

describe('race numbers on the team car models', () => {
  it('reprints the sheet for exactly one of the two team mates', () => {
    for (const teamId of Object.keys(TEAM_CAR_MODELS)) {
      const pair = DEFAULT_DRIVERS.filter((d) => d.teamId === teamId);
      expect(pair).toHaveLength(2);
      expect(pair.filter((d) => carriesOwnPrint(NUMBER_SHEETS[teamId], d))).toHaveLength(1);
    }
  });

  it('keeps every text inside the sheet and inside the area it wipes', () => {
    for (const sheet of Object.values(NUMBER_SHEETS)) {
      for (const { wipe, box } of sheet.letterings) {
        expect(box[0]).toBeGreaterThanOrEqual(wipe[0]);
        expect(box[1]).toBeGreaterThanOrEqual(wipe[1]);
        expect(box[0] + box[2]).toBeLessThanOrEqual(wipe[0] + wipe[2] + 1e-9);
        expect(box[1] + box[3]).toBeLessThanOrEqual(wipe[1] + wipe[3] + 1e-9);
        expect(Math.max(wipe[0] + wipe[2], wipe[1] + wipe[3])).toBeLessThanOrEqual(1);
      }
    }
  });

  it('splits names, including single-word ones', () => {
    const d = { id: 'x', number: 16, name: 'Charles Leclerc' };
    expect(letteringText('number', d)).toBe('16');
    expect(letteringText('first', d)).toBe('Charles');
    expect(letteringText('last', d)).toBe('Leclerc');
    expect(letteringText('first', { ...d, name: 'Solo' })).toBe('');
    expect(letteringText('last', { ...d, name: 'Solo' })).toBe('Solo');
  });

  it('finds the texture tile the model was unwrapped on', () => {
    const uv = (vs: number[]) => ({ count: vs.length, getY: (i: number) => vs[i] });
    expect(sheetTile(uv([0.1, 0.9]))).toBe(0);
    expect(sheetTile(uv([-0.95, -0.02]))).toBe(-1);
    expect(sheetTile(uv([1, 1.4]))).toBe(1);
  });
});
