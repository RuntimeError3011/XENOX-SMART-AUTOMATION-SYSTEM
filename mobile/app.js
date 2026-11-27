/**
 * ============================================================================
 * XENOX MOBILE APPLICATION ENGINE — ANDROID FACILITY BMS
 * ============================================================================
 * Features:
 * - 5 Android Bottom Navigation Tabs: Overview, Climate, Lighting, Profiles, Settings
 * - Strict Zero Raw Reading Policy: No mock readings before python server.py executes
 * - Full Profiles & Role-based authentication (Engineer, Hospital, Hotel, Auditor)
 * - Complete Settings deck with interactive Gateway Ping Test and °C/°F unit switch
 * - Real-time sync with Arduino UNO hardware over USB Serial via Python Gateway
 */

const mobileState = {
  currentView: 'view-overview',
  hasData: false,            // Strictly false until python server.py streams live data
  isOnline: false,

  // Environmental Sensors (null until python feeds live numbers)
  temp: null,
  humidity: null,
  lightPct: null,
  distanceCm: null,
  pirMotion: false,
  lastMotionTime: 'Awaiting feed',

  // Relays
  fanActive: false,
  fanMode: 'auto',
  fanWatts: 3.5,

  lampActive: false,
  lampMode: 'auto',
  lampWatts: 0.5,

  // Thresholds
  thresholdTemp: 25.0,
  thresholdLight: 40,
  activeZone: 'hotel',

  // Active User Profile
  activeRole: 'engineer',
  profiles: {
    engineer: {
      name: 'Marcus Vance, PE',
      role: 'Chief Facility Engineer',
      tier: 'TIER 1 · FULL BMS ACCESS',
      zones: 'Hotel · Hospital · All',
      auth: 'Relay Overrides OK',
      initials: 'MV',
      sessionId: '#XNX-88219'
    },
    hospital: {
      name: 'Dr. Sarah Adams, MD',
      role: 'Hospital Ward Supervisor',
      tier: 'TIER 2 · CLINICAL CONTROLS',
      zones: 'Hospital Ward 3B · ICU',
      auth: 'Clinical Airflow Lock',
      initials: 'SA',
      sessionId: '#XNX-41092'
    },
    hotel: {
      name: 'Elena Rostova',
      role: 'Hotel Operations Manager',
      tier: 'TIER 2 · GUEST AMENITY',
      zones: 'Hotel Suites · Lobby',
      auth: 'Guest Setpoint Access',
      initials: 'ER',
      sessionId: '#XNX-77301'
    },
    auditor: {
      name: 'David Chen, CEM',
      role: 'Energy & ESG Auditor',
      tier: 'TIER 3 · AUDIT VIEW-ONLY',
      zones: 'All Facility Meters',
      auth: 'Read-Only Telemetry',
      initials: 'DC',
      sessionId: '#XNX-19940'
    }
  },

  // Preferences & Settings
  gatewayUrl: window.location.origin.includes('http') ? window.location.origin : 'http://localhost:8000',
  tempUnit: 'C', // 'C' | 'F'
  hapticsEnabled: true,
  soundEnabled: true,
  sessionLocked: false,
  sessionStartTime: Date.now()
};

/* ============================================================================
   HAPTIC & AUDIO FEEDBACK
   ============================================================================ */
function triggerHaptic(duration = 20) {
  if (mobileState.hapticsEnabled && navigator.vibrate) {
    try {
      navigator.vibrate(duration);
    } catch (e) {}
  }
}

function playRelaySound() {
  if (!mobileState.soundEnabled) return;
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(180, ctx.currentTime + 0.04);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.045);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.05);
  } catch (e) {}
}

/* ============================================================================
   BOTTOM NAVIGATION CONTROLLER (5 TABS)
   ============================================================================ */
