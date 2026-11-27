# XENOX — Facility Automation & Building Management System

![XENOX Logo](assets/xenox-logo.png)

A commercial-grade **Facility Automation & Telemetry System** built on an **Arduino UNO** microcontroller with sensor-driven climate and lighting logic, dual-channel AC relay switching, doorway proximity clearance tracking, and dedicated Android smartphone integration.

Tailored for **Hospital, Hotel, and Commercial Building Managers**.

---

## 🏗️ Hardware & Software Integration Architecture

![System Architecture](assets/architecture.png)

Both the **Desktop Facility Management Dashboard** and the **Mobile Android App** communicate with the **same underlying Arduino UNO hardware**:

```
                       ┌──────────────────────────────────────────────┐
                       │           Physical Arduino UNO               │
                       │ (DHT11, PIR, LDR, HC-SR04, 2-Ch Relay Module)│
                       └──────────────────────┬───────────────────────┘
                                              │ USB Serial (9600 Baud)
                                              ▼
                       ┌──────────────────────────────────────────────┐
                       │          Python Gateway (server.py)          │
                       │    Unified REST API & WebSocket Server       │
                       │        Runs on Port 8000 (0.0.0.0)           │
                       └──────────────┬────────────────┬──────────────┘
                                      │                │
                   HTTP / REST API    │                │ HTTP / REST API
           (http://localhost:8000)    ▼                ▼ (http://<IP>:8000/mobile/)
┌─────────────────────────────────────────┐  ┌────────────────────────────────────────┐
│      XENOX Desktop Web Console          │  │     XENOX Mobile App (Android PWA/RN)  │
│  - Vertical Left Sidebar & Tabs         │  │  - 5 Android Bottom Navigation Tabs    │
│  - Zero Raw Readings before Python      │  │  - Profiles, Role Access & Login Modal │
│  - 30-Sample Multi-Sensor Timeline      │  │  - Settings with Gateway Test Ping     │
│  - Doorway Traffic Clearance Track      │  │  - Unit Switcher (°C / °F) & Haptics   │
│  - Energy & Scope-2 CO₂ ESG Analytics   │  │  - Hardware Relay Switches & Feedback  │
└─────────────────────────────────────────┘  └────────────────────────────────────────┘
```

---

## 🔒 Strict Zero Raw Readings Policy

Neither the Desktop Web Dashboard nor the Mobile Android App display mock or random numbers upon launch:
- Before `server.py` executes, all readings display `--.-` and status shows `WAITING FEED` / `GATEWAY OFFLINE`.
- Gauges stay at 0% stroke offset, the multi-sensor timeline chart shows an offline overlay, and schematic wires remain idle.
- When `python server.py` runs and streams data from the Arduino UNO (or test injects), the UI seamlessly transitions from `--` to live hardware telemetry!

---

## 🖥️ Desktop Web Dashboard (Vertical Left Sidebar)

The Desktop Web Console features a clean vertical left sidebar with 7 facility manager tabs:

1. 📊 **Room Telemetry**: Live circular gauges for Temperature, Relative Humidity, Natural Daylight %, and Entrance Clearance, plus a 30-sample multi-sensor timeline chart.
2. ⚡ **Climate & Lighting Relays**: Direct control and inspection of Relay CH1 (Ventilation Fan / FCU) and Relay CH2 (Zone Room Lighting) with **Auto** vs **Manager Manual Override**.
3. 🚪 **Entrance & Traffic Clearance**: Linear doorway proximity scale ($0\text{ to }300\text{ cm}$) powered by the HC-SR04 ultrasonic sensor with doorway approach alerts.
4. 🎯 **Setpoint Calibration**: Dedicated sliders to adjust cooling setpoints ($18\text{–}35^\circ\text{C}$), lighting darkness thresholds ($10\text{–}80\%$), and occupancy hold timers ($5\text{–}180\text{s}$).
5. 🍃 **Energy & ESG Analytics**: Real-time power draw (Watts), daily kWh saved per room, monthly utility savings, and annual Scope-2 $\text{CO}_2$ avoided.
6. 🔧 **Hardware Bus & Diagnostics**: Live USB Serial COM port status, ping latency, and interactive wiring schematic.
7. 📋 **Facility Event Audit Trail**: Timestamped logs of all relay actions and occupancy triggers with CSV export.

---

## 📱 Upgraded Android Mobile App

The mobile application in [`mobile/`](mobile/) (and [`mobile-app/`](mobile-app/)) features a modern Android Material 3 / Glassmorphic UI with 5 bottom navigation tabs:

1. **Overview Tab**:
   - Environment Overview (DHT11 Temperature & Humidity gauges).
   - Security & Proximity (Doorway clearance bubble & PIR occupancy badge).
   - Controls & Automation (Fan & Lighting Relay tiles with Auto/Manual mode toggle & Power switches).
   - Quick Room Preset chips (Hotel, Hospital, Office, Eco).
   - Walk-in Motion trigger button.

