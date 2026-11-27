const fs = require('node:fs');
const path = require('node:path');
const { validPoint, bdToWgs } = require('./coordinates.cjs');
const keyFile = path.join(__dirname, 'baidu-key.local.json');
const clean = text => String(text || '').replace(/<[^>]*>/g, '').slice(0, 300);
function createNavigationService(options = {}) {
  const upstream = options.fetch || fetch, emit = options.broadcast || (() => {});
  let localKey = options.ak || '';
  if (!localKey) { try { localKey = JSON.parse(fs.readFileSync(keyFile, 'utf8')).ak || ''; } catch {} }
  const positions = { glasses: null, browser: null };
  let route = null, generation = 0, planning = false, navigationError = null;
  const key = () => process.env.BAIDU_MAP_AK || localKey;
  const currentPosition = () => [positions.glasses,positions.browser]
    .find(p=>p && Date.now()-p.receivedAt <= 15000) || null;
  const state = () => ({ type: 'navigation', route, position: currentPosition(), planning, error: navigationError });
  function locate(p) {
    if (!validPoint(p) || !Number.isFinite(p.accuracy) || p.accuracy < 0
      || !Number.isFinite(p.ageMs) || p.ageMs < 0 || p.ageMs > 15000) return false;
    const source = p.source==='browser'?'browser':'glasses';
    positions[source] = { latitude: p.latitude, longitude: p.longitude, accuracy: p.accuracy,
      receivedAt: Date.now()-p.ageMs, source };
    emit(state()); return true;
  }
  async function baidu(api, params) {
    if (!key()) throw new Error('尚未配置百度服务端 AK，请在电脑页面保存 AK');
    const url = new URL('https://api.map.baidu.com/' + api);
    Object.entries({ ...params, ak: key(), output: 'json' }).forEach(([k,v]) => url.searchParams.set(k,String(v)));
    let response;
    try { response = await upstream(url, { signal: AbortSignal.timeout(10000) }); }
    catch { throw new Error('百度服务请求失败或超时'); }
    if (!response.ok) throw new Error('百度服务 HTTP ' + response.status);
    const data = await response.json();
    if (data.status !== 0) {
      const detail = clean(data.message || data.msg).split(key()).join('[AK 已隐藏]');
      throw new Error('百度服务错误 ' + data.status + (detail ? '：' + detail : '，请检查 AK、API 权限和 IP 白名单'));
    }
    return data;
  }
  function point(location) {
    const p = { latitude: Number(location?.lat), longitude: Number(location?.lng) };
    if (!validPoint(p)) throw new Error('百度返回了无效坐标');
    return bdToWgs(p);
  }
  async function search(query, city) {
    if (!query?.trim() || query.length > 100 || !city?.trim() || city.length > 100) throw new Error('请输入地点和城市');
    const data = await baidu('place/v2/search', { query, region: city, city_limit: 'true', scope: 1, page_size: 10 });
    return { results: (data.results || []).filter(p => p.location).map(p => ({
      id: clean(p.uid), name: clean(p.name), address: clean(p.address), ...point(p.location),
    })) };
  }
  async function walking(data) {
    const ticket = ++generation;
    try {
    const origin = currentPosition(), destination = data.destination;
    if (!validPoint(origin)) throw new Error('起点需要当前 GPS 定位，请更新电脑定位或开启眼镜定位（15 秒内）');
    if (!validPoint(destination)) throw new Error('请选择有效的目的地');
    planning = true; navigationError = null; emit(state());
    const result = await baidu('directionlite/v1/walking', {
      origin: origin.latitude+','+origin.longitude, destination: destination.latitude+','+destination.longitude,
      coord_type: 'wgs84',
    });
    const r = result.result?.routes?.[0];
    if (!r || !Array.isArray(r.steps) || !r.steps.length) throw new Error('百度未返回可用步行路线');
    const steps = r.steps.map(s => {
      const points = String(s.path || '').split(';').filter(Boolean).map(pair => {
        const [lng,lat] = pair.split(',').map(Number); return point({ lng, lat });
      });
      if (points.length < 2) throw new Error('百度路线缺少道路几何数据');
      return { instruction: clean(s.instruction), distance: Number(s.distance)||0, points, end: points[points.length-1] };
    });
    const points = steps.flatMap(s => s.points);
    if (points.length > 20000) throw new Error('路线过长，请选择更近的目的地');
    if (ticket !== generation) throw new Error('路线请求已被更新或取消');
    route = { id: String(Date.now())+'-'+ticket, provider: 'baidu', coordinateSystem: 'wgs84',
      destination: { ...destination, name: clean(destination.name) }, origin: { latitude: origin.latitude, longitude: origin.longitude },
      distance: Number(r.distance)||0, duration: Number(r.duration)||0, steps, points };
    planning = false; emit(state()); return state();
    } catch (error) {
      if (ticket === generation) {
        planning = false; navigationError = error.message; emit(state());
      }
      throw error;
    }
  }
  async function handle(req, res, url) {
    const reply = (code, value) => { res.writeHead(code, { 'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store' }); res.end(JSON.stringify(value)); };
    try {
      if (req.method === 'GET' && url.pathname === '/api/navigation') return reply(200, { ...state(), configured: !!key(),
        raster: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
        shortbread: 'https://vector.openstreetmap.org/shortbread_v1/{z}/{x}/{y}.mvt',
        center: [116.4074,39.9042], buildingHeightM: 12 });
      if (req.method === 'GET' && url.pathname === '/api/navigation/search')
        return reply(200, await search(url.searchParams.get('query'),url.searchParams.get('city')));
      if (req.method !== 'POST') return reply(405, { error:'请使用 GET 或 POST' });
      let body = '';
      for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body)>8192) return reply(413,{error:'请求过大'}); }
      const data = JSON.parse(body);
      if (url.pathname === '/api/navigation/position') {
        if (!locate({...data,source:'browser'})) throw new Error('当前定位无效或已过期，请重新获取');
        return reply(200,state());
      }
      if (url.pathname === '/api/navigation/key') {
        const peer = (req.socket.remoteAddress || '').replace(/^::ffff:/,'');
        if (!['127.0.0.1','::1'].includes(peer)) return reply(403,{error:'请在电脑 localhost 页面设置 AK'});
        if (req.headers.origin && !['http://localhost:'+req.socket.localPort,'http://127.0.0.1:'+req.socket.localPort].includes(req.headers.origin))
          return reply(403,{error:'不允许跨站保存 AK'});
        if (typeof data.ak !== 'string' || !/^[A-Za-z0-9_-]{10,128}$/.test(data.ak)) throw new Error('AK 格式无效');
        fs.writeFileSync(keyFile, JSON.stringify({ak:data.ak}), { mode:0o600 }); localKey=data.ak;
        return reply(200,{configured:!!key(),environmentOverride:!!process.env.BAIDU_MAP_AK});
      }
      if (url.pathname === '/api/navigation/route') return reply(200,await walking(data));
      if (url.pathname === '/api/navigation/cancel') { generation++; route=null; planning=false; navigationError=null; emit(state()); return reply(200,state()); }
      reply(404,{error:'接口不存在'});
    } catch (error) { reply(400,{error:error instanceof SyntaxError ? '请求格式错误' : error.message}); }
  }
  return { handle, state, locate, search, walking };
}
module.exports = { createNavigationService };