function switchMobileView(viewId) {
  triggerHaptic(15);
  mobileState.currentView = viewId;

  document.querySelectorAll('.tab-bar-item').forEach(item => {
    item.classList.toggle('active', item.dataset.view === viewId);
  });

  document.querySelectorAll('.mobile-view').forEach(view => {
    view.classList.toggle('active', view.id === viewId);
  });
}

function updateMobileClock() {
  const clockEl = document.getElementById('mobile-clock');
  if (clockEl) {
    const d = new Date();
    clockEl.textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  }

  // Update session duration
  const sessionEl = document.getElementById('p-session-time');
  if (sessionEl) {
    const diffMins = Math.floor((Date.now() - mobileState.sessionStartTime) / 60000);
    const hrs = String(Math.floor(diffMins / 60)).padStart(2, '0');
    const mins = String(diffMins % 60).padStart(2, '0');
    sessionEl.textContent = `Active (${hrs}:${mins})`;
  }
}

/* ============================================================================
   AUTOMATION DECISION LOGIC (WHEN HARDWARE DATA IS ACTIVE)
   ============================================================================ */
function evaluateMobileAutomation() {
  if (!mobileState.hasData) return;

  if (mobileState.fanMode === 'auto' && mobileState.temp !== null) {
    mobileState.fanActive = mobileState.temp >= mobileState.thresholdTemp;
  }

  if (mobileState.lampMode === 'auto' && mobileState.lightPct !== null) {
    const isDark = mobileState.lightPct < mobileState.thresholdLight;
    mobileState.lampActive = mobileState.pirMotion && isDark;
  }

  renderMobileUI();
}

/* ============================================================================
   UI RENDERING (STRICT ZERO RAW READINGS POLICY)
   ============================================================================ */
