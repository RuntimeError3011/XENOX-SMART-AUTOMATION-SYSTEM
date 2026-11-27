"""
============================================================================
XENOX SMART AUTOMATION SYSTEM — UNIFIED HARDWARE GATEWAY & HTTP SERVER
============================================================================
Bridges physical Arduino UNO (over USB Serial at 9600 baud) with:
1. Desktop Facility Management Dashboard (index.html)
2. Mobile Smartphone Application (mobile/index.html & mobile-app/)

Strict Rules:
- Baud Rate: 9600 Baud for Arduino UNO.
- Does NOT send fake/raw readings when offline or before real hardware data arrives.
- Tracks `server_online: True`, `hardware_connected: bool`, and `has_data: bool`.
- Thread-safe non-blocking command queue (avoids deadlocks when web buttons are clicked).
============================================================================
"""

import sys
import os
import json
import time
import queue
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

BAUD_RATE = 9600

SERIAL_AVAILABLE = False
try:
    import serial
    import serial.tools.list_ports
    SERIAL_AVAILABLE = True
except ImportError:
    pass

# Unified Global State (Starts with None so no dummy readings are displayed before execution)
xenox_state = {
    "server_online": True,
    "hardware_connected": False,
    "has_data": False,
    "serial_port": None,
    "temp": None,
    "hum": None,
    "light": None,
    "dist": None,
    "motion": None,
    "fan": False,
    "lamp": False,
    "fan_mode": "auto",   # per relay: auto follows setpoints, manual holds the switch
    "lamp_mode": "auto",
    "mode": "auto",       # auto only when BOTH relays are in auto
    "occupied": False,
    "hold_remaining": 0,
    "active_zone": "hotel",
    "thresholds": {
        "temp": 25.0,
        "light": 40,
        "dist": 50,
        "pirTimeout": 30
    },
    "last_update": time.time(),
    "packets_received": 0,
    "server_uptime_start": time.time()
}

event_history = []
arduino_serial = None
state_lock = threading.Lock()
serial_cmd_queue = queue.Queue()
# Kept off the JSON payload. Telemetry must not clobber these.
runtime = {
    "motion_hold_until": 0.0,
    "thresholds_dirty": True,
    "last_threshold_push": 0.0,
}

def as_bool(value):
    if isinstance(value, str):
        return value.strip().lower() in ("1", "true", "on", "yes")
    return bool(value)

def refresh_master_mode_locked():
    both_auto = xenox_state["fan_mode"] == "auto" and xenox_state["lamp_mode"] == "auto"
    xenox_state["mode"] = "auto" if both_auto else "manual"

def refresh_hold_locked():
    remaining = max(0.0, runtime["motion_hold_until"] - time.time())
    xenox_state["hold_remaining"] = round(remaining, 1)
    xenox_state["occupied"] = remaining > 0.05

def note_motion_locked(motion_now):
    xenox_state["motion"] = bool(motion_now)
    if motion_now:
        timeout = float(xenox_state["thresholds"].get("pirTimeout") or 30)
        runtime["motion_hold_until"] = time.time() + timeout
    refresh_hold_locked()

def recompute_auto_outputs_locked():
    """Apply setpoints to relays that are still in auto. Manual channels stay as switched."""
    refresh_hold_locked()
    thresholds = xenox_state["thresholds"]
    if xenox_state["fan_mode"] == "auto" and xenox_state["temp"] is not None:
        xenox_state["fan"] = float(xenox_state["temp"]) >= float(thresholds["temp"])
    if xenox_state["lamp_mode"] == "auto" and xenox_state["light"] is not None:
        dark = float(xenox_state["light"]) < float(thresholds["light"])
        xenox_state["lamp"] = bool(xenox_state["occupied"]) and dark
    refresh_master_mode_locked()

def mark_thresholds_dirty():
    runtime["thresholds_dirty"] = True

