"""
============================================================================
XENOX SMART AUTOMATION SYSTEM — UNIFIED HARDWARE GATEWAY & HTTP SERVER
============================================================================
Bridges physical Arduino UNO (over USB Serial at 115200 baud) with:
1. Desktop Facility Management Dashboard (index.html)
2. Mobile Smartphone Application (mobile/index.html & mobile-app/)

Strict Rule:
- Does NOT send fake/raw readings when offline or before real hardware data arrives.
- Tracks `server_online: True`, `hardware_connected: bool`, and `has_data: bool`.
============================================================================
"""

import sys
import os
import json
import time
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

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
    "mode": "auto",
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
    ports = list(serial.tools.list_ports.comports())
    for p in ports:
        desc = p.description.lower()
        if any(keyword in desc for keyword in ["arduino", "ch340", "usb-serial", "cp210", "ftdi", "uno"]):
            return p.device
    if ports:
        return ports[0].device
    return None

def serial_worker():
    global arduino_serial, xenox_state
    
    port = find_arduino_port()
    if SERIAL_AVAILABLE and port:
        try:
            print(f"[XENOX Gateway] Connecting to Arduino UNO on {port} (115200 baud)...")
            arduino_serial = serial.Serial(port, 115200, timeout=1)
            time.sleep(2) # Wait for Arduino bootloader reset
            with state_lock:
                xenox_state["hardware_connected"] = True
                xenox_state["serial_port"] = port
            print(f"[XENOX Gateway] Connected successfully to Arduino UNO on {port}!")
            log_server_event("Serial Bus", f"Connected to Arduino on {port}", "HARDWARE ONLINE")
        except Exception as e:
            print(f"[XENOX Gateway] Serial open error for {port}: {e}")
            arduino_serial = None

    if not arduino_serial:
        print("[XENOX Gateway] Note: Physical Arduino not detected on USB. Standby for device connection.")
        print("[XENOX Gateway] Frontends will display 'Awaiting Hardware Data' until Arduino streams packets.")

    # Main serial processing loop
    while True:
        if arduino_serial and arduino_serial.is_open:
            try:
                line = arduino_serial.readline().decode('utf-8', errors='ignore').strip()
                if line.startswith("{") and line.endswith("}"):
                    data = json.loads(line)
                    with state_lock:
                        for k in ["temp", "hum", "light", "dist", "motion", "fan", "lamp", "mode"]:
                            if k in data:
                                xenox_state[k] = data[k]
                        xenox_state["has_data"] = True
                        xenox_state["hardware_connected"] = True
                        xenox_state["last_update"] = time.time()
                        xenox_state["packets_received"] += 1
            except Exception as e:
                print(f"[XENOX Gateway] Serial read error: {e}")
                time.sleep(1)
        else:
            # Standby checking if an Arduino gets plugged in
            time.sleep(2.0)
            if not arduino_serial:
                new_port = find_arduino_port()
                if new_port and SERIAL_AVAILABLE:
                    try:
                        arduino_serial = serial.Serial(new_port, 115200, timeout=1)
                        time.sleep(2)
                        with state_lock:
                            xenox_state["hardware_connected"] = True
                            xenox_state["serial_port"] = new_port
                        print(f"[XENOX Gateway] Hot-plugged Arduino on {new_port}!")
                    except Exception:
                        pass
        time.sleep(0.04)

def send_arduino_command(cmd_str):
    global arduino_serial
    if arduino_serial and arduino_serial.is_open:
        try:
            arduino_serial.write((cmd_str + "\n").encode('utf-8'))
            return True
        except Exception as e:
            print(f"[XENOX Gateway] Serial write error: {e}")
    return False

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
            state = req_data.get("state")         # True / False

            with state_lock:
                xenox_state["mode"] = "manual"
                if appliance == "fan":
                    xenox_state["fan"] = bool(state)
                    send_arduino_command("FAN_ON" if state else "FAN_OFF")
                    log_server_event("Relay API", f"Fan set to {'ON' if state else 'OFF'}", "Relay CH1 Triggered")
                elif appliance == "lamp":
                    xenox_state["lamp"] = bool(state)
                    send_arduino_command("LAMP_ON" if state else "LAMP_OFF")
                    log_server_event("Relay API", f"Lamp set to {'ON' if state else 'OFF'}", "Relay CH2 Triggered")

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"success": True, "state": xenox_state}).encode('utf-8'))
            return

        if self.path == "/api/mode":
            mode = req_data.get("mode", "auto")
            with state_lock:
                xenox_state["mode"] = mode
                send_arduino_command("MODE_AUTO" if mode == "auto" else "MODE_MANUAL")
                log_server_event("Mode API", f"Operating mode switched to {mode.upper()}", "Mode Updated")

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"success": True, "mode": mode}).encode('utf-8'))
            return

        if self.path == "/api/thresholds":
            with state_lock:
                for k in ["temp", "light", "dist", "pirTimeout"]:
                    if k in req_data:
                        xenox_state["thresholds"][k] = float(req_data[k])
                
                # Forward to Arduino
                if "temp" in req_data:
                    send_arduino_command(f"SET_TEMP:{req_data['temp']}")
                if "light" in req_data:
                    send_arduino_command(f"SET_LIGHT:{req_data['light']}")
                if "dist" in req_data:
                    send_arduino_command(f"SET_DIST:{req_data['dist']}")
                log_server_event("Thresholds API", f"Setpoints updated: {req_data}", "Controller Calibrated")

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"success": True, "thresholds": xenox_state["thresholds"]}).encode('utf-8'))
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
            with state_lock:
                xenox_state["motion"] = True
                log_server_event("Motion API", "Occupancy registered via remote trigger", "PIR HIGH")

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"success": True, "motion": True}).encode('utf-8'))
            return

        # Development/Test trigger to inject realistic live reading if testing without USB hardware
        if self.path == "/api/test_data":
            with state_lock:
                xenox_state["has_data"] = True
                xenox_state["temp"] = req_data.get("temp", 24.5)
                xenox_state["hum"] = req_data.get("hum", 48.0)
                xenox_state["light"] = req_data.get("light", 35)
                xenox_state["dist"] = req_data.get("dist", 150)
                xenox_state["motion"] = req_data.get("motion", True)
                xenox_state["last_update"] = time.time()
                log_server_event("Test Feed", "Telemetry feed injected manually", "FEED ACTIVE")

            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"success": True, "state": xenox_state}).encode('utf-8'))
            return

        self.send_response(404)
        self.end_headers()

def main():
    port = 8000
    host = "0.0.0.0"

    print("=================================================================")
    print("      XENOX SMART AUTOMATION SYSTEM — HARDWARE GATEWAY           ")
    print("=================================================================")
    
    t = threading.Thread(target=serial_worker, daemon=True)
    t.start()

    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    server = ThreadingHTTPServer((host, port), XenoxUnifiedHandler)
    print(f"[XENOX Gateway] Python gateway is RUNNING!")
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