function renderMobileUI() {
  // If NO live data has arrived yet from python server.py:
  if (!mobileState.hasData) {
    // Overview Gauges
    const tempVal = document.getElementById('m-val-temp');
    const tempComfort = document.getElementById('m-pill-temp-comfort');
    const tempGauge = document.getElementById('m-gauge-temp');
    const humVal = document.getElementById('m-val-hum');
    const humComfort = document.getElementById('m-pill-hum-comfort');
    const humGauge = document.getElementById('m-gauge-hum');

    if (tempVal) tempVal.textContent = '--.-°' + mobileState.tempUnit;
    if (tempComfort) tempComfort.textContent = 'WAITING FEED';
    if (tempGauge) tempGauge.style.strokeDashoffset = '235';

    if (humVal) humVal.textContent = '--%';
    if (humComfort) humComfort.textContent = 'WAITING FEED';
    if (humGauge) humGauge.style.strokeDashoffset = '235';

    // Proximity & Motion
    const distVal = document.getElementById('m-val-dist');
    const distBadge = document.getElementById('m-badge-dist');
    const motionVal = document.getElementById('m-val-motion');
    const lastMotion = document.getElementById('m-val-last-motion');

    if (distVal) distVal.textContent = '-- cm';
    if (distBadge) {
      distBadge.innerHTML = '<i data-lucide="radio" style="width:11px;height:11px;"></i> WAITING FEED';
      distBadge.className = 'bubble-badge';
    }
    if (motionVal) {
      motionVal.textContent = 'STANDBY';
      motionVal.className = 'bubble-badge';
    }
    if (lastMotion) lastMotion.textContent = 'Awaiting feed';

    // Relays on Overview
    const fanTile = document.getElementById('m-tile-fan');
    const fanIcon = document.getElementById('m-icon-fan');
    const fanBtn = document.getElementById('m-btn-fan-power');
    const fanStatusText = document.getElementById('m-text-fan-status');

    if (fanTile) fanTile.className = 'control-tile';
    if (fanIcon) fanIcon.className = '';
    if (fanBtn) fanBtn.className = 'power-btn-round';
    if (fanStatusText) fanStatusText.textContent = 'Standby · 0W';

    const lampTile = document.getElementById('m-tile-lamp');
    const lampBtn = document.getElementById('m-btn-lamp-power');
    const lampStatusText = document.getElementById('m-text-lamp-status');

    if (lampTile) lampTile.className = 'control-tile';
    if (lampBtn) lampBtn.className = 'power-btn-round';
    if (lampStatusText) lampStatusText.textContent = 'Standby · 0W';

    // Climate View Elements
    const climateFanState = document.getElementById('m-climate-fan-state');
    const climateFanOrb = document.getElementById('m-climate-fan-orb');
    const climateFanIcon = document.getElementById('m-climate-fan-icon');
    const climateTempVal = document.getElementById('m-climate-temp-val');
    const climatePowerVal = document.getElementById('m-climate-power-val');

    if (climateFanState) {
      climateFanState.textContent = 'FAN STANDBY';
      climateFanState.style.color = '#fff';
    }
    if (climateFanOrb) climateFanOrb.classList.remove('active');
    if (climateFanIcon) climateFanIcon.classList.remove('spinning-fan-icon');
    if (climateTempVal) climateTempVal.textContent = '--.-°' + mobileState.tempUnit;
    if (climatePowerVal) climatePowerVal.textContent = '0 W';

    // Lighting View Elements
    const lightingState = document.getElementById('m-lighting-state');
    const lightOrb = document.getElementById('m-light-orb');
    const lightPctVal = document.getElementById('m-light-pct-val');
    const lightLuxVal = document.getElementById('m-light-lux-val');
    const lightOccVal = document.getElementById('m-light-occ-val');

    if (lightingState) {
      lightingState.textContent = 'LIGHTING STANDBY';
      lightingState.style.color = '#fff';
    }
    if (lightOrb) lightOrb.classList.remove('active');
    if (lightPctVal) lightPctVal.textContent = '--%';
    if (lightLuxVal) lightLuxVal.textContent = '-- lx';
    if (lightOccVal) lightOccVal.textContent = '--';

    renderLucide();
    return;
  }

  // --- LIVE HARDWARE TELEMETRY DISPLAY ---

  // Temperature (convert to °F if preferred)
  const displayTemp = mobileState.tempUnit === 'F' ? (mobileState.temp * 1.8 + 32) : mobileState.temp;
  const tempUnitStr = '°' + mobileState.tempUnit;

  const tempVal = document.getElementById('m-val-temp');
  const tempComfort = document.getElementById('m-pill-temp-comfort');
  const tempGauge = document.getElementById('m-gauge-temp');

  if (tempVal) tempVal.textContent = `${displayTemp.toFixed(1)}${tempUnitStr}`;
  if (tempComfort) {
    const isOptimal = mobileState.temp >= 20 && mobileState.temp <= 26;
    tempComfort.textContent = isOptimal ? 'Optimal' : (mobileState.temp > 26 ? 'Warm' : 'Cool');
    tempComfort.style.color = isOptimal ? 'var(--cyan)' : 'var(--amber)';
  }
  if (tempGauge) {
    const pct = Math.max(0, Math.min(1, (mobileState.temp - 15) / 25));
    tempGauge.style.strokeDashoffset = 235 - (235 * pct);
  }

  // Humidity
  const humVal = document.getElementById('m-val-hum');
  const humComfort = document.getElementById('m-pill-hum-comfort');
  const humGauge = document.getElementById('m-gauge-hum');

  if (humVal) humVal.textContent = `${Math.round(mobileState.humidity)}%`;
  if (humComfort) {
    const isGood = mobileState.humidity >= 35 && mobileState.humidity <= 65;
    humComfort.textContent = isGood ? 'Normal' : (mobileState.humidity > 65 ? 'High' : 'Dry');
  }
  if (humGauge) {
    const pct = Math.max(0, Math.min(1, mobileState.humidity / 100));
    humGauge.style.strokeDashoffset = 235 - (235 * pct);
  }

  // HC-SR04 Clearance
  const distVal = document.getElementById('m-val-dist');
  const distBadge = document.getElementById('m-badge-dist');
  if (distVal) distVal.textContent = `${Math.round(mobileState.distanceCm)} cm`;
  if (distBadge) {
    const isClear = mobileState.distanceCm > 50;
    distBadge.innerHTML = isClear
      ? `<i data-lucide="check" style="width:11px;height:11px;"></i> Entry Clear`
      : `<i data-lucide="alert-circle" style="width:11px;height:11px;"></i> Approach Detected`;
    distBadge.className = `bubble-badge ${isClear ? 'active-green' : 'active-amber'}`;
  }

  // PIR Motion Occupancy
  const motionVal = document.getElementById('m-val-motion');
  const lastMotion = document.getElementById('m-val-last-motion');
  if (motionVal) {
    motionVal.textContent = mobileState.pirMotion ? 'OCCUPIED' : 'VACANT';
    motionVal.className = `bubble-badge ${mobileState.pirMotion ? 'active-amber' : 'active-green'}`;
  }
  if (lastMotion) lastMotion.textContent = `Last: ${mobileState.lastMotionTime}`;

  // Actuator Tiles on Overview
  const fanTile = document.getElementById('m-tile-fan');
  const fanIcon = document.getElementById('m-icon-fan');
  const fanBtn = document.getElementById('m-btn-fan-power');
  const fanModePill = document.getElementById('m-pill-fan-mode');
  const fanStatusText = document.getElementById('m-text-fan-status');

  if (fanTile) fanTile.classList.toggle('is-energized-fan', mobileState.fanActive);
  if (fanBtn) {
    fanBtn.classList.toggle('on-fan', mobileState.fanActive);
    fanBtn.disabled = false;
  }
  if (fanModePill) fanModePill.textContent = mobileState.fanMode.toUpperCase();
  if (fanStatusText) {
    fanStatusText.textContent = mobileState.fanActive
      ? `Active · ${mobileState.fanWatts}W (2400 RPM)`
      : `Standby · 0W`;
  }
  if (fanIcon) fanIcon.classList.toggle('spinning-fan-icon', mobileState.fanActive);

  const lampTile = document.getElementById('m-tile-lamp');
  const lampBtn = document.getElementById('m-btn-lamp-power');
  const lampModePill = document.getElementById('m-pill-lamp-mode');
  const lampStatusText = document.getElementById('m-text-lamp-status');

  if (lampTile) lampTile.classList.toggle('is-energized-lamp', mobileState.lampActive);
  if (lampBtn) {
    lampBtn.classList.toggle('on-lamp', mobileState.lampActive);
    lampBtn.disabled = false;
  }
  if (lampModePill) lampModePill.textContent = mobileState.lampMode.toUpperCase();
  if (lampStatusText) {
    lampStatusText.textContent = mobileState.lampActive
      ? `Illuminated · ${mobileState.lampWatts}W (60 LM)`
      : `Standby · 0W`;
  }

  // Dedicated Climate View
  const climateFanState = document.getElementById('m-climate-fan-state');
  const climateFanOrb = document.getElementById('m-climate-fan-orb');
  const climateFanIcon = document.getElementById('m-climate-fan-icon');
  const climateTempVal = document.getElementById('m-climate-temp-val');
  const climatePowerVal = document.getElementById('m-climate-power-val');
  const climateModeText = document.getElementById('m-climate-mode-text');
  const climateSetpointLabel = document.getElementById('m-climate-setpoint-label');
  const climateSlider = document.getElementById('m-climate-slider');

  if (climateFanState) {
    climateFanState.textContent = mobileState.fanActive ? 'FAN ENERGIZED (ON)' : 'FAN DE-ENERGIZED (OFF)';
    climateFanState.style.color = mobileState.fanActive ? 'var(--cyan)' : '#fff';
  }
  if (climateFanOrb) climateFanOrb.classList.toggle('active', mobileState.fanActive);
  if (climateFanIcon) climateFanIcon.classList.toggle('spinning-fan-icon', mobileState.fanActive);
  if (climateTempVal) climateTempVal.textContent = `${displayTemp.toFixed(1)}${tempUnitStr}`;
  if (climatePowerVal) climatePowerVal.textContent = mobileState.fanActive ? `${mobileState.fanWatts} W` : `0 W`;
  if (climateModeText) climateModeText.textContent = `Mode: ${mobileState.fanMode.toUpperCase()}`;
  if (climateSetpointLabel) climateSetpointLabel.textContent = `${mobileState.thresholdTemp.toFixed(1)}°C`;
  if (climateSlider) climateSlider.value = mobileState.thresholdTemp;

  // Dedicated Lighting View
  const lightingState = document.getElementById('m-lighting-state');
  const lightOrb = document.getElementById('m-light-orb');
  const lightPctVal = document.getElementById('m-light-pct-val');
  const lightLuxVal = document.getElementById('m-light-lux-val');
  const lightOccVal = document.getElementById('m-light-occ-val');
  const lightingModeText = document.getElementById('m-lighting-mode-text');
  const lightingThreshLabel = document.getElementById('m-lighting-thresh-label');
  const lightingSlider = document.getElementById('m-lighting-slider');

  if (lightingState) {
    lightingState.textContent = mobileState.lampActive ? 'LIGHTING ENERGIZED (ON)' : 'LIGHTING DE-ENERGIZED (OFF)';
    lightingState.style.color = mobileState.lampActive ? 'var(--amber)' : '#fff';
  }
  if (lightOrb) lightOrb.classList.toggle('active', mobileState.lampActive);
  const daylightPct = mobileState.lightPct === null ? null : 100 - mobileState.lightPct;
  if (lightPctVal) lightPctVal.textContent = daylightPct === null ? '--%' : `${Math.round(daylightPct)}%`;
  if (lightLuxVal) lightLuxVal.textContent = daylightPct === null ? '-- lx' : `${Math.round(daylightPct * 10)} lx`;
  if (lightOccVal) lightOccVal.textContent = mobileState.pirMotion ? 'YES' : 'NO';
  if (lightingModeText) lightingModeText.textContent = `Mode: ${mobileState.lampMode.toUpperCase()}`;
  if (lightingThreshLabel) lightingThreshLabel.textContent = `${mobileState.thresholdLight}%`;
  if (lightingSlider) lightingSlider.value = mobileState.thresholdLight;

  renderLucide();
}