def push_thresholds_if_due(ser):
    """Send the latest setpoints once. Slider drags must not flood the 64-byte UART buffer."""
    if ser is None or not getattr(ser, "is_open", False):
        return
    with state_lock:
        if not runtime["thresholds_dirty"]:
            return
        now = time.time()
        if now - runtime["last_threshold_push"] < 0.25:
            return
        thresholds = dict(xenox_state["thresholds"])
        runtime["thresholds_dirty"] = False
        runtime["last_threshold_push"] = now
    commands = [
        f"SET_TEMP:{thresholds['temp']}",
        f"SET_LIGHT:{int(float(thresholds['light']))}",
        f"SET_DIST:{int(float(thresholds['dist']))}",
        f"SET_PIR:{int(float(thresholds['pirTimeout']))}",
    ]
    try:
        for cmd in commands:
            ser.write((cmd + "\n").encode("utf-8"))
            print(f"[XENOX Gateway] Transmitted to Arduino: {cmd}")
        ser.flush()
    except Exception as e:
        runtime["thresholds_dirty"] = True
        print(f"[XENOX Gateway] Threshold write error: {e}")

def log_server_event(source, condition, action):
    with state_lock:
        t_str = time.strftime("%H:%M:%S")
        event_history.insert(0, {
            "time": t_str,
            "source": source,
            "condition": condition,
            "action": action
        })
        if len(event_history) > 100:
            event_history.pop()

def find_arduino_port():
    if not SERIAL_AVAILABLE:
        return None
    try:
        ports = list(serial.tools.list_ports.comports())
        for p in ports:
            desc = p.description.lower()
            if any(keyword in desc for keyword in ["arduino", "ch340", "usb-serial", "cp210", "ftdi", "uno"]):
                return p.device
        if ports:
            return ports[0].device
    except Exception:
        pass
    return None

def send_arduino_command(cmd_str):
    """Puts a command into the non-blocking thread-safe queue. NEVER blocks the HTTP server."""
    try:
        serial_cmd_queue.put_nowait(cmd_str)
        return True
    except Exception as e:
        print(f"[XENOX Gateway] Command queue error: {e}")
        return False

def serial_worker():
    global arduino_serial, xenox_state
    
    port = find_arduino_port()
    if SERIAL_AVAILABLE and port:
        try:
            print(f"[XENOX Gateway] Connecting to Arduino UNO on {port} ({BAUD_RATE} baud)...")
            arduino_serial = serial.Serial(port, BAUD_RATE, timeout=0.05, write_timeout=1)
            time.sleep(2) # Wait for Arduino bootloader reset
            with state_lock:
                xenox_state["hardware_connected"] = True
                xenox_state["serial_port"] = port
            print(f"[XENOX Gateway] Connected successfully to Arduino UNO on {port} at {BAUD_RATE} baud!")
            log_server_event("Serial Bus", f"Connected to Arduino on {port} ({BAUD_RATE} baud)", "HARDWARE ONLINE")
        except Exception as e:
            print(f"[XENOX Gateway] Serial open error for {port}: {e}")
            arduino_serial = None

    if not arduino_serial:
        print(f"[XENOX Gateway] Note: Physical Arduino not detected on USB. Listening at {BAUD_RATE} baud.")
        print("[XENOX Gateway] Frontends will display 'Awaiting Hardware Data' until Arduino streams packets.")

    # Main serial processing loop (Dedicated single owner of arduino_serial)
    while True:
        # 1. Drain pending outgoing commands from queue (Non-blocking)
        while not serial_cmd_queue.empty():
            try:
                cmd = serial_cmd_queue.get_nowait()
                if arduino_serial and arduino_serial.is_open:
                    arduino_serial.write((cmd + "\n").encode('utf-8'))
                    arduino_serial.flush()
                    print(f"[XENOX Gateway] Transmitted to Arduino: {cmd}")
            except Exception as e:
                print(f"[XENOX Gateway] Serial write error: {e}")

        push_thresholds_if_due(arduino_serial)

        # 2. Read incoming serial line from Arduino if available
        if arduino_serial and arduino_serial.is_open:
            try:
                if arduino_serial.in_waiting > 0:
                    line = arduino_serial.readline().decode('utf-8', errors='ignore').strip()
                    if line.startswith("{") and line.endswith("}"):
                        try:
                            data = json.loads(line)
                            # Ignore command acknowledgment lines. Never copy fan/lamp/mode
                            # from the board — those are owned by the web console so a manual
                            # click or a new setpoint cannot be snapped back by the next packet.
                            if "ack" not in data:
                                with state_lock:
                                    for k in ["temp", "hum", "light", "dist"]:
                                        if k in data and data[k] is not None:
                                            xenox_state[k] = data[k]
                                    if "motion" in data:
                                        note_motion_locked(as_bool(data["motion"]))
                                    else:
                                        refresh_hold_locked()
                                    xenox_state["has_data"] = True
                                    xenox_state["hardware_connected"] = True
                                    xenox_state["last_update"] = time.time()
                                    xenox_state["packets_received"] += 1
                                    recompute_auto_outputs_locked()
                        except json.JSONDecodeError:
                            pass
                else:
                    time.sleep(0.02)
            except Exception as e:
                print(f"[XENOX Gateway] Serial read error: {e}")
                time.sleep(0.5)
        else:
            # Standby checking if an Arduino gets plugged in
            time.sleep(1.5)
            if not arduino_serial:
                new_port = find_arduino_port()
                if new_port and SERIAL_AVAILABLE:
                    try:
                        arduino_serial = serial.Serial(new_port, BAUD_RATE, timeout=0.05, write_timeout=1)
                        runtime["thresholds_dirty"] = True
                        time.sleep(2)
                        with state_lock:
                            xenox_state["hardware_connected"] = True
                            xenox_state["serial_port"] = new_port
                        print(f"[XENOX Gateway] Hot-plugged Arduino on {new_port} at {BAUD_RATE} baud!")
                        log_server_event("Serial Bus", f"Hot-plugged Arduino on {new_port}", "HARDWARE ONLINE")
                    except Exception:
                        pass
        time.sleep(0.01)

