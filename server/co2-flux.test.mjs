import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateFlux, DEFAULT_FLUX_SETTINGS as settings, parseFluxReading, recordFlux,
  readFluxSensor, waitForFlux, fluxCsv } from '../src/co2-flux.ts';

const series = (slope = 1, temperatureC = 25) => Array.from({ length: 101 }, (_, i) => ({
  elapsedSeconds: i * 3, co2Ppm: 500 + slope * i * 3, temperatureC, freshnessVerified: true,
}));
const reading = (co2Ppm = 500, sampleId = 1) => ({ co2Ppm, sampleId, ageMs: 0, temperatureC: 25, freshnessVerified: true });
const close = (a, b, tolerance = 1e-8) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);

test('known 300 ppm rise yields correct molar and CO2 mass flux with design geometry', () => {
  const result = calculateFlux(series(), settings);
  // Independent gas-density calculation: 40.874 mol/m³ at 25°C, 1 atm.
  const densityMolM3 = 101325 / (8.314462618 * 298.15);
  const expected = densityMolM3 * 0.0038 / (Math.PI * 0.1 ** 2);
  close(result.fluxUmolM2S, expected);
  close(result.fluxMgCo2M2Hour, expected * 44.01 / 1000 * 3600);
  assert.equal(result.deltaPpm, 300);
  assert.equal(result.slopePpmPerMinute, 60);
  assert.equal(result.rSquared, 1);
  assert.equal(result.warnings.length, 0);
});

test('presentation low and high flux targets correspond to about 30 and 9200 ppm rises', () => {
  const area = Math.PI * 0.1 ** 2;
  for (const flux of [0.5, 150]) {
    const slope = flux * area * 8.314462618 * 298.15 / (101325 * 0.0038);
    const data = series(slope).map(p => ({ ...p, co2Ppm: p.co2Ppm - 100 }));
    const result = calculateFlux(data, settings);
    close(result.fluxUmolM2S, flux);
    assert.ok(flux === 0.5 ? result.deltaPpm > 30 && result.deltaPpm < 31 : result.endPpm > 9500 && result.endPpm < 9700);
  }
});

test('regression uses actual irregular timestamps; volume, area, P and T affect flux correctly', () => {
  const data = series().filter((_, i) => i === 100 || i % 3 !== 1).map(p => ({ ...p, co2Ppm: 500 + 0.5 * p.elapsedSeconds }));
  const result = calculateFlux(data, settings);
  close(result.slopePpmPerMinute, 30);
  close(calculateFlux(data, { ...settings, volumeLiters: 7.6 }).fluxUmolM2S, result.fluxUmolM2S * 2);
  close(calculateFlux(data, { ...settings, diameterCm: 40 }).fluxUmolM2S, result.fluxUmolM2S / 4);
  close(calculateFlux(data, { ...settings, pressureKpa: settings.pressureKpa / 2 }).fluxUmolM2S, result.fluxUmolM2S / 2);
  const hot = data.map(p => ({ ...p, temperatureC: 35 }));
  close(calculateFlux(hot, settings).fluxUmolM2S / result.fluxUmolM2S, 298.15 / 308.15);
});

test('zero, low, falling, noisy and missing-temperature signals are reported honestly', () => {
  const flat = calculateFlux(series(0), settings);
  assert.equal(flat.fluxUmolM2S, 0);
  assert.equal(flat.rSquared, null);
  assert.ok(flat.warnings.some(w => w.includes('30 ppm')));
  assert.ok(calculateFlux(series(-0.1), settings).fluxUmolM2S < 0);
  const missing = series(); missing[10].temperatureC = null;
  assert.equal(calculateFlux(missing, settings).fluxUmolM2S, null);
  assert.equal(calculateFlux(missing, settings).deltaPpm, 300);
  const noisy = series(0).map((p, i) => ({ ...p, co2Ppm: 500 + i % 2 * 200 }));
  assert.ok(calculateFlux(noisy, settings).warnings.some(w => w.includes('R²')));
  const warming = series().map((p, i) => ({ ...p, temperatureC: 25 + i / 10 }));
  assert.ok(calculateFlux(warming, settings).warnings.some(w => w.includes('2°C')));
});

test('incomplete runs, long gaps, invalid times, clipping, and invalid geometry cannot yield flux', () => {
  for (const data of [series().slice(0, 100), series().slice(0, 4), series().filter((_, i) => i < 30 || i > 45),
    series().map((p, i) => i === 3 ? { ...p, elapsedSeconds: 3 } : p),
    series().map((p, i) => i === 3 ? { ...p, co2Ppm: 10000 } : p)]) {
    assert.throws(() => calculateFlux(data, settings));
  }
  for (const invalid of [0, -1, NaN, Infinity]) assert.throws(() => calculateFlux(series(), { ...settings, volumeLiters: invalid }));
  assert.throws(() => calculateFlux(series(), { ...settings, pressureKpa: 1000 }));
});

