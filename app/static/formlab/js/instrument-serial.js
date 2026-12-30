var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// INSTRUMENT SERIAL — Web Serial live capture (Instrument
// integration Phase 2)
// ------------------------------------------------------------
// Lets a Chrome/Edge user connect a USB / RS-232-to-USB
// instrument (balance, pH meter, viscometer that streams ASCII)
// straight to the Test Report editor: the instrument's readings
// stream in live, and a "Capture" click writes the current value
// onto a measurement row — no transcription.
//
// Progressive enhancement, never a hard dependency:
//   • navigator.serial is Chrome/Edge-desktop only. When it's
//     absent (Safari/Firefox/mobile) the UI hides itself and the
//     user falls back to the Phase 1 paste/file path.
//   • A dev sim mode (?serialsim=1 or localStorage
//     formlab_serial_sim=1) emits fake balance readings so the
//     capture flow can be exercised WITHOUT hardware.
//
// This file is standalone + pure at the top level (no DOM / no
// navigator access until a function runs), so the unit suite can
// load it in a vm and test _serialParseReading in isolation.
// The UI wiring lives in js/views/testing.js (mirrors how the
// Phase 1 paste drawer's engine/UI split works).
// ============================================================

// Common serial baud rates, slowest → fastest. 9600 is the near-universal
// default for lab balances / pH meters.
const SERIAL_BAUD_RATES = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
const SERIAL_DEFAULT_BAUD = 9600;

// True when the browser exposes the Web Serial API (Chrome/Edge desktop).
function instrumentSerialSupported() {
  return typeof navigator !== 'undefined' && !!navigator.serial;
}

// Dev-only simulation switch — lets the capture flow be demonstrated and
// verified without a physical instrument. Enabled by ?serialsim=1 in the URL
// or localStorage['formlab_serial_sim']='1'. Documented in docs/DEV_FLAGS.md.
function _serialSimEnabled() {
  try {
    if (typeof location !== 'undefined' && /[?&]serialsim=1\b/.test(location.search || '')) return true;
    if (typeof localStorage !== 'undefined' && localStorage.getItem('formlab_serial_sim') === '1') return true;
  } catch (_) {}
  return false;
}

// Whether live capture is offerable at all: real Web Serial OR the sim flag.
function instrumentSerialAvailable() {
  return instrumentSerialSupported() || _serialSimEnabled();
}

// ── Pure reading parser ──────────────────────────────────────────────────────
// Extract a single numeric reading from one line of instrument output.
// Returns { value:Number, unit:String, raw:String } or null when the line
// carries no usable reading. Handles the shapes lab instruments actually emit:
//   "123.45 g"                     → { 123.45, 'g' }
//   "+  123.45 g" / "-12.3 g"      → sign may be space-padded; negatives ok
//   "ST,GS,   123.45, g"           → status/prefix tokens before the value ignored
//   "123.45g" / "25.3°C" / "55.6 %"→ unit glued or symbol units
//   "123,45 g"                     → European decimal comma normalised
//   "1.2345E2 g"                   → scientific notation → 123.45
//   "2026-07-28 14:32:01, 123.45 g"→ 123.45 g (the timestamp is NOT read as 2026)
//   "7.01 pH  25.3 C"              → 7.01 pH (first number that has a unit)
//   "123.45" / "7.01"              → dimensionless (pH meter / count)
// Rejected (→ null): non-data lines with no reading —
//   "o.L", "-----", "Model: XS205  SN: 12345" (a serial# is not a measurement).
//
// Strategy: a reading is a number IMMEDIATELY followed by a unit token; the first
// such wins (so a leading date/serial with no unit right after it can't hijack the
// value). Failing that, a bare number is accepted only when the line is essentially
// JUST a number, which keeps metadata lines out.
// Stability flag from a status prefix, when the instrument reports one:
//   true  = STABLE      (Mettler "S S", "ST", "STABLE")
//   false = UNSTABLE    (Mettler "S D" dynamic / "S I" invalid, "US", "UNSTABLE")
//   undefined = the instrument doesn't say (most bare-number streams)
// Lets the capture UI hold off until a balance settles.
function _serialStability(s) {
  if (/^\s*(S\s+S\b|ST\b|STABLE\b)/i.test(s)) return true;
  if (/^\s*(S\s+[DI]\b|US\b|UNSTABLE\b|DYN)/i.test(s)) return false;
  return undefined;
}

