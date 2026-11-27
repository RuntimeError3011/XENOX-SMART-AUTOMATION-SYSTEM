/**
 * ============================================================================
 * XENOX SMART AUTOMATION SYSTEM — FACILITY BUILDING MANAGEMENT ENGINE
 * ============================================================================
 * Left Sidebar Vertical Tab Controller + Real-Time Hardware Integration
 * 
 * STRICT RULES:
 * - Baud Rate: 9600 Baud for Arduino UNO.
 * - Zero Raw Readings Policy: Does not display mock readings before python server.py executes.
 * - Instant Tactile Relay Control: Manual override clicks work reliably without freezing.
 * - Hardware Circuit Alignment:
 *     Relay 1: Cooling / Ventilation Fan (5V DC Motor · 3.5W · 2400 RPM)
 *     Relay 2: Smart Room Lamp / Lighting (5V DC LED · 0.5W · 60 LM)
 */

// Application State
const xenoxState = {
  mode: 'auto',              // 'auto' | 'manual'
  activeZone: 'hotel',       // 'hotel' | 'hospital' | 'office' | 'nightEco'
  activeTab: 'tab-telemetry',
  hasData: false,            // Strictly false until python server.py connects with real hardware data
  
  connection: {
    gatewayUrl: location.protocol === 'file:' ? 'http://localhost:8000' : location.origin,
    online: false,
    hardwareConnected: false,
    serialPort: null,
    lastPing: null,
    latencyMs: null
  },
  
  soundEnabled: true,
  audioCtx: null,

  // Environmental Sensors (DHT11, LDR, HC-SR04, PIR)
  // All default to null so that NO fake/raw readings are shown before Python executes
  env: {
    temp: null,              // DHT11 Ambient Temperature in °C
    tempF: null,
    humidity: null,          // DHT11 Relative Humidity in %
    lightPct: null,          // LDR input % used by the lighting relay
    distanceCm: null,        // HC-SR04 Ultrasonic Clearance in cm
    pirMotion: false,        // Room occupancy detected
    pirHoldRemaining: 0,     // Occupancy countdown window in seconds
    proximityEvent: false    // Doorway / entrance traffic event
  },

  // Actuators & Relays (Matched to actual DC Motor & LED breadboard circuit)
  relays: {
    fan: {
      active: false,
      mode: 'auto',          // 'auto' | 'manual'
      watts: 3.5,            // 5V DC Motor Fan load: 3.5W
      voltage: '5V DC',
      currentPower: 0,
      rpm: 0,
      maxRpm: 2400,          // DC Motor RPM
      triggerReason: 'Awaiting Python Gateway feed to evaluate cooling setpoint...'
    },
    lamp: {
      active: false,
      mode: 'auto',          // 'auto' | 'manual'
      watts: 0.5,            // Solid-state 5V DC Room Light LED: 0.5W
      voltage: '5V DC',
      currentPower: 0,
      lumens: 0,
      maxLumens: 60,         // LED Room Light luminous output
      triggerReason: 'Awaiting Python Gateway feed to evaluate room occupancy & daylight...'
    }
  },

  // Facility Automation Thresholds
  thresholds: {
    temp: 25.0,              // °C cooling setpoint
    light: 40,               // % darkness limit for automatic lighting
    distance: 50,            // cm entrance proximity trigger limit
    pirTimeout: 30           // seconds to hold lighting after room vacancy
  },

  // Energy & Facility Eco Model
  energy: {
    currency: '$',
    tariffPerKwh: 0.15,
    baselineFanHrs: 14,
    baselineLampHrs: 10,
    dailyKwhSaved: 0,
    monthlyCostSaved: 0,
    annualCo2Saved: 0
  },

  activeProfile: 'hotel',

  // Telemetry History (populated ONLY when live data arrives)
  history: {
    maxPoints: 30,
    timestamps: [],
    temp: [],
    humidity: [],
    light: [],
    distance: []
  },

  eventLogs: []
};

/* ============================================================================
   VERTICAL TAB SWITCHER (LEFT SIDEBAR)
   ============================================================================ */
function switchDashboardTab(tabId) {
  xenoxState.activeTab = tabId;

  // Update left sidebar buttons
  document.querySelectorAll('.sidebar-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabId);
  });

  // Update main workspace tab panels
  document.querySelectorAll('.tab-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === tabId);
  });

  // Update top view title & subtitle
  const titleEl = document.getElementById('top-view-title');
  const subEl = document.getElementById('top-view-sub');

  const tabTitles = {
    'tab-telemetry': {
      title: 'Room Telemetry & Environmental Quality',
      sub: 'Real-time incoming telemetry from Arduino UNO hardware sensors (9600 Baud)'
    },
    'tab-actuators': {
      title: 'Climate Ventilation & Lighting Relays',
      sub: 'Direct control of Relay 1 (DC Motor Fan) and Relay 2 (LED Room Lighting)'
    },
    'tab-access': {
      title: 'Room Access & Traffic Clearance',
      sub: 'Doorway proximity clearance and entrance traffic monitor'
    },
    'tab-calibration': {
      title: 'Setpoint & Threshold Calibration Deck',
      sub: 'Adjust temperature setpoints, darkness triggers, approach limits, and occupancy hold delays'
    },
    'tab-energy': {
      title: 'Facility Energy & ESG Audit',
      sub: 'Electricity conserved vs unautomated continuous operation'
    },
    'tab-schematic': {
      title: 'Hardware Bus & Signal Topology',
      sub: 'Interactive schematic illustrating electrical bus routes between Arduino UNO, sensors, and relays'
    },
    'tab-audit': {
      title: 'Facility Event Audit Trail',
      sub: 'Timestamped log of automated relay switching and occupancy triggers'
    }
  };

  if (tabTitles[tabId]) {
    if (titleEl) titleEl.textContent = tabTitles[tabId].title;
    if (subEl) subEl.textContent = tabTitles[tabId].sub;
  }

  // Redraw canvas if switching to telemetry tab
  if (tabId === 'tab-telemetry') {
    setTimeout(drawTelemetryChart, 50);
  }
}

/* ============================================================================
   AUDIO FEEDBACK SYNTHESIZER
   ============================================================================ */
