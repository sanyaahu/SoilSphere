
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  ScrollViewInstance,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { fetchReadings, fetchSensorHistory } from './src/api';
import { demoReadings, display, SensorReading } from './src/data';
import { getInsights } from './src/recommendations';
import { sensorStatus, type SensorStatus } from './src/sensor-advice';
import { useIsFocused, useRouter } from 'expo-router';
import { useChat } from './src/state/chat';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { ModelPanel } from './src/components/ModelPanel';
import { MoistureCalibration } from './src/components/MoistureCalibration';
import { calibratedReading } from './src/ml/moisture';
import { useSoilSettings } from './src/state/soil-settings';
import { WeatherCard } from './src/components/WeatherCard';
import { DeviceConnection } from './src/components/DeviceConnection';
import { PumpControl } from './src/components/PumpControl';
import { Co2FluxCalculator } from './src/components/Co2FluxCalculator';

// 'Chat' is a full-screen route opened from the Advisor page, not a tab-bar entry.
export type Tab = 'Overview' | 'Trends' | 'Advisor' | 'Pump' | 'Device' | 'Chat' | 'Flux';

const color = {
  bg: '#F6F7F1',
  white: '#FFFFFF',
  ink: '#1F3529',
  muted: '#728078',
  green: '#286B49',
  pale: '#E5F1E8',
  line: '#E5EAE3',
  amber: '#B47724',
};

const tabs: [Tab, string][] = [
  ['Overview', '⌂'],
  ['Trends', '▥'],
  ['Advisor', '✦'],
  ['Pump', '≋'],
  ['Device', '◉'],
];

const fmtTime = (stamp: string) =>
  new Date(stamp).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

function Card({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: object;
}) {
  return <View style={[s.card, style]}>{children}</View>;
}

function Heading({
  title,
  note,
}: {
  title: string;
  note?: string;
}) {
  return (
    <View style={s.heading}>
      <Text style={s.headingText}>{title}</Text>
      {note && <Text style={s.note}>{note}</Text>}
    </View>
  );
}

function StatusPhrase({ status }: { status: SensorStatus }) {
  return <Text style={[s.sensorStatus, status.tone === 'good' ? s.statusGood : status.tone === 'watch' ? s.statusWatch : s.statusNeutral]}>{status.text}</Text>;
}

function Metric({
  icon,
  label,
  value,
  unit,
  digits = 0,
  status,
}: {
  icon: string;
  label: string;
  value: number | null;
  unit: string;
  digits?: number;
  status: SensorStatus;
}) {
  return (
    <Card style={s.metric}>
      <Text style={s.metricIcon}>{icon}</Text>
      <Text style={s.muted}>{label}</Text>
      <Text style={s.metricValue}>
        {display(value, digits)} <Text style={s.unit}>{unit}</Text>
      </Text>
      <StatusPhrase status={status} />
    </Card>
  );
}

function Nutrient({
  name,
  symbol,
  value,
  tint,
  status,
}: {
  name: string;
  symbol: string;
  value: number | null;
  tint: string;
  status: SensorStatus;
}) {
  return (
    <View style={s.nutrient}>
      <View style={[s.nutrientIcon, { backgroundColor: tint }]}>
        <Text style={s.nutrientSymbol}>{symbol}</Text>
      </View>
      <Text style={s.muted}>{name}</Text>
      <Text style={s.nutrientValue}>{display(value)}</Text>
      <Text style={s.unit}>mg/kg</Text>
      <StatusPhrase status={status} />
    </View>
  );
}

