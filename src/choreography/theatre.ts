import { getProject, types, type ISheet, type ISheetObject } from '@theatre/core';

/**
 * Embedded Theatre.js choreography state (Apache-2.0 @theatre/core only in production).
 * Defines keyframed broadcast sequences: Grid Sweep, Pit Stop, Safety Car, Weather, and Garage Z/X Aero.
 */
const THEATRE_PROJECT_STATE = {
  sheetsById: {
    BroadcastCamera: {
      staticOverrides: {
        byObject: {},
      },
      sequence: {
        subUnitsPerUnit: 30,
        length: 6,
        type: 'PositionalSequence',
        tracksByObject: {
          Rig: {
            trackData: {
              t1: {
                type: 'BasicKeyframedTrack',
                __debugName: 'Rig:["sweepAngle"]',
                keyframes: [
                  { id: 'k1', position: 0, connectedRight: true, handles: [0.4, 0, 0.6, 1], value: -0.9 },
                  { id: 'k2', position: 3, connectedRight: true, handles: [0.4, 0, 0.6, 1], value: 0.35 },
                  { id: 'k3', position: 6, connectedRight: true, handles: [0.4, 0, 0.6, 1], value: 0.0 },
                ],
              },
              t2: {
                type: 'BasicKeyframedTrack',
                __debugName: 'Rig:["heightBoost"]',
                keyframes: [
                  { id: 'k4', position: 0, connectedRight: true, handles: [0.3, 0, 0.7, 1], value: 18 },
                  { id: 'k5', position: 2.8, connectedRight: true, handles: [0.3, 0, 0.7, 1], value: 4.5 },
                  { id: 'k6', position: 6, connectedRight: true, handles: [0.3, 0, 0.7, 1], value: 0 },
                ],
              },
              t3: {
                type: 'BasicKeyframedTrack',
                __debugName: 'Rig:["fov"]',
                keyframes: [
                  { id: 'k7', position: 0, connectedRight: true, handles: [0.4, 0, 0.6, 1], value: 56 },
                  { id: 'k8', position: 3, connectedRight: true, handles: [0.4, 0, 0.6, 1], value: 42 },
                  { id: 'k9', position: 6, connectedRight: true, handles: [0.4, 0, 0.6, 1], value: 46 },
                ],
              },
            },
            trackIdByPropPath: {
              '["sweepAngle"]': 't1',
              '["heightBoost"]': 't2',
              '["fov"]': 't3',
            },
          },
        },
      },
    },
    PitStopSequence: {
      staticOverrides: { byObject: {} },
      sequence: {
        subUnitsPerUnit: 30,
        length: 3.5,
        type: 'PositionalSequence',
        tracksByObject: {
          PitCam: {
            trackData: {
              p1: {
                type: 'BasicKeyframedTrack',
                __debugName: 'PitCam:["zoomFactor"]',
                keyframes: [
                  { id: 'pk1', position: 0, connectedRight: true, handles: [0.2, 0, 0.8, 1], value: 1.0 },
                  { id: 'pk2', position: 1.1, connectedRight: true, handles: [0.2, 0, 0.8, 1], value: 0.48 },
                  { id: 'pk3', position: 2.4, connectedRight: true, handles: [0.2, 0, 0.8, 1], value: 0.52 },
                  { id: 'pk4', position: 3.5, connectedRight: true, handles: [0.2, 0, 0.8, 1], value: 1.0 },
                ],
              },
              p2: {
                type: 'BasicKeyframedTrack',
                __debugName: 'PitCam:["dutchRoll"]',
                keyframes: [
                  { id: 'pk5', position: 0, connectedRight: true, handles: [0.3, 0, 0.7, 1], value: 0 },
                  { id: 'pk6', position: 1.4, connectedRight: true, handles: [0.3, 0, 0.7, 1], value: 0.08 },
                  { id: 'pk7', position: 3.5, connectedRight: true, handles: [0.3, 0, 0.7, 1], value: 0 },
                ],
              },
            },
            trackIdByPropPath: {
              '["zoomFactor"]': 'p1',
              '["dutchRoll"]': 'p2',
            },
          },
        },
      },
    },
    GarageAero: {
      staticOverrides: { byObject: {} },
      sequence: {
        subUnitsPerUnit: 30,
        length: 1.2,
        type: 'PositionalSequence',
        tracksByObject: {
          ActiveWings: {
            trackData: {
              g1: {
                type: 'BasicKeyframedTrack',
                __debugName: 'ActiveWings:["flapOpen"]',
                keyframes: [
                  { id: 'gk1', position: 0, connectedRight: true, handles: [0.25, 0.1, 0.25, 1], value: 0 },
                  { id: 'gk2', position: 1.2, connectedRight: true, handles: [0.25, 0.1, 0.25, 1], value: 1 },
                ],
              },
              g2: {
                type: 'BasicKeyframedTrack',
                __debugName: 'ActiveWings:["rideHeightDrop"]',
                keyframes: [
                  { id: 'gk3', position: 0, connectedRight: true, handles: [0.25, 0.1, 0.25, 1], value: 0 },
                  { id: 'gk4', position: 1.2, connectedRight: true, handles: [0.25, 0.1, 0.25, 1], value: 0.045 },
                ],
              },
            },
            trackIdByPropPath: {
              '["flapOpen"]': 'g1',
              '["rideHeightDrop"]': 'g2',
            },
          },
        },
      },
    },
  },
  definitionVersion: '0.4.0',
  revisionHistory: ['apex26-init'],
};

