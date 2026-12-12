import * as THREE from 'three';

/**
 * Shared procedural F1 2026 aerodynamic geometries (allocated once, reused by Garage3D & Instanced TrackScene3D).
 * Designed around 2026 regulations: narrower agile chassis, sculpted undercut sidepods,
 * sloped nose, sleek shark fin, Venturi floor, curved multi-element active wings, halo, and rounded 18" tyres.
 */

export interface F1GeometryPack {
  monocoque: THREE.BufferGeometry;
  sidepodLeft: THREE.BufferGeometry;
  sidepodRight: THREE.BufferGeometry;
  floor: THREE.BufferGeometry;
  sharkFin: THREE.BufferGeometry;
  frontWingMain: THREE.BufferGeometry;
  frontWingFlap: THREE.BufferGeometry;
  rearWingMain: THREE.BufferGeometry;
  rearWingFlap: THREE.BufferGeometry;
  halo: THREE.BufferGeometry;
  tyreFront: THREE.BufferGeometry;
  tyreRear: THREE.BufferGeometry;
  rim: THREE.BufferGeometry;
  sidewallRing: THREE.BufferGeometry;
}

let cachedPack: F1GeometryPack | null = null;

/** Sculpted central nose + cockpit survival cell + airbox hump (extruded along X, centered at X=0) */
function createMonocoqueGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  // Profile in (Z_forward, Y_up) plane, then rotated so Z is +forward
  s.moveTo(-2.05, 0.16); // rear gearbox tail
  s.lineTo(-1.35, 0.16);
  s.lineTo(-0.3, 0.14);
  s.lineTo(1.15, 0.16);
  s.lineTo(2.45, 0.18); // sleek nose tip underside
  s.quadraticCurveTo(2.62, 0.22, 2.48, 0.28); // rounded FIA nose tip
  s.lineTo(1.35, 0.44); // sloped nose bridge
  s.lineTo(0.55, 0.56); // front bulkhead / cockpit rim
  s.lineTo(0.05, 0.52); // cockpit dip
  s.lineTo(-0.35, 0.88); // tall overhead airbox roll hoop
  s.quadraticCurveTo(-0.75, 0.9, -1.25, 0.68); // engine cover slope
  s.quadraticCurveTo(-1.75, 0.52, -2.05, 0.34); // coke-bottle rear exit
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.46,
    bevelEnabled: true,
    bevelSegments: 3,
    steps: 1,
    bevelSize: 0.08,
    bevelThickness: 0.09,
  });
  // Center along X (extrusion axis) and orient shape-X -> world-Z
  geo.translate(0, 0, -0.23);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/** Sculpted undercut F1 2026 sidepod (mirrored left/right) */
function createSidepodGeometry(side: 1 | -1): THREE.BufferGeometry {
  const s = new THREE.Shape();
  // Top-down silhouette in (X_lateral, Z_forward)
  s.moveTo(0.24, 0.52); // inner front
  s.lineTo(0.68, 0.46); // radiator intake outer lip
  s.quadraticCurveTo(0.78, 0.15, 0.72, -0.45); // sweeping outer waist
  s.quadraticCurveTo(0.62, -1.15, 0.28, -1.62); // tight coke-bottle taper
  s.lineTo(0.18, -1.62);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.28,
    bevelEnabled: true,
    bevelSegments: 3,
    steps: 1,
    bevelSize: 0.06,
    bevelThickness: 0.08,
  });
  // Shape is in XY -> rotateX(-PI/2) + rotateY(PI) maps depth -> +Y up and shape +Y -> +Z forward
  geo.rotateX(-Math.PI / 2);
  geo.rotateY(Math.PI);
  geo.translate(0, 0.2, 0);
  if (side === -1) {
    geo.scale(-1, 1, 1);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i += 3) {
      const x1 = pos.getX(i + 1);
      const y1 = pos.getY(i + 1);
      const z1 = pos.getZ(i + 1);
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      pos.setXYZ(i + 2, x1, y1, z1);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/** Sculpted carbon Venturi floor with side winglet cutouts */
function createFloorGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.34, 1.32);
  s.lineTo(0.34, 1.32);
  s.lineTo(0.76, 0.78);
  s.lineTo(0.84, -0.95);
  s.lineTo(0.66, -1.78);
  s.lineTo(0.42, -2.05);
  s.lineTo(-0.42, -2.05);
  s.lineTo(-0.66, -1.78);
  s.lineTo(-0.84, -0.95);
  s.lineTo(-0.76, 0.78);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.045,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelSize: 0.015,
    bevelThickness: 0.012,
  });
  geo.rotateX(-Math.PI / 2);
  geo.rotateY(Math.PI);
  geo.translate(0, 0.11, 0);
  geo.computeVertexNormals();
  return geo;
}

