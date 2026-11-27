const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

// AIX CLI 0.13 scans all files, including development dependencies.
// Run against a temporary source directory containing only the app.
const root = path.resolve(__dirname, '..');
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'tof-aiui-'));
const mode = process.argv[2];
if (!['dev', 'build', 'check'].includes(mode)) {
  fs.rmSync(stage, { recursive: true, force: true });
  throw new Error('Expected dev, build or check');
}

function syncSource() {
  for (const file of ['app.js', 'app.json', 'AGENTS.md']) {
    fs.copyFileSync(path.join(root, file), path.join(stage, file));
  }
  fs.rmSync(path.join(stage, 'pages'), { recursive: true, force: true });
  fs.cpSync(path.join(root, 'pages'), path.join(stage, 'pages'), { recursive: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    main: manifest.main,
    dependencies: {},
  }, null, 2));
}

const watchers = [];
let timer;
function cleanup() {
  clearTimeout(timer);
  for (const watcher of watchers) watcher.close();
  fs.rmSync(stage, { recursive: true, force: true });
}

try {
  syncSource();
  const args = mode === 'dev' ? ['preview', stage, '--dev', '--launch', '--launch-target', 'blank']
    : mode === 'build' ? ['pack', stage, '-o', path.join(root, 'tof.aix')]
      : ['check', stage];
  const cli = path.join(root, 'node_modules', '@yodaos-pkg', 'aix-cli', 'dist', 'cli.js');
  const nodeArgs = mode === 'dev' ? ['--require', path.join(__dirname, 'local-runtime.cjs')] : [];
  const child = spawn(process.execPath, [...nodeArgs, cli, ...args], { cwd: root, stdio: 'inherit' });
  child.on('error', error => {
    console.error(error.message);
    cleanup();
    process.exitCode = 1;
  });
  child.on('exit', code => {
    cleanup();
    process.exitCode = code === null ? 1 : code;
  });
  if (mode === 'dev') {
    const sync = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        try { syncSource(); } catch (error) { console.error('Source sync:', error.message); }
      }, 150);
    };
    watchers.push(fs.watch(path.join(root, 'pages'), { recursive: true }, sync));
    watchers.push(fs.watch(root, (event, filename) => {
      if (['app.js', 'app.json', 'AGENTS.md', 'package.json'].includes(String(filename))) sync();
    }));
    process.on('SIGINT', () => child.kill('SIGINT'));
    process.on('SIGTERM', () => child.kill('SIGTERM'));
  }
} catch (error) {
  cleanup();
  throw error;
}