class XenoxUnifiedHandler(SimpleHTTPRequestHandler):
    """Handles REST API calls and serves web & mobile frontends."""

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(200)
        self.end_headers()

    def do_GET(self):
        if self.path == "/api/status":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            with state_lock:
                refresh_hold_locked()
                recompute_auto_outputs_locked()
                payload = json.dumps(xenox_state)
            self.wfile.write(payload.encode('utf-8'))
            return

        if self.path == "/api/events":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            with state_lock:
                payload = json.dumps(event_history)
            self.wfile.write(payload.encode('utf-8'))
            return

        # Serve static web interface and mobile directory
        return super().do_GET()

    def do_POST(self):
        content_length = int(self.headers.get('Content-Length', 0))
        body = self.rfile.read(content_length).decode('utf-8') if content_length > 0 else "{}"
        
        try:
            req_data = json.loads(body)
        except Exception:
            req_data = {}

        if self.path == "/api/relay":
            appliance = req_data.get("appliance") # 'fan' | 'lamp'
            state = as_bool(req_data.get("state"))

            if appliance not in ("fan", "lamp"):
                self.send_response(400)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"success": False, "error": "appliance must be fan or lamp"}).encode("utf-8"))
                return

            with state_lock:
                xenox_state[appliance] = state
                xenox_state[f"{appliance}_mode"] = "manual"
                refresh_master_mode_locked()

            # One channel only. The other relay keeps its own auto/manual mode.
            prefix = "FAN" if appliance == "fan" else "LAMP"
            send_arduino_command(f"{prefix}_ON" if state else f"{prefix}_OFF")
            label = "Ventilation Fan" if appliance == "fan" else "Room Lighting"
            channel = "CH1" if appliance == "fan" else "CH2"
            log_server_event("Relay API", f"{label} set to {'ON' if state else 'OFF'}", f"Relay {channel} Triggered")

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            with state_lock:
                resp = json.dumps({"success": True, "state": xenox_state})
            self.wfile.write(resp.encode('utf-8'))
            return

        if self.path == "/api/mode":
            mode = req_data.get("mode", "auto")
            if mode not in ("auto", "manual"):
                mode = "auto"
            appliance = req_data.get("appliance")
            targets = [appliance] if appliance in ("fan", "lamp") else ["fan", "lamp"]

            with state_lock:
                for name in targets:
                    xenox_state[f"{name}_mode"] = mode
                recompute_auto_outputs_locked()
                latched = {name: bool(xenox_state[name]) for name in targets}

            for name in targets:
                prefix = "FAN" if name == "fan" else "LAMP"
                if mode == "auto":
                    send_arduino_command(f"{prefix}_AUTO")
                else:
                    send_arduino_command(f"{prefix}_ON" if latched[name] else f"{prefix}_OFF")

            scope = appliance if appliance in ("fan", "lamp") else "both relays"
            log_server_event("Mode API", f"{scope} set to {mode.upper()}", "Mode Updated")

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"success": True, "mode": mode, "appliance": appliance}).encode('utf-8'))
            return

        if self.path == "/api/thresholds":
            temp_val = req_data.get("temp")
            light_val = req_data.get("light")
            dist_val = req_data.get("dist") if "dist" in req_data else req_data.get("distance")
            pir_val = req_data.get("pirTimeout")

            with state_lock:
                if temp_val is not None:
                    xenox_state["thresholds"]["temp"] = float(temp_val)
                if light_val is not None:
                    xenox_state["thresholds"]["light"] = float(light_val)
                if dist_val is not None:
                    xenox_state["thresholds"]["dist"] = float(dist_val)
                if pir_val is not None:
                    xenox_state["thresholds"]["pirTimeout"] = float(pir_val)
                    if xenox_state["occupied"]:
                        runtime["motion_hold_until"] = time.time() + float(pir_val)
                mark_thresholds_dirty()
                recompute_auto_outputs_locked()
                saved = dict(xenox_state["thresholds"])

            log_server_event("Thresholds API", f"Setpoints updated: {saved}", "Controller Calibrated")

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"success": True, "thresholds": saved}).encode('utf-8'))
            return

        if self.path == "/api/zone":
            zone = req_data.get("zone", "hotel")
            with state_lock:
                xenox_state["active_zone"] = zone
                log_server_event("Zone API", f"Active facility zone set to {zone}", "Zone Switched")

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"success": True, "zone": zone}).encode('utf-8'))
            return

        if self.path == "/api/motion":
            clear = "state" in req_data and not as_bool(req_data.get("state"))
            with state_lock:
                if clear:
                    xenox_state["motion"] = False
                    runtime["motion_hold_until"] = 0.0
                else:
                    note_motion_locked(True)
                recompute_auto_outputs_locked()
                occupied = bool(xenox_state["occupied"])
            log_server_event(
                "Motion API",
                "Occupancy cleared" if clear else "Occupancy registered via remote trigger",
                "PIR LOW" if clear else "PIR HIGH",
            )

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"success": True, "motion": not clear, "occupied": occupied}).encode('utf-8'))
            return

        # Development/Test trigger to inject realistic live reading if testing without USB hardware
        if self.path == "/api/test_data":
            with state_lock:
                xenox_state["has_data"] = True
                xenox_state["temp"] = req_data.get("temp", 24.5)
                xenox_state["hum"] = req_data.get("hum", 48.0)
                xenox_state["light"] = req_data.get("light", 35)
                xenox_state["dist"] = req_data.get("dist", 150)
                note_motion_locked(as_bool(req_data.get("motion", True)))
                xenox_state["last_update"] = time.time()
                recompute_auto_outputs_locked()
            log_server_event("Test Feed", "Telemetry feed injected manually", "FEED ACTIVE")

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            with state_lock:
                resp = json.dumps({"success": True, "state": xenox_state})
            self.wfile.write(resp.encode('utf-8'))
            return

        self.send_response(404)
        self.end_headers()

def main():
    port = 8000
    host = "0.0.0.0"

    print("=================================================================")
    print("      XENOX SMART AUTOMATION SYSTEM — HARDWARE GATEWAY           ")
    print(f"      Baud Rate: {BAUD_RATE} | Server Port: {port}              ")
    print("=================================================================")
    
    t = threading.Thread(target=serial_worker, daemon=True)
    t.start()

    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    server = ThreadingHTTPServer((host, port), XenoxUnifiedHandler)
    print(f"[XENOX Gateway] Python gateway is RUNNING at {BAUD_RATE} baud!")
    print(f"[XENOX Gateway] Desktop Console:  http://localhost:{port}")
    print(f"[XENOX Gateway] Mobile App Web:   http://localhost:{port}/mobile/index.html")
    print(f"[XENOX Gateway] Network Wi-Fi:    http://0.0.0.0:{port}")
    print("[XENOX Gateway] Waiting for web & mobile app requests...")
    print("[XENOX Gateway] Press Ctrl+C to terminate.")

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[XENOX Gateway] Server shutting down cleanly.")
        server.server_close()

if __name__ == "__main__":
    main()