function Overview({
  reading,
  demo,
  stale,
  onAdvisor,
  onFlux,
}: {
  reading: SensorReading;
  demo: boolean;
  stale: boolean;
  onAdvisor: () => void;
  onFlux: () => void;
}) {
  const state = { demo, stale };
  return (
    <>
      <WeatherCard />

      <View style={s.hero}>
        <Text style={s.kicker}>GOOD MORNING, GARDENER</Text>
        <Text style={s.heroTitle}>Your soil, made simple.</Text>
        <Text style={s.heroText}>
          A clear view of what is happening beneath the surface.
        </Text>
        <Text style={s.heroArt}>✦</Text>
      </View>

      <Card>
        <View style={s.row}>
          <View style={s.roundIcon}>
            <Text style={s.check}>✓</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.cardTitle}>Soil snapshot</Text>
            <Text style={s.muted}>
              {demo
                ? 'Sample readings for your app preview'
                : stale ? 'Last reading — reconnect your device' : 'Latest reading from your device'}
            </Text>
          </View>
        </View>
        <View style={s.rule} />
        <View style={s.between}>
          <Text style={s.small}>
            Updated {fmtTime(reading.timestamp)}
          </Text>
          <Text style={s.source}>
            {demo ? 'DEMO DATA' : stale ? 'LAST READING' : 'LIVE DATA'}
          </Text>
        </View>
      </Card>

      <Heading title="Nutrients" note="Latest NPK readings" />
      <Card>
        <View style={s.row}>
          <Nutrient
            name="Nitrogen"
            status={sensorStatus(reading, 'nitrogenMgKg', state)}
            symbol="N"
            value={reading.nitrogenMgKg}
            tint="#E8F2D8"
          />
          <Nutrient
            name="Phosphorus"
            status={sensorStatus(reading, 'phosphorusMgKg', state)}
            symbol="P"
            value={reading.phosphorusMgKg}
            tint="#E8ECF7"
          />
          <Nutrient
            name="Potassium"
            status={sensorStatus(reading, 'potassiumMgKg', state)}
            symbol="K"
            value={reading.potassiumMgKg}
            tint="#F8EBDC"
          />
        </View>
      </Card>

      <Heading title="Your environment" note="Latest measurements" />
      <View style={s.grid}>
        <Metric
          icon="◒"
          status={sensorStatus(reading, 'moisturePercent', state)}
          label={reading.moistureCalibrationId ? 'Relative soil moisture' : reading.moisturePercent !== null ? 'Soil moisture' : 'Soil moisture (raw)'}
          value={reading.moisturePercent ?? reading.moistureRaw ?? null}
          unit={reading.moisturePercent !== null ? '%' : 'ADC'}
        />
        <Metric
          icon="☼"
          status={sensorStatus(reading, 'lightLux', state)}
          label="Light exposure"
          value={reading.lightLux}
          unit="lux"
        />
        <Metric
          icon="◌"
          status={sensorStatus(reading, 'co2Ppm', state)}
          label="Carbon dioxide"
          value={reading.co2Ppm}
          unit="ppm"
        />
        <Metric
          icon="◎"
          status={sensorStatus(reading, 'oxygenPercent', state)}
          label="Oxygen"
          value={reading.oxygenPercent}
          unit="%"
          digits={1}
        />
      </View>

      <TouchableOpacity style={[s.banner, { backgroundColor: color.green }]} onPress={onFlux} accessibilityRole="button" accessibilityLabel="Open CO₂ flux calculator">
        <View style={{ flex: 1 }}>
          <Text style={s.bannerKicker}>CO₂ FLUX</Text>
          <Text style={s.bannerTitle}>What does your soil release?</Text>
          <Text style={s.bannerBody}>Run a five-minute chamber test to measure CO₂ change and estimate flux.</Text>
        </View>
        <Text style={s.bannerArrow}>→</Text>
      </TouchableOpacity>

      <TouchableOpacity style={s.banner} onPress={onAdvisor}>
        <View style={{ flex: 1 }}>
          <Text style={s.bannerKicker}>SOILSPHERE ADVISOR</Text>
          <Text style={s.bannerTitle}>Questions about your soil?</Text>
          <Text style={s.bannerBody}>
            Explore your readings with an AI assistant.
          </Text>
        </View>
        <Text style={s.bannerArrow}>→</Text>
      </TouchableOpacity>
    </>
  );
}

