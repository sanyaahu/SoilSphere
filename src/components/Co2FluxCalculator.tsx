import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSoilSettings } from '../state/soil-settings';
import { calculateFlux, DEFAULT_FLUX_SETTINGS, fluxCsv, readFluxSensor, recordFlux, validateFluxSettings, waitForFlux,
  type FluxResult, type FluxSample, type FluxSettings } from '../co2-flux';

const STORAGE_KEY = 'soilsphere.co2-flux.v1';
const initial = Object.fromEntries(Object.entries(DEFAULT_FLUX_SETTINGS).map(([k, v]) => [k, String(v)])) as Record<keyof FluxSettings, string>;
const fmt = (value: number | null, digits = 1) => value === null ? '—' : value.toFixed(digits);

function Trace({ samples }: { samples: FluxSample[] }) {
  if (samples.length < 2) return null;
  const min = Math.min(...samples.map(p => p.co2Ppm));
  const max = Math.max(...samples.map(p => p.co2Ppm));
  const span = Math.max(30, max - min);
  return <View>
    <Text style={s.label}>CO₂ concentration · {fmt(min, 0)}–{fmt(min + span, 0)} ppm</Text>
    <View style={s.trace} accessible accessibilityLabel={`CO₂ trace: starts at ${fmt(samples[0].co2Ppm)} ppm, latest ${fmt(samples[samples.length - 1].co2Ppm)} ppm.`}>
      {samples.map((p, i) => <View key={i} style={[s.dot, {
        left: `${Math.min(99, p.elapsedSeconds / 300 * 99)}%`, bottom: 5 + (p.co2Ppm - min) / span * 85,
      }]} />)}
    </View>
    <View style={s.row}><Text style={s.small}>0:00</Text><Text style={s.small}>5:00</Text></View>
  </View>;
}

