const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
function load(name, globals = {}) {
  const source = fs.readFileSync(path.join(__dirname, '../pages/index', name + '.js'), 'utf8');
  const scope = { ...globals };
  vm.runInNewContext(source.replace('export function ', 'function ') + `\nthis.result = ${name === 'depth' ? 'depthColor' : 'createCameraPreview'};`, scope);
  return scope.result;
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
function bannerFormatter() {
  const source=fs.readFileSync(path.join(__dirname,'../pages/index/navigation-banner.js'),'utf8');
  const scope={};
  vm.runInNewContext(source.replace('export function ','function ')+'\nthis.format=formatNavigationBanner;',scope);
  return scope.format;
}
test('navigation banner wraps long instructions, expands within map clearance and keeps full text accessible',()=>{
  const format=bannerFormatter();
  const title='向正东方向出发，沿莺房胡同走30米，过马路左转进入海淀北二街，然后继续前行到地铁站入口';
  const subtitle='百度服务错误 2：'+ '请检查当前定位、路线参数和网络连接。'.repeat(12);
  const result=format(title,subtitle);
  assert.equal(result.navigationTitleSize,16);
  assert.ok(result.navigationTitleLine2);
  assert.ok(result.navigationBannerHeight>54 && result.navigationBannerHeight<=117);
  assert.equal(result.navigationOverflow,true);
  assert.ok(result.pages.length>1);
  const full=result.pages.flat().map(row=>row.text).join('').replace(/\s/g,'');
  assert.equal(full,(title+subtitle).replace(/\s/g,''));
  const short=format('等待定位','百度步行路线 · 等待新位置');
  assert.equal(short.navigationTitleSize,19);
  assert.equal(short.navigationBannerHeight,55);
  assert.equal(short.navigationTitleLine2,'');
  assert.equal(short.navigationTitleLine3,'');
});
test('navigation banner rejects whitespace and strips markup and invisible control characters',()=>{
  const format=bannerFormatter();
  const empty=format(' \n\u200b\uFEFF','<b> </b>');
  assert.equal(empty.navigationTitleLine1,'等待导航');
  assert.equal(empty.navigationSubtitleLine1,'等待定位或路线更新');
  const instruction=format('<b>右转</b>&nbsp;进入道路\u0000','剩余&nbsp;80 m');
  assert.equal(instruction.navigationTitle,'右转 进入道路');
  assert.equal(instruction.navigationSubtitle,'剩余 80 m');
});
test('page submits banner content and dimensions together and clears old lines on short updates',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../pages/index/index.ink'),'utf8')
    .match(/<script setup>([\s\S]*?)<\/script>/)[1].replace(/^import .+;$/gm,'').replace('export default','this.page =');
  const scope={endpoint:'ws://127.0.0.1:8787/ws',formatNavigationBanner:bannerFormatter()};
  vm.runInNewContext(source,scope);
  const page=scope.page,patches=[];
  page.setData=patch=>{patches.push(patch);Object.assign(page.data,patch);};
  page.updateData({navigationTitle:'沿当前道路继续前行，经过十字路口后向右转进入目的地所在街道',navigationSubtitle:'剩余 650 m'});
  assert.equal(patches.length,1);
  assert.ok(patches[0].navigationTitleLine2);
  assert.ok(patches[0].navigationBannerHeight>54);
  page.updateData({navigationTitle:'等待定位',navigationSubtitle:'等待新位置'});
  assert.equal(patches.length,2);
  assert.equal(page.data.navigationTitleLine2,'');
  assert.equal(page.data.navigationTitleLine3,'');
  page.updateData({navigationTitle:'等待定位',navigationSubtitle:'等待新位置'});
  assert.equal(patches.length,2);
  page.updateData({navigationTitle:'\u200b',navigationSubtitle:' '});
  assert.equal(page.data.navigationTitleLine1,'等待导航');
  assert.equal(page.data.navigationSubtitleLine1,'等待定位或路线更新');
  const count=patches.length,pages=page.navigationDetailPages;
  page.updateData({navigationTitle:'\u200b',navigationSubtitle:' '});
  assert.equal(patches.length,count);
  assert.equal(page.navigationDetailPages,pages);
});
test('depth brightness decreases with distance and invalid samples remain dark', () => {
  const color = load('depth');
  assert.equal(color(0.2, 0.2, 4), 'rgb(0,255,0)');
  assert.equal(color(4, 0.2, 4), 'rgb(0,30,0)');
  const values = [0.2, 0.6, 1, 2, 4].map(v => Number(color(v, 0.2, 4).split(',')[1]));
  assert.ok(values.every((v, i) => i === 0 || v < values[i - 1]));
  assert.equal(color(0.1, 0.2, 4), color(0.2, 0.2, 4));
  assert.equal(color(5, 0.2, 4), color(4, 0.2, 4));
  for (const invalid of [null, 0, -1, NaN, 65.535]) assert.equal(color(invalid, 0.2, 4), '#071109');
});
test('glasses submit rows for repeated-view refresh and apply latest depth when HUD returns', () => {
  const source = fs.readFileSync(path.join(__dirname, '../pages/index/index.ink'), 'utf8')
    .match(/<script setup>([\s\S]*?)<\/script>/)[1]
    .replace(/^import .+;$/gm, '').replace('export default', 'this.page =');
  const scope = { endpoint: 'ws://127.0.0.1:8787/ws', depthColor: load('depth') };
  vm.runInNewContext(source, scope);
  const page = scope.page, updates = [];
  page.data.pageIndex = 2;
  page.mock = true;
  page.data.pageIndex = 2;
  page.setData = patch => {
    updates.push(patch);
    assert.ok(Object.keys(patch).every(key => !key.includes('[')), 'Nested paths cannot refresh the repeated view');
    Object.assign(page.data, patch);
  };
  const frame = { depth: Array(64).fill(0.6), nearest: 0.6, valid: 64, nearM: 0.2, farM: 4 };
  page.applyFrame(frame);
  assert.equal(page.data.rows[0].cells[0].color, scope.depthColor(0.6, 0.2, 4));
  assert.equal(page.data.nearest, '0.600');
  assert.ok(Object.hasOwn(updates[0], 'rows'), 'Rows must be submitted to invalidate the repeated view');
  const count = updates.length;
  page.applyFrame(frame);
  assert.equal(updates.length, count);
  page.toggleHud();
  const next = { ...frame, depth: Array(64).fill(1), nearest: 1 };
  page.latestFrame = next;
  page.applyFrame(next);
  assert.equal(page.data.rows[0].cells[0].color, scope.depthColor(0.6, 0.2, 4));
  page.toggleHud();
  assert.equal(page.data.rows[0].cells[0].color, scope.depthColor(1, 0.2, 4));
  assert.equal(page.data.nearest, '1.000');
});
test('page swipes clamp at boundaries, resume camera only when wanted and restore newest TOF grid', () => {
  const source = fs.readFileSync(path.join(__dirname, '../pages/index/index.ink'), 'utf8')
    .match(/<script setup>([\s\S]*?)<\/script>/)[1]
    .replace(/^import .+;$/gm, '').replace('export default', 'this.page =');
  let resetScroll;
  const scope = { endpoint: 'ws://127.0.0.1:8787/ws', depthColor: load('depth'),
    setTimeout: fn => { resetScroll = fn; return 1; }, clearTimeout() {} };
  vm.runInNewContext(source, scope);
  const page = scope.page;
  page.setData = patch => Object.assign(page.data, patch);
  const root = { scrollLeft: 112, scrollTop: 0 };
  page.querySelector = () => root;
  page.alive = true; page.foreground = true; page.cameraWanted = true;
  let starts = 0, stops = 0, maps = 0;
  page.camera = { start: () => starts++, stop: () => stops++ };
  page.navigation = { refresh: () => maps++ };
  const swipe = (x, y, endX, endY) => {
    page.beginSwipe({ clientX: x, clientY: y });
    page.endSwipe({ clientX: endX, clientY: endY });
  };
  page.previousPage(); assert.equal(page.data.pageIndex, 0);
  swipe(300, 100, 275, 100); assert.equal(page.data.pageIndex, 0);
  swipe(300, 100, 220, 190); assert.equal(page.data.pageIndex, 0);
  swipe(300, 100, 180, 100); assert.equal(page.data.pageIndex, 1);
  assert.equal(maps, 1); assert.equal(stops, 1);
  assert.equal(root.scrollLeft, 0);
  root.scrollLeft = 92; resetScroll(); assert.equal(root.scrollLeft, 0);
  const frame = { depth: Array(64).fill(0.6), nearest: 0.6, valid: 64 };
  page.latestFrame = frame; page.applyFrame(frame);
  assert.equal(page.data.rows[0].cells[0].color, '#071109');
  page.nextPage();
  assert.equal(page.data.rows[0].cells[0].color, scope.depthColor(0.6, 0.2, 4));
  page.onKeyUp({ code: 'ArrowRight', preventDefault() {} });
  page.nextPage(); assert.equal(page.data.pageIndex, 3);
  page.data.detailsVisible = true;
  swipe(120, 100, 240, 100); assert.equal(page.data.pageIndex, 3);
  page.onKeyUp({ code: 'Backspace', preventDefault() {} });
  assert.equal(page.data.detailsVisible, false);
  page.showCameraPage(); assert.equal(starts, 1);
  page.data.cameraLive = true; page.toggleCamera();
  assert.equal(page.cameraWanted, false);
  page.showMapPage(); page.showCameraPage(); assert.equal(starts, 1);
  page.selectPage(NaN); page.selectPage(-1); page.selectPage(4);
  assert.equal(page.data.pageIndex, 0);
  page.beginSwipe({ x: 300, y: 100 }); page.cancelSwipe(); page.endSwipe({ x: 100, y: 100 });
  assert.equal(page.data.pageIndex, 0);
});
function harness(open, capture, clock = Date) {
  const states = [], calls = [], scheduled = new Map();
  let nextTimer = 0;
  const make = load('camera', {
    navigator: { mediaDevices: { getUserMedia: open } },
    ImageCapture: class { grabFrame() { return capture(); } },
    setTimeout: (fn, delay) => { const id = ++nextTimer; scheduled.set(id, { fn, delay }); return id; },
    clearTimeout: id => {
      assert.ok(Number.isInteger(id), 'Native AIUI requires a numeric timer ID');
      scheduled.delete(id);
    },
    Date: clock,
  });
  const fills = [];
  const context = {
    drawImage: (...args) => calls.push(args),
    getImageData: () => assert.fail('Camera must not copy RGBA into JavaScript'),
    fillRect: () => assert.fail('Preview must not blend a full-frame overlay'),
    set filter(value) { assert.fail('Preview must not run a full-frame filter'); },
    save() {}, restore() {}, flush() {}, clearRect() {},
  };
  return { camera: make(context, state => states.push(state), { width: 2, height: 1 }), states, calls, scheduled, fills };
}
test('camera crops with one direct draw, closes frames and stops pending work', async () => {
  let stopped = 0, closed = 0;
  const pending = deferred();
  const stream = { getTracks: () => [{ stop: () => stopped++ }], getVideoTracks: () => [{}] };
  let frames = 0;
  const h = harness(async () => stream, () => ++frames === 1
    ? Promise.resolve({ width: 4, height: 4, close: () => closed++ }) : pending.promise);
  await h.camera.start();
  assert.equal(closed, 1);
  assert.equal(h.states.at(-1).cameraLive, true);
  assert.deepEqual(h.calls[0].slice(1), [0, 1, 4, 2, 0, 0, 2, 1]);
  assert.equal(h.calls.length, 1);
  assert.equal(h.states.at(-1).cameraSize, '4×4');
  const next = [...h.scheduled.values()].find(t => t.delay < 1500);
  const drawing = next.fn();
  h.camera.stop();
  pending.resolve({ width: 4, height: 4, close: () => closed++ });
  await drawing;
  assert.equal(stopped, 1);
  assert.equal(closed, 2);
  assert.equal(h.calls.length, 1);
});
test('slow camera frames start the next capture without a zero-delay timer', async () => {
  let now = 0, captures = 0, closed = 0;
  const nextFrame = deferred();
  const h = harness(async () => ({ getTracks: () => [{ stop() {} }], getVideoTracks: () => [{}] }), () => {
    captures++;
    if (captures === 1) {
      now += 80;
      return Promise.resolve({ width: 320, height: 240, close: () => closed++ });
    }
    return nextFrame.promise;
  }, { now: () => now });
  await h.camera.start();
  assert.equal(captures, 2);
  assert.equal(closed, 1);
  assert.ok([...h.scheduled.values()].every(timer => timer.delay === 1500));
  h.camera.stop();
  nextFrame.resolve({ width: 320, height: 240, close: () => closed++ });
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(closed, 2);
  assert.equal(captures, 2);
});
test('camera size limit falls back only for an unsupported device constraint', async () => {
  const requests = [];
  const h = harness(async request => {
    requests.push(request);
    if (requests.length === 1) throw Object.assign(new Error('fixed size'), { name: 'OverconstrainedError' });
    return { getTracks: () => [{ stop() {} }], getVideoTracks: () => [{}] };
  }, async () => ({ width: 640, height: 480, close() {} }));
  await h.camera.start();
  assert.equal(requests.length, 2);
  assert.equal(requests[0].video.width.max, 320);
  assert.equal(requests[1].video.width.ideal, 320);
  assert.equal(h.states.at(-1).cameraSize, '640×480');
  h.camera.stop();
});
test('a camera granted after the page closes is immediately released', async () => {
  const open = deferred();
  let stopped = 0;
  const h = harness(() => open.promise, () => assert.fail('Hidden page must not capture'));
  const starting = h.camera.start();
  h.camera.stop();
  open.resolve({ getTracks: () => [{ stop: () => stopped++ }] });
  await starting;
  assert.equal(stopped, 1);
  assert.equal(h.calls.length, 0);
  assert.equal(h.scheduled.size, 0);
});
test('permission errors and frame timeout release camera without stale results', async () => {
  const rejected = harness(async () => { throw Object.assign(new Error('denied'), { name: 'NotAllowedError' }); }, () => {});
  await rejected.camera.start();
  assert.equal(rejected.states.at(-1).cameraStatus, '摄像头权限被拒绝');
  let stopped = 0, closed = 0;
  const pending = deferred();
  const h = harness(async () => ({ getVideoTracks: () => [{}], getTracks: () => [{ stop: () => stopped++ }] }), () => pending.promise);
  const starting = h.camera.start();
  // Let getUserMedia settle and the grabFrame timeout register.
  for (let i = 0; i < 8; i++) await Promise.resolve();
  const timeout = [...h.scheduled.values()].find(t => t.delay === 1500);
  assert.ok(timeout);
  timeout.fn();
  await starting;
  assert.equal(stopped, 1);
  assert.equal(h.states.at(-1).cameraLive, false);
  pending.resolve({ close: () => closed++ });
  for (let i = 0; i < 4; i++) await Promise.resolve();
  assert.equal(closed, 1);
});
