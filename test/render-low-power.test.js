/* node test/render-low-power.test.js — the LOW POWER FLOOR (world.js) and Settings › POWER › FLOOR RENDERING (stationui.js).

   A station left open on a GPU-less Windows VM (WebView2 on WARP, "Microsoft Basic Render Driver") spent ~16,000 CPU-seconds
   in 19 h on its renderer + software GPU process: the floor's full-screen post chain (bloom, the barrel warp's per-frame
   WebGL upload, the CRT pass) and its 60 draws/s all ran on the CPU. Locked here, on the real code:
     1. the pace: with LOW POWER on, the floor draws at most 20/s while things move, 30/s while the hand pans, 5/s when the
        scene is still or the window is not focused; a caller cap and the FRAME BUDGET still apply. With it off (a real GPU on
        AUTO, or FULL) every tier is exactly the shipped one: 60 visible, 144 panning, 30 still.
     2. who: AUTO follows LiteFx.state().floor (a software renderer / no WebGL), FULL and LOW POWER are the user's word.
     3. the post chain: bloom, curve and the CRT pass (and the pointer maths that undo the curve) all ask postFxOn(), which is
        off in LOW POWER and still honours the internal no-scan flag.
     4. the wiring: LiteFx tells World when its GPU probe lands, World.init resolves the mode, and the setting reaches World. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const world = fs.readFileSync(path.join(root, 'frontend/app/world.js'), 'utf8');
const stationui = fs.readFileSync(path.join(root, 'frontend/app/stationui.js'), 'utf8');
const litefx = fs.readFileSync(path.join(root, 'frontend/app/litefx.js'), 'utf8');

// ---- the pacing block, lifted and run (the same slice test/render-pacing.test.js runs) --------------------------------
const from = world.indexOf('  const PACE_VISIBLE_MS'), to = world.indexOf('  function renderPace()');
A.ok(from > 0 && to > from, 'world.js carries the RENDER PACING block before renderPace()');
const block = world.slice(from, to);
A.ok(block.includes('LOW POWER FLOOR') && block.includes('function postFxOn()'), 'the LOW POWER FLOOR lives in the pacing block');
const env = { focused: true, now: 1000, lite: null, noScan: false };
const sandbox = {
  document: { hasFocus: () => env.focused, body: { classList: { contains: c => c === 'no-scan' && env.noScan } } },
  performance: { now: () => env.now },
  requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
  setTimeout: () => 1, clearTimeout: () => {},
};
Object.defineProperty(sandbox, 'LiteFx', { get: () => env.lite ? { state: () => env.lite } : undefined, enumerable: true });
vm.createContext(sandbox);
vm.runInContext('let frameCapMs = 0, lastDrawnAt = 0, running = true, raf = 0, camUserAt = 0; function frame() {}\n' + block +
  '\nthis.api = { paceMs, setRenderMode, renderMode, resolveRenderMode, postFxOn, cameraMoved, noteDrawCost, resetBudget: () => { drawCostMs = 0; },' +
  ' still: (v, due) => { stillNow = v; stillDue = due == null ? Infinity : due; }, cap: ms => { frameCapMs = ms; }, motionUntil: () => motionUntil,' +
  ' consts: { PACE_VISIBLE_MS, PACE_MOTION_MS, PACE_STILL_MS, PACE_MOTION_HOLD_MS, PACE_LOW_MS, PACE_LOW_HAND_MS, PACE_LOW_STILL_MS, PACE_LOW_BLUR_MS, RENDER_MODES } };', sandbox);
const W = sandbox.api, C = W.consts;
const near = (a, b) => Math.abs(a - b) < 1e-9;
const SWIFTSHADER = { floor: true, why: ['software-renderer', 'cores<=4'] };
const RTX = { floor: false, why: [] };

// 1. a real GPU on AUTO: every shipped tier, untouched
env.lite = RTX;
A.eq(W.setRenderMode('auto'), { pref: 'auto', lowPower: false, why: null }, 'AUTO on a real GPU: the full floor');
A.ok(near(W.paceMs(env.now), C.PACE_VISIBLE_MS), 'full floor: 60 draws/s while visible');
env.focused = false;
A.ok(near(W.paceMs(env.now), C.PACE_VISIBLE_MS), 'full floor: still 60 when not focused (Andrew 10-13, unchanged)');
env.focused = true;
W.cameraMoved();
A.ok(near(W.paceMs(env.now), C.PACE_MOTION_MS), 'full floor: 144 while the hand pans (unchanged)');
env.now += C.PACE_MOTION_HOLD_MS + 1;
W.still(true);
A.ok(near(W.paceMs(env.now), C.PACE_STILL_MS), 'full floor: the approved 30/s still tier (unchanged)');
W.still(false);
A.eq(W.postFxOn(), true, 'full floor: the post chain runs');

// 2. who: AUTO follows LiteFx, FULL and LOW POWER are the user's word
env.lite = SWIFTSHADER;
A.eq(W.resolveRenderMode(), true, 'AUTO on a software renderer: LOW POWER');
A.eq(W.renderMode(), { pref: 'auto', lowPower: true, why: 'software-renderer' }, '...and the readout says why');
A.eq(W.setRenderMode('full').lowPower, false, 'FULL keeps the full floor on a software renderer (the user overrides AUTO)');
A.eq(W.setRenderMode('low'), { pref: 'low', lowPower: true, why: 'setting' }, 'LOW POWER on any machine, by setting');
env.lite = null;
A.eq(W.setRenderMode('auto').lowPower, false, 'AUTO with no LiteFx verdict is the full floor (unsure keeps the shipped look)');
A.eq(W.setRenderMode('turbo').pref, 'auto', 'an unknown preference reads AUTO');
A.eq(C.RENDER_MODES.join(), 'auto,full,low', 'three modes');

// 1b. the low tier
env.lite = SWIFTSHADER; W.setRenderMode('auto');
A.ok(near(W.paceMs(env.now), C.PACE_LOW_MS) && Math.round(1000 / C.PACE_LOW_MS) === 20, 'LOW POWER: at most 20 draws/s while things move');
W.cameraMoved();
A.ok(near(W.paceMs(env.now), C.PACE_LOW_HAND_MS) && Math.round(1000 / C.PACE_LOW_HAND_MS) === 30, 'LOW POWER: 30/s while the hand pans (never the 144 tier)');
env.now += C.PACE_MOTION_HOLD_MS + 1;
W.still(true);
A.ok(near(W.paceMs(env.now), C.PACE_LOW_STILL_MS) && Math.round(1000 / C.PACE_LOW_STILL_MS) === 5, 'LOW POWER: 5/s for a still scene');
W.still(true, env.now - 1);
A.ok(near(W.paceMs(env.now), C.PACE_LOW_MS), 'LOW POWER: a change that is due lifts a still floor to the moving pace');
W.still(false);
env.focused = false;
A.ok(near(W.paceMs(env.now), C.PACE_LOW_BLUR_MS) && Math.round(1000 / C.PACE_LOW_BLUR_MS) === 5, 'LOW POWER: 5/s while the window is not focused');
W.cameraMoved();
A.ok(near(W.paceMs(env.now), C.PACE_LOW_BLUR_MS), '...whatever moves');
env.focused = true; env.now += C.PACE_MOTION_HOLD_MS + 1;
W.cap(400);
A.eq(W.paceMs(env.now), 400, 'a caller cap slower than the low tier still wins');
W.cap(0);
W.noteDrawCost(140);
A.ok(W.paceMs(env.now) > C.PACE_LOW_MS, 'the FRAME BUDGET still stretches a draw the machine cannot afford');
W.resetBudget();
A.ok(C.PACE_LOW_MS > C.PACE_VISIBLE_MS && C.PACE_LOW_STILL_MS >= 100 && C.PACE_LOW_BLUR_MS >= 100,
  'every low tier is slower than the shipped one, and the 5/s tiers wait in a timer (PACE_TIMER_MIN_MS), not a rAF spin');

// 3. the post chain
A.eq(W.postFxOn(), false, 'LOW POWER: no post chain');
W.setRenderMode('full');
A.eq(W.postFxOn(), true, 'FULL: the post chain runs');
env.noScan = true;
A.eq(W.postFxOn(), false, 'the internal no-scan flag still flattens the feed');
env.noScan = false;
for (const h of ['  function drawBloom(', '  function drawCurve(', '  function drawCRT(', '  function uncurvePoint(', '  function curvePoint(']) {
  const body = A.fnBody(world, h);
  A.ok(body && /!postFxOn\(\)/.test(body), h.trim() + ' asks postFxOn()');
  A.ok(body && !/'no-scan'/.test(body), h.trim() + ' reads no-scan only through postFxOn() (one switch, so the pointer maths can never disagree with the picture)');
}

// 4. wiring
A.ok(/cv = canvas; ctx = cv\.getContext\('2d'\);\s*resolveRenderMode\(\);/.test(world), 'World.init resolves the mode before the first draw');
A.ok(/setRenderMode, renderMode, liteFxChanged: \(\) => \{ resolveRenderMode\(\); \}/.test(world), 'World exports setRenderMode, renderMode and liteFxChanged');
A.ok(/World\.liteFxChanged\(\)/.test(A.fnBody(litefx, '  function apply(')), 'LiteFx tells World every time its verdict is applied (the GPU probe lands after boot)');
A.ok(/floorRender: 'auto'/.test(A.fnBody(stationui, '  function defaults(')), 'the setting defaults to AUTO');
A.ok(/World\.setRenderMode\(resolveFloorRender\(s\.floorRender\)\)/.test(A.fnBody(stationui, '  function applySettings(')), 'applySettings hands the setting to World');
const steps = (stationui.match(/const FLOOR_STEPS = \[([\s\S]*?)\];/) || [])[1] || '';
A.eq((steps.match(/\['(\w+)',/g) || []).map(s => s.slice(2, -2)), C.RENDER_MODES, 'the chips offer exactly the modes World knows');
A.ok(/floorRender: store\.settings\.floorRender/.test(stationui), 'a station backup carries the setting');

A.report('render low power');
