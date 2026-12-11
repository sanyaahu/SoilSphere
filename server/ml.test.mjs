import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { predictFertilizer } from '../src/ml/inference.ts';
import { calibratedReading, createCalibration, relativeMoisture } from '../src/ml/moisture.ts';
import { makeSample, samplesToCsv } from '../src/ml/samples.ts';
import { mapEsp32Reading } from '../src/sensor-mapping.ts';
import { fertilizerSensorInput } from '../src/ml/fertilizer-input.ts';
import { chooseReadings, normalizeDeviceUrl, SENSOR_TIMEOUT_MS } from '../src/device-connection.ts';
import { sensorStatus, healthRecommendation, fertilizerRecommendation } from '../src/sensor-advice.ts';
import { healthSensorInput, healthLabels, healthExamples } from '../src/ml/health-input.ts';

const load = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const model = load('../src/ml/fertilizer-model.json');
const parity = load('../ml/artifacts/runtime_parity.json');
const sensor = { nitrogen: 37, phosphorus: 0, potassium: 0, moistureRaw: 450, temperature: 26, humidity: 52, co2: 600, oxygen: 20.5, lux: 1000 };
const reading = mapEsp32Reading(sensor, '2026-11-04T12:00:00Z');
const details = { sampleId: 'pot-01', condition: 'reference', label: '', labelBasis: '', split: 'train' };

test('health demo matches Python on all 46 old and new rows and returns one of three labels', () => {
  const health = load('../src/ml/health-model.json');
  const fixtures = load('../ml/artifacts/health_demo_parity.json');
  assert.equal(health.demoOnly, true);
  assert.equal(health.metrics.testAccuracy, null);
  assert.equal(fixtures.length, 46);
  assert.deepEqual([...health.classes].sort(), ['could_be_better', 'healthy', 'unhealthy']);
  for (const fixture of fixtures) {
    const actual = predictFertilizer(health, fixture.input);
    assert.equal(actual.prediction, fixture.prediction);
    assert.ok(healthLabels[actual.prediction]);
    actual.scores.forEach((value, index) => assert.ok(Math.abs(value - fixture.scores[index]) < 1e-10));
  }
  for (const example of healthExamples) assert.ok(healthLabels[predictFertilizer(health, example.input).prediction]);
});

test('retrained forest learns zero moisture as Unhealthy with or without oxygen', () => {
  const health = load('../src/ml/health-model.json');
  const fixtures = load('../ml/artifacts/health_demo_zero_moisture_parity.json');
  assert.equal(fixtures.length, 512);
  for (const fixture of fixtures) {
    const actual = predictFertilizer(health, fixture.input);
    assert.equal(actual.prediction, 'unhealthy');
    const winner = health.classes[actual.scores.indexOf(Math.max(...actual.scores))];
    assert.equal(winner, 'unhealthy', 'The forest votes must produce the result without a runtime override');
    actual.scores.forEach((score, index) => assert.ok(Math.abs(score - fixture.scores[index]) < 1e-10));
  }
  for (const oxygenPercent of [null, 0, 20.9, 25]) {
    for (const nitrogenMgKg of [0, 2999]) {
      for (const phosphorusMgKg of [0, 2999]) {
        for (const potassiumMgKg of [0, 2999]) {
          const input = healthSensorInput({ ...reading, moisturePercent: 0, oxygenPercent,
            nitrogenMgKg, phosphorusMgKg, potassiumMgKg }, null, false, false);
          assert.equal(predictFertilizer(health, input).prediction, 'unhealthy');
        }
      }
    }
  }
  assert.throws(() => predictFertilizer(health, { ...fixtures[0].input, moisture: null }), /Missing measurement: moisture/);
});

test('health labels promote Could be better readings at 40-70% moisture and preserve other grid labels', () => {
  const fixtures = load('../ml/artifacts/health_demo_parity.json');
  const counts = { healthy: 0, unhealthy: 0, could_be_better: 0 };
  for (const row of fixtures) {
    const outerRow = row.fertilizerTbsp === 0 || row.fertilizerTbsp === 3;
    const outerColumn = ['dry', 'waterlogged'].includes(row.waterTreatment);
    const gridLabel = outerRow && outerColumn ? 'unhealthy' : outerRow || outerColumn ? 'could_be_better' : 'healthy';
    const expected = gridLabel === 'could_be_better' && row.input.moisture >= 40 && row.input.moisture <= 70 ? 'healthy' : gridLabel;
    assert.equal(row.assignedLabel, expected);
    counts[expected]++;
  }
  assert.deepEqual(counts, { healthy: 25, unhealthy: 8, could_be_better: 13 });
});

