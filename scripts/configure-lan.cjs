const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { execFileSync } = require('node:child_process');
const config = require('../config.json');

const candidates = Object.values(os.networkInterfaces()).flat()
  .filter(ip => ip && ip.family === 'IPv4' && !ip.internal && !ip.address.startsWith('169.254.'))
  .map(ip => ip.address);
let address = process.argv[2];
if (!address && process.platform === 'win32') {
  try {
    const output = execFileSync('powershell.exe', ['-NoProfile', '-Command',
      'Get-NetIPConfiguration | Where-Object { $null -ne $_.IPv4DefaultGateway } | ForEach-Object { $_.IPv4Address.IPAddress }'],
    { encoding: 'utf8', timeout: 15000 });
    const defaults = [...new Set(output.trim().split(/\s+/).filter(ip => candidates.includes(ip)))];
    if (defaults.length === 1) address = defaults[0];
  } catch (error) { console.warn('Default adapter query unavailable:', error.message); }
}
if (!address && candidates.length === 1) address = candidates[0];
if (!address) {
  console.error('Choose the PC IP reachable from the glasses. Local IPv4:', candidates.join(', '));
  console.error('Usage: npm run configure:lan -- 192.168.1.10');
  process.exitCode = 1;
} else if (net.isIP(address) !== 4 || ![...candidates, '127.0.0.1'].includes(address)) {
  console.error('Expected an IPv4 assigned to this computer, or 127.0.0.1 for local preview.');
  process.exitCode = 1;
} else {
  const endpoint = `ws://${address}:${config.httpPort}/ws`;
  fs.writeFileSync(path.join(__dirname, '../pages/index/connection.js'),
    '// PC LAN endpoint. Refresh with npm run configure:lan after changing networks.\n'
    + '// UDP is received by the PC; glasses receive the WebSocket stream.\n'
    + `export const endpoint = '${endpoint}';\n`);
  console.log('PC IP:', address);
  console.log('PC UDP target:', address + ':' + config.udpPort);
  console.log('Glasses WebSocket endpoint:', endpoint);
  console.log('Rebuild and upload tof.aix after configuration.');
}