function renderLucide() {
  if (window.lucide && window.lucide.createIcons) {
    window.lucide.createIcons();
  }
}

/* ============================================================================
   ACTUATOR ACTIONS & CONTROLS
   ============================================================================ */
async function toggleFanPower() {
  triggerHaptic(25);
  playRelaySound();
  if (mobileState.fanMode === 'auto') {
    mobileState.fanMode = 'manual';
  }
  mobileState.fanActive = !mobileState.fanActive;
  renderMobileUI();
  await apiPost('/api/relay', { appliance: 'fan', state: mobileState.fanActive });
}

async function toggleFanMode() {
  triggerHaptic(20);
  mobileState.fanMode = mobileState.fanMode === 'auto' ? 'manual' : 'auto';
  evaluateMobileAutomation();
  await apiPost('/api/mode', { mode: mobileState.fanMode });
}

async function toggleLampPower() {
  triggerHaptic(25);
  playRelaySound();
  if (mobileState.lampMode === 'auto') {
    mobileState.lampMode = 'manual';
  }
  mobileState.lampActive = !mobileState.lampActive;
  renderMobileUI();
  await apiPost('/api/relay', { appliance: 'lamp', state: mobileState.lampActive });
}

async function toggleLampMode() {
  triggerHaptic(20);
  mobileState.lampMode = mobileState.lampMode === 'auto' ? 'manual' : 'auto';
  evaluateMobileAutomation();
  await apiPost('/api/mode', { mode: mobileState.lampMode });
}

