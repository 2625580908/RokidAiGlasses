const { test } = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const fs = require('node:fs');
const vm = require('node:vm');
const { createBridge } = require('./bridge.cjs');
const { createNavigationService } = require('./navigation-service.cjs');
const { bdToWgs, wgsToGcj, distance } = require('./coordinates.cjs');
const origin = {latitude:39.9,longitude:116.4};
const destination = {latitude:39.901,longitude:116.401,name:'测试目的地'};
// Synthetic upstream fixtures only; they do not claim a live Baidu route.
const fixture = {status:0,result:{routes:[{distance:150,duration:120,steps:[
  {distance:150,instruction:'沿道路<b>右转</b>',path:'116.4064,39.9063;116.4074,39.9073'},
]}]}};
test('BD-09 conversion aligns to WGS-84 with iterative GCJ inversion', () => {
  const gcj=wgsToGcj(origin), x=gcj.longitude,y=gcj.latitude;
  const z=Math.hypot(x,y)+.00002*Math.sin(y*Math.PI*3000/180);
  const t=Math.atan2(y,x)+.000003*Math.cos(x*Math.PI*3000/180);
  assert.ok(distance(origin,bdToWgs({latitude:z*Math.sin(t)+.006,longitude:z*Math.cos(t)+.0065}))<2);
});
test('Baidu search and walking use server key, normalize geometry and reject stale origin', async () => {
  const calls=[], messages=[];
  const service=createNavigationService({ak:'synthetic_test_key',broadcast:m=>messages.push(m),fetch:async url=>{
    calls.push(url);
    return {ok:true,json:async()=>url.pathname.includes('place')?{status:0,results:[{uid:'test',name:'<b>地点</b>',location:{lat:39.9063,lng:116.4064}}]}:fixture};
  }});
  await assert.rejects(service.walking({destination}),/起点/);
  assert.equal(service.locate({...origin,accuracy:2,ageMs:16000}),false);
  assert.equal(service.locate({...origin,accuracy:2,ageMs:0}),true);
  const results=await service.search('地点','北京');
  assert.equal(results.results[0].name,'地点');
  assert.ok(Math.abs(results.results[0].longitude-116.4064)>.005);
  const state=await service.walking({destination});
  assert.equal(state.route.coordinateSystem,'wgs84');
  assert.equal(state.route.steps[0].instruction,'沿道路右转');
  assert.equal(state.route.points.length,2);
  assert.equal(calls[1].searchParams.get('coord_type'),'wgs84');
  assert.equal(calls[1].searchParams.get('ak'),'synthetic_test_key');
  assert.ok(!JSON.stringify(messages).includes('synthetic_test_key'));
});
test('superseded upstream routes cannot replace a newer route', async () => {
  let finish;
  const service=createNavigationService({ak:'synthetic_test_key',fetch:async()=>new Promise(resolve=>{finish=()=>resolve({ok:true,json:async()=>fixture});})});
  service.locate({...origin,accuracy:2,ageMs:0});
  const pending=service.walking({destination});
  // A newer request increments the generation, even if its destination is invalid.
  await assert.rejects(service.walking({}),/目的地/);
  finish(); await assert.rejects(pending,/更新或取消/);
  assert.equal(service.state().route,null);
});
test('walking always uses latest GPS and cannot fall back to a supplied origin after expiry', async t => {
  t.mock.timers.enable({apis:['Date'],now:1800000000000});
  const calls=[];
  const service=createNavigationService({ak:'synthetic_test_key',fetch:async url=>{
    calls.push(url);return {ok:true,json:async()=>fixture};
  }});
  await assert.rejects(service.walking({origin,destination}),/当前 GPS/);
  service.locate({...origin,accuracy:2,ageMs:0});
  const newer={latitude:39.902,longitude:116.403};
  service.locate({...newer,accuracy:2,ageMs:0});
  const result=await service.walking({origin,destination});
  assert.deepEqual(result.route.origin,newer);
  assert.equal(calls[0].searchParams.get('origin'),'39.902,116.403');
  t.mock.timers.tick(16000);
  await assert.rejects(service.walking({origin,destination}),/当前 GPS/);
  assert.equal(calls.length,1);
});
test('fresh glasses GPS takes priority over browser location; expired GPS falls back only to a fresh device fix',t=>{
  t.mock.timers.enable({apis:['Date'],now:1800000000000});
  const service=createNavigationService({ak:'synthetic_test_key'});
  const browser={latitude:39.91,longitude:116.41,accuracy:8,ageMs:0,source:'browser'};
  service.locate({...origin,accuracy:2,ageMs:0});
  service.locate(browser);
  assert.equal(service.state().position.source,'glasses');
  t.mock.timers.tick(14000);
  service.locate(browser);
  t.mock.timers.tick(2000);
  assert.equal(service.state().position.source,'browser');
  t.mock.timers.tick(16000);
  assert.equal(service.state().position,null);
});
test('HTTP route is delivered over WS and restored on reconnect; cancellation clears it', {timeout:10000},async()=>{
  const bridge=createBridge({bind:'127.0.0.1',udpPort:0,httpPort:0,navigation:{ak:'synthetic_test_key',fetch:async()=>({ok:true,json:async()=>fixture})}});
  const ports=await bridge.start(), base='http://127.0.0.1:'+ports.httpPort;
  const sockets=[];
  const open=()=>{const socket=new WebSocket(base.replace('http','ws')+'/ws');sockets.push(socket);return socket;};
  const wait=(socket,predicate)=>new Promise((resolve,reject)=>{socket.on('error',reject);socket.on('message',b=>{const m=JSON.parse(b);if(predicate(m))resolve(m);});});
  const post=async(path,body)=>{const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return {code:r.status,data:await r.json()};};
  try {
    const socket=open();await wait(socket,m=>m.type==='navigation');
    const positionMessage=wait(socket,m=>m.type==='navigation'&&m.position);
    socket.send(JSON.stringify({type:'position',...origin,accuracy:2,ageMs:0}));await positionMessage;
    const delivery=wait(socket,m=>m.type==='navigation'&&m.route);
    assert.equal((await post('/api/navigation/route',{destination})).code,200);
    const first=await delivery, reconnect=open();
    assert.equal((await wait(reconnect,m=>m.type==='navigation')).route.id,first.route.id);
    assert.equal((await fetch(base+'/vendor/maplibre-gl.mjs')).status,200);
    assert.equal((await fetch(base+'/vendor/maplibre-gl-worker.mjs')).status,200);
    assert.equal((await fetch(base+'/api/map/tile/16/999999/0.png')).status,400);
    const crossSite=await fetch(base+'/api/navigation/key',{method:'POST',
      headers:{'Content-Type':'application/json',Origin:'https://unrelated.example'},
      body:JSON.stringify({ak:'synthetic_test_key'})});
    assert.equal(crossSite.status,403);
    assert.ok(!JSON.stringify(await fetch(base+'/api/navigation').then(r=>r.json())).includes('synthetic_test_key'));
    const clear=wait(socket,m=>m.type==='navigation'&&!m.route);
    await post('/api/navigation/cancel',{});await clear;
    assert.equal((await post('/api/navigation/route',{})).code,400);
    assert.equal((await fetch(base+'/api/simulator').then(r=>r.json())).running,false);
  } finally {
    sockets.forEach(s=>s.terminate());await bridge.close();
  }
});
test('real glasses map uses raster tiles and preserves active route progress across GPS broadcasts',()=>{
  const scope={};
  vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../pages/index/navigation.js'),'utf8')
    .replace('export function ','function ')+'\nthis.make=createNavigation;',scope);
  const state={},nav=scope.make(p=>Object.assign(state,p),{realMap:true,mapBase:'http://localhost:8787',center:origin});
  nav.attach({clearRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},fillRect(){},flush(){}});
  assert.equal(state.navigationDemo,false);
  assert.ok(state.mapTiles.length>=1 && state.mapTiles.length<=4);
  assert.ok(state.mapTiles.every(t=>t.src.includes('/api/map/tile/16/')));
  assert.match(state.mapCaption,/OpenStreetMap/);
  const points=[origin,{latitude:39.9005,longitude:116.4},{latitude:39.9005,longitude:116.401}];
  const r={id:'test',destination:points[2],points,steps:[
    {instruction:'右转',points:points.slice(0,2),end:points[1]},
    {instruction:'直行',points:points.slice(2),end:points[2]},
  ]};
  nav.setRoute(r);
  nav.location({locationRunning:true,locationTimestamp:Date.now(),latitude:39.9005,longitude:116.4,locationAccuracy:2});
  assert.equal(state.navigationTitle,'直行');
  nav.setRoute(r);assert.equal(state.navigationTitle,'直行');
  nav.location({locationRunning:false});assert.equal(state.navigationTitle,'等待定位');
  nav.toggle();assert.ok(state.mapTiles.every(t=>t.src.includes('/api/map/tile/16/')));
  nav.toggle();assert.ok(state.mapTiles.every(t=>t.src.includes('/api/map/tile/17/')));
});
test('glasses fits the full route and keeps it visible after location expires',()=>{
  const scope={};
  vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../pages/index/navigation.js'),'utf8')
    .replace('export function ','function ')+'\nthis.make=createNavigation;',scope);
  const state={},drawn=[];
  const nav=scope.make(p=>Object.assign(state,p),{realMap:true,mapBase:'http://localhost:8787',
    center:{latitude:39.9042,longitude:116.4074}});
  nav.attach({clearRect(){drawn.length=0;},beginPath(){},moveTo(x,y){drawn.push({x,y});},
    lineTo(x,y){drawn.push({x,y});},stroke(){},fillRect(){},flush(){}});
  // Deliberately far from the fallback browsing center.
  const points=[{latitude:31.23,longitude:121.47},{latitude:31.235,longitude:121.48}];
  nav.setRoute({id:'full-route',origin:points[0],destination:points[1],points,
    steps:[{instruction:'沿道路步行',points,end:points[1]}]});
  assert.match(state.mapTitle,/全程路线/);
  assert.ok(drawn.length>=2);
  assert.ok(drawn.every(p=>p.x>=10&&p.x<=116&&p.y>=10&&p.y<=98));
  const tiles=state.mapTiles.map(t=>t.src);
  nav.location({locationRunning:false});
  assert.deepEqual(state.mapTiles.map(t=>t.src),tiles);
  assert.ok(drawn.every(p=>p.x>=10&&p.x<=116&&p.y>=10&&p.y<=98));
  nav.setStatus({planning:true});assert.equal(state.navigationTitle,'正在规划路线');
  nav.setStatus({error:'百度服务错误 2：参数错误'});assert.equal(state.navigationTitle,'路线规划失败');
});
test('full-page map tiles cover 456 by 264 pixels and GPS marker shares the tile center', () => {
  const scope = {};
  vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname, '../pages/index/navigation.js'), 'utf8')
    .replace('export function ', 'function ') + '\nthis.make=createNavigation;', scope);
  const state = {}, clears = [], markers = [];
  const nav = scope.make(p => Object.assign(state, p), {
    realMap: true, mapBase: 'http://localhost:8787', mapWidth: 456, mapHeight: 264,
    center: { latitude: 39.9042, longitude: 116.4074 },
  });
  nav.attach({ clearRect: (...args) => clears.push(args), beginPath() {}, moveTo() {},
    lineTo() {}, stroke() {}, fillRect: (...args) => markers.push(args), flush() {} });
  nav.location({ locationRunning: true, locationTimestamp: Date.now(),
    latitude: 39.9042, longitude: 116.4074, locationAccuracy: 2 });
  assert.deepEqual(clears.at(-1), [0, 0, 456, 264]);
  assert.ok(markers.some(p => p[0] === 224 && p[1] === 128 && p[2] === 8 && p[3] === 8));
  const tiles = state.mapTiles.map(t => ({
    x: Number(t.style.match(/left:(-?\d+)px/)[1]), y: Number(t.style.match(/top:(-?\d+)px/)[1]),
  }));
  for (const [x, y] of [[0, 0], [455, 0], [0, 263], [455, 263]])
    assert.ok(tiles.some(t => t.x <= x && t.x + 256 > x && t.y <= y && t.y + 256 > y));
  nav.zoom(1);
  assert.match(state.mapTitle, /z17/);
  nav.zoom(-1);
  assert.match(state.mapTitle, /z16/);
  nav.stop();
});
test('planning error includes sanitized provider detail and is broadcast without claiming a route',async()=>{
  const messages=[],key='synthetic_test_key';
  const service=createNavigationService({ak:key,broadcast:m=>messages.push(m),
    fetch:async()=>({ok:true,json:async()=>({status:2,message:'origin invalid; '+key})})});
  service.locate({...origin,accuracy:2,ageMs:0});
  await assert.rejects(service.walking({destination}),/origin invalid/);
  assert.equal(service.state().route,null);
  assert.equal(service.state().planning,false);
  assert.match(service.state().error,/origin invalid/);
  assert.ok(messages.some(m=>m.planning));
  assert.ok(!JSON.stringify(messages).includes(key));
});
test('one relay update publishes one coherent banner and malformed steps cannot break navigation',()=>{
  const scope={};
  vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../pages/index/navigation.js'),'utf8')
    .replace('export function ','function ')+'\nthis.make=createNavigation;',scope);
  const titles=[],nav=scope.make(p=>{if(p.navigationTitle)titles.push(p.navigationTitle);},{realMap:true,mapBase:'http://localhost:8787'});
  nav.refresh();titles.length=0;
  const points=[origin,destination];
  const route={id:'atomic',points,destination,steps:[{points,end:destination,instruction:'向右转'}]};
  nav.receive({route,error:'规划请求失败',planning:false});
  assert.deepEqual(titles,['路线规划失败']);
  nav.receive({route,error:'规划请求失败',planning:false});
  assert.equal(titles.length,1);
  nav.receive({route:{...route,id:'malformed',steps:[null]},planning:true});
  assert.equal(titles.at(-1),'正在规划路线');
});
