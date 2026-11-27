const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
function harness(supported = true) {
  let now = 10000, tick;
  const sensors = [], state = {}, lines = [];
  class Sensor {
    constructor(options) { assert.equal(options.frequency, 30); this.events = {}; this.stops = 0; sensors.push(this); }
    addEventListener(name, fn) { this.events[name] = fn; }
    removeEventListener(name) { delete this.events[name]; }
    start() {}
    stop() { this.stops++; }
    emit(values) { Object.assign(this, values); this.events.reading(); }
  }
  const scope = {
    Date: { now: () => now }, console,
    setInterval: fn => { tick = fn; return 1; }, clearInterval: () => { tick = null; },
    ...(supported ? { AbsoluteOrientationSensor: Sensor, Accelerometer: Sensor, Gyroscope: Sensor } : {}),
  };
  const source = fs.readFileSync(path.join(__dirname, '../pages/index/imu.js'), 'utf8');
  vm.runInNewContext(source.replace(/export function /g, 'function ') + '\nthis.make = createImuMonitor; this.pose = orientationPose;', scope);
  const monitor = scope.make(patch => Object.assign(state, patch));
  monitor.attach({
    clearRect() {}, flush() {}, beginPath() {}, moveTo() {},
    lineTo: (x, y) => lines.push({ x, y }), stroke() {}, closePath() {}, fill() {},
  });
  return { monitor, state, sensors, lines, pose: scope.pose,
    advance(ms) { now += ms; if (tick) tick(); } };
}
test('IMU normalizes quaternions and rejects unusable pose readings', () => {
  const h = harness();
  assert.equal(h.pose([0, 0, 0, 0]), null);
  assert.equal(h.pose([0, 0, NaN, 1]), null);
  assert.equal(h.pose([0, 0, 0, 1], '-Z').heading, null);
  assert.ok(Math.abs(h.pose([0, 0, 0, 2], '+Y').heading) < 0.001);
  const angle = Math.PI / 4;
  const pose = h.pose([0, 0, Math.sin(angle), Math.cos(angle)], '+Y');
  assert.ok(Math.abs(pose.heading + 90) < 0.001);
});
test('IMU arrow follows left and right head turns and stale readings disable arrow', () => {
  const h = harness();
  h.monitor.start(); h.monitor.start();
  assert.equal(h.sensors.length, 3);
  h.monitor.changeAxis(); // +Y for the test fixture's upright sensor frame.
  const sensor = h.sensors[0];
  sensor.emit({ quaternion: [0, 0, 0, 1], timestamp: 1 });
  h.advance(100);
  assert.equal(h.state.imuHeadAngle, '--');
  h.monitor.calibrate();
  assert.equal(h.state.imuHeadAngle, '0.0');
  // The arrow follows a clockwise head turn to the right.
  sensor.emit({ quaternion: [0, 0, -Math.SQRT1_2, Math.SQRT1_2], timestamp: 2 });
  h.advance(100);
  assert.equal(h.state.imuHeadAngle, '90.0');
  assert.match(h.state.imuArrowText, /90.0/);
  assert.ok(h.lines.at(-3).x > 70, 'Right head turn must point right');
  sensor.emit({ quaternion: [0, 0, Math.SQRT1_2, Math.SQRT1_2], timestamp: 3 });
  h.advance(100);
  assert.equal(h.state.imuHeadAngle, '-90.0');
  assert.ok(h.lines.at(-3).x < 30, 'Left head turn must point left');
  const count = h.state.imuOrientation;
  sensor.emit({ quaternion: [0, 0, 0, 1], timestamp: 3 }); // Duplicate timestamp must not refresh the sample.
  h.advance(100);
  assert.equal(h.state.imuOrientation, count);
  h.advance(1600);
  assert.equal(h.state.imuCanCalibrate, false);
  assert.equal(h.state.imuHeadAngle, '--');
  assert.match(h.state.imuOrientation, /读数过期/);
  h.monitor.stop();
});
test('IMU isolates sensor failures, cleans listeners, and ignores previous-session callbacks', () => {
  const h = harness();
  h.monitor.start();
  const oldReading = h.sensors[0].events.reading;
  h.sensors[1].events.error({ message: 'Accelerometer unavailable' });
  h.sensors[2].emit({ x: 0, y: 1, z: 2, timestamp: 1 });
  h.advance(100);
  assert.match(h.state.imuAcceleration, /unavailable/);
  assert.match(h.state.imuGyroscope, /读数正常/);
  h.monitor.stop();
  assert.ok(h.sensors.every(sensor => sensor.stops >= 1 && !sensor.events.reading));
  h.monitor.start();
  oldReading();
  h.advance(100);
  assert.equal(h.state.imuQuaternion, '--');
  h.monitor.stop();
  const unsupported = harness(false);
  unsupported.monitor.start();
  assert.match(unsupported.state.imuOrientation, /接口不可用/);
  assert.equal(unsupported.state.imuCanCalibrate, false);
  unsupported.monitor.stop();
});
test('IMU automatically selects a horizontal test axis and calibrates from continuous stable readings', () => {
  const h = harness();
  h.monitor.start();
  const sensor = h.sensors[0];
  sensor.emit({ quaternion: [0, 0, 0, 1], timestamp: 1 });
  h.advance(100);
  assert.equal(h.state.imuAxis, '+Y');
  assert.equal(h.state.imuHeadAngle, '--');
  // A single frozen sample must never complete automatic calibration.
  h.advance(1000);
  assert.equal(h.state.imuHeadAngle, '--');
  for (let i = 0; i < 9; i++) {
    sensor.emit({ quaternion: [0, 0, 0, 1], timestamp: i + 2 });
    h.advance(100);
  }
  assert.equal(h.state.imuHeadAngle, '0.0');
  sensor.emit({ quaternion: [0, 0, -Math.SQRT1_2, Math.SQRT1_2], timestamp: 20 });
  h.advance(100);
  assert.equal(h.state.imuAxis, '+Y');
  assert.equal(h.state.imuHeadAngle, '90.0');
  h.monitor.calibrate();
  assert.equal(h.state.imuHeadAngle, '0.0');
  h.monitor.stop();
});
test('moving head resets the automatic calibration stability window', () => {
  const h = harness();
  h.monitor.start();
  const sensor = h.sensors[0];
  for (let i = 0; i < 12; i++) {
    const angle = i * 0.1;
    sensor.emit({ quaternion: [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)], timestamp: i });
    h.advance(100);
  }
  assert.equal(h.state.imuHeadAngle, '--');
  for (let i = 0; i < 9; i++) {
    sensor.emit({ quaternion: [0, 0, 0, 1], timestamp: i + 20 });
    h.advance(100);
  }
  assert.equal(h.state.imuHeadAngle, '0.0');
  h.monitor.stop();
});
test('glasses single-click recalibrates without a screen button and restarts a stopped monitor', () => {
  const source = fs.readFileSync(path.join(__dirname, '../pages/index/index.ink'), 'utf8')
    .match(/<script setup>([\s\S]*?)<\/script>/)[1]
    .replace(/^import .+;$/gm, '').replace('export default', 'this.page =');
  const scope = { endpoint: 'ws://127.0.0.1:8787/ws' };
  vm.runInNewContext(source, scope);
  const page = scope.page;
  let calibrated = 0, started = 0, prevented = 0;
  page.imu = { calibrate: () => calibrated++, start: () => started++ };
  page.data.imuRunning = true;
  page.onKeyUp({ code: 'GlobalHook', preventDefault: () => prevented++ });
  assert.equal(calibrated, 1);
  assert.equal(started, 0);
  assert.equal(page.data.hudVisible, true);
  page.data.imuRunning = false;
  page.onKeyUp({ code: 'Enter', preventDefault: () => prevented++ });
  assert.equal(started, 1);
  assert.equal(calibrated, 2);
  assert.equal(page.imuWanted, true);
  assert.equal(prevented, 2);
});