function initAudio() {
  if (!xenoxState.audioCtx) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) {
      xenoxState.audioCtx = new AudioContext();
    }
  }
}

function playRelayClickSound(isOn) {
  if (!xenoxState.soundEnabled) return;
  try {
    initAudio();
    if (!xenoxState.audioCtx) return;
    if (xenoxState.audioCtx.state === 'suspended') {
      xenoxState.audioCtx.resume();
    }

    const ctx = xenoxState.audioCtx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = isOn ? 'square' : 'triangle';
    osc.frequency.setValueAtTime(isOn ? 760 : 540, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(isOn ? 220 : 180, ctx.currentTime + 0.04);

    gain.gain.setValueAtTime(0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.045);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + 0.05);
  } catch (e) {}
}

/* ============================================================================
   CORE AUTOMATION LOGIC (ONLY EVALUATED WHEN LIVE DATA IS PRESENT)
   ============================================================================ */
function evaluateAutomationLogic() {
  const prevFanState = xenoxState.relays.fan.active;
  const prevLampState = xenoxState.relays.lamp.active;
  const prevApproach = xenoxState.env.proximityEvent;

  // 1. Doorway Proximity Clearance Evaluation
  if (xenoxState.hasData && xenoxState.env.distanceCm !== null) {
    const isApproaching = xenoxState.env.distanceCm <= xenoxState.thresholds.distance;
    xenoxState.env.proximityEvent = isApproaching;
    if (isApproaching && !prevApproach) {
      logEvent('HC-SR04', `Entrance clearance ≤ ${xenoxState.env.distanceCm} cm (Traffic detected)`, 'Doorway Approach Triggered');
    }
  }

  // 2. Relay CH1: Ventilation Fan Evaluation (Only auto-evaluates if in auto mode)
  const fanMode = xenoxState.relays.fan.mode;
  if (fanMode === 'auto') {
    if (xenoxState.hasData && xenoxState.env.temp !== null) {
      const shouldFanBeOn = xenoxState.env.temp >= xenoxState.thresholds.temp;
      xenoxState.relays.fan.active = shouldFanBeOn;
      xenoxState.relays.fan.triggerReason = shouldFanBeOn
        ? `Auto Control: Room temp (${xenoxState.env.temp.toFixed(1)}°C) ≥ ${xenoxState.thresholds.temp.toFixed(1)}°C cooling setpoint.`
        : `Auto Control: Room temp (${xenoxState.env.temp.toFixed(1)}°C) < ${xenoxState.thresholds.temp.toFixed(1)}°C cooling setpoint.`;
    }
  } else {
    xenoxState.relays.fan.triggerReason = `Manager Manual Override: Fan is ${xenoxState.relays.fan.active ? 'ENERGIZED (ON)' : 'OFF'}.`;
  }

  xenoxState.relays.fan.currentPower = xenoxState.relays.fan.active ? xenoxState.relays.fan.watts : 0;
  xenoxState.relays.fan.rpm = xenoxState.relays.fan.active ? xenoxState.relays.fan.maxRpm : 0;

  // 3. Relay CH2: Smart Lighting Evaluation (Only auto-evaluates if in auto mode)
  const lampMode = xenoxState.relays.lamp.mode;
  if (lampMode === 'auto') {
    if (xenoxState.hasData && xenoxState.env.lightPct !== null) {
      const isOccupied = xenoxState.env.pirHoldRemaining > 0;
      const isBelowLightLimit = xenoxState.env.lightPct < xenoxState.thresholds.light;
      const shouldLampBeOn = isOccupied && isBelowLightLimit;
      xenoxState.relays.lamp.active = shouldLampBeOn;

      if (shouldLampBeOn) {
        xenoxState.relays.lamp.triggerReason = `Auto Control: Room occupied and LDR input is below the relay limit (${xenoxState.env.lightPct}% < ${xenoxState.thresholds.light}%).`;
      } else if (!isOccupied) {
        xenoxState.relays.lamp.triggerReason = `Auto Control: Room is vacant (PIR timeout).`;
      } else {
        xenoxState.relays.lamp.triggerReason = `Auto Control: LDR input is at or above the relay limit (${xenoxState.env.lightPct}% ≥ ${xenoxState.thresholds.light}%).`;
      }
    }
  } else {
    xenoxState.relays.lamp.triggerReason = `Manager Manual Override: Lighting is ${xenoxState.relays.lamp.active ? 'ENERGIZED (ON)' : 'OFF'}.`;
  }

  xenoxState.relays.lamp.currentPower = xenoxState.relays.lamp.active ? xenoxState.relays.lamp.watts : 0;
  xenoxState.relays.lamp.lumens = xenoxState.relays.lamp.active ? xenoxState.relays.lamp.maxLumens : 0;

  if (prevFanState !== xenoxState.relays.fan.active) {
    logEvent(
      fanMode === 'auto' ? 'DHT11 / Auto' : 'Manager Switch',
      xenoxState.relays.fan.triggerReason,
      `Relay CH1 (Fan) → ${xenoxState.relays.fan.active ? 'ENERGIZED (ON)' : 'DE-ENERGIZED (OFF)'}`
    );
    playRelayClickSound(xenoxState.relays.fan.active);
  }

  if (prevLampState !== xenoxState.relays.lamp.active) {
    logEvent(
      lampMode === 'auto' ? 'PIR+LDR / Auto' : 'Manager Switch',
      xenoxState.relays.lamp.triggerReason,
      `Relay CH2 (Lighting) → ${xenoxState.relays.lamp.active ? 'ENERGIZED (ON)' : 'DE-ENERGIZED (OFF)'}`
    );
    playRelayClickSound(xenoxState.relays.lamp.active);
  }

  updateEnergyEstimates();
}

/* ============================================================================
   ENERGY ESTIMATION
   ============================================================================ */