/** Dorsal aerodynamic shark fin behind airbox */
function createSharkFinGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.42, 0.88);
  s.lineTo(-1.58, 0.84);
  s.lineTo(-1.82, 0.44);
  s.lineTo(-0.42, 0.56);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.036,
    bevelEnabled: false,
  });
  geo.translate(0, 0, -0.018);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/** Swept arrow-shaped front wing main plane */
function createFrontWingMainGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.92, 0.05);
  s.lineTo(-0.22, 0.24);
  s.lineTo(0.22, 0.24);
  s.lineTo(0.92, 0.05);
  s.lineTo(0.9, -0.2);
  s.lineTo(0.22, -0.08);
  s.lineTo(-0.22, -0.08);
  s.lineTo(-0.9, -0.2);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.035,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.01,
    bevelThickness: 0.01,
  });
  geo.rotateX(-Math.PI / 2);
  geo.rotateY(Math.PI);
  geo.computeVertexNormals();
  return geo;
}

/** Active front wing movable upper flap */
function createFrontWingFlapGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.84, 0.02);
  s.lineTo(-0.24, 0.14);
  s.lineTo(0.24, 0.14);
  s.lineTo(0.84, 0.02);
  s.lineTo(0.82, -0.14);
  s.lineTo(-0.82, -0.14);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.028,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelSize: 0.008,
    bevelThickness: 0.008,
  });
  geo.rotateX(-Math.PI / 2);
  geo.rotateY(Math.PI);
  geo.computeVertexNormals();
  return geo;
}

/** Curved FIA 2026 rear wing main plane (spoon-shaped center) */
function createRearWingElementGeometry(width: number, chord: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(width, 0.036, chord, 10, 1, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // Subtle spoon curve dipping gently in center + cambered airfoil
    const normX = x / (width * 0.5);
    const spoonDip = (1 - normX * normX) * -0.035;
    const camber = Math.cos((z / chord) * Math.PI) * 0.02;
    pos.setY(i, y + spoonDip + camber);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Curved FIA Halo tube wrapping around cockpit */
function createHaloGeometry(): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.26, 0.58, -0.22),
    new THREE.Vector3(-0.28, 0.72, 0.18),
    new THREE.Vector3(0, 0.74, 0.52),
    new THREE.Vector3(0.28, 0.72, 0.18),
    new THREE.Vector3(0.26, 0.58, -0.22),
  ]);
  return new THREE.TubeGeometry(curve, 22, 0.032, 8, false);
}

/** Rounded 18-inch F1 tyre profile using LatheGeometry (authentic curved shoulder, not sharp cylinder!) */
function createRoundedTyreGeometry(radius: number, width: number): THREE.BufferGeometry {
  const halfW = width * 0.5;
  const innerR = radius * 0.58;
  const shoulderR = radius * 0.95;
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(innerR, -halfW),
    new THREE.Vector2(shoulderR, -halfW),
    new THREE.Vector2(radius, -halfW * 0.8),
    new THREE.Vector2(radius, halfW * 0.8),
    new THREE.Vector2(shoulderR, halfW),
    new THREE.Vector2(innerR, halfW),
  ];
  const geo = new THREE.LatheGeometry(pts, 28);
  // Rotate so wheel axle is along X
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