2. **Climate Tab**:
   - Dedicated ventilation view with spinning fan orb animation.
   - Temperature telemetry, power draw (75W), line voltage (220V).
   - Interactive Cooling Setpoint slider ($18\text{–}35^\circ\text{C}$).
   - Auto / Manual mode button and manual toggle switch.

3. **Lighting Tab**:
   - Dedicated lighting view with glowing lamp orb animation.
   - Daylight level (%), illuminance (lux), and room occupancy status.
   - Darkness Trigger Limit slider ($10\text{–}80\%$).
   - Auto / Manual mode button and manual toggle switch.

4. **Profiles Tab (Login & Access Control)**:
   - **Active Profile Card**: Avatar initials, full name, role badge, security clearance tier, assigned facility zones, session ID, and duration timer.
   - **Fast Role Switcher**:
     - 🛡️ **Marcus Vance, PE** — Chief Facility Director (Tier 1: Full Control, Setpoints, Calibration, Hardware Relays).
     - 🏥 **Dr. Sarah Adams, MD** — Hospital Ward Supervisor (Tier 2: Clinical Setpoint Lock, Hygiene Airflow, Ward Monitoring).
     - 🏨 **Elena Rostova** — Hotel Guest Operations Manager (Tier 2: Guest Suite Comfort, Entrance Traffic, Eco Setbacks).
     - 🍃 **David Chen, CEM** — Energy & ESG Auditor (Tier 3: View-Only, Power Analytics, Scope-2 CO₂ Audit).
   - **Switch Profile Modal**: Quick profile switcher dialog with instant permission updates.
   - **Session Lock**: Lock session with alert protection.

5. **Settings Tab**:
   - **Gateway Server Address**: Custom gateway URL input (`http://localhost:8000` or local Wi-Fi IP e.g. `http://192.168.1.10:8000`).
   - **Interactive Test Ping**: Live latency test measuring round-trip response time (ms) with status indicators.
   - **Hardware Diagnostics**: Microcontroller model, serial COM port, baud rate (9600 Baud), relay logic (Active-LOW), and refresh frequency.
   - **Unit Preferences**: Toggle between **Celsius (°C)** and **Fahrenheit (°F)**.
   - **System Preferences**: Toggle Android haptic touch feedback and audible relay sound.
   - **Factory Reset**: Restore all settings to default.

---

## 🔌 Hardware Wiring Pinout (Arduino UNO)

| Module / Sensor | Arduino Pin | Circuit Device | Electrical Logic |
| :--- | :--- | :--- | :--- |
| **DHT11 Data** | **Digital D2** | Ambient Temperature & Humidity Sensor | OneWire Data Bus |
| **PIR Out** | **Digital D3** | Room Occupancy Motion Sensor | HIGH = Occupied, LOW = Vacant |
| **LDR Analog Out** | **Analog A0** | Ambient Natural Light Sensor | 0 to 1023 ADC ($0\text{–}100\%$) |
| **HC-SR04 Trig** | **Digital D6** | Ultrasonic Proximity Trigger Pulse | $10\mu\text{s}$ HIGH pulse |
| **HC-SR04 Echo** | **Digital D7** | Ultrasonic Echo Return Pulse | Pulse duration timing |
| **Relay 1 (IN1)** | **Digital D8** | DC Motor (Cooling / Ventilation Fan) | Active LOW (5V DC · 3.5W · 2400 RPM)|
| **Relay 2 (IN2)** | **Digital D9** | LED Indicator (Smart Room Light) | Active LOW (5V DC · 0.5W · 60 LM)|
| **Status LED** | **Digital D13** | System Heartbeat Indicator | Toggles every 500ms |

---

## 🚀 How to Run

### Step 1: Flash Arduino Firmware
Open [`Xenox_Automation.ino`](Xenox_Automation.ino) in the Arduino IDE, select your **Arduino UNO** board and COM port, and upload.

### Step 2: Start the Python Hardware Gateway
```powershell
cd "C:\Users\mnvpa\.gemini\antigravity\scratch\xenox-smart-automation"
python server.py
```

### Step 3: Open the Interfaces
- **Desktop Facility Console**: Open [http://localhost:8000](http://localhost:8000) in any web browser.
- **Mobile Android App**: Open [http://localhost:8000/mobile/index.html](http://localhost:8000/mobile/index.html) or scan/open on your phone via `http://<your-computer-ip>:8000/mobile/index.html`.
- **React Native Mobile App**: Run `cd mobile-app && npx expo start` to test on a physical Android device via Expo Go.

---

## 🧪 Testing Without Physical Hardware

If testing on a computer without an Arduino UNO plugged in:
1. Start the gateway: `python server.py`.
2. Notice the dashboard and mobile app show `WAITING FEED` and `--.-`.
3. Inject live test telemetry via REST API:
```powershell
Invoke-RestMethod -Uri "http://localhost:8000/api/test_data" -Method Post -ContentType "application/json" -Body '{"temp": 26.4, "hum": 48.0, "light": 32, "dist": 42, "motion": true}'
```
4. Both the Desktop Console and Mobile App will immediately light up with live readings, trigger the cooling fan, and update all gauges in real time!
