import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createDefaultRoster } from '../../../domain/roster/roster';
import {
  cockpitFit,
  commitDrivers,
  createDriverFigures,
  createDriverFigureTable,
  driverFigureGeometry,
  helmetDesign,
  seatDriver,
} from '../../../shared/models/driverFigure';
import { letteringText } from '../../../shared/models/raceNumbers';
import { roofCameraColor } from '../../../shared/models/teamLivery';

const { drivers, teams } = createDefaultRoster();

describe('driver figure', () => {
  it('fits a real cockpit and stays light enough for twenty cars', () => {
    const geo = driverFigureGeometry();
    geo.computeBoundingBox();
    const { min, max } = geo.boundingBox!;
    expect(max.y).toBeLessThan(0.86); // under the airbox
    expect(Math.max(max.x, -min.x)).toBeLessThan(0.26);
    expect(max.z).toBeLessThan(0.72);
    expect(geo.index!.count / 3).toBeLessThan(3500);
    const normals = geo.getAttribute('normal').array as Float32Array;
    expect(normals.every(Number.isFinite)).toBe(true);
  });

  it('gives every driver a helmet of their own, new drivers included', () => {
    const look = (id: string, teamId: string) => JSON.stringify(helmetDesign(id, teams.find((t) => t.id === teamId)!));
    expect(new Set(drivers.map((d) => look(d.id, d.teamId))).size).toBe(drivers.length);
    expect(look('somebody-new', 'haas')).toContain('#');
  });

  it('seats each car with its own driver', () => {
    const table = createDriverFigureTable(drivers, teams);
    const mesh = createDriverFigures(table, 20);
    seatDriver(mesh, 0, new THREE.Matrix4(), table, 'ham', cockpitFit('ferrari'));
    commitDrivers(mesh, 1);
    expect(mesh.geometry.getAttribute('aRider').getX(0)).toBe(drivers.findIndex((d) => d.id === 'ham'));
    // Ferrari's model has no steering wheel of its own; the stand-in RB22 does.
    expect(mesh.geometry.getAttribute('aFit').getW(0)).toBe(1);
    expect(cockpitFit('ferrari', false).wheel).toBe(false);
  });
});

it('tells team mates apart by the roof camera and the printed name', () => {
  const pair = drivers.filter((d) => d.teamId === 'redbull');
  expect(roofCameraColor(pair[0].id, drivers)).not.toBe(roofCameraColor(pair[1].id, drivers));
  expect(letteringText('full', pair[1])).toBe(pair[1].name);
});