function updateEnergyEstimates() {
  if (!xenoxState.hasData) return;
  const e = xenoxState.energy;
  const fanW = xenoxState.relays.fan.watts;
  const lampW = xenoxState.relays.lamp.watts;

  const baselineDailyKwh = (fanW * e.baselineFanHrs + lampW * e.baselineLampHrs) / 1000;
  const tempRatio = Math.max(0.2, Math.min(0.85, 1 - (xenoxState.thresholds.temp - 18) * 0.035));
  const lightRatio = Math.max(0.15, Math.min(0.8, (xenoxState.thresholds.light / 100) * (xenoxState.thresholds.pirTimeout / 60)));

  const autoFanHrs = Number((e.baselineFanHrs * tempRatio).toFixed(1));
  const autoLampHrs = Number((e.baselineLampHrs * lightRatio).toFixed(1));

  const autoDailyKwh = (fanW * autoFanHrs + lampW * autoLampHrs) / 1000;
  const savedDailyKwh = Math.max(0, baselineDailyKwh - autoDailyKwh);

  e.dailyKwhSaved = Number(savedDailyKwh.toFixed(3));
  e.monthlyCostSaved = Number((savedDailyKwh * 30 * e.tariffPerKwh).toFixed(2));
  e.annualCo2Saved = Math.round(savedDailyKwh * 365 * 0.82);
}

/* ============================================================================
   EVENT AUDIT LOGGER
   ============================================================================ */
function logEvent(source, condition, action) {
  const timeStr = new Date().toLocaleTimeString([], { hour12: false });
  xenoxState.eventLogs.unshift({
    time: timeStr,
    source,
    condition,
    action
  });

  if (xenoxState.eventLogs.length > 50) {
    xenoxState.eventLogs.length = 50;
  }

  renderEventLogs();
}

function renderEventLogs() {
  const tbody = document.getElementById('event-log-table-body');
  if (!tbody) return;

  if (xenoxState.eventLogs.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center; color:var(--text-dim); padding:24px;">No facility events recorded yet. Connect python server.py and trigger sensors to log events.</td></tr>`;
    return;
  }

  tbody.innerHTML = xenoxState.eventLogs.map((item) => {
    let badgeClass = 'badge-optimal';
    if (item.action.includes('ON') || item.action.includes('ENERGIZED')) badgeClass = 'badge-warning';

    return `
      <tr>
        <td style="font-family:var(--font-mono); color:var(--text-muted);">${item.time}</td>
        <td style="font-family:var(--font-mono); font-weight:600; color:var(--cyan);">${item.source}</td>
        <td>${item.condition}</td>
        <td><span class="badge ${badgeClass}">${item.action}</span></td>
      </tr>
    `;
  }).join('');
}

