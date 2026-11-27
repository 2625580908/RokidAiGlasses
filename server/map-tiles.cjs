const fs = require('node:fs/promises');
const path = require('node:path');
const cache = path.join(__dirname, '..', '.map-cache');
const pending = new Map();
const WEEK = 7*24*3600*1000;
async function tile(req, res, match) {
  // Ink's browser preview fetches network images before decoding them.
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Cross-Origin-Resource-Policy','cross-origin');
  const [z,x,y] = match.slice(1).map(Number);
  if (z<0 || z>19 || x<0 || y<0 || x>=2**z || y>=2**z) { res.writeHead(400).end('Invalid tile'); return; }
  const id = `${z}-${x}-${y}`, file = path.join(cache,id+'.png');
  try {
    let bytes;
    try { const stat=await fs.stat(file); if (Date.now()-stat.mtimeMs<WEEK) bytes=await fs.readFile(file); } catch {}
    if (!bytes) {
      if (!pending.has(id)) {
        const work=(async () => {
          const response = await fetch(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`, {
            headers: { 'User-Agent':'Rokid-TOF-Navigation/1.0 (local glasses map viewer)' }, signal:AbortSignal.timeout(10000),
          });
          if (!response.ok) throw new Error('Tile unavailable');
          const b=Buffer.from(await response.arrayBuffer());
          if (!b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new Error('Invalid tile');
          await fs.mkdir(cache,{recursive:true}); await fs.writeFile(file,b); return b;
        })();
        pending.set(id,work); work.finally(()=>pending.delete(id)).catch(()=>{});
      }
      bytes=await pending.get(id);
    }
    res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'public, max-age=604800'}); res.end(bytes);
  } catch { res.writeHead(502,{'Cache-Control':'no-store'}).end('Map tile unavailable'); }
}
module.exports = { tile };
