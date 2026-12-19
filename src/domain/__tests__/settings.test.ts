import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings, VALID_CAMERA_MODES } from '../settings';
import type { AppSettings } from '../types';

describe('normalizeSettings', () => {
  it('migrates removed OVERVIEW camera mode to TV_HELI', () => {
    const legacy = {
      ...DEFAULT_SETTINGS,
      cameraMode: 'OVERVIEW',
    } as unknown as Partial<AppSettings>;
    expect(normalizeSettings(legacy).cameraMode).toBe('TV_HELI');
  });

  it('preserves every supported camera mode', () => {
    for (const mode of VALID_CAMERA_MODES) {
      expect(normalizeSettings({ cameraMode: mode }).cameraMode).toBe(mode);
    }
  });

  it('falls back to DEFAULT_SETTINGS when input is empty or undefined', () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({})).toEqual(DEFAULT_SETTINGS);
  });
});