function TrendCard({
  label,
  unit,
  values,
  tint,
}: {
  label: string;
  unit: string;
  values: (number | null)[];
  tint: string;
}) {
  // Keep the chart legible even when seven days contain hundreds of readings.
  const step = Math.max(1, Math.ceil(values.length / 36));
  const chartValues = values.filter((_, i) => i % step === 0 || i === values.length - 1);
  const nums = chartValues.filter((v): v is number => v !== null && Number.isFinite(v));
  const min = nums.length ? Math.min(...nums) : 0;
  const max = nums.length ? Math.max(...nums) : 0;
  const latest = [...values].reverse().find((v) => v !== null && Number.isFinite(v));

  return (
    <Card style={{ marginBottom: 12 }}>
      <View style={s.between}>
        <Text style={s.cardTitle}>{label}</Text>
        <Text style={s.trendValue}>
          {display(latest ?? null)}{' '}
          <Text style={s.unit}>{unit}</Text>
        </Text>
      </View>
      <View style={s.bars}>
        {chartValues.map((v, i) => (
          <View key={i} style={s.barSlot}>
            <View
              style={[
                s.bar,
                {
                  backgroundColor: tint,
                  height:
                    v === null || !Number.isFinite(v)
                      ? 4
                      : 18 + (max === min ? 0.5 : (v - min) / (max - min)) * 56,
                },
              ]}
            />
          </View>
        ))}
      </View>
      <View style={s.between}>
        <Text style={s.small}>Earlier</Text>
        <Text style={s.small}>Latest</Text>
      </View>
    </Card>
  );
}