export function Co2FluxCalculator({ active }: { active: boolean }) {
  const { deviceUrl } = useSoilSettings();
  const [fields, setFields] = useState(initial);
  const [ready, setReady] = useState(false);
  const [running, setRunning] = useState(false);
  const [samples, setSamples] = useState<FluxSample[]>([]);
  const [elapsed, setElapsed] = useState(0);
  const [message, setMessage] = useState('');
  const [saved, setSaved] = useState<FluxResult | null>(null);
  const [complete, setComplete] = useState(false);
  const run = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const firstReceived = useRef<number | null>(null);
  const latestElapsed = useRef(0);

  useEffect(() => {
    mounted.current = true;
    AsyncStorage.getItem(STORAGE_KEY).then(text => {
      if (!mounted.current || !text) return;
      const stored = JSON.parse(text) as { fields?: typeof initial; result?: FluxResult };
      if (stored.fields) setFields({ ...initial, ...stored.fields });
      if (stored.result) {
        const r = stored.result;
        setSaved({ ...r, ...calculateFlux(r.samples, r.settings) });
      }
    }).catch(() => { if (mounted.current) setMessage('Could not restore the previous flux test. You can still start a new one.'); })
      .finally(() => { if (mounted.current) setReady(true); });
    return () => { mounted.current = false; run.current?.abort(); };
  }, []);

  useEffect(() => {
    function stop(reason: string) {
      if (!run.current) return;
      run.current.abort();
      run.current = null;
      setRunning(false);
      setMessage(reason);
    }
    if (!active) stop('Run cancelled because you left the calculator. Start a new run when ready.');
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') stop('Run interrupted when the app left the foreground. Keep this screen open for the full five minutes.');
    });
    return () => subscription.remove();
  }, [active]);

  // Address changes must not mix two devices into a single recording.
  useEffect(() => {
    if (run.current) {
      run.current.abort(); run.current = null;
      setRunning(false);
      setMessage('Device address changed. Start a new measurement for this device.');
    }
  }, [deviceUrl]);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      if (firstReceived.current !== null) setElapsed(Math.min(300, latestElapsed.current + (performance.now() - firstReceived.current) / 1000));
    }, 250);
    return () => clearInterval(timer);
  }, [running]);

  function cancel() {
    run.current?.abort(); run.current = null;
    setRunning(false);
    setMessage('Run cancelled. No flux result was calculated from the partial recording.');
  }

  async function start() {
    if (run.current || !ready || !active) return;
    const settings: FluxSettings = { diameterCm: Number(fields.diameterCm), volumeLiters: Number(fields.volumeLiters), pressureKpa: Number(fields.pressureKpa) };
    try {
      // Validate before the first request, without requiring a completed recording.
      validateFluxSettings(settings);
    } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); return; }
    if (run.current || !mounted.current) return;
    const controller = new AbortController();
    run.current = controller;
    const startedAt = new Date().toISOString();
    setRunning(true); setComplete(false); setSamples([]); setElapsed(0); setMessage('');
    firstReceived.current = null; latestElapsed.current = 0;
    try {
      const points = await recordFlux({ signal: controller.signal,
        read: () => readFluxSensor(deviceUrl, controller.signal), now: () => performance.now(), wait: waitForFlux,
        onSample: points => {
          if (!mounted.current || controller.signal.aborted) return;
          firstReceived.current = performance.now();
          latestElapsed.current = points[points.length - 1].elapsedSeconds;
          setSamples(points); setElapsed(latestElapsed.current);
        },
      });
      if (controller.signal.aborted || !mounted.current) return;
      const result: FluxResult = { ...calculateFlux(points, settings), samples: points, settings, startedAt, deviceUrl };
      setSaved(result); setComplete(true);
      try { await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ fields, result })); }
      catch { if (mounted.current) setMessage('Result calculated, but could not be saved on this phone. Export it before leaving.'); }
    } catch (error) {
      if (mounted.current && !controller.signal.aborted) setMessage(`Run stopped: ${error instanceof Error ? error.message : String(error)} No complete result was calculated. Check Wi-Fi and the sensor, then try again.`);
    } finally {
      if (run.current === controller) {
        run.current = null;
        if (mounted.current) setRunning(false);
      }
    }
  }

  async function exportResult() {
    if (!saved) return;
    try {
      const csv = fluxCsv(saved);
      if (Platform.OS === 'web') {
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url; link.download = `soilsphere-co2-flux-${saved.startedAt.slice(0, 10)}.csv`;
        document.body.appendChild(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else await Share.share({ title: 'SoilSphere CO₂ flux recording (CSV)', message: csv });
    } catch { setMessage('Could not export this recording. Try again.'); }
  }

  const secondsLeft = Math.max(0, Math.ceil(300 - elapsed));
  const countdown = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`;
  const latest = samples[samples.length - 1];
  return <>
    <View style={s.hero}>
      <Text style={s.kicker}>FIVE-MINUTE CHAMBER TEST</Text>
      <Text style={s.title}>Measure your soil’s CO₂ release.</Text>
      <Text style={s.body}>Record the change in chamber CO₂, then estimate how much CO₂ passes through each square metre of soil per second.</Text>
    </View>

    <View style={s.card}>
      <Text style={s.heading}>1. Prepare the dome</Text>
      <Text style={s.body}>Warm up the SCD30 until readings settle. Ventilate the dome to outside air, then seal it over the soil and press Start promptly. Keep the air mixed, the seal closed, and watering off. Keep this screen open and your phone awake.</Text>
      <Text style={s.small}>Design basis: 20 cm inside diameter × 12 cm effective headspace ≈ 3.8 L. Use the actual enclosed air volume above the soil; account for displaced equipment and collar space.</Text>
      {([
        ['diameterCm', 'Dome inside diameter (cm)'], ['volumeLiters', 'Enclosed air volume (L)'], ['pressureKpa', 'Atmospheric pressure (kPa)'],
      ] as const).map(([key, label]) => <View key={key} style={s.field}>
        <Text style={s.label}>{label}</Text>
        <TextInput accessibilityLabel={label} style={s.input} value={fields[key]} editable={!running && ready}
          keyboardType="decimal-pad" onChangeText={value => setFields(old => ({ ...old, [key]: value }))} />
      </View>)}
      <Text style={s.small}>Pressure starts at the assumed sea-level value, 101.325 kPa. Replace it with local station pressure (not a weather app’s sea-level corrected pressure). Chamber temperature comes from the SCD30.</Text>
    </View>

    <View style={s.card}>
      <Text style={s.heading}>2. Record for five minutes</Text>
      {running ? <>
        <Text style={s.countdown}>{latest ? countdown : 'Connecting…'}</Text>
        <Text style={s.center}>{latest ? `${fmt(latest.co2Ppm)} ppm · ${samples.length} readings` : 'Waiting for the first live CO₂ reading'}</Text>
        {latest && <Text style={s.center}>Change so far: {fmt(latest.co2Ppm - samples[0].co2Ppm)} ppm</Text>}
        <View style={s.track}><View style={[s.progress, { width: `${Math.min(100, elapsed / 3)}%` }]} /></View>
        <Trace samples={samples} />
        <Pressable style={s.secondary} onPress={cancel} accessibilityRole="button"><Text style={s.secondaryText}>Cancel measurement</Text></Pressable>
      </> : <Pressable style={[s.button, !ready && s.disabled]} onPress={() => void start()} disabled={!ready} accessibilityRole="button">
        <Text style={s.buttonText}>{ready ? 'Start 5-minute measurement' : 'Loading saved settings…'}</Text>
      </Pressable>}
      <Text style={s.small}>Uses live readings from {deviceUrl}. Leaving this screen, losing the connection, or backgrounding the app interrupts the run.</Text>
      {!!message && <Text style={s.warning} accessibilityLiveRegion="polite">{message}</Text>}
    </View>

    {saved && !running && <View style={s.card}>
      <Text style={s.heading}>{complete ? '3. Your result' : 'Previous completed test'}</Text>
      <Text style={s.small}>{new Date(saved.startedAt).toLocaleString()} · {saved.durationSeconds.toFixed(1)} seconds · {saved.samples.length} readings</Text>
      <Text style={s.result}>{saved.deltaPpm >= 0 ? '+' : ''}{fmt(saved.deltaPpm)} <Text style={s.unit}>ppm change</Text></Text>
      <Text style={s.body}>{fmt(saved.startPpm)} → {fmt(saved.endPpm)} ppm</Text>
      <Text style={s.result}>{fmt(saved.fluxUmolM2S, 3)} <Text style={s.unit}>µmol CO₂/m²/s</Text></Text>
      <Text style={s.body}>{fmt(saved.fluxMgCo2M2Hour)} mg CO₂/m²/hour</Text>
      <Text style={s.body}>Slope: {fmt(saved.slopePpmPerMinute, 2)} ppm/min · R²: {fmt(saved.rSquared, 3)}</Text>
      <Text style={s.small}>Temperature: {fmt(saved.temperatureC)}°C · Pressure: {saved.settings.pressureKpa} kPa{saved.settings.pressureKpa === 101.325 ? ' (sea-level assumption)' : ' (entered)'}{ '\n' }
        Area: {fmt(saved.areaM2, 5)} m² · Air volume: {saved.settings.volumeLiters} L</Text>
      <Trace samples={saved.samples} />
      {saved.warnings.map(warning => <Text key={warning} style={s.warning}>{warning}</Text>)}
      <Text style={s.small}>Positive = increasing chamber CO₂; negative = decreasing. This is a linear, uncorrected wet-air estimate, not a calibrated flux instrument. Seal leaks, poor mixing, humidity changes and heating can affect it. The app does not control or verify the chamber seal or air flow.</Text>
      <Pressable style={s.secondary} onPress={() => void exportResult()} accessibilityRole="button"><Text style={s.secondaryText}>Export readings and result as CSV</Text></Pressable>
    </View>}

    <View style={s.card}>
      <Text style={s.heading}>How flux is calculated</Text>
      <Text style={s.body}>A line is fitted to all CO₂ readings using their actual elapsed times. Flux = slope × pressure × air volume ÷ (gas constant × chamber temperature × soil area). It uses kelvin, pascals, cubic metres and square metres.</Text>
      <Text style={s.small}>Based on Design Presentation, slides 3–4 and 9. The 30 ppm target and 0.5–150 µmol/m²/s design range are requirements to validate against a reference instrument; the calculator does not establish sensor accuracy. Ventilate before each new test.</Text>
    </View>
  </>;
}

const s = StyleSheet.create({
  hero: { backgroundColor: '#E5F1E8', padding: 22, borderRadius: 22, marginBottom: 16 },
  kicker: { color: '#286B49', fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  title: { color: '#1F3529', fontSize: 25, lineHeight: 32, fontWeight: '800', marginTop: 10 },
  card: { backgroundColor: '#fff', borderColor: '#E5EAE3', borderWidth: 1, borderRadius: 21, padding: 18, marginBottom: 14 },
  heading: { color: '#1F3529', fontSize: 18, fontWeight: '800' },
  body: { color: '#607568', fontSize: 13, lineHeight: 20, marginTop: 8 },
  small: { color: '#728078', fontSize: 11, lineHeight: 17, marginTop: 9 },
  field: { marginTop: 14 }, label: { color: '#1F3529', fontSize: 12, fontWeight: '600', marginTop: 10 },
  input: { borderWidth: 1, borderColor: '#D2DDD3', borderRadius: 12, padding: 12, marginTop: 6, fontSize: 16, color: '#1F3529', backgroundColor: '#F6F7F1' },
  button: { backgroundColor: '#286B49', padding: 16, borderRadius: 14, alignItems: 'center', marginTop: 16 },
  buttonText: { color: '#fff', fontWeight: '800', fontSize: 14 }, disabled: { opacity: 0.5 },
  secondary: { borderWidth: 1, borderColor: '#286B49', padding: 14, borderRadius: 14, alignItems: 'center', marginTop: 16 },
  secondaryText: { color: '#286B49', fontWeight: '700', fontSize: 13 },
  countdown: { color: '#286B49', fontSize: 44, fontWeight: '800', textAlign: 'center', marginTop: 18 },
  center: { color: '#607568', textAlign: 'center', fontSize: 13, marginTop: 8 },
  track: { height: 8, backgroundColor: '#E5EAE3', borderRadius: 4, marginTop: 18, overflow: 'hidden' },
  progress: { height: 8, backgroundColor: '#286B49' },
  warning: { color: '#94621D', backgroundColor: '#FFF6E7', borderRadius: 10, padding: 12, fontSize: 12, lineHeight: 19, marginTop: 12 },
  result: { color: '#1F3529', fontSize: 28, fontWeight: '800', marginTop: 18 }, unit: { fontSize: 13, fontWeight: '600' },
  trace: { height: 100, backgroundColor: '#F6F7F1', borderBottomWidth: 1, borderColor: '#D2DDD3', marginTop: 10, marginRight: 5 },
  dot: { position: 'absolute', width: 4, height: 4, borderRadius: 2, backgroundColor: '#286B49' },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
});