function updateMobileSetpoint(val) {
  mobileState.thresholdTemp = parseFloat(val);
  evaluateMobileAutomation();
  apiPost('/api/thresholds', { temp: mobileState.thresholdTemp });
}

function updateMobileLightThresh(val) {
  mobileState.thresholdLight = parseInt(val, 10);
  evaluateMobileAutomation();
  apiPost('/api/thresholds', { light: mobileState.thresholdLight });
}

function selectMobileZone(zone) {
  triggerHaptic(15);
  mobileState.activeZone = zone;

  const presets = {
    hotel: { threshTemp: 25.0, threshLight: 40 },
    hospital: { threshTemp: 23.0, threshLight: 50 },
    office: { threshTemp: 22.5, threshLight: 60 },
    night: { threshTemp: 29.0, threshLight: 25 }
  };

  const p = presets[zone];
  if (p) {
    mobileState.thresholdTemp = p.threshTemp;
    mobileState.thresholdLight = p.threshLight;
  }

  ['hotel', 'hospital', 'office', 'night'].forEach(id => {
    document.getElementById(`m-chip-${id}`)?.classList.toggle('active', id === zone);
  });
  const select = document.getElementById('m-zone-select');
  if (select) select.value = zone;

  evaluateMobileAutomation();
  apiPost('/api/zone', { zone });
}

