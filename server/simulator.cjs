const dgram = require('node:dgram');
const config = require('../config.json');
function createSimulator({ host = config.simulator.host, port = config.udpPort } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('Invalid simulator port');
  const socket = dgram.createSocket('udp4');
  let timer = null, seq = 0, sent = 0, fps = config.simulator.fps, frames = 0, error = null;
  const status = () => ({ running: timer !== null, fps, frames, sent, error });
  function stop() { clearTimeout(timer); timer = null; return status(); }
  socket.on('error', e => { error = e.message; stop(); });
  function start(options = {}) {
    const nextFps = options.fps === undefined ? fps : options.fps;
    const nextFrames = options.frames === undefined ? 0 : options.frames;
    if (!Number.isInteger(nextFps) || nextFps < 1 || nextFps > 60
        || !Number.isSafeInteger(nextFrames) || nextFrames < 0 || nextFrames > 1000000)
      throw new Error('发送频率须为 1–60 的整数，发送帧数须为 0–1000000 的整数');
    stop();
    fps = nextFps; frames = nextFrames; sent = 0; error = null;
    const interval = 1000 / fps;
    let nextAt = performance.now() + interval;
    function sendFrame() {
      const t = seq / fps;
      const cx = 3.5 + 2.2 * Math.sin(t * 0.7);
      const cy = 3.5 + 2 * Math.cos(t * 0.5);
      const depth = Array.from({ length: 64 }, (_, i) => {
        const radius2 = (i % 8 - cx) ** 2 + (Math.floor(i / 8) - cy) ** 2;
        const distanceM = Math.round((4 - 3.6 * Math.exp(-radius2 / 3.5) + 0.08 * Math.sin(t + i)) * 1000) / 1000;
        return i === 0 ? 0 : Math.max(0, Math.min(4, distanceM));
      });
      socket.send(Buffer.from(JSON.stringify({ width: 8, height: 8, unit: 'm', source: 'mock', seq: seq++, depth })), port, host);
      sent++;
      if (frames && sent >= frames) { stop(); return; }
      // Compensate timer drift; skip missed deadlines instead of sending bursts.
      const now = performance.now();
      nextAt = now - nextAt >= interval ? now + interval : nextAt + interval;
      timer = setTimeout(sendFrame, Math.max(0, nextAt - performance.now()));
    }
    timer = setTimeout(sendFrame, interval);
    return status();
  }
  function close() {
    stop();
    try { socket.close(); } catch (e) { if (e.code !== 'ERR_SOCKET_DGRAM_NOT_RUNNING') throw e; }
  }
  return { start, stop, status, close };
}
if (require.main === module) {
  const host = process.argv[2] || config.simulator.host;
  const port = Number(process.argv[3] || config.udpPort);
  const simulator = createSimulator({ host, port });
  simulator.start();
  console.log('SIMULATED data (not a sensor): ' + host + ':' + port + ' at ' + config.simulator.fps + ' FPS');
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => simulator.close());
}
module.exports = { createSimulator };