// Viscosity units as viscometers print them (25 Nov, the ink lab-story film): "mPa.s", "mPa*s", "mPas", "mPa s" and
// "mPa⋅s" all mean mPa·s, which the unit token alone cut to "mPa"; "mm2/s" is mm²/s. Named the way the app's
// parameters name them, so Capture doesn't flag a unit mismatch. The unit, or null when it isn't one of these.
function _serialViscUnit(rest) {
  const m = /^[\s,]*(m?Pa)\s*(?:[.*·⋅•]\s*|\s)?s(?![A-Za-z0-9])/.exec(rest);
  if (m) return m[1] + '·s';
  if (/^[\s,]*mm(?:2|²)\/s(?![A-Za-z0-9])/.test(rest)) return 'mm²/s';
  return null;
}
function _serialParseReading(line) {
  const s = String(line == null ? '' : line).trim();
  if (!s || !/\d/.test(s)) return null;
  const stable = _serialStability(s);
  // Number token, anchored to a real boundary via the leading (^|[^A-Za-z0-9.])
  // group so digits glued inside a word ("XS205") or a date's interior aren't
  // read as standalone values. Groups: 1=boundary, 2=sign, 3=digits(+exp).
  const NUM = /(^|[^A-Za-z0-9.])([-+]?)\s*(\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?)/g;
  // A unit token sitting IMMEDIATELY after a number (spaces / one comma allowed).
  const UNIT_AT = /^[\s,]*([A-Za-zµ°%][A-Za-z0-9µ°%/·]*)/;
  let m, firstBare = null;
  while ((m = NUM.exec(s))) {
    const value = parseFloat((m[2] || '') + m[3].replace(',', '.'));
    if (!isFinite(value)) continue;
    const rest = s.slice(NUM.lastIndex);
    const vu = _serialViscUnit(rest);
    if (vu) return { value, unit: vu, raw: s, stable };
    const um = rest.match(UNIT_AT);
    if (um) return { value, unit: um[1], raw: s, stable };   // number + immediate unit = reading
    if (firstBare === null) firstBare = value;
  }
  // Dimensionless reading — accept a bare number only when the line is essentially
  // just that number behind an optional status prefix (letters / spaces / , + *).
  // Rejects "Model: XS205 SN: 12345" and bare timestamps, where the number is
  // wrapped in other content.
  if (firstBare !== null &&
      /^[\sA-Za-z,+*]*[-+]?\s*\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?\s*$/.test(s)) {
    return { value: firstBare, unit: '', raw: s, stable };
  }
  return null;
}

// Format a reading for the live readout, e.g. "123.45 g" or "7.01 pH".
function _serialFmtReading(r) {
  if (!r || r.value == null) return '—';
  return r.unit ? `${r.value} ${r.unit}` : String(r.value);
}

// ── Connection controller ────────────────────────────────────────────────────
// Single active connection at a time. onReading is invoked with the latest
// parsed { value, unit, raw } for each line; onStatus with a status string
// ('connecting' | 'connected' | 'disconnected' | 'error').
let _instrSerial = {
  port: null, reader: null, keepReading: false,
  simTimer: null, simState: 0,
  latest: null, onReading: null, onStatus: null, connected: false,
};

function _serialSetStatus(status, detail) {
  _instrSerial.connected = (status === 'connected');
  try { if (typeof _instrSerial.onStatus === 'function') _instrSerial.onStatus(status, detail); } catch (_) {}
}

// Parse a MULTI-COLUMN numeric line (CSV / TSV / space-separated) into its column
// values, e.g. "2.0, 105.3, 1444.2, 25.1" → { columns:[2.0,105.3,1444.2,25.1] }.
// Returns null unless EVERY field is a plain number (≥2 of them), so single
// readings and metadata stay with _serialParseReading (which runs first). Which
// column is the reading is the caller's choice (a rheometer row has no inline
// units) — the capture UI surfaces a column picker.
function _serialParseColumns(line) {
  const s = String(line == null ? '' : line).trim();
  if (!s) return null;
  // Comma / semicolon / tab are explicit separators; otherwise whitespace runs.
  const sep = /[,;\t]/.test(s) ? /\s*[,;\t]\s*/ : /\s+/;
  const parts = s.split(sep).map(p => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const cols = [];
  for (const p of parts) {
    if (!/^[-+]?\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?$/.test(p)) return null;  // any non-number → not a data row
    cols.push(parseFloat(p.replace(',', '.')));
  }
  return { columns: cols, raw: s };
}

function _serialHandleLine(line) {
  // Single value+unit reading first; fall back to a multi-column numeric row.
  const reading = _serialParseReading(line) || _serialParseColumns(line);
  if (!reading) return;
  _instrSerial.latest = reading;
  try { if (typeof _instrSerial.onReading === 'function') _instrSerial.onReading(reading); } catch (_) {}
}

// Connect to an instrument. In sim mode, starts a fake stream instead of
// touching the hardware. requestPort() MUST be called from a user gesture.
async function serialConnect(opts) {
  opts = opts || {};
  const baudRate = opts.baudRate || SERIAL_DEFAULT_BAUD;
  _instrSerial.onReading = opts.onReading || null;
  _instrSerial.onStatus = opts.onStatus || null;
  _instrSerial.latest = null;

  // Sim is a hard dev override: when the flag is set, use the fake stream even
  // in a browser that DOES expose navigator.serial (so the flow is testable
  // without a physical instrument).
  if (opts.sim || _serialSimEnabled()) {
    _serialStartSim();
    return true;
  }
  if (!instrumentSerialSupported()) {
    _serialSetStatus('error', flMsg('ui.instrser.err_unsupported', null, "Web Serial is not supported in this browser (use Chrome or Edge)."));
    return false;
  }
  try {
    _serialSetStatus('connecting');
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate });
    _instrSerial.port = port;
    _instrSerial.keepReading = true;
    _serialSetStatus('connected');
    _serialReadLoop(); // fire-and-forget; loop ends on disconnect
    return true;
  } catch (e) {
    // AbortError = user dismissed the port picker; not a real failure.
    if (e && e.name === 'AbortError') { _serialSetStatus('disconnected'); return false; }
    _serialSetStatus('error', (e && e.message) || String(e));
    return false;
  }
}