test('retrained forest predicts Healthy for the relabeled 40-70% readings with and without oxygen', () => {
  const health = load('../src/ml/health-model.json');
  const report = load('../ml/artifacts/health_demo_evaluation.json');
  const fixtures = load('../ml/artifacts/health_demo_parity.json');
  assert.equal(report.relabeled_rows.length, 10);
  for (const row of report.relabeled_rows) {
    assert.equal(row.original_label, 'could_be_better');
    assert.equal(row.label, 'healthy');
  }
  const promoted = fixtures.filter(row => {
    const perimeter = [0, 3].includes(row.fertilizerTbsp) || ['dry', 'waterlogged'].includes(row.waterTreatment);
    return perimeter && row.assignedLabel === 'healthy';
  });
  assert.equal(promoted.length, 10);
  for (const row of promoted) {
    assert.equal(predictFertilizer(health, row.input).prediction, 'healthy');
    assert.equal(predictFertilizer(health, { ...row.input, oxygen: null }).prediction, 'healthy');
  }
});

test('combined model preserves all original rows and learns missing oxygen routes without filling oxygen values', () => {
  const health = load('../src/ml/health-model.json');
  const fixtures = load('../ml/artifacts/health_demo_parity.json');
  assert.equal(fixtures.filter(row => row.batchId === 'original-table').length, 26);
  assert.equal(fixtures.filter(row => row.batchId !== 'original-table').length, 20);
  assert.equal(fixtures.filter(row => row.input.oxygen !== null).length, 9);
  assert.equal(fixtures.filter(row => row.input.oxygen === null).length, 37);
  assert.deepEqual(health.optionalFeatures, ['oxygen']);
  for (const fixture of load('../ml/artifacts/health_demo_missing_oxygen_parity.json')) {
    const actual = predictFertilizer(health, fixture.input);
    assert.equal(actual.prediction, fixture.prediction);
    actual.scores.forEach((score, index) => assert.ok(Math.abs(score - fixture.scores[index]) < 1e-10));
  }
  const noOxygen = healthSensorInput({ ...reading, moisturePercent: 0, oxygenPercent: null }, null, false, false);
  assert.equal(noOxygen.oxygen, null);
  assert.ok(healthLabels[predictFertilizer(health, noOxygen).prediction]);
  assert.throws(() => healthSensorInput({ ...reading, moisturePercent: 50, oxygenPercent: NaN }, null, false, false), /Waiting for oxygen/);
  assert.throws(() => predictFertilizer(health, { ...noOxygen, nitrogen: null }), /Missing measurement: nitrogen/);
});

test('health live comparison requires current calibrated complete measurements and preserves zero nutrients', () => {
  const calibration = createCalibration('900,910,920', '300,310,320', reading.deviceId, 'test reference');
  const actual = calibratedReading(reading, calibration);
  const input = healthSensorInput(actual, calibration, false, false);
  assert.equal(input.phosphorus, 0);
  assert.equal(input.moisture, actual.moisturePercent);
  assert.throws(() => healthSensorInput(actual, calibration, true, false), /Connect/);
  assert.throws(() => healthSensorInput(actual, calibration, false, true), /Connection lost/);
  assert.throws(() => healthSensorInput(actual, null, false, false), /calibration does not match/);
  assert.throws(() => healthSensorInput({ ...actual, moistureCalibrationId: 'other' }, calibration, false, false), /calibration does not match/);
  assert.throws(() => healthSensorInput({ ...actual, nitrogenMgKg: null }, calibration, false, false), /Waiting for nitrogen/);
  assert.throws(() => healthSensorInput({ ...actual, moisturePercent: 101 }, calibration, false, false), /outside/);
  assert.throws(() => healthSensorInput({ ...actual, potassiumMgKg: -1 }, calibration, false, false), /zero or greater/);
  assert.throws(() => healthSensorInput({ ...actual, phosphorusMgKg: NaN }, calibration, false, false), /Waiting for phosphorus/);
});

