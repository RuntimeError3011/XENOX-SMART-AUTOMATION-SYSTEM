import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  SafeAreaView,
  StatusBar,
  TextInput,
  Vibration,
  Platform
} from 'react-native';
import Svg, { Circle } from 'react-native-svg';

export default function App() {
  const [activeTab, setActiveTab] = useState('overview'); // 'overview' | 'climate' | 'lighting' | 'profiles' | 'settings'
  const [gatewayUrl, setGatewayUrl] = useState('http://192.168.1.10:8000');
  const [hasData, setHasData] = useState(false);
  const [isHardwareConnected, setIsHardwareConnected] = useState(false);
  const [serialPort, setSerialPort] = useState('--');

  // Sensors (null by default — NO mock numbers before python executes)
  const [temp, setTemp] = useState(null);
  const [humidity, setHumidity] = useState(null);
  const [lightPct, setLightPct] = useState(null);
  const daylightPct = lightPct === null ? null : 100 - lightPct;
  const [distanceCm, setDistanceCm] = useState(null);
  const [pirMotion, setPirMotion] = useState(false);
  const [lastMotionTime, setLastMotionTime] = useState('Awaiting feed');

  // Relays
  const [fanActive, setFanActive] = useState(false);
  const [fanMode, setFanMode] = useState('auto'); // 'auto' | 'manual'
  const [lampActive, setLampActive] = useState(false);
  const [lampMode, setLampMode] = useState('auto'); // 'auto' | 'manual'

  // Thresholds & Preferences
  const [thresholdTemp, setThresholdTemp] = useState(25.0);
  const [thresholdLight, setThresholdLight] = useState(40);
  const [activeZone, setActiveZone] = useState('hotel');
  const [tempUnit, setTempUnit] = useState('C'); // 'C' | 'F'
  const [pingResult, setPingResult] = useState(null);

  // Profiles
  const [activeRole, setActiveRole] = useState('engineer');
  const roles = {
    engineer: {
      name: 'Marcus Vance, PE',
      title: 'Chief Facility Engineer',
      tier: 'TIER 1 · FULL ACCESS',
      zones: 'Hotel · Hospital · All Plants'
    },
    hospital: {
      name: 'Dr. Sarah Adams, MD',
      title: 'Hospital Ward Supervisor',
      tier: 'TIER 2 · CLINICAL CARE',
      zones: 'Hospital Ward 3B · ICU'
    },
    hotel: {
      name: 'Elena Rostova',
      title: 'Hotel Operations Manager',
      tier: 'TIER 2 · GUEST AMENITY',
      zones: 'Hotel Suites 401-420'
    },
    auditor: {
      name: 'David Chen, CEM',
      title: 'Energy & ESG Auditor',
      tier: 'TIER 3 · VIEW-ONLY',
      zones: 'All Facility Meters'
    }
  };

  // Autonomous Control Logic (only runs when real data exists)
  useEffect(() => {
    if (!hasData) return;
    if (fanMode === 'auto' && temp !== null) {
      setFanActive(temp >= thresholdTemp);
    }
  }, [temp, thresholdTemp, fanMode, hasData]);

  useEffect(() => {
    if (!hasData) return;
    if (lampMode === 'auto' && lightPct !== null) {
      setLampActive(pirMotion && lightPct < thresholdLight);
    }
  }, [pirMotion, lightPct, thresholdLight, lampMode, hasData]);

  // Hardware Gateway Polling (every 1.0s)
  useEffect(() => {
    const pollInterval = setInterval(async () => {
      try {
        const res = await fetch(`${gatewayUrl}/api/status`);
        if (res.ok) {
          const data = await res.json();
          setIsHardwareConnected(data.hardware_connected);
          if (data.serial_port) setSerialPort(data.serial_port);

          if (data.has_data === true || (data.temp !== null && data.temp !== undefined)) {
            setHasData(true);
            if (data.temp !== null && data.temp !== undefined) setTemp(data.temp);
            if (data.hum !== null && data.hum !== undefined) setHumidity(data.hum);
            if (data.light !== null && data.light !== undefined) setLightPct(data.light);
            if (data.dist !== null && data.dist !== undefined) setDistanceCm(data.dist);
            if (data.motion !== undefined) {
              setPirMotion(Boolean(data.motion));
              if (data.motion) setLastMotionTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
            }
            if (data.fan !== undefined) setFanActive(Boolean(data.fan));
            if (data.lamp !== undefined) setLampActive(Boolean(data.lamp));
          } else {
            setHasData(false);
          }
        }
      } catch (e) {
        // STRICT ZERO READINGS: Do not synthesize or jitter mock readings!
        setHasData(false);
        setIsHardwareConnected(false);
      }
    }, 1000);

    return () => clearInterval(pollInterval);
  }, [gatewayUrl]);

  const triggerHaptic = (ms = 20) => {
    if (Platform.OS !== 'web') {
      try { Vibration.vibrate(ms); } catch (e) {}
    }
  };

  const apiPost = async (endpoint, payload) => {
    try {
      await fetch(`${gatewayUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    } catch (e) {}
  };

  const toggleFanPower = () => {
    triggerHaptic(25);
    const nextState = !fanActive;
    if (fanMode === 'auto') setFanMode('manual');
    setFanActive(nextState);
    apiPost('/api/relay', { appliance: 'fan', state: nextState });
  };

  const toggleFanMode = () => {
    triggerHaptic(20);
    const nextMode = fanMode === 'auto' ? 'manual' : 'auto';
    setFanMode(nextMode);
    apiPost('/api/mode', { mode: nextMode });
  };

  const toggleLampPower = () => {
    triggerHaptic(25);
    const nextState = !lampActive;
    if (lampMode === 'auto') setLampMode('manual');
    setLampActive(nextState);
    apiPost('/api/relay', { appliance: 'lamp', state: nextState });
  };

  const toggleLampMode = () => {
    triggerHaptic(20);
    const nextMode = lampMode === 'auto' ? 'manual' : 'auto';
    setLampMode(nextMode);
    apiPost('/api/mode', { mode: nextMode });
  };

  const selectZone = (zone) => {
    triggerHaptic(15);
    setActiveZone(zone);
    if (zone === 'hotel') setThresholdTemp(25.0);
    else if (zone === 'hospital') setThresholdTemp(23.0);
    else if (zone === 'office') setThresholdTemp(22.5);
    apiPost('/api/zone', { zone });
  };

  const testPing = async () => {
    triggerHaptic(20);
    const t0 = Date.now();
    try {
      const res = await fetch(`${gatewayUrl}/api/status`);
      const latency = Date.now() - t0;
      if (res.ok) {
        setPingResult(`Connected (${latency} ms)`);
      } else {
        setPingResult(`HTTP ${res.status}`);
      }
    } catch (e) {
      setPingResult('Connection Failed (Offline)');
    }
  };

  // Circular gauge circumference
  const CIRCUMFERENCE = 213.6;
  const tempValNum = temp !== null ? temp : 0;
  const tempPct = hasData ? Math.max(0, Math.min(1, (tempValNum - 15) / 25)) : 0;
  const tempOffset = CIRCUMFERENCE - (CIRCUMFERENCE * tempPct);

  const humValNum = humidity !== null ? humidity : 0;
  const humPct = hasData ? Math.max(0, Math.min(1, humValNum / 100)) : 0;
  const humOffset = CIRCUMFERENCE - (CIRCUMFERENCE * humPct);

  const displayTemp = temp !== null
    ? (tempUnit === 'F' ? (temp * 1.8 + 32).toFixed(1) : temp.toFixed(1))
    : '--.-';

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="light-content" backgroundColor="#060b16" />

      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.brandTitle}>XENOX</Text>
          <Text style={styles.brandSub}>FACILITY ANDROID BMS</Text>
        </View>
        <TouchableOpacity
          style={[styles.onlinePill, hasData && styles.onlinePillHw]}
          onPress={() => setActiveTab('settings')}
        >
          <View style={[styles.statusDot, hasData && styles.greenDotHw]} />
          <Text style={styles.onlineText}>
            {hasData ? (isHardwareConnected ? 'ARDUINO LIVE' : 'GATEWAY LIVE') : 'GATEWAY OFFLINE'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Main Content Views */}
      <ScrollView contentContainerStyle={styles.scrollContent}>

        {/* ============================================================= */}
        {/* TAB 1: OVERVIEW                                               */}
        {/* ============================================================= */}
        {activeTab === 'overview' && (
          <View>
            {/* Zone Selector Chips */}
            <View style={styles.zoneScroll}>
              <TouchableOpacity
                style={[styles.zoneChip, activeZone === 'hotel' && styles.zoneChipActive]}
                onPress={() => selectZone('hotel')}
              >
                <Text style={[styles.zoneChipText, activeZone === 'hotel' && styles.zoneChipTextActive]}>🏨 Hotel Suite</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.zoneChip, activeZone === 'hospital' && styles.zoneChipActive]}
                onPress={() => selectZone('hospital')}
              >
                <Text style={[styles.zoneChipText, activeZone === 'hospital' && styles.zoneChipTextActive]}>🏥 Hospital Ward</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.zoneChip, activeZone === 'office' && styles.zoneChipActive]}
                onPress={() => selectZone('office')}
              >
                <Text style={[styles.zoneChipText, activeZone === 'office' && styles.zoneChipTextActive]}>🏢 Corporate Conf</Text>
              </TouchableOpacity>
            </View>

            {/* Offline Alert Banner */}
            {!hasData && (
              <View style={styles.offlineBanner}>
                <Text style={styles.offlineBannerTitle}>⚠️ Python Gateway Offline</Text>
                <Text style={styles.offlineBannerText}>
                  No raw readings are shown until Python server executes. Run 'python server.py' to stream live telemetry.
                </Text>
              </View>
            )}

            {/* Environment Overview */}
            <Text style={styles.sectionTitle}>Environment Overview (DHT11)</Text>
            <View style={styles.card}>
              <View style={styles.dualGaugeRow}>
                {/* Temp Gauge */}
                <View style={styles.gaugeBox}>
                  <Svg width={90} height={90} viewBox="0 0 90 90">
                    <Circle cx="45" cy="45" r="34" stroke="#162744" strokeWidth="8" fill="none" />
                    <Circle
                      cx="45" cy="45" r="34"
                      stroke="#00f0ff" strokeWidth="8" fill="none"
                      strokeDasharray={`${CIRCUMFERENCE}`}
                      strokeDashoffset={tempOffset}
                      strokeLinecap="round"
                      transform="rotate(-90 45 45)"
                    />
                  </Svg>
                  <View style={styles.gaugeTextOverlay}>
                    <Text style={styles.gaugeVal}>{displayTemp}°{tempUnit}</Text>
                    <Text style={styles.gaugeLabel}>{hasData ? 'Temp: Optimal' : 'STANDBY'}</Text>
                  </View>
                </View>

                {/* Hum Gauge */}
                <View style={styles.gaugeBox}>
                  <Svg width={90} height={90} viewBox="0 0 90 90">
                    <Circle cx="45" cy="45" r="34" stroke="#162744" strokeWidth="8" fill="none" />
                    <Circle
                      cx="45" cy="45" r="34"
                      stroke="#00f59b" strokeWidth="8" fill="none"
                      strokeDasharray={`${CIRCUMFERENCE}`}
                      strokeDashoffset={humOffset}
                      strokeLinecap="round"
                      transform="rotate(-90 45 45)"
                    />
                  </Svg>
                  <View style={styles.gaugeTextOverlay}>
                    <Text style={[styles.gaugeVal, { color: '#00f59b' }]}>{hasData ? `${Math.round(humidity)}%` : '--%'}</Text>
                    <Text style={styles.gaugeLabel}>{hasData ? 'Hum: Normal' : 'STANDBY'}</Text>
                  </View>
                </View>
              </View>
            </View>

            {/* Security & Proximity */}
            <Text style={styles.sectionTitle}>Security &amp; Proximity (HC-SR04 &amp; PIR)</Text>
            <View style={styles.card}>
              <View style={styles.proximityRow}>
                <View style={styles.statBubble}>
                  <Text style={styles.bubbleTitle}>DOORWAY CLEARANCE</Text>
                  <Text style={styles.bubbleVal}>{hasData ? `${Math.round(distanceCm)} cm` : '-- cm'}</Text>
                  <Text style={hasData && distanceCm > 50 ? styles.statusClear : styles.statusStandby}>
                    {hasData ? (distanceCm > 50 ? '✓ Entry Clear' : '⚠ Approach') : 'WAITING FEED'}
                  </Text>
                </View>

                <View style={styles.statBubble}>
                  <Text style={styles.bubbleTitle}>MOTION OCCUPANCY</Text>
                  <Text style={[styles.bubbleVal, { color: hasData && pirMotion ? '#ffaa00' : '#00f59b' }]}>
                    {hasData ? (pirMotion ? 'OCCUPIED' : 'VACANT') : 'STANDBY'}
                  </Text>
                  <Text style={styles.lastMotionText}>Last: {lastMotionTime}</Text>
                </View>
              </View>
            </View>

            {/* Controls & Automation */}
            <Text style={styles.sectionTitle}>Controls &amp; Automation (2-Ch Relays)</Text>
            <View style={styles.card}>
              {/* Fan Relay Row */}
              <View style={[styles.relayRow, fanActive && styles.relayRowActiveFan]}>
                <View style={styles.relayInfoCol}>
                  <Text style={styles.relayName}>Climate Fan / FCU (CH1 · D8)</Text>
                  <Text style={styles.relayStatusText}>
                    {fanActive ? 'Active · 3.5W (2400 RPM)' : 'Standby · 0W'}
                  </Text>
                </View>
                <View style={styles.relayBtnRow}>
                  <TouchableOpacity style={styles.modePill} onPress={toggleFanMode}>
                    <Text style={styles.modePillText}>{fanMode.toUpperCase()}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.powerBtn, fanActive && styles.powerBtnActiveFan]}
                    onPress={toggleFanPower}
                  >
                    <Text style={styles.powerBtnText}>PWR</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Lamp Relay Row */}
              <View style={[styles.relayRow, lampActive && styles.relayRowActiveLamp]}>
                <View style={styles.relayInfoCol}>
                  <Text style={styles.relayName}>Room Lighting (CH2 · D9)</Text>
                  <Text style={styles.relayStatusText}>
                    {lampActive ? 'Illuminated · 0.5W (60 LM)' : 'Standby · 0W'}
                  </Text>
                </View>
                <View style={styles.relayBtnRow}>
                  <TouchableOpacity style={styles.modePill} onPress={toggleLampMode}>
                    <Text style={styles.modePillText}>{lampMode.toUpperCase()}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.powerBtn, lampActive && styles.powerBtnActiveLamp]}
                    onPress={toggleLampPower}
                  >
                    <Text style={styles.powerBtnText}>PWR</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </View>
        )}

        {/* ============================================================= */}
        {/* TAB 2: CLIMATE                                                */}
        {/* ============================================================= */}
        {activeTab === 'climate' && (
          <View>
            <Text style={styles.sectionTitle}>Ventilation &amp; Climate Unit</Text>
            <View style={[styles.card, { alignItems: 'center', paddingVertical: 24 }]}>
              <View style={[styles.largeOrb, fanActive && styles.largeOrbActiveFan]}>
                <Text style={{ fontSize: 36, color: '#00f0ff' }}>🌀</Text>
              </View>
              <Text style={styles.cardHeroTitle}>{fanActive ? 'FAN ENERGIZED (ON)' : 'FAN DE-ENERGIZED (OFF)'}</Text>
              <Text style={styles.cardHeroSub}>Relay Channel 1 · Pin D8</Text>

              <View style={styles.metricsTripleRow}>
                <View style={styles.metricCell}>
                  <Text style={styles.metricSub}>ROOM TEMP</Text>
                  <Text style={styles.metricVal}>{displayTemp}°{tempUnit}</Text>
                </View>
                <View style={styles.metricCell}>
                  <Text style={styles.metricSub}>POWER DRAW</Text>
                  <Text style={styles.metricVal}>{fanActive ? '3.5 W' : '0 W'}</Text>
                </View>
                <View style={styles.metricCell}>
                  <Text style={styles.metricSub}>COOL SETPOINT</Text>
                  <Text style={styles.metricVal}>{thresholdTemp}°C</Text>
                </View>
              </View>
            </View>

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity style={styles.btnOutline} onPress={toggleFanMode}>
                <Text style={styles.btnOutlineText}>MODE: {fanMode.toUpperCase()}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.btnPrimary} onPress={toggleFanPower}>
                <Text style={styles.btnPrimaryText}>MANUAL TOGGLE</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* ============================================================= */}
        {/* TAB 3: LIGHTING                                               */}
        {/* ============================================================= */}
        {activeTab === 'lighting' && (
          <View>
            <Text style={styles.sectionTitle}>Zone Lighting &amp; Natural Light</Text>
            <View style={[styles.card, { alignItems: 'center', paddingVertical: 24 }]}>
              <View style={[styles.largeOrb, lampActive && styles.largeOrbActiveLamp]}>
                <Text style={{ fontSize: 36, color: '#ffaa00' }}>💡</Text>
              </View>
              <Text style={styles.cardHeroTitle}>{lampActive ? 'LIGHTING ENERGIZED (ON)' : 'LIGHTING OFF'}</Text>
              <Text style={styles.cardHeroSub}>Relay Channel 2 · Pin D9</Text>

              <View style={styles.metricsTripleRow}>
                <View style={styles.metricCell}>
                  <Text style={styles.metricSub}>DAYLIGHT (LDR)</Text>
                  <Text style={styles.metricVal}>{hasData && daylightPct !== null ? `${Math.round(daylightPct)}%` : '--%'}</Text>
                </View>
                <View style={styles.metricCell}>
                  <Text style={styles.metricSub}>ILLUMINANCE</Text>
                  <Text style={styles.metricVal}>{hasData && daylightPct !== null ? `${Math.round(daylightPct * 10)} lx` : '-- lx'}</Text>
                </View>
                <View style={styles.metricCell}>
                  <Text style={styles.metricSub}>OCCUPANCY</Text>
                  <Text style={styles.metricVal}>{hasData ? (pirMotion ? 'YES' : 'NO') : '--'}</Text>
                </View>
              </View>
            </View>

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <TouchableOpacity style={styles.btnOutline} onPress={toggleLampMode}>
                <Text style={styles.btnOutlineText}>MODE: {lampMode.toUpperCase()}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.btnPrimary} onPress={toggleLampPower}>
                <Text style={styles.btnPrimaryText}>MANUAL TOGGLE</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* ============================================================= */}
        {/* TAB 4: PROFILES & LOGIN                                       */}
        {/* ============================================================= */}
        {activeTab === 'profiles' && (
          <View>
            <Text style={styles.sectionTitle}>User Profile &amp; Role Access</Text>
            
            {/* Active User Hero Card */}
            <View style={styles.profileCard}>
              <View style={styles.profileHeroRow}>
                <View style={styles.avatarCircle}>
                  <Text style={styles.avatarInitials}>{roles[activeRole].name.split(' ').map(n => n[0]).join('')}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.profileName}>{roles[activeRole].name}</Text>
                  <Text style={styles.profileRole}>{roles[activeRole].title}</Text>
                  <Text style={styles.profileTier}>{roles[activeRole].tier}</Text>
                </View>
              </View>

              <View style={styles.profileMetaBox}>
                <Text style={styles.metaSub}>ASSIGNED FACILITY ZONES</Text>
                <Text style={styles.metaMain}>{roles[activeRole].zones}</Text>
              </View>
            </View>

            <Text style={[styles.sectionTitle, { marginTop: 16 }]}>Switch Active Facility Role</Text>
            {Object.keys(roles).map((key) => (
              <TouchableOpacity
                key={key}
                style={[styles.roleSelectCard, activeRole === key && styles.roleSelectCardActive]}
                onPress={() => {
                  triggerHaptic(20);
                  setActiveRole(key);
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.roleSelectTitle}>{roles[key].title}</Text>
                  <Text style={styles.roleSelectName}>{roles[key].name}</Text>
                </View>
                <View style={[styles.roleRadio, activeRole === key && styles.roleRadioActive]} />
              </TouchableOpacity>
            ))}
          </View>
        )}

        {/* ============================================================= */}
        {/* TAB 5: SETTINGS                                               */}
        {/* ============================================================= */}
        {activeTab === 'settings' && (
          <View>
            <Text style={styles.sectionTitle}>Python Gateway Link</Text>
            <View style={styles.card}>
              <Text style={styles.inputLabel}>SERVER ADDRESS (server.py)</Text>
              <TextInput
                style={styles.textInput}
                value={gatewayUrl}
                onChangeText={setGatewayUrl}
                placeholder="http://192.168.1.10:8000"
                placeholderTextColor="#4d607b"
                autoCapitalize="none"
              />
              <TouchableOpacity style={styles.btnPrimary} onPress={testPing}>
                <Text style={styles.btnPrimaryText}>TEST PING GATEWAY</Text>
              </TouchableOpacity>

              {pingResult && (
                <View style={styles.pingBox}>
                  <Text style={styles.pingText}>{pingResult}</Text>
                </View>
              )}
            </View>

            <Text style={[styles.sectionTitle, { marginTop: 16 }]}>Hardware &amp; Bus Diagnostics</Text>
            <View style={styles.card}>
              <View style={styles.diagRow}>
                <Text style={styles.diagLabel}>Microcontroller</Text>
                <Text style={styles.diagVal}>Arduino UNO (ATmega328P)</Text>
              </View>
              <View style={styles.diagRow}>
                <Text style={styles.diagLabel}>Serial Bus Port</Text>
                <Text style={[styles.diagVal, { color: '#00f0ff' }]}>{serialPort} (9600 Baud)</Text>
              </View>
              <View style={styles.diagRow}>
                <Text style={styles.diagLabel}>Relay Architecture</Text>
                <Text style={styles.diagVal}>Active-LOW (Pins D8, D9)</Text>
              </View>
            </View>

            <Text style={[styles.sectionTitle, { marginTop: 16 }]}>Preferences</Text>
            <View style={styles.card}>
              <View style={styles.diagRow}>
                <Text style={styles.diagLabel}>Temperature Unit</Text>
                <TouchableOpacity
                  style={styles.unitToggleBtn}
                  onPress={() => {
                    triggerHaptic(15);
                    setTempUnit(tempUnit === 'C' ? 'F' : 'C');
                  }}
                >
                  <Text style={styles.unitToggleText}>°{tempUnit} (Tap to switch)</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        )}

      </ScrollView>

      {/* 5 Bottom Navigation Tabs */}
      <View style={styles.bottomNav}>
        <TouchableOpacity
          style={[styles.navItem, activeTab === 'overview' && styles.navItemActive]}
          onPress={() => { triggerHaptic(15); setActiveTab('overview'); }}
        >
          <Text style={[styles.navIcon, activeTab === 'overview' && styles.navTextActive]}>⊞</Text>
          <Text style={[styles.navText, activeTab === 'overview' && styles.navTextActive]}>Overview</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navItem, activeTab === 'climate' && styles.navItemActive]}
          onPress={() => { triggerHaptic(15); setActiveTab('climate'); }}
        >
          <Text style={[styles.navIcon, activeTab === 'climate' && styles.navTextActive]}>🌀</Text>
          <Text style={[styles.navText, activeTab === 'climate' && styles.navTextActive]}>Climate</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navItem, activeTab === 'lighting' && styles.navItemActive]}
          onPress={() => { triggerHaptic(15); setActiveTab('lighting'); }}
        >
          <Text style={[styles.navIcon, activeTab === 'lighting' && styles.navTextActive]}>💡</Text>
          <Text style={[styles.navText, activeTab === 'lighting' && styles.navTextActive]}>Lighting</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navItem, activeTab === 'profiles' && styles.navItemActive]}
          onPress={() => { triggerHaptic(15); setActiveTab('profiles'); }}
        >
          <Text style={[styles.navIcon, activeTab === 'profiles' && styles.navTextActive]}>👤</Text>
          <Text style={[styles.navText, activeTab === 'profiles' && styles.navTextActive]}>Profiles</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.navItem, activeTab === 'settings' && styles.navItemActive]}
          onPress={() => { triggerHaptic(15); setActiveTab('settings'); }}
        >
          <Text style={[styles.navIcon, activeTab === 'settings' && styles.navTextActive]}>⚙️</Text>
          <Text style={[styles.navText, activeTab === 'settings' && styles.navTextActive]}>Settings</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#060b16' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0, 240, 255, 0.2)',
    backgroundColor: '#081020'
  },
  brandTitle: { fontSize: 20, fontWeight: '700', color: '#fff', letterSpacing: 1 },
  brandSub: { fontSize: 10, color: '#00f0ff', letterSpacing: 0.5 },
  onlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 51, 102, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 51, 102, 0.4)'
  },
  onlinePillHw: {
    backgroundColor: 'rgba(0, 245, 155, 0.1)',
    borderColor: 'rgba(0, 245, 155, 0.4)'
  },
  statusDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#ff3366', marginRight: 6 },
  greenDotHw: { backgroundColor: '#00f59b' },
  onlineText: { fontSize: 10, fontWeight: '700', color: '#fff' },

  scrollContent: { padding: 16, paddingBottom: 90 },
  offlineBanner: {
    padding: 12,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 51, 102, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 51, 102, 0.4)',
    marginBottom: 14
  },
  offlineBannerTitle: { color: '#ff88a3', fontWeight: '700', fontSize: 13, marginBottom: 2 },
  offlineBannerText: { color: '#f0f6fc', fontSize: 11, lineHeight: 15 },

  zoneScroll: { flexDirection: 'row', marginBottom: 12 },
  zoneChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: '#0c162a',
    marginRight: 8,
    borderWidth: 1,
    borderColor: '#1f3050'
  },
  zoneChipActive: { backgroundColor: 'rgba(0, 240, 255, 0.15)', borderColor: '#00f0ff' },
  zoneChipText: { color: '#8b9bb4', fontSize: 11 },
  zoneChipTextActive: { color: '#fff', fontWeight: '600' },

  sectionTitle: { fontSize: 11, fontWeight: '700', color: '#00f0ff', marginBottom: 6, letterSpacing: 0.5 },
  card: {
    backgroundColor: '#0c162a',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#1f3050',
    padding: 14,
    marginBottom: 14
  },
  dualGaugeRow: { flexDirection: 'row', justifyContent: 'space-around' },
  gaugeBox: { alignItems: 'center', justifyContent: 'center' },
  gaugeTextOverlay: { position: 'absolute', alignItems: 'center' },
  gaugeVal: { fontSize: 18, fontWeight: '700', color: '#fff' },
  gaugeLabel: { fontSize: 9, color: '#8b9bb4', marginTop: 2 },

  proximityRow: { flexDirection: 'row', gap: 10 },
  statBubble: {
    flex: 1,
    backgroundColor: '#060b16',
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#1f3050',
    alignItems: 'center'
  },
  bubbleTitle: { fontSize: 9, color: '#8b9bb4', fontWeight: '600' },
  bubbleVal: { fontSize: 20, fontWeight: '700', color: '#fff', marginVertical: 4 },
  statusClear: { fontSize: 10, color: '#00f59b', fontWeight: '600' },
  statusStandby: { fontSize: 10, color: '#8b9bb4', fontWeight: '600' },
  lastMotionText: { fontSize: 9, color: '#4d607b' },

  relayRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.05)'
  },
  relayRowActiveFan: { backgroundColor: 'rgba(0, 240, 255, 0.05)', borderRadius: 8 },
  relayRowActiveLamp: { backgroundColor: 'rgba(255, 170, 0, 0.05)', borderRadius: 8 },
  relayInfoCol: { flex: 1 },
  relayName: { fontSize: 13, fontWeight: '700', color: '#fff' },
  relayStatusText: { fontSize: 10, color: '#8b9bb4', marginTop: 2 },
  relayBtnRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modePill: {
    backgroundColor: '#060b16',
    borderWidth: 1,
    borderColor: '#00f0ff',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10
  },
  modePillText: { fontSize: 9, color: '#00f0ff', fontWeight: '700' },
  powerBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#162744',
    alignItems: 'center',
    justifyContent: 'center'
  },
  powerBtnActiveFan: { backgroundColor: '#00f0ff' },
  powerBtnActiveLamp: { backgroundColor: '#ffaa00' },
  powerBtnText: { fontSize: 9, fontWeight: '700', color: '#fff' },

  largeOrb: {
    width: 80,
    height: 80,
    borderRadius: 40,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: 'rgba(0, 240, 255, 0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10
  },
  largeOrbActiveFan: { borderColor: '#00f0ff', backgroundColor: 'rgba(0,240,255,0.1)' },
  largeOrbActiveLamp: { borderColor: '#ffaa00', backgroundColor: 'rgba(255,170,0,0.1)' },
  cardHeroTitle: { fontSize: 18, fontWeight: '700', color: '#fff' },
  cardHeroSub: { fontSize: 10, color: '#8b9bb4', marginTop: 2 },
  metricsTripleRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    width: '100%',
    marginTop: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)'
  },
  metricCell: { alignItems: 'center' },
  metricSub: { fontSize: 9, color: '#8b9bb4' },
  metricVal: { fontSize: 16, fontWeight: '700', color: '#fff', marginTop: 2 },

  btnOutline: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#00f0ff',
    alignItems: 'center'
  },
  btnOutlineText: { color: '#00f0ff', fontWeight: '700', fontSize: 11 },
  btnPrimary: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#00f0ff',
    alignItems: 'center'
  },
  btnPrimaryText: { color: '#040810', fontWeight: '700', fontSize: 11 },

  profileCard: {
    backgroundColor: '#0c162a',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#00f0ff',
    padding: 16,
    marginBottom: 12
  },
  profileHeroRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatarCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#00f0ff',
    alignItems: 'center',
    justifyContent: 'center'
  },
  avatarInitials: { fontSize: 18, fontWeight: '700', color: '#040810' },
  profileName: { fontSize: 16, fontWeight: '700', color: '#fff' },
  profileRole: { fontSize: 11, color: '#8b9bb4', marginTop: 1 },
  profileTier: { fontSize: 10, color: '#00f59b', fontWeight: '700', marginTop: 3 },
  profileMetaBox: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.08)'
  },
  metaSub: { fontSize: 9, color: '#8b9bb4' },
  metaMain: { fontSize: 12, color: '#fff', fontWeight: '600', marginTop: 2 },

  roleSelectCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    backgroundColor: '#0c162a',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#1f3050',
    marginBottom: 8
  },
  roleSelectCardActive: { borderColor: '#00f0ff', backgroundColor: 'rgba(0,240,255,0.08)' },
  roleSelectTitle: { fontSize: 13, fontWeight: '700', color: '#fff' },
  roleSelectName: { fontSize: 11, color: '#8b9bb4', marginTop: 2 },
  roleRadio: { width: 16, height: 16, borderRadius: 8, borderWidth: 1, borderColor: '#4d607b' },
  roleRadioActive: { backgroundColor: '#00f0ff', borderColor: '#00f0ff' },

  inputLabel: { fontSize: 9, color: '#8b9bb4', fontWeight: '700', marginBottom: 6 },
  textInput: {
    backgroundColor: '#060b16',
    borderWidth: 1,
    borderColor: '#00f0ff',
    borderRadius: 8,
    padding: 10,
    color: '#fff',
    fontSize: 13,
    marginBottom: 10
  },
  pingBox: {
    marginTop: 10,
    padding: 8,
    backgroundColor: '#060b16',
    borderRadius: 6,
    alignItems: 'center'
  },
  pingText: { color: '#00f59b', fontSize: 11, fontWeight: '600' },
  diagRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.05)'
  },
  diagLabel: { fontSize: 12, color: '#8b9bb4' },
  diagVal: { fontSize: 12, color: '#fff', fontWeight: '600' },
  unitToggleBtn: { backgroundColor: '#162744', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6 },
  unitToggleText: { color: '#00f0ff', fontSize: 11, fontWeight: '700' },

  bottomNav: {
    flexDirection: 'row',
    backgroundColor: '#060b16',
    borderTopWidth: 1,
    borderTopColor: 'rgba(0, 240, 255, 0.2)',
    paddingVertical: 8,
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0
  },
  navItem: { flex: 1, alignItems: 'center' },
  navItemActive: {},
  navIcon: { fontSize: 16, color: '#4d607b' },
  navText: { fontSize: 9, color: '#4d607b', marginTop: 2 },
  navTextActive: { color: '#00f0ff', fontWeight: '700' }
});
