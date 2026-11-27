# TOF UDP test

PC relay: `npm start`; simulated UDP stream: `npm run simulate`.
Browser dashboard: http://localhost:8787. Glasses use WebSocket via the PC relay.
Configure ports/range in config.json and glasses endpoint in pages/index/connection.js.
Run `npm test`, `npm run check`, `npm run build` after relevant changes.
