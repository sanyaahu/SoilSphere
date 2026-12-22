# SoilSphere phone app

An Expo/React Native frontend for CMU's ECE Capstone (18-500) with an offline fertilizer model, direct ESP32 readings, moisture calibration, and persistent collection of health-training samples. The model is integrated into this Expo app; no desktop Python window is needed.

## Five-minute CO₂ flux calculator

Open **Overview → CO₂ flux → Start 5-minute measurement**. The calculator uses the design presentation's slides 3–4 and 9: a 20 cm inside-diameter chamber, 12 cm effective headspace (about 3.8 L), a five-minute measurement, ≤30-second sampling gaps, and a 30 ppm change target. Diameter and enclosed air volume are editable. The soil area is π × (diameter / 2)². Use actual air space above the soil, including collar volume and subtracting displaced equipment, rather than the container's total capacity.

Warm up the SCD30 until readings settle; ventilate the chamber to outside air, seal it over the soil, and start promptly. Keep the chamber mixed and sealed, watering off, and the calculator visible with the phone awake for the full run. It polls the saved ESP32 address directly at roughly three-second intervals; preview data, cached app history, backend readings and Supabase averages are never used. The first accepted sample is the baseline. The run completes on the first new sample at or after 300 seconds and reports its actual span. Requests are sequential. A failed request, invalid/saturated CO₂ value, device restart, backgrounding, navigation away, or a gap over 30 seconds prevents a completed result. Runs exceeding 315 seconds are rejected. Cancel is available throughout.

The result shows starting/ending CO₂, signed change (ppm), least-squares slope (ppm/min), R², temperature, estimated flux (µmol CO₂/m²/s), and mass flux (mg CO₂/m²/hour). **Export readings and result as CSV** downloads a file on web or shares CSV text on mobile. The last completed recording and its settings are saved locally on the phone; no automatic cloud upload is added. Partial recordings are not treated as completed tests.

The calculation is `F = (dC/dt) × P × V / (R × T × A)`, with slope in ppm/s (= µmol/mol/s), P in Pa, V in m³, T in K, A in m² and R = 8.314462618 J/mol/K. Mass flux is F × 44.01 × 3.6 in mg CO₂/m²/hour. It uses all sampled timestamps and the mean measured chamber temperature. If any temperature is absent, concentration change remains available but flux is withheld. Pressure defaults to an explicitly labeled **101.325 kPa sea-level assumption**; enter actual local station pressure, not sea-level corrected weather pressure. For example, a 300 ppm rise over 300 seconds at 25°C with the default geometry yields about 4.944 µmol/m²/s.

