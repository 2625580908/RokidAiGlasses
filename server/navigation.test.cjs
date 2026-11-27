const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function harness(config) {
  const source = fs.readFileSync(path.join(__dirname, '../pages/index/navigation.js'), 'utf8');
  const scope = {};
  vm.runInNewContext(source.replace('export function ', 'function ') + '\nthis.make = createNavigation;', scope);
  const state = {}, draws = [];
  const navigation = scope.make(patch => Object.assign(state, patch), config);
  const canvas = {
    beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fillRect() {},
    flush() { draws.push(true); },
  };
  navigation.attach(canvas);
  const locate = (latitude, longitude, accuracy = 2, age = 0) => navigation.location({
    locationRunning: true, latitude: String(latitude), longitude: String(longitude),
    locationAccuracy: String(accuracy), locationTimestamp: Date.now() - age,
  });
  return { navigation, state, draws, locate };
}

test('navigation demo stays distinct from GPS fixes and toggles to unconfigured position trail', () => {
  const h = harness({ demo: true, waypoints: [] });
  assert.equal(h.state.navigationDemo, true);
  h.locate(0, 0);
  assert.match(h.state.navigationSubtitle, /路线演示/);
  h.navigation.toggle();
  assert.equal(h.state.navigationTitle, '未设置路线');
  assert.equal(h.state.mapTitle, '定位轨迹');
  assert.match(h.state.mapCaption, /WGS-84/);
  h.navigation.location({ locationRunning: false });
  assert.match(h.state.mapCaption, /等待定位/);
});

test('configured walking route advances with accurate fixes and computes a right turn', () => {
  const h = harness({ demo: false, arrivalRadiusM: 12, waypoints: [
    { latitude: 0, longitude: 0 },
    { latitude: .001, longitude: 0, name: '路口' },
    { latitude: .001, longitude: .001 },
  ] });
  h.locate(0, 0);
  assert.equal(h.state.navigationArrow, 'right');
  assert.match(h.state.navigationTitle, /111 m 后右转/);
  assert.match(h.state.navigationSubtitle, /剩余 222 m/);
  h.locate(.001, 0);
  assert.match(h.state.navigationTitle, /111 m/);
  h.locate(.001, .001);
  assert.equal(h.state.navigationTitle, '已到达目的地');
});

test('stale and imprecise location cannot falsely mark route arrival', () => {
  const config = { demo: false, arrivalRadiusM: 12, waypoints: [
    { latitude: 0, longitude: 0 }, { latitude: .001, longitude: 0 },
  ] };
  const stale = harness(config);
  stale.locate(0, 0, 2, 20000);
  assert.equal(stale.state.navigationTitle, '等待定位');
  const uncertain = harness(config);
  uncertain.locate(0, 0, 100);
  assert.match(uncertain.state.navigationSubtitle, /精度不足/);
  uncertain.locate(.001, 0, 100);
  assert.notEqual(uncertain.state.navigationTitle, '已到达目的地');
  uncertain.locate(0, 0);
  uncertain.locate(.001, 0);
  assert.equal(uncertain.state.navigationTitle, '已到达目的地');
  uncertain.navigation.location({ locationRunning: false });
  assert.equal(uncertain.state.navigationTitle, '等待定位');
});

test('invalid route is rejected as a whole, and stopped navigation publishes and draws nothing', () => {
  const h = harness({ demo: false, waypoints: [
    { latitude: 0, longitude: 0 }, { latitude: 100, longitude: 0 },
  ] });
  assert.equal(h.state.navigationTitle, '路线配置无效');
  h.locate(0, 0);
  const state = { ...h.state }, count = h.draws.length;
  h.navigation.stop();
  h.navigation.toggle();
  h.locate(30, 120);
  h.navigation.refresh();
  assert.deepEqual(h.state, state);
  assert.equal(h.draws.length, count);
});