export function getF1GeometryPack(): F1GeometryPack {
  if (cachedPack) return cachedPack;

  cachedPack = {
    monocoque: createMonocoqueGeometry(),
    sidepodLeft: createSidepodGeometry(-1),
    sidepodRight: createSidepodGeometry(1),
    floor: createFloorGeometry(),
    sharkFin: createSharkFinGeometry(),
    frontWingMain: createFrontWingMainGeometry(),
    frontWingFlap: createFrontWingFlapGeometry(),
    rearWingMain: createRearWingElementGeometry(1.02, 0.28),
    rearWingFlap: createRearWingElementGeometry(1.0, 0.22),
    halo: createHaloGeometry(),
    tyreFront: createRoundedTyreGeometry(0.35, 0.31),
    tyreRear: createRoundedTyreGeometry(0.37, 0.39),
    rim: new THREE.CylinderGeometry(0.21, 0.21, 0.33, 18),
    sidewallRing: new THREE.RingGeometry(0.225, 0.275, 24),
  };

  // Orient rim axle along X to match tyre
  cachedPack.rim.rotateZ(Math.PI / 2);

  return cachedPack;
}

/** Procedural woven carbon-fiber CanvasTexture (cached once, zero external file load) */
let cachedCarbonTex: THREE.CanvasTexture | null = null;
export function getCarbonTexture(): THREE.CanvasTexture {
  if (cachedCarbonTex) return cachedCarbonTex;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#151922';
    ctx.fillRect(0, 0, 64, 64);
    for (let y = 0; y < 64; y += 8) {
      for (let x = 0; x < 64; x += 8) {
        const alt = ((x + y) / 8) % 2 === 0;
        ctx.fillStyle = alt ? '#1f2533' : '#10141c';
        ctx.fillRect(x, y, 7, 4);
        ctx.fillStyle = alt ? '#181e29' : '#262d3d';
        ctx.fillRect(x, y + 4, 7, 4);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 12);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedCarbonTex = tex;
  return tex;
}

/** Procedural asphalt grain + rubbered racing groove texture */
let cachedAsphaltTex: THREE.CanvasTexture | null = null;
export function getAsphaltTexture(): THREE.CanvasTexture {
  if (cachedAsphaltTex) return cachedAsphaltTex;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#252b36';
    ctx.fillRect(0, 0, 256, 256);

    // Subtle darker rubbered racing groove down center
    const groove = ctx.createLinearGradient(0, 0, 256, 0);
    groove.addColorStop(0, '#2a313e');
    groove.addColorStop(0.22, '#222833');
    groove.addColorStop(0.5, '#1b2029');
    groove.addColorStop(0.78, '#222833');
    groove.addColorStop(1, '#2a313e');
    ctx.fillStyle = groove;
    ctx.fillRect(0, 0, 256, 256);

    // Crisp white track-limit lines on both edges
    ctx.fillStyle = 'rgba(241, 245, 249, 0.72)';
    ctx.fillRect(10, 0, 6, 256);
    ctx.fillRect(240, 0, 6, 256);

    // Fine asphalt speckle
    for (let i = 0; i < 1800; i++) {
      const x = (i * 73) % 256;
      const y = (i * 137) % 256;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.08)';
      ctx.fillRect(x, y, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedAsphaltTex = tex;
  return tex;
}

/** Procedural FIA red-and-white alternating kerb stripe texture */
let cachedKerbTex: THREE.CanvasTexture | null = null;
export function getKerbTexture(): THREE.CanvasTexture {
  if (cachedKerbTex) return cachedKerbTex;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 64, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedKerbTex = tex;
  return tex;
}