This is an experimental **wet-air linear chamber estimate**, not a calibrated flux instrument or a validated soil-health test. The equation follows the [closed-chamber accumulation method, Eq. 8](https://amt.copernicus.org/articles/15/2807/2022/index.html). Humidity dilution, pressure changes, leaks, lack of mixing, sensor response time, temperature drift, plants and chamber heating can bias the estimate. Changes below 30 ppm are flagged as below the design resolution target; that target still requires comparison with a calibrated reference. Low R² (<0.90) and temperature changes >2°C are screening notices, not validated acceptance thresholds. Negative values are retained and mean falling chamber CO₂, not proof of soil uptake. The assumed design release range is 0.5–150 µmol/m²/s; values outside it are flagged rather than clamped.

`firmware/FinalWithSupabase/FinalWithSupabase.ino` now includes `co2SampleId` and `co2AgeMs` in `/sensors`, updated only when the SCD30 provides a new reading. Upload this sketch to enable duplicate/stale-sensor checks: readings older than 10 seconds are rejected, duplicate sample IDs are skipped, and a decreasing ID stops the run. Existing firmware still works but receives an explicit freshness-unverified warning; a responsive device alone cannot prove the sensor is updating. This app update does not upload firmware or change pump settings. The chamber must remain sealed without through-flow during a static accumulation measurement.

Validation: `npm run test:flux` exercises known flux/unit conversions, presentation design endpoints, irregular timing, geometry/pressure/temperature scaling, low/negative/noisy signals, missing temperature, invalid or interrupted recordings, sensor freshness, cancellation, direct-device fetching and CSV export. Physical chamber/reference validation is still required.

## Model, calibration, and data collection

The fertilizer model's temperature (°C) and relative humidity (%) inputs come from the SCD30 CO₂ sensor's `temperature` and `humidity` readings. **Advisor → Fertilizer model → My sensors** shows those measured values explicitly. CO₂ concentration in ppm is not a fertilizer-model feature. Missing temperature or humidity blocks prediction rather than substituting an example reading. This wiring is specific to the fertilizer model; it does not change health-model training or sample export.

Start the existing app with `npm start` and reload it in Expo Go. Open the **Advisor** tab with a connected sensor and choose the soil type, then press **Run prediction**. Both model panels use current device measurements; example selectors have been removed. No API key or Python server is needed for offline inference. Crop selection is not required. The retrained model uses NPK, moisture, temperature, humidity, and soil type. The original CSV retains its crop column for provenance, but training and prediction exclude it. Missing measurements are never filled with dataset averages or preview values. The fertilizer dataset does not document how its NPK/moisture values were measured, so sensor comparisons are marked experimental. A fertilizer class is not converted into a healthy/unhealthy label or a fertilizer application rate.

The **Device** tab has moisture calibration. Enter at least three actual settled ADC readings for dry soil and three for your chosen wet-soil reference. Describe the soil and wetting/drainage procedure. The saved scale is relative: dry reference = 0%, wet reference = 100%; it is not volumetric water content. Profiles are tied to the device ID. Raw readings and out-of-span values are preserved. N/P/K are recorded in mg/kg. You can collect and train with raw moisture before calibration is ready.

In **Advisor → Save a training sample**, enter a stable pot ID and treatment. Leave the health label empty until you have an assessment supporting it. Select train/test groups by whole pot, not individual readings. Actual samples and calibration are saved on the phone using AsyncStorage. Demo and stale readings cannot be saved as real samples. **Export saved samples as CSV** downloads the file on web or opens the phone's share sheet with CSV text. Save that text as `sensor_readings.csv` on your computer. You can finish labels, label_basis, and whole-pot train/test assignments in the exported CSV before training; treatment names alone do not establish health.

Files inside this app:

| Item | Location |
| --- | --- |
| Phone's trained fertilizer model | `src/ml/fertilizer-model.json` |
| Public fertilizer dataset (599 rows) | `ml/data/Fertilizer Prediction.csv` |
| Validation and test results | `ml/artifacts/reference_evaluation.json` |
| Python training code | `ml/soilsphere/` |
| Python model and exporter | `ml/artifacts/fertilizer_model.joblib`, `ml/export_model.py` |
| Your collected samples | Phone/browser local storage, then your exported CSV |
| Health model | `src/ml/health-model.json` (experimental three-class demo using partly synthetic moisture data) |

The phone model matches Python predictions and class scores on all 599 source rows. That is a runtime consistency check, not additional evidence of accuracy. Evaluation uses 479 training rows, 5-fold training-only model comparisons, and 120 reserved test rows: the model without crop input scores 86.6% mean validation accuracy and 95.0% test accuracy. The previous crop-dependent version scored 88.3% and 95.8% respectively on the same splits. These are public-dataset fertilizer scores, not soil-health or sensor-validation scores. Removing the crop input does not establish suitability for every plant or soil.

### Experimental soil-condition demo

The Advisor screen includes **Soil-condition model** using current sensor readings. The bundled 200-tree demo uses calibrated moisture and N/P/K in mg/kg and displays **Healthy**, **Could be better**, or **Unhealthy**. Both example modes have been removed from the app. Live comparisons require a fresh device reading, complete NPK, and a device-reported moisture percentage (0% is valid) or a saved app calibration. App calibration overrides the firmware percentage when available; raw ADC alone still needs calibration. Missing measurements are never replaced by example values. Values outside calibration bounds block comparison. Missing-reading messages use neutral text; advisory range notices are hidden for the health demo.

The original data contains 26 measured NPK triples and 10 recorded moisture percentages, plus 16 explicitly synthetic moisture values. Provisional labels encode the user's experimental definitions: the four corners of each 4-by-5 experiment table are unhealthy; all other perimeter cells could be better; the six interior cells healthy. Duplicate readings in a cell share its label, regardless of the earlier moisture threshold. These labels do not establish plant health or recommended fertilizer doses. The original table has 9 healthy, 4 unhealthy, and 13 could-be-better readings, split into 18 training and 8 demonstration-test entries. Its source files are preserved.

The additional table uploaded November 17 adds 20 measured NPK/moisture readings, including 9 measured within-soil oxygen percentages. It is transcribed separately in `ml/data/health-demo/new_readings_2026-11-17.json`, including the user-confirmed bottom-right NPK values 218/205/699. The current demo promotes the 10 originally Could be better readings with moisture from **40% through 70%, inclusive**, to Healthy, per the user's requested label change. Unhealthy labels and all other labels remain unchanged. `combined_demo_training.csv` combines all 46 entries with the revised labels: 25 healthy, 8 unhealthy, and 13 could be better. It records each original label in `original_label` and the revised rationale in `label_basis`. Original split assignments are preserved, with new rows assigned before relabeling and fitting, yielding 32 training and 14 demonstration-test entries. The original data files are hashed and verified unchanged during rebuilding. This moisture band is a demo labeling assumption, not a validated plant-health threshold.

Oxygen is an optional fifth feature. All 37 absent oxygen values stay missing, and the Random Forest's learned missing-value branches are exported for offline inference. No median, zero, or synthetic oxygen value is substituted. The app uses live soil oxygen when present and still predicts without it. `health_demo_missing_oxygen_parity.json` checks missing-oxygen runtime agreement. Oxygen's predictive value is unvalidated with only nine observations. Physical pot independence across tables and common moisture calibration have not been verified; no real-world accuracy is claimed.

Source data and assumptions are preserved in `ml/data/health-demo/`. Rebuild the demo with `python ml/rebuild_health_demo.py`. It uses balanced class weights and a minimum leaf size of one because there are only three training corners. `ml/artifacts/health_demo_parity.json` verifies phone/Python runtime agreement on all 46 rows. `health_demo_evaluation.json` lists the 10 relabeled readings with moisture and unchanged split assignments. Demo outputs never become labels in saved real training samples automatically. The independent-data trainer below remains a separate binary healthy/unhealthy pipeline; it does not accept synthetic demo labels as validated health evidence.

To train a replacement health model after exporting independently labeled data, set up the optional local Python environment in this app:

```powershell
python -m venv ml/.venv
./ml/.venv/Scripts/python.exe -m pip install -r ml/requirements.txt
./ml/.venv/Scripts/python.exe ml/train_health.py --data ml/data/sensor_readings.csv --features moisture_raw,nitrogen,phosphorus,potassium
```

Add `co2,oxygen,temperature,humidity` to the selected features when those measurements are available. Training requires both labels, at least two training pots per class and one independent test pot per class as a minimal pilot guard. It compares the combined model with moisture-only and nutrient-only versions. A successful run exports the trained health forest into the app; refresh Expo to load it. Health predictions check sensor units and, when used, the calibration ID. Do not tune on the reserved test pots. Soil and crop conditions outside your experiment need separate validation.

To retrain/export the public model:

```powershell
cd ml
./.venv/Scripts/python.exe -m soilsphere train-reference
./.venv/Scripts/python.exe export_model.py
cd ..
```

Attribution: the fertilizer dataset and original approach come from [akhil-b-26/crop-fertilizer-recommendation-ml](https://github.com/akhil-b-26/crop-fertilizer-recommendation-ml), revision `be1112ee7fee8734c6be07b57ffdf6ec3e52eb3e`. Its MIT notice is retained in `ml/UPSTREAM_LICENSE`; measurement units and source provenance are not further established by that repository.

Checks: `npm run test:ml`, `npm run test:api`, `npm run typecheck`, and `npm run lint`. Python training checks: `./ml/.venv/Scripts/python.exe -m unittest discover -s ml/tests -v`.

## Open in VS Code

Open [soilsphere.code-workspace](soilsphere.code-workspace), or run `code soilsphere.code-workspace` from this folder. Use two VS Code terminals:

```powershell
npm install
npm run api
```

```powershell
npm start
```

Scan the Expo QR code with Expo Go to preview the screens. Without configuration, the app uses clearly labeled sample readings. TypeScript can be checked with `npm run typecheck`; the local API contract can be checked with `npm run test:api`.

## Connect the phone to the local API

For a phone connection, open **Device → Connect your ESP32** and enter the IP printed by Arduino Serial Monitor after Wi-Fi connects (115200 baud). The address is saved on the phone and takes priority over `EXPO_PUBLIC_ESP32_URL`. The app requests `/sensors`, waits up to eight seconds to accommodate firmware NPK retries, and shares concurrent requests rather than opening duplicate connections. A failed request is shown with its address and error; preview fallback is not silently presented as live. Existing calibration and saved samples are retained when adding this setting.

To distinguish Wi-Fi/phone access from app issues, open `http://<ESP32-IP>/sensors` in the phone's browser. It should show JSON readings. A USB connection to the computer does not itself provide a network connection from the phone. The phone's Wi-Fi must permit access to the ESP32. The app can show a live partial reading even before NPK is installed; missing nutrient values remain empty and block fertilizer inference until measured.

Set `EXPO_PUBLIC_ESP32_URL` to your ESP32's address (currently `http://172.26.160.8`). It reads `/sensors` directly every three seconds and retains up to 100 live readings for trends. It never appends demo records to live history. When contact is lost, the last measurement is identified as stale and blocked from sample collection. Native Expo Go can read the device on the same reachable network; web previews additionally require the ESP32 to allow browser requests from that origin.

For the optional backend, copy `.env.example` to `.env` and change `EXPO_PUBLIC_API_URL` to `http://<your-computer-LAN-IP>:8787`. The phone and computer must be on the same network. Restart Expo after changing `.env`. Backend and device requests have timeouts, and backend unavailability does not prevent a direct ESP32 request.

## Send sensor measurements

Set a secret in the terminal before starting the API:

```powershell
$env:INGEST_TOKEN='replace-with-a-long-random-token'
npm run api
```

The ESP32 or a bridge sends `POST http://<computer-LAN-IP>:8787/readings` with `Content-Type: application/json`, `X-Ingest-Token: <token>`, and this JSON body:

```json
{
  "deviceId": "bed-01",
  "timestamp": "2026-09-23T12:00:00Z",
  "nitrogenMgKg": 38,
  "phosphorusMgKg": 32,
  "potassiumMgKg": 58,
  "moisturePercent": 34,
  "lightLux": 39000,
  "co2Ppm": 720,
  "oxygenPercent": 19.8,
  "batteryPercent": 84
}
```

Only `deviceId` and `timestamp` are required. Send `null` or omit any sensor field not yet installed. Units are part of the field names. The API validates ranges, timestamps readings, retains the latest 100 measurements in memory, and exposes them through `GET /readings`. The ESP32 firmware will need to map the selected NPK probe's registers and units to this payload. This first integration path uses Wi-Fi; BLE would require a native development build and a separate transport adapter.

## Advisor and recommendations

The Advisor screen has local trend rules that work without an AI key. They flag missing NPK data, a large change between samples, or rising moisture with falling oxygen, and recommend confirming the pattern before acting. These are observation rules, not calibrated nutrient deficiency claims. NPK values are labeled as estimates.

Tap the 💬 button on the Advisor tab to open the chat. The phone sends chat questions to the local server's `POST /chat`. The server grounds answers in its latest reading, and keeps API credentials off the phone. With no provider configured, chat gives a local summary. For OpenAI, set `AI_PROVIDER=openai`, `OPENAI_API_KEY`, and optionally `OPENAI_MODEL`. For Claude, set `AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY`, and the enabled `ANTHROPIC_MODEL`. See `server/.env.example`. Set these as server environment variables before `npm run api`; do not use `EXPO_PUBLIC_` for secrets.

The local server is a development bridge. Before deployment, move it to a secured host with user authentication, HTTPS, persistent storage, and rate limiting. Pump control is intentionally not exposed until firmware safety limits and an emergency stop are implemented.

## Sensor status and care suggestions

Overview uses deterministic status phrases; the forest still supplies the overall
soil-condition label. Advisor adds short actions supported by current values and
suppresses predictions/advice for preview or disconnected readings. After the
first fertilizer run, its result follows current readings and clears when inputs
are incomplete or stale. Changing soil type requires another run.

`src/sensor-advice.ts` keeps conservative product defaults together. On the
relative moisture scale, 0% prompts a probe check and below 20% prompts a dry-soil
check. From 20% upward, lower/moderate/higher moisture phrases describe the scale;
90%+ is near the wet reference, not proof of waterlogging. High moisture combined
with oxygen below 18% prompts a drainage check. These are prototype observation
rules, not crop-specific targets or volumetric water-content thresholds.
Oxygen 19–21.5% retains the near-ambient display tolerance. 18–19% and 21.5–25%
receive neutral below/above-ambient descriptions rather than sensor-fault claims.
Light and CO₂ are descriptive, not universal good/bad health judgments. A single
lux reading cannot distinguish direct from indirect light. Hardware light mapping
accepts the VEML7700 range through 140,000 lux, matching the backend's limit.
Zero NPK is a valid undetected reading and 2999 mg/kg is the acquisition limit;
neither is automatically a soil-health or sensor-failure diagnosis. Invalid ranges,
missing values, and stale readings retain their separate handling. Temperature
and humidity have no independent healthy/unhealthy status cutoffs in the UI.
Advisor guidance uses the same relative moisture interpretation. No model weights
or firmware pump thresholds were changed by this status-threshold audit.

References: [soil moisture calibration and relative comparisons](https://extension.arizona.edu/publication/guide-maintaining-and-calibrating-field-installed-soil-and-plant-moisture-sensors),
[crop-specific soil-test recommendations](https://extension.psu.edu/soil-testing),
and [wet soils and oxygen](https://extension.colostate.edu/resource/understanding-tree-roots/).

Sensor references: [VEML7700 range](https://www.vishay.com/docs/84286/veml7700.pdf), [SCD30 specifications](https://sensirion.com/products/catalog/SCD30), [plant-specific lighting](https://extension.umn.edu/garden-and-home/yard-and-garden/gardening-in-minnesota/lighting-for-indoor-plants).