function exportEventLogCsv() {
  const header = "Timestamp,Source,Condition,ActionTaken\n";
  const rows = xenoxState.eventLogs.map(log => 
    `"${log.time}","${log.source}","${log.condition.replace(/"/g, '""')}","${log.action}"`
  ).join("\n");

  const blob = new Blob([header + rows], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `xenox_facility_events_${new Date().toISOString().slice(0,10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/* ============================================================================
   UI RENDERING & GAUGE SYNCHRONIZATION
   ============================================================================ */
function renderAll() {
  evaluateAutomationLogic();

  renderSensorsUI();
  renderRelaysUI();
  renderAccessClearanceUI();
  renderTopologySchematic();
  renderEnergyUI();
}

function renderSensorsUI() {
  // If NO live data has arrived yet from python server.py:
  if (!xenoxState.hasData) {
    // Temperature
    const tempNum = document.getElementById('val-temp-num');
    const tempGauge = document.getElementById('gauge-temp-fill');
    const tempStatus = document.getElementById('badge-temp-status');
    const tempComfort = document.getElementById('label-temp-comfort');
    if (tempNum) tempNum.textContent = '--';
    if (tempGauge) {
      tempGauge.style.strokeDashoffset = '377';
      tempGauge.classList.remove('temp-hot');
    }
    if (tempStatus) {
      tempStatus.textContent = 'WAITING FEED';
      tempStatus.className = 'badge badge-standby';
    }
    if (tempComfort) tempComfort.textContent = 'Awaiting Python Gateway (server.py)';

    // Humidity
    const humNum = document.getElementById('val-hum-num');
    const humGauge = document.getElementById('gauge-hum-fill');
    const humStatus = document.getElementById('badge-hum-status');
    if (humNum) humNum.textContent = '--';
    if (humGauge) humGauge.style.strokeDashoffset = '377';
    if (humStatus) {
      humStatus.textContent = 'WAITING FEED';
      humStatus.className = 'badge badge-standby';
    }

    // Light
    const lightNum = document.getElementById('val-light-num');
    const lightLux = document.getElementById('val-light-lux');
    const lightGauge = document.getElementById('gauge-light-fill');
    const lightStatus = document.getElementById('badge-light-status');
    if (lightNum) lightNum.textContent = '--';
    if (lightLux) lightLux.textContent = '-- lx';
    if (lightGauge) lightGauge.style.strokeDashoffset = '377';
    if (lightStatus) {
      lightStatus.textContent = 'WAITING FEED';
      lightStatus.className = 'badge badge-standby';
    }

    // HC-SR04 Clearance
    const distNum = document.getElementById('val-dist-num');
    const distGauge = document.getElementById('gauge-dist-fill');
    const distStatus = document.getElementById('badge-dist-status');
    if (distNum) distNum.textContent = '--';
    if (distGauge) distGauge.style.strokeDashoffset = '377';
    if (distStatus) {
      distStatus.textContent = 'WAITING FEED';
      distStatus.className = 'badge badge-standby';
    }

    // PIR Room Occupancy
    const pirStatus = document.getElementById('badge-pir-status');
    const pirHoldText = document.getElementById('val-pir-hold-time');
    const pirHoldBar = document.getElementById('pir-hold-bar');
    if (pirStatus) {
      pirStatus.textContent = 'STANDBY';
      pirStatus.className = 'badge badge-standby';
    }
    if (pirHoldText) pirHoldText.textContent = 'Status: Awaiting live hardware feed from python server.py';
    if (pirHoldBar) pirHoldBar.style.width = '0%';

    return;
  }

  // --- LIVE DATA DISPLAY (When python server.py has streamed hardware data) ---

  // Temperature
  const tempGauge = document.getElementById('gauge-temp-fill');
  const tempNum = document.getElementById('val-temp-num');
  const tempStatus = document.getElementById('badge-temp-status');
  const tempComfort = document.getElementById('label-temp-comfort');
  if (tempNum && xenoxState.env.temp !== null) {
    tempNum.textContent = xenoxState.env.temp.toFixed(1);
  }
  if (tempGauge && xenoxState.env.temp !== null) {
    const pct = Math.max(0, Math.min(1, (xenoxState.env.temp - 15) / 30));
    const offset = 377 - (377 * pct);
    tempGauge.style.strokeDashoffset = offset;
    tempGauge.classList.toggle('temp-hot', xenoxState.env.temp >= xenoxState.thresholds.temp);
  }
  if (tempStatus && xenoxState.env.temp !== null) {
    const isHot = xenoxState.env.temp >= xenoxState.thresholds.temp;
    tempStatus.textContent = isHot ? 'COOLING ACTIVE' : 'TARGET ACHIEVED';
    tempStatus.className = `badge ${isHot ? 'badge-warning' : 'badge-optimal'}`;
  }
  if (tempComfort && xenoxState.env.temp !== null) {
    tempComfort.textContent = xenoxState.env.temp > 28 ? 'Comfort: Warm' : (xenoxState.env.temp < 20 ? 'Comfort: Cool' : 'Comfort: Optimal');
  }

  // Humidity
  const humGauge = document.getElementById('gauge-hum-fill');
  const humNum = document.getElementById('val-hum-num');
  const humStatus = document.getElementById('badge-hum-status');
  if (humNum && xenoxState.env.humidity !== null) {
    humNum.textContent = Math.round(xenoxState.env.humidity);
  }
  if (humGauge && xenoxState.env.humidity !== null) {
    const pct = Math.max(0, Math.min(1, xenoxState.env.humidity / 100));
    humGauge.style.strokeDashoffset = 377 - (377 * pct);
  }
  if (humStatus && xenoxState.env.humidity !== null) {
    humStatus.textContent = xenoxState.env.humidity > 70 ? 'HIGH' : (xenoxState.env.humidity < 30 ? 'DRY' : 'HEALTHY RANGE');
    humStatus.className = 'badge badge-optimal';
  }

  // Light
  const lightGauge = document.getElementById('gauge-light-fill');
  const lightNum = document.getElementById('val-light-num');
  const lightStatus = document.getElementById('badge-light-status');
  const lightLuxEl = document.getElementById('val-light-lux');
  const daylightPct = getDaylightPct();
  if (lightNum && daylightPct !== null) {
    lightNum.textContent = Math.round(daylightPct);
  }
  if (lightLuxEl && daylightPct !== null) {
    lightLuxEl.textContent = `${Math.round(daylightPct * 10)} lux`;
  }
  if (lightGauge && daylightPct !== null) {
    const pct = Math.max(0, Math.min(1, daylightPct / 100));
    lightGauge.style.strokeDashoffset = 377 - (377 * pct);
  }
  if (lightStatus && daylightPct !== null) {
    const isDark = daylightPct < 100 - xenoxState.thresholds.light;
    lightStatus.textContent = isDark ? 'DIM ILLUMINATION' : 'NATURAL DAYLIGHT';
    lightStatus.className = `badge ${isDark ? 'badge-warning' : 'badge-optimal'}`;
  }

  // HC-SR04 Clearance
  const distGauge = document.getElementById('gauge-dist-fill');
  const distNum = document.getElementById('val-dist-num');
  const distStatus = document.getElementById('badge-dist-status');
  if (distNum && xenoxState.env.distanceCm !== null) {
    distNum.textContent = Math.round(xenoxState.env.distanceCm);
  }
  if (distGauge && xenoxState.env.distanceCm !== null) {
    const pct = Math.max(0, Math.min(1, xenoxState.env.distanceCm / 300));
    distGauge.style.strokeDashoffset = 377 - (377 * pct);
  }
  if (distStatus && xenoxState.env.distanceCm !== null) {
    const isClose = xenoxState.env.distanceCm <= xenoxState.thresholds.distance;
    distStatus.textContent = isClose ? 'TRAFFIC APPROACH' : 'ENTRY CLEAR';
    distStatus.className = `badge ${isClose ? 'badge-warning' : 'badge-optimal'}`;
  }

  // PIR Hold
  const pirStatus = document.getElementById('badge-pir-status');
  const pirHoldText = document.getElementById('val-pir-hold-time');
  const pirHoldBar = document.getElementById('pir-hold-bar');
  const isOccupied = xenoxState.env.pirMotion && xenoxState.env.pirHoldRemaining > 0;

  if (pirStatus) {
    pirStatus.textContent = isOccupied ? 'OCCUPIED' : 'VACANT';
    pirStatus.className = `badge ${isOccupied ? 'badge-warning' : 'badge-optimal'}`;
  }
  if (pirHoldText) {
    pirHoldText.textContent = isOccupied
      ? `Occupancy hold: ${Math.ceil(xenoxState.env.pirHoldRemaining)}s remaining`
      : 'Room is currently vacant';
  }
  if (pirHoldBar) {
    const pct = isOccupied ? (xenoxState.env.pirHoldRemaining / xenoxState.thresholds.pirTimeout) * 100 : 0;
    pirHoldBar.style.width = `${pct}%`;
  }
}

function renderRelaysUI() {
  const fanCard = document.getElementById('card-fan-relay');
  const fanBtn = document.getElementById('btn-relay-fan-toggle');
  const fanPower = document.getElementById('val-fan-power');
  const fanRpm = document.getElementById('val-fan-rpm');
  const fanReason = document.getElementById('val-fan-reason');
  const fanAutoBtn = document.getElementById('btn-fan-mode-auto');
  const fanManualBtn = document.getElementById('btn-fan-mode-manual');

  if (fanCard) {
    fanCard.classList.toggle('active-fan', xenoxState.relays.fan.active);
    fanCard.classList.toggle('fan-spinning', xenoxState.relays.fan.active);
  }
  if (fanBtn) {
    fanBtn.classList.toggle('is-active-fan', xenoxState.relays.fan.active);
    fanBtn.innerHTML = xenoxState.relays.fan.active
      ? `<i data-lucide="power" style="width:20px;height:20px;"></i><span>RELAY 1 (FAN): ENERGIZED (ON)</span>`
      : `<i data-lucide="power" style="width:20px;height:20px;"></i><span>RELAY 1 (FAN): OFF</span>`;
    // NEVER disable the tactile power button — clicking it engages manual control immediately
    fanBtn.disabled = false;
  }
  if (fanPower) fanPower.textContent = `${xenoxState.relays.fan.currentPower} W`;
  if (fanRpm) fanRpm.textContent = `${xenoxState.relays.fan.rpm} RPM`;
  if (fanReason) fanReason.textContent = xenoxState.relays.fan.triggerReason;

  if (fanAutoBtn && fanManualBtn) {
    fanAutoBtn.classList.toggle('active', xenoxState.relays.fan.mode === 'auto');
    fanManualBtn.classList.toggle('active', xenoxState.relays.fan.mode === 'manual');
  }

  const lampCard = document.getElementById('card-lamp-relay');
  const lampBtn = document.getElementById('btn-relay-lamp-toggle');
  const lampPower = document.getElementById('val-lamp-power');
  const lampLumens = document.getElementById('val-lamp-lumens');
  const lampReason = document.getElementById('val-lamp-reason');
  const lampAutoBtn = document.getElementById('btn-lamp-mode-auto');
  const lampManualBtn = document.getElementById('btn-lamp-mode-manual');

  if (lampCard) {
    lampCard.classList.toggle('active-lamp', xenoxState.relays.lamp.active);
    lampCard.classList.toggle('lamp-glowing', xenoxState.relays.lamp.active);
  }
  if (lampBtn) {
    lampBtn.classList.toggle('is-active-lamp', xenoxState.relays.lamp.active);
    lampBtn.innerHTML = xenoxState.relays.lamp.active
      ? `<i data-lucide="power" style="width:20px;height:20px;"></i><span>RELAY 2 (LIGHT): ENERGIZED (ON)</span>`
      : `<i data-lucide="power" style="width:20px;height:20px;"></i><span>RELAY 2 (LIGHT): OFF</span>`;
    // NEVER disable the tactile power button — clicking it engages manual control immediately
    lampBtn.disabled = false;
  }
  if (lampPower) lampPower.textContent = `${xenoxState.relays.lamp.currentPower} W`;
  if (lampLumens) lampLumens.textContent = `${xenoxState.relays.lamp.lumens} LM`;
  if (lampReason) lampReason.textContent = xenoxState.relays.lamp.triggerReason;

  if (lampAutoBtn && lampManualBtn) {
    lampAutoBtn.classList.toggle('active', xenoxState.relays.lamp.mode === 'auto');
    lampManualBtn.classList.toggle('active', xenoxState.relays.lamp.mode === 'manual');
  }

  if (window.lucide && window.lucide.createIcons) {
    window.lucide.createIcons();
  }
}

function renderAccessClearanceUI() {
  const marker = document.getElementById('clearance-marker');
  const markerLabel = document.getElementById('marker-label');
  const valClearance = document.getElementById('val-clearance-cm');
  const statusText = document.getElementById('access-status-text');
  const trafficBadge = document.getElementById('access-traffic-badge');
  const banner = document.getElementById('proximity-alert-banner');

  if (!xenoxState.hasData || xenoxState.env.distanceCm === null) {
    if (marker) marker.style.left = '0%';
    if (markerLabel) markerLabel.textContent = '-- cm';
    if (valClearance) valClearance.textContent = '-- cm';
    if (trafficBadge) {
      trafficBadge.textContent = 'WAITING FEED';
      trafficBadge.className = 'badge badge-standby';
    }
    if (banner) banner.classList.remove('alert-active');
    if (statusText) statusText.textContent = 'Awaiting ultrasonic sensor feed from Arduino UNO (9600 Baud)...';
    return;
  }

  const dist = xenoxState.env.distanceCm;
  const pct = Math.max(0, Math.min(100, (dist / 300) * 100));

  if (marker) marker.style.left = `${pct}%`;
  if (markerLabel) markerLabel.textContent = `${Math.round(dist)} cm`;
  if (valClearance) valClearance.textContent = `${Math.round(dist)} cm`;

  const isTriggered = dist <= xenoxState.thresholds.distance;
  if (trafficBadge) {
    trafficBadge.textContent = isTriggered ? 'ENTRANCE APPROACH' : 'NORMAL FLOW';
    trafficBadge.className = `badge ${isTriggered ? 'badge-warning' : 'badge-optimal'}`;
  }

  if (banner) {
    banner.classList.toggle('alert-active', isTriggered);
  }

  if (statusText) {
    statusText.textContent = isTriggered
      ? `Approach registered within ${Math.round(dist)} cm limit (Guest/Staff movement).`
      : `Doorway & corridor approach clear. Ultrasonic clearance standing by at ${Math.round(dist)} cm.`;
  }
}

function renderTopologySchematic() {
  const wireDht = document.getElementById('topo-wire-dht');
  const wirePir = document.getElementById('topo-wire-pir');
  const wireLdr = document.getElementById('topo-wire-ldr');
  const wireDist = document.getElementById('topo-wire-dist');
  const wireFan = document.getElementById('topo-wire-fan');
  const wireLamp = document.getElementById('topo-wire-lamp');

  const dhtText = document.getElementById('topo-text-dht');
  const pirText = document.getElementById('topo-text-pir');
  const ldrText = document.getElementById('topo-text-ldr');
  const distText = document.getElementById('topo-text-dist');
  const fanText = document.getElementById('topo-text-fan');
  const lampText = document.getElementById('topo-text-lamp');

  if (!xenoxState.hasData) {
    if (wireDht) wireDht.className.baseVal = 'topo-wire';
    if (wirePir) wirePir.className.baseVal = 'topo-wire';
    if (wireLdr) wireLdr.className.baseVal = 'topo-wire';
    if (wireDist) wireDist.className.baseVal = 'topo-wire';
    if (wireFan) wireFan.className.baseVal = 'topo-wire';
    if (wireLamp) wireLamp.className.baseVal = 'topo-wire';

    if (dhtText) dhtText.textContent = 'DHT11: OFFLINE';
    if (pirText) pirText.textContent = 'PIR: OFFLINE';
    if (ldrText) ldrText.textContent = 'LDR: OFFLINE';
    if (distText) distText.textContent = 'HC-SR04: OFFLINE';
    if (fanText) fanText.textContent = 'FAN (DC MOTOR): STANDBY';
    if (lampText) lampText.textContent = 'LIGHTING (LED): STANDBY';
    return;
  }

  if (wireDht) wireDht.className.baseVal = (xenoxState.env.temp && xenoxState.env.temp >= xenoxState.thresholds.temp) ? 'topo-wire pulse-cyan' : 'topo-wire';
  if (wirePir) wirePir.className.baseVal = xenoxState.env.pirMotion ? 'topo-wire pulse-cyan' : 'topo-wire';
  const daylightPct = getDaylightPct();
  if (wireLdr) wireLdr.className.baseVal = (daylightPct !== null && daylightPct < 100 - xenoxState.thresholds.light) ? 'topo-wire pulse-amber' : 'topo-wire';
  if (wireDist) wireDist.className.baseVal = (xenoxState.env.distanceCm && xenoxState.env.distanceCm <= xenoxState.thresholds.distance) ? 'topo-wire pulse-amber' : 'topo-wire';
  if (wireFan) wireFan.className.baseVal = xenoxState.relays.fan.active ? 'topo-wire pulse-cyan' : 'topo-wire';
  if (wireLamp) wireLamp.className.baseVal = xenoxState.relays.lamp.active ? 'topo-wire pulse-amber' : 'topo-wire';

  if (dhtText) dhtText.textContent = `${xenoxState.env.temp ? xenoxState.env.temp.toFixed(1) : '--'}°C · ${xenoxState.env.humidity ? Math.round(xenoxState.env.humidity) : '--'}%`;
  if (pirText) pirText.textContent = xenoxState.env.pirMotion ? 'OCCUPIED' : 'VACANT';
  if (ldrText) ldrText.textContent = daylightPct === null ? '--% (-- lx)' : `${Math.round(daylightPct)}% (${Math.round(daylightPct * 10)} lx)`;
  if (distText) distText.textContent = `${xenoxState.env.distanceCm ? Math.round(xenoxState.env.distanceCm) : '--'} cm`;
  if (fanText) fanText.textContent = `FAN (DC MOTOR): ${xenoxState.relays.fan.active ? 'RUNNING (3.5W · 2400 RPM)' : 'OFF'}`;
  if (lampText) lampText.textContent = `LIGHTING (LED): ${xenoxState.relays.lamp.active ? 'LIT (0.5W · 60 LM)' : 'OFF'}`;
}

function renderEnergyUI() {
  const e = xenoxState.energy;
  const kwhEl = document.getElementById('val-energy-saved-kwh');
  const costEl = document.getElementById('val-energy-saved-cost');
  const co2El = document.getElementById('val-energy-saved-co2');

  if (!xenoxState.hasData) {
    if (kwhEl) kwhEl.textContent = '-- kWh';
    if (costEl) costEl.textContent = `${e.currency}--`;
    if (co2El) co2El.textContent = '-- kg';
    return;
  }

  if (kwhEl) kwhEl.textContent = `${e.dailyKwhSaved.toFixed(3)} kWh`;
  if (costEl) costEl.textContent = `${e.currency}${e.monthlyCostSaved.toFixed(2)}`;
  if (co2El) co2El.textContent = `${e.annualCo2Saved} kg`;
}

/* ============================================================================
   CANVAS CHART VISUALIZER
   ============================================================================ */
function drawTelemetryChart() {
  const canvas = document.getElementById('telemetry-canvas');
  const overlay = document.getElementById('chart-offline-msg');
  if (!canvas || !canvas.parentElement) return;

  const ctx = canvas.getContext('2d');
  const width = canvas.width = canvas.parentElement.clientWidth;
  const height = canvas.height = canvas.parentElement.clientHeight || 260;

  ctx.clearRect(0, 0, width, height);

  const h = xenoxState.history;
  const len = h.timestamps.length;

  if (!xenoxState.hasData || len < 2) {
    if (overlay) overlay.style.display = 'flex';
    return;
  }

  if (overlay) overlay.style.display = 'none';

  // Draw chart gridlines
  ctx.strokeStyle = 'rgba(0, 240, 255, 0.08)';
  ctx.lineWidth = 1;
  const stepsY = 4;
  for (let i = 0; i <= stepsY; i++) {
    const y = (height / stepsY) * i;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  drawLineSeries(ctx, h.temp, 0, 50, '#00f0ff', width, height);
  drawLineSeries(ctx, h.humidity, 0, 100, '#00f59b', width, height);
  drawLineSeries(ctx, h.light, 0, 100, '#ffaa00', width, height);
  drawLineSeries(ctx, h.distance, 0, 300, '#ff3366', width, height);
}

function drawLineSeries(ctx, data, minVal, maxVal, color, width, height) {
  const len = data.length;
  if (len < 2) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.shadowColor = color;
  ctx.shadowBlur = 6;

  ctx.beginPath();
  for (let i = 0; i < len; i++) {
    const x = (width / (len - 1)) * i;
    const val = data[i] !== null ? data[i] : minVal;
    const normalized = Math.max(0, Math.min(1, (val - minVal) / (maxVal - minVal)));
    const y = height - (normalized * (height - 20) + 10);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.shadowBlur = 0;
}

function getDaylightPct() {
  const lightPct = xenoxState.env.lightPct;
  return lightPct === null ? null : 100 - lightPct;
}

function pushTelemetryPoint() {
  if (!xenoxState.hasData) return;
  const now = new Date().toLocaleTimeString([], { hour12: false });
  const h = xenoxState.history;
  h.timestamps.push(now);
  h.temp.push(xenoxState.env.temp);
  h.humidity.push(xenoxState.env.humidity);
  h.light.push(getDaylightPct());
  h.distance.push(xenoxState.env.distanceCm);

  if (h.timestamps.length > h.maxPoints) {
    h.timestamps.shift();
    h.temp.shift();
    h.humidity.shift();
    h.light.shift();
    h.distance.shift();
  }

  if (xenoxState.activeTab === 'tab-telemetry') {
    drawTelemetryChart();
  }
}

/* ============================================================================
   HARDWARE & REST API INTEGRATION
   ============================================================================ */
async function syncWithHardwareGateway() {
  const banner = document.getElementById('gateway-banner');
  const bannerText = document.getElementById('banner-text-block');
  const pingBadge = document.getElementById('banner-ping-badge');
  const hwStatus = document.getElementById('sidebar-hw-status');
  const hwPort = document.getElementById('sidebar-hw-port');
  const beacon = document.getElementById('sidebar-beacon');

  const startTime = performance.now();

  try {
    const res = await fetch(`${xenoxState.connection.gatewayUrl}/api/status`, { cache: 'no-store' });
    const latency = Math.round(performance.now() - startTime);

    if (res.ok) {
      const data = await res.json();
      xenoxState.connection.online = true;
      xenoxState.connection.hardwareConnected = data.hardware_connected;
      xenoxState.connection.serialPort = data.serial_port;
      xenoxState.connection.latencyMs = latency;

      for (const appliance of ['fan', 'lamp']) {
        const relay = xenoxState.relays[appliance];
        if (data[appliance] !== undefined) relay.active = Boolean(data[appliance]);
        relay.mode = data[`${appliance}_mode`] ?? data.mode ?? relay.mode;
      }
      xenoxState.mode = data.mode ?? xenoxState.mode;

      if (data.has_data === true || (data.temp !== null && data.temp !== undefined)) {
        xenoxState.hasData = true;

        // Apply incoming real sensor readings
        if (data.temp !== null && data.temp !== undefined) xenoxState.env.temp = data.temp;
        if (data.hum !== null && data.hum !== undefined) xenoxState.env.humidity = data.hum;
        if (data.light !== null && data.light !== undefined) xenoxState.env.lightPct = data.light;
        if (data.dist !== null && data.dist !== undefined) xenoxState.env.distanceCm = data.dist;
        if (data.motion !== undefined) {
          xenoxState.env.pirMotion = Boolean(data.motion);
          if (xenoxState.env.pirMotion) {
            xenoxState.env.pirHoldRemaining = xenoxState.thresholds.pirTimeout;
          }
        }
        if (data.hold_remaining !== undefined) xenoxState.env.pirHoldRemaining = data.hold_remaining;

        // Banner Connected State
        if (banner) {
          banner.className = 'gateway-banner banner-connected';
          if (bannerText) {
            bannerText.innerHTML = `<strong>🟢 Python Gateway Connected &amp; Streaming</strong> — Hardware link active on <code class="banner-code">${data.serial_port || 'USB Serial'}</code> at 9600 Baud. Real-time telemetry live.`;
          }
          if (pingBadge) {
            pingBadge.textContent = `${latency}ms · ACTIVE`;
            pingBadge.style.color = 'var(--green)';
          }
        }

        // Sidebar Hardware Pill
        if (hwStatus) {
          hwStatus.textContent = data.hardware_connected ? 'ARDUINO CONNECTED' : 'VIRTUAL HARDWARE';
          hwStatus.style.color = data.hardware_connected ? 'var(--green)' : 'var(--cyan)';
        }
        if (hwPort) {
          hwPort.textContent = data.serial_port ? `Port: ${data.serial_port} (9600 Baud)` : 'Port: Simulated Bus (9600 Baud)';
        }
        if (beacon) {
          beacon.className = 'status-beacon beacon-online';
        }

        pushTelemetryPoint();
      } else {
        // Python server is running, but awaiting Arduino serial line
        xenoxState.hasData = false;
        if (banner) {
          banner.className = 'gateway-banner banner-waiting';
          if (bannerText) {
            bannerText.innerHTML = `<strong>🟡 Python Gateway Active (${data.serial_port || '9600 Baud'})</strong> — Gateway running. Standby until Arduino serial feed streams.`;
          }
          if (pingBadge) {
            pingBadge.textContent = `${latency}ms · STANDBY`;
            pingBadge.style.color = 'var(--amber)';
          }
        }

        if (hwStatus) {
          hwStatus.textContent = 'GATEWAY ACTIVE';
          hwStatus.style.color = 'var(--amber)';
        }
        if (hwPort) {
          hwPort.textContent = 'Listening on 9600 Baud...';
        }
        if (beacon) {
          beacon.className = 'status-beacon beacon-offline';
        }
      }
    }
  } catch (e) {
    // GATEWAY IS OFFLINE
    xenoxState.connection.online = false;
    xenoxState.hasData = false;

    if (banner) {
      banner.className = 'gateway-banner banner-offline';
      if (bannerText) {
        bannerText.innerHTML = `<strong>🔴 Python Gateway Offline</strong> — No raw readings will display until the Python file executes. Start <code class="banner-code">python server.py</code> to connect.`;
      }
      if (pingBadge) {
        pingBadge.textContent = 'OFFLINE';
        pingBadge.style.color = 'var(--red)';
      }
    }

    if (hwStatus) {
      hwStatus.textContent = 'GATEWAY OFFLINE';
      hwStatus.style.color = 'var(--red)';
    }
    if (hwPort) {
      hwPort.textContent = 'Run: python server.py';
    }
    if (beacon) {
      beacon.className = 'status-beacon beacon-offline';
    }
  }

  renderAll();
}

async function apiSetRelay(appliance, state) {
  try {
    await fetch(`${xenoxState.connection.gatewayUrl}/api/relay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appliance, state: Boolean(state) })
    });
  } catch (e) {
    console.warn('[XENOX] apiSetRelay error:', e);
  }
}

