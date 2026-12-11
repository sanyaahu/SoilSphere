// Design Presentation, slides 3, 4 and 9: 20 cm ID, ~3.8 L, 300 s, 30 ppm.
// Closed static chamber: F = slope(ppm/s) * P(Pa) * V(m³) / (R * T(K) * A(m²)).
// ppm = µmol/mol, so the result is µmol CO₂ m⁻² s⁻¹ without another 1e-6.
export const FLUX_DURATION_MS = 300_000;
export const FLUX_POLL_MS = 3000;
export const FLUX_MAX_GAP_MS = 30_000;
export const DEFAULT_FLUX_SETTINGS = { diameterCm: 20, volumeLiters: 3.8, pressureKpa: 101.325 };
export type FluxSettings = typeof DEFAULT_FLUX_SETTINGS;
export type FluxSample = { elapsedSeconds: number; co2Ppm: number; temperatureC: number | null; freshnessVerified: boolean };
export type FluxReading = Omit<FluxSample, 'elapsedSeconds'> & { sampleId: number | null; ageMs: number };
export type FluxResult = {
  startedAt: string; deviceUrl: string; settings: FluxSettings; samples: FluxSample[];
  durationSeconds: number; startPpm: number; endPpm: number; deltaPpm: number;
  slopePpmPerMinute: number; rSquared: number | null; temperatureC: number | null;
  areaM2: number; fluxUmolM2S: number | null; fluxMgCo2M2Hour: number | null; warnings: string[];
};