test('ESP32 parsing rejects stale, invalid, saturated and watering readings; supports legacy firmware explicitly', () => {
  for (const data of [null, {}, { co2: '500' }, { co2: 10000 }, { co2: 399 }, { co2: NaN },
    { co2: 500, pumpRunning: true }, { co2: 500, co2SampleId: 0, co2AgeMs: null },
    { co2: 500, co2SampleId: 10, co2AgeMs: 11000 }]) assert.throws(() => parseFluxReading(data));
  assert.equal(parseFluxReading({ co2: 500, temperature: 25 }).freshnessVerified, false);
  assert.equal(parseFluxReading({ co2: 500, temperature: 25, co2SampleId: 10, co2AgeMs: 300 }).freshnessVerified, true);
  const legacy = series().map(p => ({ ...p, freshnessVerified: false }));
  assert.ok(calculateFlux(legacy, settings).warnings.some(w => w.includes('freshness')));
});

test('full measurement lasts five actual minutes with a monotonic clock and no overlapping reads', async () => {
  let now = 0, requests = 0;
  const controller = new AbortController();
  const result = await recordFlux({ signal: controller.signal, now: () => now,
    read: async () => { requests++; return reading(500 + now / 1000, requests); },
    wait: async ms => { now += ms; }, onSample: () => {},
  });
  assert.equal(now, 300000); assert.equal(requests, 101);
  assert.equal(calculateFlux(result, settings).deltaPpm, 300);
});

test('cancellation and failed device reads never complete a partial run', async () => {
  let now = 0;
  const controller = new AbortController();
  await assert.rejects(recordFlux({ signal: controller.signal, now: () => now,
    read: async () => reading(), wait: async ms => { now += ms; controller.abort(); }, onSample: () => {},
  }), /cancelled/);
  await assert.rejects(recordFlux({ signal: new AbortController().signal, now: () => now,
    read: async () => { throw new Error('Wi-Fi lost'); }, wait: async () => {}, onSample: () => {},
  }), /Wi-Fi lost/);
});

test('duplicate samples are skipped, a stalled sensor stops, and device restarts cannot mix recordings', async () => {
  for (const mode of ['stall', 'restart', 'gap', 'metadata']) {
    let now = 0, count = 0;
    const promise = recordFlux({ signal: new AbortController().signal, now: () => now,
      read: async () => {
        count++;
        if (mode === 'stall') return reading(500, 1);
        if (mode === 'restart') return reading(500, count < 3 ? count + 10 : 1);
        if (mode === 'metadata') return { ...reading(), freshnessVerified: count === 1 };
        return reading(500, count);
      }, wait: async ms => { now += mode === 'gap' ? 40000 : ms; }, onSample: () => {},
    });
    await assert.rejects(promise, /30 seconds|restarted|interrupted|freshness/);
  }
});

test('direct sensor request cannot substitute backend or demo data; cancellation aborts the fetch', async () => {
  const originalFetch = globalThis.fetch;
  let calls = [];
  try {
    globalThis.fetch = async (url, options) => {
      calls.push(url); assert.equal(options.cache, 'no-store');
      return { ok: true, json: async () => ({ co2: 600, temperature: 25 }) };
    };
    assert.equal((await readFluxSensor('http://device.local', new AbortController().signal)).co2Ppm, 600);
    assert.deepEqual(calls, ['http://device.local/sensors']);
    globalThis.fetch = async (_, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    const controller = new AbortController();
    const pending = readFluxSensor('http://device.local', controller.signal);
    controller.abort(); await assert.rejects(pending, /aborted/);
  } finally { globalThis.fetch = originalFetch; }
  const controller = new AbortController(); controller.abort();
  await assert.rejects(waitForFlux(100, controller.signal), /cancelled/);
});

test('CSV includes raw readings, units, geometry, pressure, method, and warnings', () => {
  const samples = series();
  const csv = fluxCsv({ ...calculateFlux(samples, settings), samples, settings, startedAt: '2026-12-11T12:00:00Z', deviceUrl: 'http://device.local' });
  for (const text of ['co2_ppm', 'temperature_c', 'fluxUmolM2S', 'diameterCm', 'volumeLiters', 'pressureKpa', 'wet-air estimate', '0,500,25,true', '300,800,25,true']) assert.ok(csv.includes(text));
});