async function apiSetMode(mode, appliance) {
  try {
    await fetch(`${xenoxState.connection.gatewayUrl}/api/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode, appliance })
    });
  } catch (e) {
    console.warn('[XENOX] apiSetMode error:', e);
  }
}

async function apiSetThresholds() {
  try {
    await fetch(`${xenoxState.connection.gatewayUrl}/api/thresholds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        temp: xenoxState.thresholds.temp,
        light: xenoxState.thresholds.light,
        dist: xenoxState.thresholds.distance,
        distance: xenoxState.thresholds.distance,
        pirTimeout: xenoxState.thresholds.pirTimeout
      })
    });
  } catch (e) {
    console.warn('[XENOX] apiSetThresholds error:', e);
  }
}

/* ============================================================================
   USER ACTIONS & CONTROLS (TACTILE & INSTANT)
   ============================================================================ */
function setMasterMode(mode) {
  xenoxState.mode = mode;
  xenoxState.relays.fan.mode = mode;
  xenoxState.relays.lamp.mode = mode;

  document.getElementById('btn-master-auto')?.classList.toggle('active', mode === 'auto');
  document.getElementById('btn-master-manual')?.classList.toggle('active', mode === 'manual');

  logEvent('System Mode', `Operating mode set to ${mode.toUpperCase()}`, mode === 'auto' ? 'Automated Sensor Logic' : 'Manager Manual Override');
  apiSetMode(mode);
  renderAll();
}

