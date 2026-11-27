const { spawn } = require('node:child_process');
const path = require('node:path');
const { createBridge } = require('../server/bridge.cjs');
const { endpoint } = (() => {
  const fs = require('node:fs');
  const text = fs.readFileSync(path.join(__dirname, '../pages/index/connection.js'), 'utf8');
  const match = text.match(/export const endpoint = '([^']+)'/);
  return { endpoint: match ? match[1] : '(configure pages/index/connection.js)' };
})();
const bridge = createBridge({ autoSimulate: true });
bridge.start().then(ports => {
  console.log('Demo dashboard: http://localhost:' + ports.httpPort);
  console.log('Glasses connects to:', endpoint);
  console.log('Receiver IP will be shown on glasses after the connection opens.');
  if (process.argv.includes('--open')) {
    const url = 'http://localhost:' + ports.httpPort;
    if (process.platform === 'win32')
      spawn('powershell.exe', ['-NoProfile', '-Command', "Start-Process '" + url + "'"], { stdio: 'ignore' })
        .on('error', error => console.warn('Open dashboard manually:', url, error.message));
  }
  console.log('模拟发送已开始，可在电脑页面设置频率、帧数或停止发送。');
}).catch(error => { console.error(error.message); process.exitCode = 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {
  await bridge.close();
});
