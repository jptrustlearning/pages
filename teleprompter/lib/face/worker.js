// Finds the face in small frames, off the main thread, entirely on this device.
// MediaPipe Face Mesh 0.4 (Google, Apache-2.0) expects a page, so give it the few page features it uses.
self.window = self;
self.alert = m => { throw Error(m); };
self.document = {
  createElement: tag => {
    if (tag === 'canvas') return new OffscreenCanvas(1, 1);
    const on = {};
    return { on, setAttribute(k, v) { this[k] = v; }, addEventListener(k, f) { on[k] = f; } };
  },
  body: { appendChild(s) { try { importScripts(s.src); s.on.load?.(); } catch (e) { console.warn('' + e); s.on.error?.(); } } },
};
const BIG = { 'face_mesh_solution_packed_assets.data': 3986256, 'face_mesh_solution_simd_wasm_bin.wasm': 6161697 };
let mesh, answer = null;
async function start() {
  // Download the big files first so the page can show progress; the library then reads them from cache.
  const all = Object.values(BIG).reduce((a, b) => a + b); let got = 0;
  await Promise.all(Object.keys(BIG).map(async f => {
    const r = await fetch(f); if (!r.ok) throw Error(f + ' ' + r.status);
    const rd = r.body.getReader();
    for (;;) { const { done, value } = await rd.read(); if (done) break; got += value.length; postMessage({ load: Math.min(.99, got / all) }); }
  }));
  importScripts('face_mesh.js');
  mesh = new FaceMesh({ locateFile: f => new URL(f, location.href).href });
  mesh.setOptions({ maxNumFaces: 1, refineLandmarks: false, selfieMode: false, useCpuInference: true, minDetectionConfidence: .5, minTrackingConfidence: .5 });
  mesh.onResults(r => { answer = r.multiFaceLandmarks?.[0] || null; });
  await mesh.initialize();
  await mesh.send({ image: new OffscreenCanvas(36, 64).getContext('2d').canvas }); // warm up
  postMessage({ ready: true });
}
start().catch(e => postMessage({ fail: String(e?.message || e) }));
onmessage = async ({ data: { id, img, pick } }) => {
  const t = performance.now(); answer = null;
  try { await mesh.send({ image: img }); } catch (e) { postMessage({ fail: String(e?.message || e) }); return; }
  img.close?.();
  let pts = null;
  if (answer) { pts = new Float32Array(pick.length * 2); pick.forEach((k, i) => { pts[i * 2] = answer[k].x; pts[i * 2 + 1] = answer[k].y; }); }
  postMessage({ id, pts, ms: performance.now() - t }, pts ? [pts.buffer] : []);
};
