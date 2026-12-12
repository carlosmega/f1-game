import { addAfterEffect, addEffect, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';

/** The HUD is opt-in via `?perf=1` so players never see it. */
export function usePerfHudEnabled(): boolean {
  return useMemo(
    () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('perf'),
    []
  );
}

/**
 * On-device performance readout (fps, draw calls, triangles, DPR) to tune quality presets on
 * real phones/PCs. Writes straight to a DOM node twice a second: no React renders.
 * Counts every render per frame (scene, shadow maps and post-processing passes).
 */
export function PerfHud({ quality }: { quality: string }) {
  const gl = useThree((s) => s.gl);

  useEffect(() => {
    const el = document.createElement('div');
    el.style.cssText =
      'position:fixed;top:56px;right:8px;z-index:9999;padding:6px 8px;border-radius:6px;' +
      'background:rgba(0,0,0,.72);color:#a7f3d0;font:11px/1.35 ui-monospace,monospace;' +
      'pointer-events:none;white-space:pre';
    el.dataset.testid = 'perf-hud';
    document.body.appendChild(el);

    gl.info.autoReset = false;
    let frames = 0;
    let calls = 0;
    let triangles = 0;
    let last = performance.now();

    const unsubBefore = addEffect(() => gl.info.reset());
    const unsubAfter = addAfterEffect(() => {
      frames++;
      calls += gl.info.render.calls;
      triangles += gl.info.render.triangles;
      const now = performance.now();
      if (now - last >= 500) {
        const fps = (frames * 1000) / (now - last);
        el.textContent =
          `${quality}  ${fps.toFixed(0)} fps  dpr ${gl.getPixelRatio().toFixed(2)}\n` +
          `draw calls ${Math.round(calls / frames)}\n` +
          `triangles  ${(triangles / frames / 1e6).toFixed(2)} M\n` +
          `geometries ${gl.info.memory.geometries}  textures ${gl.info.memory.textures}`;
        frames = 0;
        calls = 0;
        triangles = 0;
        last = now;
      }
    });

    return () => {
      unsubBefore();
      unsubAfter();
      gl.info.autoReset = true;
      el.remove();
    };
  }, [gl, quality]);

  return null;
}
