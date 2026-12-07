import type { SensorReading } from './data';

export type SensorKey = 'moisturePercent' | 'oxygenPercent' | 'lightLux' | 'co2Ppm'
  | 'nitrogenMgKg' | 'phosphorusMgKg' | 'potassiumMgKg';
export type SensorStatus = { text: string; tone: 'good' | 'watch' | 'neutral' };
export type ReadingState = { demo: boolean; stale: boolean };

// Product defaults for this relative moisture scale, not crop-specific targets.
// Nutrient concentration and light/CO2 alone cannot establish plant health.
export const ADVICE_LIMITS = { dry: 20, moist: 40, wet: 70, veryWet: 90, lowOxygen: 18, watchOxygen: 19, nearAmbientOxygenMax: 21.5 };
const sensorMax: Record<SensorKey, number> = { moisturePercent: 100, oxygenPercent: 25, lightLux: 140000, co2Ppm: 10000, nitrogenMgKg: 2999, phosphorusMgKg: 2999, potassiumMgKg: 2999 };
const valid = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value);
const status = (text: string, tone: SensorStatus['tone'] = 'neutral'): SensorStatus => ({ text, tone });

export function sensorStatus(reading: SensorReading, key: SensorKey, state: ReadingState): SensorStatus {
  if (state.demo) return status('Preview value');
  if (state.stale) return status('Refresh reading');
  const value = reading[key];
  if (!valid(value)) return status(key === 'moisturePercent' && valid(reading.moistureRaw) ? 'Calibrate moisture' : 'Not measured');
  if (value < 0 || value > sensorMax[key]) return status(key === 'moisturePercent' ? 'Check calibration' : 'Outside sensor range', 'watch');
  switch (key) {
    case 'moisturePercent':
      if (value === 0) return status('Dry — check probe', 'watch');
      if (value < ADVICE_LIMITS.dry) return status('Near dry reference', 'watch');
      if (value < ADVICE_LIMITS.moist) return status('Lower moisture');
      if (value <= ADVICE_LIMITS.wet) return status('Moderate moisture', 'good');
      if (value >= ADVICE_LIMITS.veryWet && valid(reading.oxygenPercent) && reading.oxygenPercent >= 0 && reading.oxygenPercent < ADVICE_LIMITS.lowOxygen)
        return status('Wet — low oxygen', 'watch');
      return status(value < ADVICE_LIMITS.veryWet ? 'Higher moisture' : 'Near wet reference');
    case 'oxygenPercent':
      if (value < ADVICE_LIMITS.lowOxygen) return status('Low oxygen', 'watch');
      if (value < ADVICE_LIMITS.watchOxygen) return status('Below ambient oxygen');
      // Allow modest variation around ambient oxygen; this is a UI tolerance,
      // not a manufacturer accuracy specification or an overall health verdict.
      if (value <= ADVICE_LIMITS.nearAmbientOxygenMax) return status('Good aeration', 'good');
      return status('Above ambient oxygen');
    case 'lightLux':
      if (value < 1000) return status('Low light');
      if (value < 10000) return status('Moderate light');
      return status(value < 50000 ? 'Bright light' : 'Very bright light');
    case 'co2Ppm':
      if (value === 0) return status('Check CO₂ sensor', 'watch');
      return status(value < 350 ? 'Low CO₂ reading' : value <= 1000 ? 'Near ambient CO₂' : 'Higher CO₂ reading');
    default:
      if (value === 0) return status('Not detected');
      if (value >= 2999) return status('At sensor limit');
      return status('Nutrient detected');
  }
}

function moistureAction(reading: SensorReading): string | null {
  const moisture = reading.moisturePercent, oxygen = reading.oxygenPercent;
  if (!valid(moisture)) return null;
  const m = moisture.toFixed(1);
  if (moisture === 0) return `Moisture is ${m}%. Insert the probe fully into the soil and recheck. If the soil is dry, water gradually and measure again.`;
  if (moisture >= ADVICE_LIMITS.veryWet && valid(oxygen) && oxygen >= 0 && oxygen < ADVICE_LIMITS.lowOxygen)
    return `Moisture is ${m}% and oxygen is ${oxygen.toFixed(1)}%. Pause watering, check drainage and compacted soil, then remeasure.`;
  if (moisture < ADVICE_LIMITS.dry)
    return `Moisture is ${m}%. Check the soil at root depth; if dry, water gradually and recheck.`;
  if (moisture >= ADVICE_LIMITS.veryWet)
    return `Moisture is ${m}%, near the wet reference. Check the soil and drainage before watering again.`;
  return null;
}

function evidence(reading: SensorReading): string {
  const values = [
    valid(reading.moisturePercent) ? `moisture ${reading.moisturePercent.toFixed(1)}%` : null,
    valid(reading.oxygenPercent) ? `oxygen ${reading.oxygenPercent.toFixed(1)}%` : null,
    valid(reading.nitrogenMgKg) ? `N ${reading.nitrogenMgKg.toFixed(0)}` : null,
    valid(reading.phosphorusMgKg) ? `P ${reading.phosphorusMgKg.toFixed(0)}` : null,
    valid(reading.potassiumMgKg) ? `K ${reading.potassiumMgKg.toFixed(0)} mg/kg` : null,
  ];
  return values.filter(Boolean).join(' · ');
}

export function healthRecommendation(label: string, reading: SensorReading, state: ReadingState): string | null {
  if (state.demo || state.stale) return null;
  const action = moistureAction(reading);
  if (action) return action;
  if (valid(reading.oxygenPercent) && reading.oxygenPercent >= 0 && reading.oxygenPercent < ADVICE_LIMITS.lowOxygen)
    return `Oxygen is ${reading.oxygenPercent.toFixed(1)}%. Check soil compaction and drainage, and repeat the reading before watering.`;
  const current = evidence(reading);
  if (!current) return 'Check the sensor connection and take a fresh reading.';
  if (label === 'healthy') return `Keep your routine steady and continue monitoring. Current readings: ${current}.`;
  if (label === 'could_be_better') return `Recheck probe placement and monitor the next reading before changing care. Current readings: ${current}.`;
  return `Recheck probe placement and drainage; confirm nutrient needs with a soil test before adding fertilizer. Current readings: ${current}.`;
}

export function fertilizerRecommendation(label: string, reading: SensorReading, state: ReadingState): string | null {
  if (state.demo || state.stale) return null;
  const action = moistureAction(reading);
  if (action) return `${label} is the suggested fertilizer type. First, check moisture: ${action}`;
  return `${label} is the suggested fertilizer type with these readings: ${evidence(reading)}. Confirm nutrient needs with a soil test before applying.`;
}