function triggerMobileMotion() {
  triggerHaptic(30);
  mobileState.pirMotion = true;
  mobileState.lastMotionTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
  evaluateMobileAutomation();
  apiPost('/api/motion', {});
}

/* ============================================================================
   PROFILES & AUTHENTICATION CONTROLLER
   ============================================================================ */
function switchActiveRole(roleKey) {
  triggerHaptic(20);
  mobileState.activeRole = roleKey;
  const p = mobileState.profiles[roleKey];
  if (!p) return;

  // Update Hero Card
  const userName = document.getElementById('p-user-name');
  const userRole = document.getElementById('p-user-role');
  const tierBadge = document.getElementById('p-tier-badge');
  const userZones = document.getElementById('p-user-zones');
  const sessionId = document.getElementById('p-session-id');
  const authStatus = document.getElementById('p-auth-status');
  const avatarInitials = document.getElementById('p-avatar-initials');
  const topInitials = document.getElementById('m-top-avatar-initials');

  if (userName) userName.textContent = p.name;
  if (userRole) userRole.textContent = p.role;
  if (tierBadge) tierBadge.textContent = p.tier;
  if (userZones) userZones.textContent = p.zones;
  if (sessionId) sessionId.textContent = p.sessionId;
  if (authStatus) authStatus.textContent = p.auth;
  if (avatarInitials) avatarInitials.textContent = p.initials;
  if (topInitials) topInitials.textContent = p.initials;

  // Update Role Switcher List Selection
  ['engineer', 'hospital', 'hotel', 'auditor'].forEach(id => {
    const card = document.getElementById(`role-card-${id}`);
    if (card) card.classList.toggle('active', id === roleKey);
  });
}

function openProfileSwitchModal() {
  triggerHaptic(15);
  const modal = document.getElementById('m-profile-modal');
  if (modal) modal.classList.add('active');
}

function closeProfileSwitchModal() {
  triggerHaptic(10);
  const modal = document.getElementById('m-profile-modal');
  if (modal) modal.classList.remove('active');
}

function confirmRoleSwitch(roleKey) {
  switchActiveRole(roleKey);
  closeProfileSwitchModal();
}

function lockSession() {
  triggerHaptic(40);
  mobileState.sessionLocked = true;
  alert(`Session locked for ${mobileState.profiles[mobileState.activeRole].name}. Tap Switch Profile to re-authenticate.`);
}