test('firmware moisture percentages including zero run the health model without a separate app calibration', () => {
  const model = load('../src/ml/health-model.json');
  for (const moisturePercent of [0, 50, 100]) {
    const actual = mapEsp32Reading({ ...sensor, moisturePercent });
    assert.equal(actual.moisturePercent, moisturePercent);
    const input = healthSensorInput(actual, null, false, false);
    assert.equal(input.moisture, moisturePercent);
    assert.ok(healthLabels[predictFertilizer(model, input).prediction]);
  }
  assert.throws(() => healthSensorInput(reading, null, false, false), /Waiting for a moisture percentage/);
  for (const moisturePercent of [null, -1, 101, '0']) {
    assert.equal(mapEsp32Reading({ ...sensor, moisturePercent }).moisturePercent, null);
  }
});

test('device address accepts the Serial Monitor IP and normalizes the sensor endpoint', () => {
  for (const value of ['172.26.160.8', 'http://172.26.160.8/', 'http://172.26.160.8/sensors']) {
    assert.equal(normalizeDeviceUrl(value), 'http://172.26.160.8');
  }
  for (const value of ['', 'not an address', 'http://name:password@device.local', 'http://device.local/other']) {
    assert.throws(() => normalizeDeviceUrl(value));
  }
  assert.ok(SENSOR_TIMEOUT_MS >= 8000, 'Allow the firmware time to finish NPK retries');
});

test('failed hardware requests report a connection error instead of silently showing demo data', () => {
  const error = new Error('Aborted'); error.name = 'AbortError';
  const result = chooseReadings({ hardware: { status: 'rejected', reason: error }, backend: { status: 'fulfilled', value: null },
    previous: [], demo: [reading], address: 'http://172.26.160.8', mapReading: mapEsp32Reading });
  assert.equal(result.mode, 'demo');
  assert.match(result.connectionError, /8 seconds.*172\.26\.160\.8\/sensors/);
});

test('direct hardware works despite backend failure and never mixes in preview readings', () => {
  const result = chooseReadings({ hardware: { status: 'fulfilled', value: sensor }, backend: { status: 'rejected', reason: new Error('offline') },
    previous: [], demo: [{ ...reading, deviceId: 'demo' }], address: 'http://device.local', mapReading: mapEsp32Reading });
  assert.equal(result.mode, 'live');
  assert.equal(result.readings.length, 1);
  assert.equal(result.readings[0].deviceId, 'SoilSphere-ESP32');
  assert.equal(result.connectionError, undefined);
});

test('disconnected readings and old backend measurements are marked stale', () => {
  const common = { hardware: { status: 'rejected', reason: new Error('offline') }, previous: [reading],
    demo: [], address: 'http://device.local', mapReading: mapEsp32Reading };
  const disconnected = chooseReadings({ ...common, backend: { status: 'fulfilled', value: null } });
  assert.equal(disconnected.stale, true);
  assert.match(disconnected.connectionError, /Cannot read/);
  const backend = chooseReadings({ ...common, backend: { status: 'fulfilled', value: { mode: 'live', readings: [{ ...reading, timestamp: new Date(Date.now() - 60000).toISOString() }] } } });
  assert.equal(backend.stale, true);
  assert.match(backend.connectionError, /30 seconds old/);
});

test('Expo forest agrees with sklearn on all 599 source rows, including class scores', () => {
  assert.equal(parity.length, 599);
  for (const expected of parity) {
    const actual = predictFertilizer(model, expected.input);
    assert.equal(actual.prediction, expected.prediction);
    actual.scores.forEach((score, index) => assert.ok(Math.abs(score - expected.scores[index]) < 1e-10));
  }
});

test('model refuses missing inputs and unknown categories, and flags unseen numeric ranges', () => {
  const input = { ...parity[0].input };
  assert.throws(() => predictFertilizer(model, { ...input, moisture: null }), /Missing measurement/);
  assert.throws(() => predictFertilizer(model, { ...input, soil_type: 'unknown' }), /supported/);
  assert.ok(predictFertilizer(model, { ...input, potassium: 1000 }).warnings.length);
});

test('fertilizer accepts humidity and moisture from 0 through 100 without training-range warnings', () => {
  for (const feature of ['humidity', 'moisture']) {
    for (const value of [0, 10, 50, 90, 100]) {
      const result = predictFertilizer(model, { ...parity[0].input, [feature]: value });
      assert.ok(model.classes.includes(result.prediction));
      assert.equal(result.warnings.some(warning => warning.startsWith(`${feature} `)), false);
    }
    for (const value of [-0.1, 100.1]) {
      assert.throws(() => predictFertilizer(model, { ...parity[0].input, [feature]: value }), /between 0 and 100/);
    }
    const healthResult = predictFertilizer({ ...model, task: 'health' }, { ...parity[0].input, [feature]: 0 });
    assert.ok(healthResult.warnings.some(warning => warning.startsWith(`${feature} `)));
  }
});

