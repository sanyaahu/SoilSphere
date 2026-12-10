import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSoilSettings } from '../state/soil-settings';

// Hold-to-run button for firmware/FinalWithSupabase/FinalWithSupabase.ino (pump on GPIO 21).
//   Press:   POST /pump/on   - pump on
//   Release: POST /pump/off  - pump off
// No timer. The button is separate from the automatic moisture rule and never changes it.
const REQUEST_TIMEOUT_MS = 3000;

type Status = 'idle' | 'running' | 'error';

async function pumpRequest(deviceUrl: string, action: 'on' | 'off') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${deviceUrl}/pump/${action}`, { method: 'POST', signal: controller.signal });
    if (response.status === 404) throw new Error('This ESP32 has no pump routes. Upload the latest FinalWithSupabase.ino to it.');
    if (!response.ok) throw new Error(`ESP32 replied with an error (${response.status}).`);
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') throw new Error(`ESP32 did not respond at ${deviceUrl}. Check the address on the Device tab.`);
    if (e instanceof TypeError) throw new Error(`Cannot reach the ESP32 at ${deviceUrl}. Check that your phone is on the same Wi-Fi.`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export function PumpControl() {
  const { deviceUrl } = useSoilSettings();
  const [status, setStatus] = useState<Status>('idle');
  const [message, setMessage] = useState('');
  const holding = useRef(false);
  // Kept in a ref so the release handlers always use the latest saved address.
  const urlRef = useRef(deviceUrl);
  useEffect(() => { urlRef.current = deviceUrl; }, [deviceUrl]);

  function press() {
    holding.current = true;
    setMessage('');
    setStatus('running');
    pumpRequest(urlRef.current, 'on').catch((e: unknown) => {
      setStatus('error');
      setMessage(e instanceof Error ? e.message : String(e));
    });
  }

  function release() {
    if (!holding.current) return;
    holding.current = false;
    setStatus('idle');
    // Send the off twice: the second one covers an "on" that was still in flight.
    void pumpRequest(urlRef.current, 'off').catch(() => undefined);
    setTimeout(() => void pumpRequest(urlRef.current, 'off').catch(() => undefined), 600);
  }

  // Leaving the page while holding releases the pump.
  useEffect(() => () => {
    if (holding.current) void pumpRequest(urlRef.current, 'off').catch(() => undefined);
  }, []);

  // If the app goes to the background while held, release right away.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') release();
    });
    return () => sub.remove();
  });

  const on = status === 'running';
  return (
    <View style={p.card}>
      <Text style={p.title}>Water pump</Text>
      <Text style={p.body}>Press and hold to run the pump. Let go to stop.</Text>

      <View style={p.center}>
        <Pressable
          onPressIn={press}
          onPressOut={release}
          style={[p.button, on && p.buttonOn]}
          accessibilityRole="button"
          accessibilityLabel="Hold to run pump"
        >
          <Text style={[p.buttonIcon, on && p.textOn]}>{on ? '≋' : '⏻'}</Text>
          <Text style={[p.buttonText, on && p.textOn]}>{on ? 'Pumping…' : 'Hold to pump'}</Text>
        </Pressable>
      </View>

      <Text style={[p.status, status === 'error' && p.error]} accessibilityLiveRegion="polite">
        {status === 'running' ? '● Pump is ON' : status === 'error' ? message : '○ Pump is off'}
      </Text>
      <Text style={p.small} selectable>Device: {deviceUrl}</Text>
      <Text style={p.small}>
        The automatic moisture rule runs on its own schedule. The button does not change it.
      </Text>
    </View>
  );
}

const p = StyleSheet.create({
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#E5EAE3', borderRadius: 21, padding: 18 },
  title: { color: '#1F3529', fontSize: 18, fontWeight: '800' },
  body: { color: '#607568', fontSize: 13, lineHeight: 19, marginTop: 6 },
  center: { alignItems: 'center', marginVertical: 26 },
  button: { width: 170, height: 170, borderRadius: 85, backgroundColor: '#E5F1E8', borderWidth: 3, borderColor: '#286B49', alignItems: 'center', justifyContent: 'center' },
  buttonOn: { backgroundColor: '#286B49' },
  buttonIcon: { fontSize: 44, color: '#286B49' },
  buttonText: { marginTop: 6, fontSize: 15, fontWeight: '800', color: '#286B49' },
  textOn: { color: '#fff' },
  status: { textAlign: 'center', color: '#1F3529', fontSize: 15, fontWeight: '700' },
  error: { color: '#B84F38', fontSize: 13, fontWeight: '600' },
  small: { color: '#728078', fontSize: 11, lineHeight: 16, marginTop: 10 },
});
