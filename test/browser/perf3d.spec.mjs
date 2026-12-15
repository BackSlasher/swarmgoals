// Frame-time probe for the 3D view (software WebGL here): First light and
// Gather (500), with and without MSAA, paused (render cost only).
import { test } from "./fixtures.mjs";

for (const route of ["first-light", "sandbox/gather-500"]) {
  for (const msaa of ["1", "0"]) {
    test(`perf ${route} msaa=${msaa}`, async ({ page }) => {
      await page.goto(`/?msaa=${msaa}#/${route}`);
      await page.waitForFunction(() => window.swarm?.renderer?.r3 && window.swarm.state.snap?.tick === 0);
      await page.waitForTimeout(500);
      const r = await page.evaluate(async () => {
        const r3 = window.swarm.renderer.r3;
        r3.forceContinuous = true;
        const times = [];
        await new Promise((done) => {
          let last = performance.now();
          const t0 = last;
          const f = (now) => {
            times.push(now - last);
            last = now;
            if (now - t0 < 3000) requestAnimationFrame(f);
            else done();
          };
          requestAnimationFrame(f);
        });
        r3.forceContinuous = false;
        const mean = times.reduce((a, b) => a + b, 0) / times.length;
        return { fps: +(1000 / mean).toFixed(1), frameMs: +mean.toFixed(1), cpuMs: +r3.stats.avgMs.toFixed(2) };
      });
      console.log(`PERF ${route} msaa=${msaa} ${JSON.stringify(r)}`);
    });
  }
}
