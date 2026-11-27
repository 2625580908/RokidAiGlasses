const { test } = require('node:test');
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const WebSocket = require('ws');
const { createBridge } = require('./bridge.cjs');
const { createSimulator } = require('./simulator.cjs');
test('raw simulated UDP depth stays within zero to four metres', { timeout: 5000 }, async () => {
  const receiver = dgram.createSocket('udp4');
  await new Promise(resolve => receiver.bind(0, '127.0.0.1', resolve));
  const simulator = createSimulator({ host: '127.0.0.1', port: receiver.address().port });
  let packets = 0, ceilingSeen = false;
  try {
    const done = new Promise((resolve, reject) => {
      receiver.on('message', buffer => {
        try {
          const frame = JSON.parse(buffer.toString());
          assert.equal(frame.depth.length, 64);
          assert.equal(frame.unit, 'm');
          assert.ok(frame.depth.every(v => Number.isFinite(v) && v >= 0 && v <= 4
            && Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-9));
          ceilingSeen ||= frame.depth.includes(4);
          if (++packets === 20) resolve();
        } catch (error) { reject(error); }
      });
      receiver.on('error', reject);
    });
    simulator.start({ fps: 60, frames: 20 });
    await done;
    assert.ok(ceilingSeen, 'Values at the far limit must clamp to 4 m');
  } finally { simulator.close(); receiver.close(); }
});
test('relay sends an idle frame immediately and collapses bursts to latest', { timeout: 5000 }, async () => {
  const bridge = createBridge({ bind: '127.0.0.1', udpPort: 0, httpPort: 0, maxFps: 1 });
  const ports = await bridge.start();
  const udp = dgram.createSocket('udp4');
  const socket = new WebSocket(`ws://127.0.0.1:${ports.httpPort}/ws`);
  const frames = [];
  let receive;
  socket.on('message', data => {
    const msg = JSON.parse(data);
    if (msg.type === 'frame') { frames.push(msg); if (receive) receive(msg); }
  });
  const send = seq => new Promise((resolve, reject) => udp.send(
    Buffer.from(JSON.stringify({ unit: 'm', depth: Array(64).fill(0.6), seq })),
    ports.udpPort, '127.0.0.1', e => e ? reject(e) : resolve()));
  try {
    await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
    const first = new Promise(resolve => { receive = resolve; });
    await send(0);
    const frame = await first;
    assert.equal(frame.seq, 0);
    assert.ok(frame.relayAgeMs < 200, 'An idle frame must not wait for the one-second limiter');
    const last = new Promise(resolve => { receive = resolve; });
    for (let seq = 1; seq <= 20; seq++) await send(seq);
    assert.equal((await last).seq, 20);
    assert.equal(frames.length, 2);
    assert.equal(frames.at(-1).depth.length, 64);
  } finally { socket.terminate(); udp.close(); await bridge.close(); }
});
test('dashboard simulation control sends exact limits, stops and restarts', { timeout: 10000 }, async () => {
  const bridge = createBridge({ bind: '127.0.0.1', udpPort: 0, httpPort: 0 });
  const ports = await bridge.start();
  const base = `http://127.0.0.1:${ports.httpPort}`;
  const read = async path => (await fetch(base + path)).json();
  const control = async body => {
    const response = await fetch(base + '/api/simulator', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { code: response.status, state: await response.json() };
  };
  const wait = async predicate => {
    const deadline = Date.now() + 3000;
    do {
      const state = await read('/api/status');
      if (predicate(state)) return state;
      await new Promise(resolve => setTimeout(resolve, 30));
    } while (Date.now() < deadline);
    assert.fail('Simulation state did not reach expected result');
  };
  try {
    assert.equal((await read('/api/simulator')).running, false);
    for (const options of [{ fps: 0, frames: 0 }, { fps: 61, frames: 0 }, { fps: 1.5, frames: 0 },
      { fps: 10, frames: -1 }, { fps: 10, frames: 1.5 }, { fps: '10', frames: 0 }])
      assert.equal((await control({ action: 'start', ...options })).code, 400);
    assert.equal((await read('/api/status')).received, 0);
    assert.equal((await control({ action: 'start', fps: 30, frames: 3 })).code, 200);
    const finished = await wait(s => !s.simulator.running && s.received === 3);
    assert.equal(finished.simulator.sent, 3);
    assert.equal(finished.rejected, 0);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal((await read('/api/status')).received, 3);
    await control({ action: 'start', fps: 30, frames: 0 });
    await wait(s => s.received >= 5 && s.simulator.running);
    // Invalid changes must not stop an already running stream.
    assert.equal((await control({ action: 'start', fps: 99, frames: 0 })).code, 400);
    assert.equal((await read('/api/simulator')).running, true);
    assert.equal((await control({ action: 'stop' })).state.running, false);
    await new Promise(resolve => setTimeout(resolve, 100));
    const stopped = await read('/api/status');
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal((await read('/api/status')).received, stopped.received);
    await control({ action: 'start', fps: 60, frames: 2 });
    const restarted = await wait(s => !s.simulator.running && s.received === stopped.received + 2);
    assert.equal(restarted.simulator.sent, 2);
    assert.match(await (await fetch(base + '/')).text(), /开始模拟/);
    assert.equal((await fetch(base + '/simulator.css')).status, 200);
  } finally { await bridge.close(); }
});
test('real UDP -> websocket, bad packets, cached frame and stale status', { timeout: 10000 }, async () => {
  const bridge = createBridge({ bind: '127.0.0.1', udpPort: 0, httpPort: 0, staleMs: 100 });
  const ports = await bridge.start();
  const udp = dgram.createSocket('udp4');
  const socket = new WebSocket(`ws://127.0.0.1:${ports.httpPort}/ws`);
  const queue = [];
  socket.on('message', data => queue.push(JSON.parse(data)));
  try {
    await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
    const connection = queue.find(message => message.type === 'connection')
      || await new Promise(resolve => socket.on('message', data => {
        const msg = JSON.parse(data); if (msg.type === 'connection') resolve(msg);
      }));
    assert.equal(connection.receiverIp, '127.0.0.1');
    assert.equal(connection.relayIp, '127.0.0.1');
    assert.equal(connection.relayPort, ports.httpPort);
    assert.equal(connection.udpPort, ports.udpPort);
    assert.equal(connection.transport, 'websocket');
    const framePromise = new Promise(resolve => socket.on('message', data => {
      const msg = JSON.parse(data); if (msg.type === 'frame') resolve(msg);
    }));
    const depth = Array.from({ length: 64 }, (_, i) => (500 + i * 10) / 1000);
    await new Promise((resolve, reject) => udp.send(Buffer.from('bad'), ports.udpPort, '127.0.0.1', e => e ? reject(e) : resolve()));
    await new Promise((resolve, reject) => udp.send(Buffer.from(JSON.stringify({ unit: 'm', depth, seq: 7 })), ports.udpPort, '127.0.0.1', e => e ? reject(e) : resolve()));
    const frame = await framePromise;
    assert.deepEqual(frame.depth, depth); assert.equal(frame.seq, 7); assert.equal(frame.nearest, 0.5);
    assert.equal(frame.unit, 'm'); assert.equal(frame.nearM, 0.2); assert.equal(frame.farM, 4);
    assert.equal(frame.source, 'sensor');
    const html = await fetch(`http://127.0.0.1:${ports.httpPort}/`).then(r => r.text());
    assert.match(html, /8 × 8/);
    const newcomer = new WebSocket(`ws://127.0.0.1:${ports.httpPort}/ws`);
    const cached = await new Promise((resolve, reject) => {
      newcomer.on('error', reject);
      newcomer.on('message', data => { const m = JSON.parse(data); if (m.type === 'frame') resolve(m); });
    });
    assert.equal(cached.id, frame.id); newcomer.terminate();
    const stale = await new Promise(resolve => {
      socket.on('message', data => { const m = JSON.parse(data); if (m.type === 'status' && m.stale) resolve(m); });
    });
    assert.equal(stale.received, 1); assert.equal(stale.rejected, 1);
    assert.equal(stale.unit, 'm'); assert.equal(stale.nearM, 0.2); assert.equal(stale.farM, 4);
  } finally { socket.terminate(); udp.close(); await bridge.close(); }
});