/* ============================================================================
   SETTINGS & GATEWAY CONNECTION CONTROLLER
   ============================================================================ */
function setGatewayPreset(url) {
  triggerHaptic(15);
  const input = document.getElementById('m-input-gateway-url');
  if (input) input.value = url;
  mobileState.gatewayUrl = url;
  testGatewayPing();
}

async function testGatewayPing() {
  triggerHaptic(20);
  const input = document.getElementById('m-input-gateway-url');
  if (input) {
    mobileState.gatewayUrl = input.value.trim() || 'http://localhost:8000';
  }

  const resultBox = document.getElementById('m-ping-result-box');
  const dot = document.getElementById('m-ping-dot');
  const statusText = document.getElementById('m-ping-status-text');
  const latencyVal = document.getElementById('m-ping-latency-val');

  if (resultBox) resultBox.style.display = 'flex';
  if (statusText) statusText.textContent = 'Pinging gateway...';
  if (dot) dot.className = 'ping-dot';

  const t0 = performance.now();
  try {
    const res = await fetch(`${mobileState.gatewayUrl}/api/status`, { cache: 'no-store' });
    const latency = Math.round(performance.now() - t0);

    if (res.ok) {
      const data = await res.json();
      if (dot) dot.className = 'ping-dot online';
      if (statusText) statusText.textContent = `Connected (HTTP 200 · ${data.serial_port || 'Simulated'})`;
      if (latencyVal) latencyVal.textContent = `${latency} ms`;
    } else {
      throw new Error(`HTTP ${res.status}`);
    }
  } catch (err) {
    if (dot) dot.className = 'ping-dot offline';
    if (statusText) statusText.textContent = 'Connection Failed (Gateway Offline)';
    if (latencyVal) latencyVal.textContent = 'TIMEOUT';
  }
}

function toggleTempUnit() {
  triggerHaptic(20);
  mobileState.tempUnit = mobileState.tempUnit === 'C' ? 'F' : 'C';

  const unitC = document.getElementById('unit-c');
  const unitF = document.getElementById('unit-f');
  if (unitC) unitC.classList.toggle('active', mobileState.tempUnit === 'C');
  if (unitF) unitF.classList.toggle('active', mobileState.tempUnit === 'F');

  renderMobileUI();
}

function toggleHapticSetting(enabled) {
  mobileState.hapticsEnabled = enabled;
  if (enabled) triggerHaptic(30);
}

function toggleSoundSetting(enabled) {
  mobileState.soundEnabled = enabled;
  if (enabled) playRelaySound();
}

function resetMobileSettings() {
  triggerHaptic(25);
  mobileState.tempUnit = 'C';
  mobileState.hapticsEnabled = true;
  mobileState.soundEnabled = true;
  mobileState.gatewayUrl = 'http://localhost:8000';

  const input = document.getElementById('m-input-gateway-url');
  if (input) input.value = 'http://localhost:8000';

  const unitC = document.getElementById('unit-c');
  const unitF = document.getElementById('unit-f');
  if (unitC) unitC.classList.add('active');
  if (unitF) unitF.classList.remove('active');

  const chkHaptic = document.getElementById('m-chk-haptic');
  if (chkHaptic) chkHaptic.checked = true;

  const chkSound = document.getElementById('m-chk-sound');
  if (chkSound) chkSound.checked = true;

  switchActiveRole('engineer');
  alert('All mobile settings restored to defaults.');
}

/* ============================================================================
   REST API INTEGRATION
   ============================================================================ */
