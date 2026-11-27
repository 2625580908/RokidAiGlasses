const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
function harness(geo) {
  const source = fs.readFileSync(path.join(__dirname, '../pages/index/location.js'), 'utf8');
  const scope = { navigator: { geolocation: geo }, console };
  vm.runInNewContext(source.replace('export function ', 'function ') + '\nthis.make = createLocationMonitor;', scope);
  const state = {};
  return { monitor: scope.make(patch => Object.assign(state, patch)), state };
}
test('location validates fixes, preserves zero coordinates and ignores callbacks after stop', () => {
  let success, failure, calls = 0;
  const cleared = [];
  const h = harness({
    watchPosition(ok, fail, options) {
      calls++; success = ok; failure = fail;
      assert.equal(options.enableHighAccuracy, true);
      assert.equal(options.maximumAge, 0);
      return 0;
    },
    clearWatch: id => cleared.push(id),
  });
  h.monitor.start(); h.monitor.start();
  assert.equal(calls, 1);
  success({ coords: { latitude: 91, longitude: 0, accuracy: 5 }, timestamp: Date.now() });
  assert.equal(h.state.latitude, '--');
  success({ coords: { latitude: 0, longitude: 0, accuracy: 5.25 }, timestamp: Date.now() });
  assert.equal(h.state.latitude, '0.000000');
  assert.equal(h.state.longitude, '0.000000');
  assert.equal(h.state.locationAccuracy, '5.3');
  failure({ code: 3 });
  assert.equal(h.state.locationRunning, true);
  h.monitor.stop();
  assert.deepEqual(cleared, [0]);
  const stopped = { ...h.state };
  success({ coords: { latitude: 30, longitude: 120, accuracy: 2 }, timestamp: Date.now() });
  failure({ code: 1 });
  assert.deepEqual(h.state, stopped);
  h.monitor.start();
  assert.equal(h.state.latitude, '--');
  h.monitor.stop();
});
test('location handles unsupported hosts, startup exceptions and synchronous permission denial', () => {
  const unavailable = harness(undefined);
  unavailable.monitor.start();
  assert.equal(unavailable.state.locationStatus, '设备不支持定位');
  const thrown = harness({ watchPosition() { throw new Error('unavailable'); } });
  thrown.monitor.start();
  assert.equal(thrown.state.locationRunning, false);
  const cleared = [];
  const denied = harness({
    watchPosition(ok, fail) { fail({ code: 1 }); return 7; },
    clearWatch: id => cleared.push(id),
  });
  denied.monitor.start();
  assert.equal(denied.state.locationRunning, false);
  assert.equal(denied.state.locationStatus, '定位权限被拒绝 / 点击重试');
  assert.deepEqual(cleared, [7]);
});