function setApplianceMode(appliance, mode) {
  if (xenoxState.relays[appliance]) {
    xenoxState.relays[appliance].mode = mode;
    logEvent(`${appliance.toUpperCase()} Mode`, `Set to ${mode.toUpperCase()}`, 'Updated');
    
    xenoxState.mode = xenoxState.relays.fan.mode === 'auto' && xenoxState.relays.lamp.mode === 'auto'
      ? 'auto'
      : 'manual';
    apiSetMode(mode, appliance);
    renderAll();
  }
}

function toggleRelayManual(appliance) {
  if (!xenoxState.relays[appliance]) return;

  // Clicking the power button ALWAYS engages manual control for that actuator
  xenoxState.relays[appliance].mode = 'manual';
  xenoxState.mode = 'manual';
  document.getElementById('btn-master-auto')?.classList.remove('active');
  document.getElementById('btn-master-manual')?.classList.add('active');

  const nextState = !xenoxState.relays[appliance].active;
  xenoxState.relays[appliance].active = nextState;

  playRelayClickSound(nextState);

  logEvent(
    'Manager Switch',
    `Manual override on Relay (${appliance.toUpperCase()})`,
    `Relay → ${nextState ? 'ENERGIZED (ON)' : 'OFF'}`
  );

  // Send to Python server immediately
  apiSetRelay(appliance, nextState);
  renderAll();
}

