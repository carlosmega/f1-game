import * as THREE from 'three';

let cachedIsSoftwareWebGL: boolean | null = null;

export function isSoftwareWebGL(gl: THREE.WebGLRenderer): boolean {
  if (cachedIsSoftwareWebGL !== null) return cachedIsSoftwareWebGL;
  try {
    const ctx = gl.getContext();
    const dbg = ctx.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbg ? String(ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    const baseRenderer = String(ctx.getParameter(ctx.RENDERER) ?? '');
    if (
      /SwiftShader|llvmpipe|Software|Subzero|Basic Render|Mesa OffScreen/i.test(
        `${renderer} ${baseRenderer}`
      )
    ) {
      cachedIsSoftwareWebGL = true;
      return true;
    }
    const probeCanvas = document.createElement('canvas');
    const hwCtx =
      probeCanvas.getContext('webgl2', { failIfMajorPerformanceCaveat: true }) ??
      probeCanvas.getContext('webgl', { failIfMajorPerformanceCaveat: true });
    if (!hwCtx) {
      cachedIsSoftwareWebGL = true;
      return true;
    }
    hwCtx.getExtension('WEBGL_lose_context')?.loseContext();
    cachedIsSoftwareWebGL = false;
    return false;
  } catch {
    cachedIsSoftwareWebGL = false;
    return false;
  }
}

export function detectSoftwareWebGLSync(): boolean {
  if (cachedIsSoftwareWebGL !== null) return cachedIsSoftwareWebGL;
  try {
    const probeCanvas = document.createElement('canvas');
    const hwCtx =
      probeCanvas.getContext('webgl2', { failIfMajorPerformanceCaveat: true }) ??
      probeCanvas.getContext('webgl', { failIfMajorPerformanceCaveat: true });
    if (!hwCtx) {
      cachedIsSoftwareWebGL = true;
      return true;
    }
    const dbg = hwCtx.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbg ? String(hwCtx.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    const baseRenderer = String(hwCtx.getParameter(hwCtx.RENDERER) ?? '');
    hwCtx.getExtension('WEBGL_lose_context')?.loseContext();
    cachedIsSoftwareWebGL = /SwiftShader|llvmpipe|Software|Subzero|Basic Render|Mesa OffScreen/i.test(
      `${renderer} ${baseRenderer}`
    );
    return cachedIsSoftwareWebGL;
  } catch {
    return false;
  }
}