test('fertilizer predictions need no crop selection and do not depend on crop labels', () => {
  assert.equal(model.categories.crop_type, undefined);
  assert.deepEqual(Object.keys(model.categories), ['soil_type']);
  for (const expected of parity) {
    assert.equal('crop_type' in expected.input, false);
    const result = predictFertilizer(model, expected.input);
    for (const crop of ['vegetable', 'plant', 'Maize']) {
      assert.deepEqual(predictFertilizer(model, { ...expected.input, crop_type: crop }), result);
    }
  }
});

test('hardware mapping preserves NPK zeroes, raw moisture, temperature and humidity', () => {
  assert.equal(reading.phosphorusMgKg, 0);
  assert.equal(reading.moistureRaw, 450);
  assert.equal(reading.moisturePercent, null);
  assert.equal(reading.temperatureC, 26);
  assert.equal(reading.humidityPercent, 52);
  assert.equal(mapEsp32Reading({ ...sensor, nitrogen: -1 }).nitrogenMgKg, null);
});

test('fertilizer uses SCD30 temperature and humidity but excludes CO2, oxygen and light', () => {
  const measured = mapEsp32Reading({ ...sensor, temperature: 24.3, humidity: 61.2 });
  const input = fertilizerSensorInput({ ...measured, moisturePercent: 38 }, 'Sandy');
  assert.equal(input.temperature, 24.3);
  assert.equal(input.humidity, 61.2);
  assert.deepEqual(Object.keys(input).sort(), [...model.numericFeatures, ...Object.keys(model.categories)].sort());
  assert.equal('co2' in input, false);
  assert.equal('oxygen' in input, false);
  assert.equal('light' in input, false);
  assert.deepEqual(fertilizerSensorInput({ ...measured, moisturePercent: 38, co2Ppm: 9000 }, 'Sandy'), input);
  assert.deepEqual(predictFertilizer(model, input), predictFertilizer(model, { ...input, co2: 9000 }));
});

test('missing SCD30 readings block fertilizer inference instead of using example values', () => {
  const missing = fertilizerSensorInput({ ...reading, moisturePercent: 38, temperatureC: null, humidityPercent: null }, 'Sandy');
  assert.equal(missing.temperature, null);
  assert.equal(missing.humidity, null);
  assert.throws(() => predictFertilizer(model, missing), /Missing measurement: temperature/);
  const zeroHumidity = fertilizerSensorInput({ ...reading, moisturePercent: 38, humidityPercent: 0 }, 'Sandy');
  assert.equal(zeroHumidity.humidity, 0);
});

test('malformed or empty hardware responses cannot become live readings', () => {
  for (const value of [null, [], {}, { moistureRaw: '450' }, { nitrogen: -1 }, { moistureRaw: 5000 }]) {
    assert.equal(mapEsp32Reading(value), null);
  }
});

test('moisture uses measured references in either direction, retains raw data, and matches device', () => {
  const profile = createCalibration('599,600,601', '299,300,301', reading.deviceId, 'software fixture');
  assert.equal(relativeMoisture(450, profile), 50);
  assert.ok(relativeMoisture(100, profile) > 100);
  assert.equal(calibratedReading(reading, profile).moisturePercent, 50);
  assert.equal(calibratedReading(reading, profile).moistureRaw, 450);
  assert.equal(calibratedReading({ ...reading, deviceId: 'other' }, profile).moisturePercent, null);
  const reverse = createCalibration('299,300,301', '599,600,601', reading.deviceId, 'software fixture');
  assert.equal(relativeMoisture(450, reverse), 50);
  assert.throws(() => createCalibration('1,2,3', '2,3,4', reading.deviceId, 'fixture'), /overlap/);
  assert.throws(() => createCalibration('1,,2', '4,5,6', reading.deviceId, 'fixture'), /empty/);
});