function triggerPirMotionPulse() {
  xenoxState.env.pirMotion = true;
  xenoxState.env.pirHoldRemaining = xenoxState.thresholds.pirTimeout;
  logEvent('PIR Sensor', `Occupancy registered (${xenoxState.thresholds.pirTimeout}s window)`, 'Room Occupied');
  fetch(`${xenoxState.connection.gatewayUrl}/api/motion`, { method: 'POST' }).catch(() => {});
  renderAll();
}

function clearPirMotionManual() {
  xenoxState.env.pirMotion = false;
  xenoxState.env.pirHoldRemaining = 0;
  logEvent('PIR Sensor', 'Room occupancy cleared manually', 'Room Vacant');
  renderAll();
}

function onFacilityZoneChange(zone) {
  xenoxState.activeZone = zone;
  applyFacilityProfile(zone);
  fetch(`${xenoxState.connection.gatewayUrl}/api/zone`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ zone })
  }).catch(() => {});
}

function applyFacilityProfile(name) {
  xenoxState.activeProfile = name;
  const profiles = {
    hotel: { setpointTemp: 25.0, lightThresh: 40, distLimit: 50, pirHold: 30, title: 'Hotel Guest Comfort' },
    hospital: { setpointTemp: 23.0, lightThresh: 50, distLimit: 60, pirHold: 60, title: 'Hospital Clinical Care' },
    office: { setpointTemp: 22.5, lightThresh: 60, distLimit: 40, pirHold: 45, title: 'Corporate Meeting' },
    nightEco: { setpointTemp: 29.0, lightThresh: 25, distLimit: 30, pirHold: 15, title: 'Off-Peak Energy Saver' }
  };

  const p = profiles[name];
  if (!p) return;

  xenoxState.thresholds.temp = p.setpointTemp;
  xenoxState.thresholds.light = p.lightThresh;
  xenoxState.thresholds.distance = p.distLimit;
  xenoxState.thresholds.pirTimeout = p.pirHold;

  ['hotel', 'hospital', 'office', 'nightEco'].forEach(id => {
    document.getElementById(`preset-${id}`)?.classList.toggle('active', id === name);
  });

  const dispThreshTemp = document.getElementById('disp-thresh-temp');
  const sliderThreshTemp = document.getElementById('slider-thresh-temp');
  const numThreshTemp = document.getElementById('num-thresh-temp');
  if (dispThreshTemp) dispThreshTemp.textContent = `${p.setpointTemp.toFixed(1)}°C`;
  if (sliderThreshTemp) sliderThreshTemp.value = p.setpointTemp;
  if (numThreshTemp) numThreshTemp.value = p.setpointTemp;

  logEvent('Profile Applied', `Configured "${p.title}" setpoints`, 'Setpoints Configured');
  apiSetThresholds();
  renderAll();
}