// Read raw bytes, decode incrementally, split into lines on CR/LF, and hand
// each non-blank line to the parser. Runs until keepReading flips false.
async function _serialReadLoop() {
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (_instrSerial.keepReading && _instrSerial.port && _instrSerial.port.readable) {
      _instrSerial.reader = _instrSerial.port.readable.getReader();
      try {
        while (_instrSerial.keepReading) {
          const { value, done } = await _instrSerial.reader.read();
          if (done) break;
          if (!value) continue;
          buffer += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buffer.search(/[\r\n]/)) >= 0) {
            const line = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 1);
            if (line.trim()) _serialHandleLine(line);
          }
        }
      } catch (_) {
        // transient read error — fall through to release + re-acquire or exit
      } finally {
        try { _instrSerial.reader.releaseLock(); } catch (_) {}
        _instrSerial.reader = null;
      }
    }
  } catch (e) {
    _serialSetStatus('error', (e && e.message) || String(e));
  }
}

// Tear down whatever's active (real port or sim) and reset state.
async function serialDisconnect() {
  _instrSerial.keepReading = false;
  if (_instrSerial.simTimer) { try { clearInterval(_instrSerial.simTimer); } catch (_) {} _instrSerial.simTimer = null; }
  try { if (_instrSerial.reader) await _instrSerial.reader.cancel(); } catch (_) {}
  try { if (_instrSerial.reader) _instrSerial.reader.releaseLock(); } catch (_) {}
  _instrSerial.reader = null;
  try { if (_instrSerial.port) await _instrSerial.port.close(); } catch (_) {}
  _instrSerial.port = null;
  _serialSetStatus('disconnected');
}

// Send a command TO the instrument (the write half of Web Serial). Polled /
// request-response devices reply only when prompted (e.g. Mettler "SI\r\n" =
// send-immediate, or "P", "?"). Returns true on success. In sim mode it just
// pokes one reading back so the round-trip is exercisable without hardware.
async function serialSend(text) {
  const s = String(text == null ? '' : text);
  if (!s) return false;
  if (_serialSimEnabled()) {
    // Simulated reply: a stable weight, as a polled balance would answer.
    const w = Math.round(((_instrSerial.simState ?? 123.45) + (((Date.now() % 5) - 2) / 100)) * 100) / 100;
    _serialHandleLine(`S S      ${w.toFixed(2)} g`);
    return true;
  }
  const port = _instrSerial.port;
  if (!port || !port.writable) return false;
  let writer = null;
  try {
    writer = port.writable.getWriter();
    await writer.write(new TextEncoder().encode(s));
    return true;
  } catch (_) {
    return false;
  } finally {
    try { if (writer) writer.releaseLock(); } catch (_) {}
  }
}

// Fake balance stream for hardware-free demos/tests: a weight that drifts
// around a target with small noise, emitted ~3×/sec in a Mettler-ish shape.
function _serialStartSim() {
  _serialSetStatus('connected', flMsg('ui.instrser.status_sim', null, "Simulated instrument (dev)"));
  const target = 123.45;
  _instrSerial.simState = target;
  _instrSerial.simTimer = setInterval(() => {
    // random-ish drift without Math.random (deterministic-enough for a demo):
    _instrSerial.simState += (((Date.now() % 7) - 3) / 100);
    const w = Math.round(_instrSerial.simState * 100) / 100;
    _serialHandleLine(`S S      ${w.toFixed(2)} g`);
  }, 350);
}
