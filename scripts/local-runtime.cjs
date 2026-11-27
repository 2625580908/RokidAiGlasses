// AIX CLI 0.13 has no local-runtime option. Adapt only its preview server;
// leave the installed CLI and the application's network requests untouched.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const runtimeRoot = path.dirname(require.resolve('@yodaos-pkg/ink'));
const { version } = require('@yodaos-pkg/ink/package.json');
const prefix = '/__ink_runtime/';
const originalFetch = globalThis.fetch;

// Resolve the preview version from the same installed package we serve.
globalThis.fetch = function (input, ...args) {
  const url = String(input instanceof Request ? input.url : input);
  if (/^https:\/\/registry\.(?:npmjs\.org|npmmirror\.com)\/@yodaos-pkg%2[fF]ink$/.test(url)) {
    return Promise.resolve(Response.json({
      'dist-tags': { latest: version },
      versions: { [version]: {} },
    }));
  }
  return originalFetch.call(this, input, ...args);
};

const createServer = http.createServer;
http.createServer = function (...args) {
  const listenerIndex = args.findIndex(arg => typeof arg === 'function');
  if (listenerIndex !== -1) {
    const listener = args[listenerIndex];
    args[listenerIndex] = function (req, res) {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      if (pathname.startsWith(prefix)) {
        let file;
        try {
          file = path.resolve(runtimeRoot, decodeURIComponent(pathname.slice(prefix.length)));
        } catch {
          res.writeHead(400).end('Invalid runtime path');
          return;
        }
        if (!file.startsWith(runtimeRoot + path.sep)) {
          res.writeHead(403).end('Invalid runtime path');
          return;
        }
        fs.stat(file, (error, stat) => {
          if (error || !stat.isFile()) {
            res.writeHead(404).end('Runtime asset not found');
            return;
          }
          const type = path.extname(file) === '.wasm' ? 'application/wasm'
            : path.extname(file) === '.js' ? 'text/javascript' : 'application/octet-stream';
          res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
          const stream = fs.createReadStream(file);
          stream.on('error', () => res.destroy());
          stream.pipe(res);
        });
        return;
      }
      const end = res.end;
      res.end = function (chunk, ...endArgs) {
        if (typeof chunk === 'string' && chunk.includes('<script type="importmap">')) {
          chunk = chunk.replace(
            /https:\/\/ga\.jspm\.io\/npm:@yodaos-pkg\/ink@[^"]+\/index\.js/g,
            prefix + 'index.js',
          );
        }
        return end.call(this, chunk, ...endArgs);
      };
      return listener.call(this, req, res);
    };
  }
  return createServer.apply(this, args);
};