let studioInitialized = false;

/**
 * Loads @theatre/studio ONLY in development mode via dynamic import.
 * Vite tree-shakes this completely out of production builds (zero AGPL-3.0 code in prod).
 */
export async function enableTheatreStudioInDev(): Promise<boolean> {
  if (!import.meta.env.DEV) {
    return false;
  }
  if (studioInitialized) return true;
  const studioModule = await import('@theatre/studio');
  studioModule.default.initialize();
  studioInitialized = true;
  return true;
}

export interface BroadcastRigProps {
  sweepAngle: number;
  heightBoost: number;
  fov: number;
}

export interface PitCamProps {
  zoomFactor: number;
  dutchRoll: number;
}

export interface AtmosphereProps {
  sunIntensity: number;
  fogDensity: number;
  wetSheen: number;
  scPulse: number;
}

export interface GarageWingsProps {
  flapOpen: number;
  rideHeightDrop: number;
}

export interface TheatreController {
  broadcastSheet: ISheet;
  broadcastRig: ISheetObject<{
    sweepAngle: ReturnType<typeof types.number>;
    heightBoost: ReturnType<typeof types.number>;
    fov: ReturnType<typeof types.number>;
  }>;
  pitSheet: ISheet;
  pitCam: ISheetObject<{
    zoomFactor: ReturnType<typeof types.number>;
    dutchRoll: ReturnType<typeof types.number>;
  }>;
  atmosphereSheet: ISheet;
  atmosphereObj: ISheetObject<{
    sunIntensity: ReturnType<typeof types.number>;
    fogDensity: ReturnType<typeof types.number>;
    wetSheen: ReturnType<typeof types.number>;
    scPulse: ReturnType<typeof types.number>;
  }>;
  garageSheet: ISheet;
  garageWings: ISheetObject<{
    flapOpen: ReturnType<typeof types.number>;
    rideHeightDrop: ReturnType<typeof types.number>;
  }>;
  playGridSweep: () => void;
  playPitStopSequence: () => void;
  setGarageAeroTarget: (mode: 'Z' | 'X') => void;
}

let cachedController: TheatreController | null = null;

export function getTheatreController(): TheatreController {
  if (cachedController) return cachedController;

  const project = getProject('Apex26Broadcast', { state: THEATRE_PROJECT_STATE });

  const broadcastSheet = project.sheet('BroadcastCamera');
  const broadcastRig = broadcastSheet.object('Rig', {
    sweepAngle: types.number(0, { range: [-1.5, 1.5] }),
    heightBoost: types.number(0, { range: [0, 25] }),
    fov: types.number(46, { range: [32, 68] }),
  });

  const pitSheet = project.sheet('PitStopSequence');
  const pitCam = pitSheet.object('PitCam', {
    zoomFactor: types.number(1, { range: [0.35, 1.4] }),
    dutchRoll: types.number(0, { range: [-0.2, 0.2] }),
  });

  const atmosphereSheet = project.sheet('WeatherAtmosphere');
  const atmosphereObj = atmosphereSheet.object('Lighting', {
    sunIntensity: types.number(1.6, { range: [0.3, 2.5] }),
    fogDensity: types.number(0.004, { range: [0.001, 0.03] }),
    wetSheen: types.number(0.1, { range: [0, 1] }),
    scPulse: types.number(0, { range: [0, 1] }),
  });

  const garageSheet = project.sheet('GarageAero');
  const garageWings = garageSheet.object('ActiveWings', {
    flapOpen: types.number(0, { range: [0, 1] }),
    rideHeightDrop: types.number(0, { range: [0, 0.08] }),
  });

  cachedController = {
    broadcastSheet,
    broadcastRig,
    pitSheet,
    pitCam,
    atmosphereSheet,
    atmosphereObj,
    garageSheet,
    garageWings,
    playGridSweep() {
      broadcastSheet.sequence.position = 0;
      broadcastSheet.sequence.play({ range: [0, 6], rate: 1.25 });
    },
    playPitStopSequence() {
      pitSheet.sequence.position = 0;
      pitSheet.sequence.play({ range: [0, 3.5], rate: 1.0 });
    },
    setGarageAeroTarget(mode: 'Z' | 'X') {
      garageSheet.sequence.play({
        range: [0, 1.2],
        direction: mode === 'X' ? 'normal' : 'reverse',
        rate: 1.6,
      });
    },
  };

  return cachedController;
}