function updateThreshold(key, val) {
  const num = parseFloat(val);
  if (isNaN(num)) return;
  xenoxState.thresholds[key] = num;

  const slider = document.getElementById(`slider-thresh-${key}`);
  const input = document.getElementById(`num-thresh-${key}`);
  const display = document.getElementById(`disp-thresh-${key}`);

  if (slider) slider.value = num;
  if (input) input.value = num;
  if (display) display.textContent = `${num}${key === 'temp' ? '°C' : (key === 'light' ? '%' : (key === 'distance' ? 'cm' : 's'))}`;

  logEvent('Setpoint', `Setpoint ${key} updated to ${num}`, 'Applied to Controller');
  apiSetThresholds();
  renderAll();
}

function resetThresholds() {
  updateThreshold('temp', 25.0);
  updateThreshold('light', 40);
  updateThreshold('distance', 50);
  updateThreshold('pirTimeout', 30);
}

/* ============================================================================
   APP INITIALIZATION
   ============================================================================ */
document.addEventListener('DOMContentLoaded', () => {
  if (window.lucide && window.lucide.createIcons) {
    window.lucide.createIcons();
  }

  // NO fake history seeded! Clean startup until python server.py executes.
  xenoxState.history.timestamps = [];
  xenoxState.history.temp = [];
  xenoxState.history.humidity = [];
  xenoxState.history.light = [];
  xenoxState.history.distance = [];

  logEvent('XENOX BMS', 'Building Management Dashboard Initialized', 'Standby (9600 Baud)');

  // Render initial standby state (all '--.-' / 'WAITING FEED')
  renderAll();

  // Immediate initial check, then poll every 1000ms
  syncWithHardwareGateway();
  setInterval(syncWithHardwareGateway, 1000);
});