function Trends({ readings }: { readings: SensorReading[] }) {
  const [days, setDays] = useState<1 | 3 | 7>(7);
  const [history, setHistory] = useState<SensorReading[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchSensorHistory(days)
      .then((data) => {
        if (active) setHistory(data);
      })
      .catch((err) => {
        if (active) {
          setHistory([]);
          setError(err instanceof Error ? err.message : 'Could not load history');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [days, reload]);

  const trendReadings = history;
  const metrics: { label: string; unit: string; tint: string; get: (r: SensorReading) => number | null | undefined }[] = [
    { label: 'Nitrogen', unit: 'mg/kg', tint: '#79A66D', get: r => r.nitrogenMgKg },
    { label: 'Phosphorus', unit: 'mg/kg', tint: '#9AA9D3', get: r => r.phosphorusMgKg },
    { label: 'Potassium', unit: 'mg/kg', tint: '#E3B47E', get: r => r.potassiumMgKg },
    { label: 'Soil moisture', unit: '%', tint: '#6EA8B2', get: r => r.moisturePercent },
    { label: 'CO₂', unit: 'ppm', tint: '#85A7A0', get: r => r.co2Ppm },
    { label: 'Oxygen', unit: '%', tint: '#91B4D2', get: r => r.oxygenPercent },
    { label: 'Temperature', unit: '°C', tint: '#D8A078', get: r => r.temperatureC },
    { label: 'Humidity', unit: '%', tint: '#9F9ACF', get: r => r.humidityPercent },
    { label: 'Light exposure', unit: 'lux', tint: '#D6C16E', get: r => r.lightLux },
  ];

  return (
    <>
      <Heading title="Historical trends" note="Saved sensor averages from Supabase" />
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }}>
        {([1, 3, 7] as const).map((range) => (
          <TouchableOpacity
            key={range}
            onPress={() => setDays(range)}
            accessibilityRole="button"
            style={{
              flex: 1, paddingVertical: 11, borderRadius: 12, alignItems: 'center',
              backgroundColor: days === range ? color.green : color.white,
              borderWidth: 1, borderColor: days === range ? color.green : color.line,
            }}
          >
            <Text style={{ fontWeight: '700', color: days === range ? '#fff' : color.ink }}>
              {range === 1 ? '24 hours' : `${range} days`}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {loading ? (
        <ActivityIndicator color={color.green} style={{ marginVertical: 30 }} />
      ) : error ? (
        <Card>
          <Text style={s.error}>{error}</Text>
          <TouchableOpacity style={s.refresh} onPress={() => setReload(v => v + 1)}>
            <Text style={s.refreshText}>Retry history</Text>
          </TouchableOpacity>
        </Card>
      ) : trendReadings.length === 0 ? (
        <Card>
          <Text style={s.cardTitle}>No saved readings yet</Text>
          <Text style={s.help}>
            Once the ESP32 starts uploading sensor averages, your history will appear here.
          </Text>
          <TouchableOpacity style={s.refresh} onPress={() => setReload(v => v + 1)}>
            <Text style={s.refreshText}>Refresh history</Text>
          </TouchableOpacity>
        </Card>
      ) : (
        <>
          <Text style={[s.small, { marginBottom: 12 }]}>
            {trendReadings.length} saved reading{trendReadings.length === 1 ? '' : 's'} · {fmtTime(trendReadings[0].timestamp)} – {fmtTime(trendReadings[trendReadings.length - 1].timestamp)}
          </Text>
          {metrics.map((metric) => (
            <TrendCard
              key={metric.label}
              label={metric.label}
              unit={metric.unit}
              tint={metric.tint}
              values={trendReadings.map(r => metric.get(r) ?? null)}
            />
          ))}
          <Card>
            <View style={s.between}>
              <Text style={s.cardTitle}>Recent saved readings</Text>
              <TouchableOpacity onPress={() => setReload(v => v + 1)}>
                <Text style={{ color: color.green, fontWeight: '700' }}>Refresh</Text>
              </TouchableOpacity>
            </View>
            {trendReadings.slice(-20).reverse().map((r, i) => (
              <View key={r.timestamp + i} style={s.history}>
                <Text style={s.small}>{fmtTime(r.timestamp)}</Text>
                <Text style={s.historyText}>
                  N {display(r.nitrogenMgKg)} · P {display(r.phosphorusMgKg)} · K {display(r.potassiumMgKg)} mg/kg
                </Text>
              </View>
            ))}
          </Card>
        </>
      )}
    </>
  );
}

function Advisor({
  reading,
  readings,
  demo,
  stale,
}: {
  reading: SensorReading;
  readings: SensorReading[];
  demo: boolean;
  stale: boolean;
}) {
  return (
    <>
      <Heading title="Current observations" />
      {getInsights(readings).map((insight) => (
        <Card key={insight.title} style={{ marginBottom: 9 }}>
          <Text style={s.cardTitle}>{insight.title}</Text>
          <Text style={s.help}>{insight.detail}</Text>
        </Card>
      ))}

      <Heading title="Models" note="Runs offline on your phone" />
      <ModelPanel reading={reading} demo={demo} stale={stale} />
    </>
  );
}

function Chat({ readings }: { readings: SensorReading[] }) {
  const { messages, busy, send: sendMessage } = useChat();
  const [draft, setDraft] = useState('');
  const scroll = useRef<ScrollViewInstance>(null);

  // Keep the newest message in view when replies arrive or the keyboard opens.
  const scrollToEnd = useCallback(
    () => setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50),
    []
  );
  useEffect(() => {
    if (messages.length || busy) scrollToEnd();
  }, [messages, busy, scrollToEnd]);
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', scrollToEnd);
    return () => sub.remove();
  }, [scrollToEnd]);

  function send(text = draft) {
    if (!text.trim() || busy) return;
    setDraft('');
    void sendMessage(text, readings);
  }

  return (
    <>
      <ScrollView
        ref={scroll}
        style={{ flex: 1 }}
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
      >
      <View style={[s.advisorHero, { marginTop: 12 }]}>
        <Text style={s.advisorStar}>✦</Text>
        <Text style={s.advisorBody}>
          Plain language answers grounded in your latest readings.
          Guidance is not a lab soil test.
        </Text>
      </View>

      <Heading title="Suggested questions" />
      {[
        'What do my latest NPK readings mean?',
        'What should I watch in these soil readings?',
      ].map((q) => (
        <TouchableOpacity
          key={q}
          style={s.suggestion}
          onPress={() => send(q)}
        >
          <Text style={s.suggestionText}>{q}</Text>
          <Text style={s.greenArrow}>↗</Text>
        </TouchableOpacity>
      ))}

      {messages.map((m, i) => (
        <View
          key={i}
          style={[
            s.bubble,
            m.role === 'user' ? s.userBubble : s.assistantBubble,
          ]}
        >
          <Text
            style={[
              s.bubbleText,
              m.role === 'user' && { color: '#fff' },
            ]}
          >
            {m.content}
          </Text>
        </View>
      ))}

      {busy && (
        <ActivityIndicator
          color={color.green}
          style={{ margin: 12 }}
        />
      )}
      </ScrollView>

      {/* Pinned outside the scroll area so it rides on top of the keyboard. */}
      <View style={s.inputRow}>
        <TextInput
          style={s.input}
          placeholder="Ask about your soil..."
          placeholderTextColor="#9CA9A0"
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={() => send()}
          returnKeyType="send"
        />
        <TouchableOpacity style={s.send} onPress={() => send()}>
          <Text style={s.sendText}>↑</Text>
        </TouchableOpacity>
      </View>
    </>
  );
}

function Device({
  reading,
  demo,
  stale,
  refresh,
  error,
}: {
  reading: SensorReading;
  demo: boolean;
  stale: boolean;
  refresh: () => void;
  error: string | null;
}) {
  return (
    <>
      <Heading title="Device" note="Connection and data status" />

      <DeviceConnection error={error} />

      <Card>
        <View style={s.between}>
          <View>
            <Text style={s.cardTitle}>SoilSphere sensor</Text>
            <Text style={s.small}>{reading.deviceId}</Text>
          </View>
          <Text
            style={[
              s.pill,
              { color: demo ? color.amber : color.green },
            ]}
          >
            {demo ? 'Demo mode' : stale ? 'Last received' : 'Live'}
          </Text>
        </View>

        <View style={s.rule} />

        {[
          ['Last reading', fmtTime(reading.timestamp)],
          ['Battery', display(reading.batteryPercent) + '%'],
          ['Data source', demo ? 'Sample data' : reading.deviceId === 'SoilSphere-ESP32' ? 'ESP32 over Wi-Fi' : 'Local API'],
        ].map(([k, v]) => (
          <View key={k} style={s.info}>
            <Text style={s.muted}>{k}</Text>
            <Text style={s.infoValue}>{v}</Text>
          </View>
        ))}
      </Card>

      <TouchableOpacity style={s.refresh} onPress={refresh}>
        <Text style={s.refreshText}>Refresh readings</Text>
      </TouchableOpacity>

      <MoistureCalibration deviceId={reading.deviceId} live={!demo && !stale} />

      <Card style={{ marginTop: 20 }}>
        <Text style={s.cardTitle}>Connecting hardware</Text>
        <Text style={s.help}>
          The ESP32 can send readings to POST /readings. The phone
          reads GET /readings. The payload and setup steps are in
          README.md.
        </Text>
      </Card>

      <Card style={{ marginTop: 12 }}>
        <Text style={s.cardTitle}>Watering control</Text>
        <Text style={s.help}>
          Pump control will be added after hardware limits, device
          confirmation, and a manual stop are implemented.
        </Text>
      </Card>
    </>
  );
}

export default function App({
  tab = 'Overview',
}: {
  tab?: Tab;
}) {
  const router = useRouter();

  const go = (target: Tab) =>
    router.replace(
      target === 'Overview'
        ? '/'
        : ('/' + target.toLowerCase()) as
            | '/advisor'
            | '/trends'
            | '/device'
            | '/pump'
    );
  // Chat is pushed on top of the current screen so back returns where you came from.
  const openChat = () => router.push('/chat');
  const closeChat = () => (router.canGoBack() ? router.back() : go('Advisor'));
  // The Advisor screen stays mounted under the chat; only the visible screen polls the sensor.
  const focused = useIsFocused();

  const [readings, setReadings] =
    useState<SensorReading[]>(demoReadings);
  const [demo, setDemo] = useState(true);
  const [stale, setStale] = useState(false);
  const settings = useSoilSettings();
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Manual refresh: shows the pull-to-refresh indicator.
  const refresh = useCallback(async () => {
    setRefreshing(true);

    try {
      const data = await fetchReadings(settings.deviceUrl);

      if (
        !Array.isArray(data.readings) ||
        !data.readings.length
      ) {
        throw new Error('No readings received');
      }

      setReadings(data.readings);
      setDemo(data.mode === 'demo');
      setStale(!!data.stale);
      setError(data.connectionError || (data.stale ? 'Device disconnected. Showing the last received reading.' : null));
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Could not load readings'
      );
    } finally {
      setRefreshing(false);
    }
  }, [settings.deviceUrl]);

  // Automatic refresh: updates sensor data without showing
  // the pull-to-refresh indicator or reloading the screen.
  useEffect(() => {
    if (!focused || tab === 'Flux') return;
    let active = true;
    let loading = false;

    const updateSensors = async () => {
      if (loading) return;
      loading = true;

      try {
        const data = await fetchReadings(settings.deviceUrl);

        if (
          active &&
          Array.isArray(data.readings) &&
          data.readings.length > 0
        ) {
          setReadings(data.readings);
          setDemo(data.mode === 'demo');
          setStale(!!data.stale);
          setError(data.connectionError || (data.stale ? 'Device disconnected. Showing the last received reading.' : null));
        }
      } catch (e) {
        if (active) {
          console.log(
            'Background sensor update failed:',
            e
          );
        }
      } finally {
        loading = false;
      }
    };

    // Fetch immediately when the app loads.
    void updateSensors();

    // Then fetch again every 3 seconds.
    const timer = setInterval(() => {
      void updateSensors();
    }, 3000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [settings.deviceUrl, focused, tab]);

  // Hide the tab bar while typing so the input sits directly above the keyboard.
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => setKeyboardOpen(true)
    );
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboardOpen(false)
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const calibrated = demo ? readings : readings.map(value => calibratedReading(value, settings.calibration));
  const reading = calibrated[calibrated.length - 1];

  const refreshControl = (
    <RefreshControl
      refreshing={refreshing}
      onRefresh={refresh}
      tintColor={color.green}
    />
  );

  return (
    <SafeAreaView style={s.safe} edges={['top', 'left', 'right']}>
      <StatusBar style="dark" />

      <View style={s.top}>
        {tab === 'Chat' || tab === 'Flux' ? (
          <View style={s.logoRow}>
            <TouchableOpacity
              style={s.back}
              onPress={tab === 'Flux' ? () => router.canGoBack() ? router.back() : go('Overview') : closeChat}
              accessibilityRole="button"
              accessibilityLabel={tab === 'Flux' ? 'Back to Overview' : 'Back to Advisor'}
              hitSlop={10}
            >
              <Text style={s.backText}>←</Text>
            </TouchableOpacity>
            <Text style={s.chatTitle}>{tab === 'Flux' ? 'CO₂ flux' : 'Ask SoilSphere'}</Text>
          </View>
        ) : (
          <View style={s.logoRow}>
            <View style={s.logoMark}>
              <Text style={s.logoStar}>✦</Text>
            </View>
            <Text style={s.logo}>
              soilsphere
              <Text style={{ color: color.green }}>.</Text>
            </Text>
          </View>
        )}
        <Text style={s.topState}>
          {tab === 'Flux' ? '5-MIN TEST' : demo ? '● Preview' : stale ? '● Last reading' : '● Connected'}
        </Text>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior="padding"
      >
      {tab === 'Chat' ? (
        <Chat readings={calibrated} />
      ) : (
      <View style={{ flex: 1 }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[s.content, tab === 'Advisor' && s.fabClearance]}
        refreshControl={tab === 'Flux' ? undefined : refreshControl}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={s.pageLabel}>{tab}</Text>

        {tab === 'Overview' ? (
          <Overview
            reading={reading}
            demo={demo}
            stale={stale}
            onAdvisor={openChat}
            onFlux={() => router.push('/flux')}
          />
        ) : tab === 'Trends' ? (
          <Trends readings={calibrated} />
        ) : tab === 'Advisor' ? (
          <Advisor
            reading={reading}
            readings={calibrated}
            demo={demo}
            stale={stale}
          />
        ) : tab === 'Flux' ? (
          <Co2FluxCalculator active={focused} />
        ) : tab === 'Pump' ? (
          <PumpControl />
        ) : (
          <Device
            reading={reading}
            demo={demo}
            stale={stale}
            refresh={refresh}
            error={error}
          />
        )}
      </ScrollView>

      {tab === 'Advisor' && !keyboardOpen && (
        <TouchableOpacity
          style={s.fab}
          onPress={openChat}
          accessibilityRole="button"
          accessibilityLabel="Open advisor chat"
        >
          <Text style={s.fabIcon}>💬</Text>
        </TouchableOpacity>
      )}
      </View>
      )}

      {!keyboardOpen && tab !== 'Chat' && (
      <SafeAreaView edges={['bottom']} style={s.tabbar}>
        {tabs.map(([name, icon]) => (
          <TouchableOpacity
            key={name}
            style={s.tab}
            onPress={() => go(name)}
            accessibilityRole="button"
            accessibilityLabel={name}
          >
            <Text
              style={[
                s.tabIcon,
                tab === name && s.active,
              ]}
            >
              {icon}
            </Text>
            <Text
              style={[
                s.tabLabel,
                tab === name && s.active,
              ]}
            >
              {name}
            </Text>
          </TouchableOpacity>
        ))}
      </SafeAreaView>
      )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: color.bg,
  },
  top: {
    height: 64,
    paddingHorizontal: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  logoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  logoMark: {
    width: 31,
    height: 31,
    borderRadius: 10,
    backgroundColor: color.green,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoStar: {
    color: '#fff',
    fontSize: 20,
  },
  logo: {
    color: color.ink,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.8,
  },
  topState: {
    color: color.muted,
    fontSize: 12,
    fontWeight: '600',
  },
  content: {
    paddingHorizontal: 20,
    paddingBottom: 28,
  },
  pageLabel: {
    fontSize: 13,
    color: color.muted,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1.3,
    marginTop: 9,
    marginBottom: 15,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 21,
    padding: 18,
    borderWidth: 1,
    borderColor: color.line,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  between: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  muted: {
    color: color.muted,
    fontSize: 12,
  },
  small: {
    color: color.muted,
    fontSize: 11,
  },
  cardTitle: {
    color: color.ink,
    fontSize: 16,
    fontWeight: '800',
  },
  rule: {
    height: 1,
    backgroundColor: color.line,
    marginVertical: 15,
  },
  roundIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    backgroundColor: color.pale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  check: {
    fontSize: 23,
    color: color.green,
  },
  source: {
    color: color.green,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  hero: {
    minHeight: 160,
    borderRadius: 23,
    backgroundColor: '#DDECDD',
    padding: 22,
    marginBottom: 16,
  },
  kicker: {
    color: color.green,
    fontSize: 10,
    letterSpacing: 1.4,
    fontWeight: '800',
    marginBottom: 10,
  },
  heroTitle: {
    color: color.ink,
    fontSize: 25,
    lineHeight: 30,
    fontWeight: '800',
    maxWidth: 230,
  },
  heroText: {
    color: '#566F5E',
    fontSize: 13,
    lineHeight: 18,
    marginTop: 7,
    maxWidth: 245,
  },
  heroArt: {
    position: 'absolute',
    right: 25,
    top: 28,
    color: color.green,
    fontSize: 45,
  },
  heading: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: 23,
    marginBottom: 11,
  },
  headingText: {
    color: color.ink,
    fontSize: 19,
    fontWeight: '800',
  },
  note: {
    color: color.muted,
    fontSize: 11,
  },
  nutrient: {
    flex: 1,
    alignItems: 'center',
  },
  nutrientIcon: {
    width: 39,
    height: 39,
    borderRadius: 13,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 8,
  },
  nutrientSymbol: {
    color: color.ink,
    fontSize: 17,
    fontWeight: '800',
  },
  nutrientValue: {
    color: color.ink,
    fontSize: 22,
    fontWeight: '800',
    marginTop: 4,
  },
  unit: {
    color: color.muted,
    fontSize: 11,
    fontWeight: '500',
  },
  disclaimer: {
    textAlign: 'center',
    color: color.muted,
    fontSize: 10,
    marginTop: 15,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 10,
  },
  metric: {
    width: '48.5%',
    minHeight: 132,
  },
  metricIcon: {
    color: color.green,
    fontSize: 21,
    marginBottom: 9,
  },
  sensorStatus: { fontSize: 11, lineHeight: 16, fontWeight: '600', marginTop: 8, flexShrink: 1 },
  statusGood: { color: color.green },
  statusWatch: { color: '#94621D' },
  statusNeutral: { color: color.muted },
  metricValue: {
    color: color.ink,
    fontSize: 23,
    fontWeight: '800',
    marginTop: 5,
  },
  banner: {
    backgroundColor: color.ink,
    borderRadius: 22,
    padding: 20,
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 20,
  },
  bannerKicker: {
    color: '#A6D7AE',
    fontSize: 9,
    letterSpacing: 1.3,
    fontWeight: '800',
  },
  bannerTitle: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '800',
    marginTop: 7,
  },
  bannerBody: {
    color: '#C9D8CA',
    fontSize: 12,
    marginTop: 5,
  },
  bannerArrow: {
    color: '#fff',
    fontSize: 24,
  },
  trendValue: {
    color: color.ink,
    fontSize: 19,
    fontWeight: '800',
  },
  bars: {
    height: 85,
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-end',
    marginTop: 15,
  },
  barSlot: {
    flex: 1,
    height: '100%',
    justifyContent: 'flex-end',
  },
  bar: {
    borderRadius: 5,
    width: '100%',
  },
  history: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: color.line,
  },
  historyText: {
    color: color.ink,
    fontSize: 13,
    fontWeight: '600',
    marginTop: 3,
  },
  advisorHero: {
    alignItems: 'center',
    backgroundColor: color.pale,
    borderRadius: 23,
    padding: 25,
  },
  advisorStar: {
    color: color.green,
    fontSize: 30,
  },
  back: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: color.pale,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: {
    color: color.green,
    fontSize: 20,
    fontWeight: '800',
  },
  chatTitle: {
    color: color.ink,
    fontSize: 19,
    fontWeight: '800',
    marginLeft: 4,
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 18,
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: color.green,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  fabIcon: {
    fontSize: 26,
  },
  // Room at the end of the Advisor page so the chat button never covers the last control.
  fabClearance: {
    paddingBottom: 96,
  },
  advisorBody: {
    color: '#607568',
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 18,
    marginTop: 8,
  },
  suggestion: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 15,
    marginBottom: 9,
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: color.line,
  },
  suggestionText: {
    color: color.ink,
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },
  greenArrow: {
    color: color.green,
    fontSize: 18,
  },
  bubble: {
    maxWidth: '90%',
    borderRadius: 17,
    padding: 14,
    marginVertical: 6,
  },
  userBubble: {
    alignSelf: 'flex-end',
    backgroundColor: color.green,
  },
  assistantBubble: {
    alignSelf: 'flex-start',
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: color.line,
  },
  bubbleText: {
    color: color.ink,
    fontSize: 13,
    lineHeight: 19,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 9,
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 10,
    backgroundColor: color.bg,
    borderTopWidth: 1,
    borderTopColor: color.line,
  },
  input: {
    flex: 1,
    backgroundColor: '#fff',
    borderRadius: 15,
    borderWidth: 1,
    borderColor: color.line,
    height: 48,
    paddingHorizontal: 14,
    color: color.ink,
  },
  send: {
    width: 47,
    height: 47,
    borderRadius: 14,
    backgroundColor: color.green,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendText: {
    color: '#fff',
    fontSize: 24,
    fontWeight: '700',
  },
  pill: {
    borderRadius: 15,
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: color.pale,
    fontWeight: '700',
  },
  info: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  infoValue: {
    color: color.ink,
    fontWeight: '700',
    fontSize: 12,
  },
  error: {
    color: '#B84F38',
    marginTop: 14,
    fontSize: 12,
  },
  refresh: {
    backgroundColor: color.green,
    borderRadius: 15,
    padding: 15,
    alignItems: 'center',
    marginTop: 15,
  },
  refreshText: {
    color: '#fff',
    fontWeight: '800',
  },
  help: {
    color: color.muted,
    lineHeight: 19,
    fontSize: 12,
    marginTop: 8,
  },
  tabbar: {
    minHeight: 70,
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: color.line,
    flexDirection: 'row',
    paddingTop: 8,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
  },
  tabIcon: {
    color: '#9BAAA0',
    fontSize: 25,
    height: 31,
  },
  tabLabel: {
    color: '#9BAAA0',
    fontSize: 10,
    fontWeight: '700',
  },
  active: {
    color: color.green,
  },
});