test('training samples reject demo data, stale data and health labels without an assessment', () => {
  assert.throws(() => makeSample(reading, details, null, false, false), /Preview or stale/);
  assert.throws(() => makeSample(reading, details, null, true, true), /Preview or stale/);
  assert.throws(() => makeSample(reading, { ...details, label: 'healthy' }, null, true, false), /supporting/);
  const sample = makeSample(reading, details, null, true, false);
  assert.equal(sample.label, '');
  assert.equal(sample.reading.moistureRaw, 450);
});

test('exported samples match Python health-training schema with raw and calibrated moisture', () => {
  const profile = createCalibration('599,600,601', '299,300,301', reading.deviceId, 'software fixture');
  const sample = makeSample(calibratedReading(reading, profile), { ...details, condition: 'wet, "reference"' }, profile, true, false);
  const csv = samplesToCsv([sample]);
  assert.match(csv, /moisture_raw_unit,moisture_calibration_id/);
  assert.match(csv, /"mg\/kg"/);
  assert.match(csv, /"relative_percent"/);
  assert.match(csv, /"raw_adc"/);
  assert.match(csv, /"wet, ""reference"""/);
});

const liveState = { demo: false, stale: false };
test('Overview distinguishes a dry reading, missing moisture, and uncalibrated raw readings', () => {
  assert.equal(sensorStatus({ ...reading, moisturePercent: 0 }, 'moisturePercent', liveState).tone, 'watch');
  assert.match(sensorStatus({ ...reading, moisturePercent: 0 }, 'moisturePercent', liveState).text, /Dry/);
  assert.equal(sensorStatus({ ...reading, moisturePercent: 50 }, 'moisturePercent', liveState).tone, 'good');
  assert.match(sensorStatus({ ...reading, moisturePercent: 95 }, 'moisturePercent', liveState).text, /Near wet reference/);
  assert.match(sensorStatus({ ...reading, moisturePercent: null, moistureRaw: 0 }, 'moisturePercent', liveState).text, /Calibrate/);
  assert.equal(sensorStatus({ ...reading, moisturePercent: null, moistureRaw: null }, 'moisturePercent', liveState).text, 'Not measured');
});

test('Overview never treats preview, stale, or invalid values as healthy measurements', () => {
  for (const key of ['moisturePercent', 'oxygenPercent', 'lightLux', 'co2Ppm', 'nitrogenMgKg', 'phosphorusMgKg', 'potassiumMgKg']) {
    assert.equal(sensorStatus(reading, key, { demo: true, stale: false }).text, 'Preview value');
    assert.equal(sensorStatus(reading, key, { demo: false, stale: true }).text, 'Refresh reading');
    assert.equal(sensorStatus({ ...reading, [key]: NaN }, key, liveState).tone, 'neutral');
  }
  assert.match(sensorStatus({ ...reading, nitrogenMgKg: 0 }, 'nitrogenMgKg', liveState).text, /Not detected/);
  assert.equal(sensorStatus(reading, 'nitrogenMgKg', liveState).tone, 'neutral');
  assert.equal(sensorStatus({ ...reading, oxygenPercent: 17 }, 'oxygenPercent', liveState).tone, 'watch');
  assert.equal(sensorStatus({ ...reading, oxygenPercent: 20.5 }, 'oxygenPercent', liveState).tone, 'good');
});

test('health advice uses current values, checks a zero-moisture probe first, and handles wet low-oxygen soil', () => {
  const dry = healthRecommendation('unhealthy', { ...reading, moisturePercent: 0 }, liveState);
  assert.match(dry, /0.0%/);
  assert.match(dry, /probe fully into the soil/);
  assert.match(dry, /If the soil is dry/);
  const wet = healthRecommendation('unhealthy', { ...reading, moisturePercent: 95, oxygenPercent: 17 }, liveState);
  assert.match(wet, /95.0%.*17.0%/);
  assert.match(wet, /Pause watering/);
  assert.match(wet, /drainage/);
  assert.notEqual(wet, dry);
});

test('health label changes the routine advice without inventing absent oxygen or nutrient targets', () => {
  const current = { ...reading, moisturePercent: 55, oxygenPercent: null };
  const healthy = healthRecommendation('healthy', current, liveState);
  const watch = healthRecommendation('could_be_better', current, liveState);
  const unhealthy = healthRecommendation('unhealthy', current, liveState);
  assert.match(healthy, /routine steady/);
  assert.match(watch, /monitor the next reading/);
  assert.match(unhealthy, /soil test/);
  assert.match(healthy, /55.0%/);
  assert.doesNotMatch(healthy, /oxygen/);
});