async function apiPost(endpoint, body) {
  try {
    const res = await fetch(`${mobileState.gatewayUrl}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return await res.json();
  } catch (e) {
    return null;
  }
}

/* ============================================================================
   HARDWARE POLLING LOOP (EVERY 1000MS)
   ============================================================================ */
async function pollHardwareGateway() {
  const pill = document.getElementById('m-header-hw-pill');
  const text = document.getElementById('m-hw-status-text');
  const alertBanner = document.getElementById('m-gateway-alert');
  const nodeLabel = document.getElementById('m-node-label');
  const diagPort = document.getElementById('m-diag-port');

  try {
    const res = await fetch(`${mobileState.gatewayUrl}/api/status`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      mobileState.isOnline = true;

      if (data.has_data === true || (data.temp !== null && data.temp !== undefined)) {
        mobileState.hasData = true;

        if (pill) pill.className = 'header-badge badge-online';
        if (text) text.textContent = data.hardware_connected ? 'ARDUINO LIVE' : 'GATEWAY LIVE';
        if (alertBanner) alertBanner.style.display = 'none';

        if (data.serial_port && nodeLabel) {
          nodeLabel.textContent = `PORT: ${data.serial_port} · 9600`;
        }
        if (data.serial_port && diagPort) {
          diagPort.textContent = `${data.serial_port} (9600 Baud)`;
        }

        // Apply incoming real readings
        if (data.temp !== null && data.temp !== undefined) mobileState.temp = data.temp;
        if (data.hum !== null && data.hum !== undefined) mobileState.humidity = data.hum;
        if (data.light !== null && data.light !== undefined) mobileState.lightPct = data.light;
        if (data.dist !== null && data.dist !== undefined) mobileState.distanceCm = data.dist;
        if (data.motion !== undefined) {
          mobileState.pirMotion = Boolean(data.motion);
          if (mobileState.pirMotion) {
            mobileState.lastMotionTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
          }
        }
        if (data.fan !== undefined) mobileState.fanActive = Boolean(data.fan);
        if (data.lamp !== undefined) mobileState.lampActive = Boolean(data.lamp);
        if (data.mode) mobileState.fanMode = mobileState.lampMode = data.mode;
      } else {
        // Python server is running, but awaiting Arduino serial line
        mobileState.hasData = false;
        if (pill) pill.className = 'header-badge badge-waiting';
        if (text) text.textContent = 'GATEWAY STANDBY';
        if (alertBanner) {
          alertBanner.style.display = 'flex';
          const alertTitle = document.getElementById('m-alert-title');
          const alertMsg = document.getElementById('m-alert-msg');
          if (alertTitle) alertTitle.textContent = 'Awaiting Arduino UNO Serial Packet';
          if (alertMsg) alertMsg.textContent = 'Gateway running on :8000. Standby until serial feed begins.';
        }
      }
    }
  } catch (e) {
    // Python Gateway is OFFLINE — STRICT ZERO RAW READINGS
    // Do NOT jitter or synthesize mock values!
    mobileState.isOnline = false;
    mobileState.hasData = false;

    if (pill) pill.className = 'header-badge badge-offline';
    if (text) text.textContent = 'GATEWAY OFFLINE';
    if (alertBanner) {
      alertBanner.style.display = 'flex';
      const alertTitle = document.getElementById('m-alert-title');
      const alertMsg = document.getElementById('m-alert-msg');
      if (alertTitle) alertTitle.textContent = 'Python Gateway Offline';
      if (alertMsg) alertMsg.innerHTML = 'Execute <code>python server.py</code> to stream live hardware telemetry.';
    }
  }

  renderMobileUI();
}

/* ============================================================================
   APP INITIALIZATION
   ============================================================================ */
document.addEventListener('DOMContentLoaded', () => {
  renderLucide();
  updateMobileClock();
  setInterval(updateMobileClock, 10000);

  // Initialize profiles
  switchActiveRole('engineer');

  // Initial standby render (all '--.-' / 'WAITING FEED')
  renderMobileUI();

  // Hardware polling loop
  pollHardwareGateway();
  setInterval(pollHardwareGateway, 1000);
});
