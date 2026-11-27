const dgram = require('node:dgram');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { WebSocketServer, WebSocket } = require('ws');
const { decodePacket } = require('./protocol.cjs');
const { createSimulator } = require('./simulator.cjs');
const { createNavigationService } = require('./navigation-service.cjs');
const { tile } = require('./map-tiles.cjs');
const defaults = require('../config.json');

function createBridge(options = {}) {
  const config = { ...defaults, ...options };
  for (const key of ['udpPort', 'httpPort'])
    if (!Number.isInteger(config[key]) || config[key] < 0 || config[key] > 65535)
      throw new Error(key + ' must be a valid port');
  if (!(Number.isFinite(config.farM) && Number.isFinite(config.nearM)
      && config.farM > config.nearM && config.nearM >= 0 && config.staleMs > 0
      && config.maxFps > 0 && config.maxFps <= 60)) throw new Error('Invalid depth range or timing config');
  const udp = dgram.createSocket('udp4');
  let lastFrame = null, frameId = 0, rejected = 0, received = 0;
  let frameTimer = null, lastForwardAt = -Infinity;
  let rate = 0, rateCount = 0, running = false;
  let simulator = null;
  const navigation = createNavigationService({ ...options.navigation, broadcast });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost'), pathname = url.pathname;
    if (pathname === '/api/navigation' || pathname.startsWith('/api/navigation/')) {
      navigation.handle(req,res,url); return;
    }
    const tileMatch = pathname.match(/^\/api\/map\/tile\/(\d+)\/(\d+)\/(\d+)\.png$/);
    if (tileMatch && req.method === 'GET') { tile(req,res,tileMatch); return; }
    if (pathname === '/api/simulator') {
      const reply = (code, body) => {
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(body));
      };
      if (req.method === 'GET') { reply(200, simulator.status()); return; }
      if (req.method !== 'POST') { reply(405, { error: '请使用 GET 或 POST' }); return; }
      let body = '', tooLarge = false;
      req.on('data', chunk => {
        if (tooLarge) return;
        if (Buffer.byteLength(body) + chunk.length > 1024) {
          tooLarge = true; reply(413, { error: '请求过大' }); return;
        }
        body += chunk;
      });
      req.on('end', () => {
        if (tooLarge) return;
        try {
          const data = JSON.parse(body);
          if (!data || !['start', 'stop'].includes(data.action)) throw new Error('无效的模拟操作');
          const result = data.action === 'start' ? simulator.start(data) : simulator.stop();
          reply(200, result);
          broadcast(status());
        } catch (error) { reply(400, { error: error.message }); }
      });
      return;
    }
    if (pathname === '/api/status') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(status()));
      return;
    }
    const vendor = { '/vendor/maplibre-gl.mjs':'maplibre-gl.mjs', '/vendor/maplibre-gl-worker.mjs':'maplibre-gl-worker.mjs',
      '/vendor/maplibre-gl-shared.mjs':'maplibre-gl-shared.mjs', '/vendor/maplibre-gl.css':'maplibre-gl.css' }[pathname];
    const file = vendor || { '/': 'index.html', '/dashboard.js': 'dashboard.js', '/style.css': 'style.css', '/simulator.css': 'simulator.css', '/navigation.js':'navigation.js', '/navigation.css':'navigation.css' }[pathname];
    if (!file) { res.writeHead(404).end('Not found'); return; }
    const type = /\.(mjs|js)$/.test(file) ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
    res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-cache' });
    const stream = fs.createReadStream(vendor ? path.join(__dirname,'..','node_modules','maplibre-gl','dist',file) : path.join(__dirname, '..', 'web', file));
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  });
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 });
  function status() {
    return {
      type: 'status', udpPort: udp.address().port, received, rejected, fps: rate,
      stale: !lastFrame || Date.now() - lastFrame.receivedAt > config.staleMs,
      lastReceivedAt: lastFrame ? lastFrame.receivedAt : null,
      unit: 'm', nearM: config.nearM, farM: config.farM, staleMs: config.staleMs,
      simulator: simulator ? simulator.status() : null,
    };
  }
  function send(client, message, reliable = false) {
    // A slow client receives the next fresh frame, never a growing old queue.
    if (client.readyState === WebSocket.OPEN && (reliable || client.bufferedAmount === 0))
      client.send(typeof message === 'string' ? message : serialize(message));
  }
  function serialize(message) {
    return JSON.stringify(message.type === 'frame'
      ? { ...message, relayAgeMs: Date.now() - message.receivedAt } : message);
  }
  function broadcast(message) {
    const payload = serialize(message);
    for (const client of wss.clients) send(client, payload, message.type === 'navigation');
  }
  function forwardFrame() {
    frameTimer = null;
    if (!running) return;
    lastForwardAt = performance.now();
    broadcast(lastFrame);
  }
  wss.on('connection', (client, request) => {
    client.on('error', () => {});
    // Socket peer address, not forwarded headers or a claimed device-interface address.
    const cleanIp = address => (address || '').replace(/^::ffff:/, '');
    send(client, {
      type: 'connection', transport: 'websocket',
      receiverIp: cleanIp(request.socket.remoteAddress),
      relayIp: cleanIp(request.socket.localAddress),
      relayPort: server.address().port, udpPort: udp.address().port,
    });
    // The tiny initial messages share one ordered write queue.
    client.send(serialize(status()));
    client.send(serialize(navigation.state()));
    client.on('message', buffer => {
      try { const message=JSON.parse(buffer.toString()); if (message.type==='position') navigation.locate(message); } catch {}
    });
    if (lastFrame) client.send(serialize(lastFrame));
  });
  udp.on('message', (buffer, remote) => {
    try {
      const frame = decodePacket(buffer);
      received++; rateCount++;
      lastFrame = {
        type: 'frame', ...frame, id: ++frameId, receivedAt: Date.now(),
        sender: remote.address + ':' + remote.port,
        nearM: config.nearM, farM: config.farM, staleMs: config.staleMs,
      };
      if (frameTimer === null) {
        const delay = 1000 / config.maxFps - (performance.now() - lastForwardAt);
        if (delay <= 0) forwardFrame();
        else frameTimer = setTimeout(forwardFrame, delay);
      }
    } catch (error) {
      rejected++;
      if (rejected <= 3 || rejected % 100 === 0) console.warn('Rejected UDP packet:', error.message);
    }
  });
  const timers = [];
  async function start() {
    await new Promise((resolve, reject) => {
      udp.once('error', reject);
      udp.bind(config.udpPort, config.bind, () => { udp.removeListener('error', reject); resolve(); });
    });
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.httpPort, config.bind, () => { server.removeListener('error', reject); resolve(); });
      });
    } catch (error) { udp.close(); throw error; }
    running = true;
    simulator = createSimulator({ host: '127.0.0.1', port: udp.address().port });
    if (config.autoSimulate) simulator.start();
    udp.on('error', error => console.error('UDP error:', error.message));
    server.on('error', error => console.error('HTTP error:', error.message));
    timers.push(setInterval(() => { rate = rateCount; rateCount = 0; broadcast(status()); }, 1000));
    return { udpPort: udp.address().port, httpPort: server.address().port };
  }
  async function close() {
    if (!running) return;
    running = false;
    simulator.close();
    clearTimeout(frameTimer); frameTimer = null;
    for (const timer of timers) clearInterval(timer);
    for (const client of wss.clients) client.terminate();
    await Promise.all([
      new Promise(resolve => wss.close(resolve)),
      new Promise(resolve => server.close(resolve)),
      new Promise(resolve => udp.close(resolve)),
    ]);
  }
  return { start, close };
}
if (require.main === module) {
  const bridge = createBridge();
  bridge.start().then(ports => {
    console.log('TOF UDP listening on 0.0.0.0:' + ports.udpPort);
    console.log('Dashboard: http://localhost:' + ports.httpPort);
    for (const list of Object.values(os.networkInterfaces()))
      for (const ip of list || []) if (ip.family === 'IPv4' && !ip.internal) {
        console.log('LAN dashboard: http://' + ip.address + ':' + ports.httpPort);
        console.log('Glasses endpoint: ws://' + ip.address + ':' + ports.httpPort + '/ws');
      }
  }).catch(error => { console.error('Bridge startup failed:', error.message); process.exitCode = 1; });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => bridge.close());
}
module.exports = { createBridge };