test('fertilizer advice includes its class and current nutrient evidence, and neither advisor acts on stale or preview readings', () => {
  const current = { ...reading, moisturePercent: 55 };
  const advice = fertilizerRecommendation('Urea', current, liveState);
  assert.match(advice, /Urea/);
  assert.match(advice, /N 37/);
  assert.match(advice, /55.0%/);
  assert.match(advice, /soil test/);
  for (const state of [{ demo: true, stale: false }, { demo: false, stale: true }]) {
    assert.equal(healthRecommendation('healthy', current, state), null);
    assert.equal(fertilizerRecommendation('Urea', current, state), null);
  }
});

test('oxygen status tolerates near-ambient 21.3 percent readings without hiding low or unusually high readings', () => {
  for (const oxygenPercent of [19, 20.9, 21, 21.3, 21.5]) {
    assert.deepEqual(sensorStatus({ ...reading, oxygenPercent }, 'oxygenPercent', liveState),
      { text: 'Good aeration', tone: 'good' });
  }
  assert.deepEqual(sensorStatus({ ...reading, oxygenPercent: 21.6 }, 'oxygenPercent', liveState), { text: 'Above ambient oxygen', tone: 'neutral' });
  assert.match(sensorStatus({ ...reading, oxygenPercent: 17 }, 'oxygenPercent', liveState).text, /Low oxygen/);
  assert.deepEqual(sensorStatus({ ...reading, oxygenPercent: 18.5 }, 'oxygenPercent', liveState), { text: 'Below ambient oxygen', tone: 'neutral' });
});

test('relative moisture does not flag moderate or freshly watered soil as unhealthy', () => {
  for (const moisturePercent of [20, 30, 39.9, 40, 50, 70, 70.1, 80, 89.9, 90, 100]) {
    const current = { ...reading, moisturePercent, oxygenPercent: 21.3 };
    assert.notEqual(sensorStatus(current, 'moisturePercent', liveState).tone, 'watch');
    const advice = healthRecommendation('healthy', current, liveState);
    assert.doesNotMatch(advice, /Pause watering|water gradually/);
  }
  const low = { ...reading, moisturePercent: 19.9 };
  assert.equal(sensorStatus(low, 'moisturePercent', liveState).tone, 'watch');
  assert.match(healthRecommendation('unhealthy', low, liveState), /if dry/);
  const wet = { ...reading, moisturePercent: 90, oxygenPercent: 17.9 };
  assert.equal(sensorStatus(wet, 'moisturePercent', liveState).tone, 'watch');
  assert.match(healthRecommendation('unhealthy', wet, liveState), /Pause watering/);
});

test('valid nutrient values, CO2 levels, and light intensity remain descriptive instead of bad-health flags', () => {
  for (const key of ['nitrogenMgKg', 'phosphorusMgKg', 'potassiumMgKg']) {
    for (const value of [0, 1, 50, 250, 1000, 2999])
      assert.equal(sensorStatus({ ...reading, [key]: value }, key, liveState).tone, 'neutral');
  }
  for (const co2Ppm of [350, 400, 420, 1000, 1001, 5000, 10000])
    assert.equal(sensorStatus({ ...reading, co2Ppm }, 'co2Ppm', liveState).tone, 'neutral');
  for (const lightLux of [0, 100, 999, 1000, 9999, 10000, 49999, 50000, 100000, 140000])
    assert.equal(sensorStatus({ ...reading, lightLux }, 'lightLux', liveState).tone, 'neutral');
});

test('bright daylight stays available through hardware mapping, and invalid ranges still get caught', () => {
  for (const lux of [100001, 120000, 140000]) {
    const current = mapEsp32Reading({ ...sensor, lux });
    assert.equal(current.lightLux, lux);
    assert.equal(sensorStatus(current, 'lightLux', liveState).tone, 'neutral');
  }
  assert.equal(mapEsp32Reading({ ...sensor, lux: 140001 }).lightLux, null);
  for (const [key, value] of [['moisturePercent', 101], ['oxygenPercent', 25.1], ['lightLux', 140001], ['co2Ppm', 10001], ['nitrogenMgKg', 3000]])
    assert.equal(sensorStatus({ ...reading, [key]: value }, key, liveState).tone, 'watch');
  assert.equal(sensorStatus({ ...reading, co2Ppm: 0 }, 'co2Ppm', liveState).tone, 'watch');
});