export function validateFluxSettings(settings: FluxSettings) {
  for (const [name, value] of Object.entries(settings)) {
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${name === 'diameterCm' ? 'Dome diameter' : name === 'volumeLiters' ? 'Air volume' : 'Pressure'} must be greater than zero.`);
  }
  if (settings.pressureKpa < 30 || settings.pressureKpa > 120) throw new Error('Enter atmospheric pressure between 30 and 120 kPa.');
  const area = Math.PI * (settings.diameterCm / 200) ** 2;
  const volume = settings.volumeLiters / 1000;
  if (![area, volume, volume / area].every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('Chamber dimensions are outside the supported numeric range. Check the units.');
  }
}

export function parseFluxReading(payload: unknown): FluxReading {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('The ESP32 returned no sensor data.');
  const data = payload as Record<string, unknown>;
  if (typeof data.co2 !== 'number' || !Number.isFinite(data.co2) || data.co2 < 400 || data.co2 >= 10000) {
    throw new Error('CO₂ is missing or outside the 400–10,000 ppm design range. Ventilate the dome and check the sensor.');
  }
  if (data.pumpRunning === true) throw new Error('The water pump is running. Measure flux when watering has stopped.');
  const hasFreshness = 'co2SampleId' in data || 'co2AgeMs' in data;
  const verified = typeof data.co2SampleId === 'number' && Number.isInteger(data.co2SampleId) && data.co2SampleId > 0
    && typeof data.co2AgeMs === 'number' && Number.isFinite(data.co2AgeMs) && data.co2AgeMs >= 0 && data.co2AgeMs <= 10000;
  if (hasFreshness && !verified) throw new Error('The CO₂ sensor has stopped updating. Check the SCD30 before starting again.');
  return {
    co2Ppm: data.co2, temperatureC: typeof data.temperature === 'number' && Number.isFinite(data.temperature)
      && data.temperature >= -40 && data.temperature <= 85 ? data.temperature : null,
    freshnessVerified: verified, sampleId: verified ? data.co2SampleId as number : null,
    ageMs: verified ? data.co2AgeMs as number : 0,
  };
}

export function calculateFlux(samples: FluxSample[], settings: FluxSettings) {
  validateFluxSettings(settings);
  if (samples.length < 11) throw new Error('Too few readings for a five-minute result. Start another run.');
  samples.forEach((sample, i) => {
    if (!Number.isFinite(sample.elapsedSeconds) || sample.elapsedSeconds < 0 || !Number.isFinite(sample.co2Ppm)
      || sample.co2Ppm < 400 || sample.co2Ppm >= 10000) throw new Error('Invalid CO₂ reading in this run.');
    if (i && (sample.elapsedSeconds <= samples[i - 1].elapsedSeconds
      || sample.elapsedSeconds - samples[i - 1].elapsedSeconds > FLUX_MAX_GAP_MS / 1000)) {
      throw new Error('Readings have a gap over 30 seconds or invalid timestamps. Start another run.');
    }
  });
  const first = samples[0], last = samples[samples.length - 1];
  const durationSeconds = last.elapsedSeconds - first.elapsedSeconds;
  if (durationSeconds < 300 || durationSeconds > 315) throw new Error('The recording did not cover an uninterrupted five-minute window. Start another run.');
  const meanTime = samples.reduce((sum, p) => sum + p.elapsedSeconds, 0) / samples.length;
  const meanCo2 = samples.reduce((sum, p) => sum + p.co2Ppm, 0) / samples.length;
  const sxx = samples.reduce((sum, p) => sum + (p.elapsedSeconds - meanTime) ** 2, 0);
  const sxy = samples.reduce((sum, p) => sum + (p.elapsedSeconds - meanTime) * (p.co2Ppm - meanCo2), 0);
  const syy = samples.reduce((sum, p) => sum + (p.co2Ppm - meanCo2) ** 2, 0);
  const slope = sxy / sxx;
  const rSquared = syy === 0 ? null : Math.max(0, Math.min(1, sxy ** 2 / (sxx * syy)));
  const temperatures = samples.map(p => p.temperatureC).filter((v): v is number => v !== null && Number.isFinite(v) && v >= -40 && v <= 85);
  // Require a measured chamber temperature for every point. Never substitute outdoor weather.
  const temperatureC = temperatures.length === samples.length ? temperatures.reduce((a, b) => a + b, 0) / temperatures.length : null;
  const areaM2 = Math.PI * (settings.diameterCm / 200) ** 2;
  const fluxUmolM2S = temperatureC === null ? null : slope * settings.pressureKpa * 1000 * settings.volumeLiters / 1000
    / (8.314462618 * (temperatureC + 273.15) * areaM2);
  if (fluxUmolM2S !== null && !Number.isFinite(fluxUmolM2S * 44.01 * 3.6)) throw new Error('Flux is outside the supported numeric range. Check chamber dimensions.');
  const warnings: string[] = [];
  const deltaPpm = last.co2Ppm - first.co2Ppm;
  if (Math.abs(deltaPpm) < 30) warnings.push('Change is below the design target of 30 ppm over five minutes. Treat the flux as below the demonstrated resolution, not zero.');
  if (rSquared !== null && rSquared < 0.9) warnings.push('CO₂ did not follow a steady linear trend (R² < 0.90). Check the seal, mixing and temperature; repeat the run.');
  if (temperatures.length && Math.max(...temperatures) - Math.min(...temperatures) > 2) warnings.push('Chamber temperature changed by more than 2°C. Heating can bias the flux estimate.');
  if (temperatureC === null) warnings.push('Chamber temperature was missing for part of the run. Concentration change is available; flux requires complete temperature readings.');
  if (samples.some(p => !p.freshnessVerified)) warnings.push('This firmware does not report CO₂ sample freshness. A responsive ESP32 may still repeat a stalled sensor value. Upload the updated FinalWithSupabase firmware for freshness checks.');
  if (fluxUmolM2S !== null && (fluxUmolM2S < 0.5 || fluxUmolM2S > 150)) warnings.push('Flux is outside the presentation’s assumed 0.5–150 µmol/m²/s release range. Negative values indicate falling chamber CO₂; they do not by themselves prove soil uptake.');
  return { durationSeconds, startPpm: first.co2Ppm, endPpm: last.co2Ppm, deltaPpm, slopePpmPerMinute: slope * 60,
    rSquared, temperatureC, areaM2, fluxUmolM2S,
    fluxMgCo2M2Hour: fluxUmolM2S === null ? null : fluxUmolM2S * 44.01 * 3.6, warnings };
}

export async function readFluxSensor(deviceUrl: string, signal: AbortSignal): Promise<FluxReading> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) controller.abort();
  const timer = setTimeout(abort, 8000);
  try {
    const response = await fetch(`${deviceUrl}/sensors`, { signal: controller.signal, cache: 'no-store' });
    if (!response.ok) throw new Error(`ESP32 returned HTTP ${response.status}. Check the Device address.`);
    return parseFluxReading(await response.json());
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

export function waitForFlux(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new Error('Measurement cancelled.')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
}

// Injectable monotonic clock and reader let tests exercise a full five minutes instantly.
export async function recordFlux(options: {
  signal: AbortSignal; read: () => Promise<FluxReading>; now: () => number;
  wait: (ms: number, signal: AbortSignal) => Promise<void>;
  onSample: (samples: FluxSample[]) => void;
}): Promise<FluxSample[]> {
  const samples: FluxSample[] = [];
  let start: number | null = null, lastId: number | null = null;
  let freshnessMode: boolean | null = null;
  while (!options.signal.aborted) {
    const before = options.now();
    const reading = await options.read();
    if (options.signal.aborted) throw new Error('Measurement cancelled.');
    const acquired = options.now() - reading.ageMs;
    if (freshnessMode !== null && freshnessMode !== reading.freshnessVerified) throw new Error('Device freshness information changed during the run. Start again.');
    freshnessMode = reading.freshnessVerified;
    if (lastId !== null && reading.sampleId !== null && reading.sampleId < lastId) throw new Error('The ESP32 restarted during the run. Start again.');
    if (reading.sampleId === null || reading.sampleId !== lastId) {
      start ??= acquired;
      const elapsedSeconds = (acquired - start) / 1000;
      if (samples.length && (elapsedSeconds <= samples[samples.length - 1].elapsedSeconds
        || elapsedSeconds - samples[samples.length - 1].elapsedSeconds > FLUX_MAX_GAP_MS / 1000)) {
        throw new Error('The sensor recording was interrupted. Keep this screen open and start again.');
      }
      samples.push({ elapsedSeconds, co2Ppm: reading.co2Ppm, temperatureC: reading.temperatureC, freshnessVerified: reading.freshnessVerified });
      lastId = reading.sampleId;
      options.onSample([...samples]);
      if (elapsedSeconds >= FLUX_DURATION_MS / 1000) return samples;
    }
    if (start !== null && options.now() - start - samples[samples.length - 1].elapsedSeconds * 1000 > FLUX_MAX_GAP_MS) {
      throw new Error('No new CO₂ sample for 30 seconds. Check the sensor and start again.');
    }
    await options.wait(Math.max(0, FLUX_POLL_MS - (options.now() - before)), options.signal);
  }
  throw new Error('Measurement cancelled.');
}

export function fluxCsv(result: FluxResult): string {
  const quote = (v: unknown) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const metadata = Object.entries({ startedAt: result.startedAt, deviceUrl: result.deviceUrl, ...result.settings,
    areaM2: result.areaM2, durationSeconds: result.durationSeconds, deltaPpm: result.deltaPpm,
    slopePpmPerMinute: result.slopePpmPerMinute, temperatureC: result.temperatureC, rSquared: result.rSquared,
    fluxUmolM2S: result.fluxUmolM2S, fluxMgCo2M2Hour: result.fluxMgCo2M2Hour,
    method: 'Closed-chamber linear regression; wet-air estimate; pressure entered by user', warnings: result.warnings.join(' | ') });
  return [...metadata.map(([k, v]) => `${quote(k)},${quote(v)}`), '',
    'elapsed_seconds,co2_ppm,temperature_c,freshness_verified',
    ...result.samples.map(p => [p.elapsedSeconds, p.co2Ppm, p.temperatureC ?? '', p.freshnessVerified].join(','))].join('\n');
}
