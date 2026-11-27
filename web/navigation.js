import * as maplibregl from '/vendor/maplibre-gl.mjs';
(() => {
  const el = id => document.getElementById(id);
  let map, destination=null, position=null, route=null, config=null, retry, socket, ready=false, planning=false;
  const error = message => { el('nav-error').textContent=message || ''; };
  const freshPosition = () => position && Date.now()-position.receivedAt <= 15000;
  const updateRouteButton = () => { el('nav-route').disabled=planning || !destination; };
  let navigationError;
  async function api(url, body) {
    const response=await fetch(url, body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await response.json();
    if(!response.ok) throw new Error(data.error || '请求失败');
    return data;
  }
  async function locateBrowser() {
    if (!navigator.geolocation) throw new Error('浏览器不支持定位，请使用眼镜定位');
    el('nav-position').textContent='正在获取当前设备定位，请允许定位权限…';
    const fix=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,e=>{
      reject(new Error(e.code===1?'定位权限被拒绝，请允许浏览器定位，或开启眼镜定位':e.code===3?'当前定位超时，请重试或开启眼镜定位':'当前设备无法定位，请检查系统定位或开启眼镜定位'));
    },{enableHighAccuracy:true,maximumAge:0,timeout:15000}));
    const c=fix.coords;
    apply(await api('/api/navigation/position',{latitude:c.latitude,longitude:c.longitude,
      accuracy:c.accuracy,ageMs:Math.max(0,Date.now()-fix.timestamp)}));
    if(ready && !route) map.flyTo({center:[position.longitude,position.latitude],zoom:16});
  }
  const geo = points => ({type:'Feature',properties:{},geometry:{type:'LineString',coordinates:points.map(p=>[p.longitude,p.latitude])}});
  const empty = () => ({type:'FeatureCollection',features:[]});
  function updateMap(fit=false) {
    if(!ready) return;
    map.getSource('walking').setData(route?geo(route.points):empty());
    map.getSource('position').setData(position?{type:'Feature',properties:{},geometry:{type:'Point',coordinates:[position.longitude,position.latitude]}}:empty());
    map.getSource('destination').setData(destination?{type:'Feature',properties:{},geometry:{type:'Point',coordinates:[destination.longitude,destination.latitude]}}:empty());
    if(fit && route) {
      const bounds=new maplibregl.LngLatBounds();
      route.points.forEach(p=>bounds.extend([p.longitude,p.latitude]));
      map.fitBounds(bounds,{padding:45,maxZoom:17});
    }
  }
  function apply(data, fit=false) {
    const changed=route?.id!==data.route?.id;
    route=data.route || null; position=data.position || null;
    if(position && Date.now()-position.receivedAt>15000) position=null;
    el('nav-position').textContent=position?'起点：'+(position.source==='browser'?'当前设备定位':'眼镜 GPS')+' '+position.latitude.toFixed(6)+', '+position.longitude.toFixed(6)+' · 精度 '+position.accuracy.toFixed(0)+' m':'起点：等待当前定位 · 可点击更新定位';
    updateRouteButton();
    if(navigationError!==data.error) {navigationError=data.error;error(data.error);}
    if(route) {
      el('nav-summary').textContent='百度步行 · '+Math.round(route.distance)+' m · '+Math.ceil(route.duration/60)+' 分钟 · 已下发眼镜';
      if(changed) { el('nav-steps').replaceChildren();route.steps.forEach(s=>{const li=document.createElement('li');li.textContent=s.instruction;el('nav-steps').append(li);}); }
    } else {
      el('nav-summary').textContent=data.planning?'百度正在规划步行路线…':data.error?'路线未生成，请查看失败原因':'尚未生成路线 · 选择目的地并点击开始步行导航';
      el('nav-steps').replaceChildren();
    }
    updateMap(fit || changed);
  }
  function connect() {
    socket=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ws');
    socket.onmessage=event=>{try{const d=JSON.parse(event.data);if(d.type==='navigation')apply(d);}catch{}};
    socket.onclose=()=>{retry=setTimeout(connect,2000);};
    socket.onerror=()=>socket.close();
  }
  function buildings(enabled) {
    if(!ready) return;
    if(enabled && !map.getSource('shortbread')) {
      map.addSource('shortbread',{type:'vector',tiles:[config.shortbread],minzoom:0,maxzoom:14,attribution:'© OpenStreetMap contributors'});
      map.addLayer({id:'buildings',type:'fill-extrusion',source:'shortbread','source-layer':'buildings',
        paint:{'fill-extrusion-color':'#84b599','fill-extrusion-height':config.buildingHeightM,'fill-extrusion-base':0,'fill-extrusion-opacity':.65}},'walking-line');
    }
    if(map.getLayer('buildings')) map.setLayoutProperty('buildings','visibility',enabled?'visible':'none');
    map.easeTo({pitch:enabled?55:0,bearing:enabled?-15:0,duration:600});
    el('nav-map-state').textContent=enabled?'3D 建筑高度为估算 12 m，非真实测绘高度':'2D 真实底图 · 默认中心仅用于浏览';
  }
  async function init() {
    try {
      config=await api('/api/navigation');apply(config);
      el('nav-key-state').textContent=config.configured?'服务端 AK 已配置':'尚未配置 AK；地图可用，搜索和路线需 AK';
      el('nav-key-details').open=!config.configured;
      try {
        map=new maplibregl.Map({container:'nav-map',center:config.center,zoom:15,style:{version:8,
          sources:{osm:{type:'raster',tiles:[config.raster],tileSize:256,maxzoom:19,attribution:'© OpenStreetMap contributors'}},
          layers:[{id:'osm',type:'raster',source:'osm'}]}});
        map.addControl(new maplibregl.NavigationControl());
        map.on('error',()=>{el('nav-map-state').textContent='部分地图数据加载失败，请检查网络';});
        map.on('load',()=>{
          ['walking','position','destination'].forEach(id=>map.addSource(id,{type:'geojson',data:empty()}));
          map.addLayer({id:'walking-line',type:'line',source:'walking',paint:{'line-color':'#12cb67','line-width':6}});
          map.addLayer({id:'position-dot',type:'circle',source:'position',paint:{'circle-radius':7,'circle-color':'#16b7fc','circle-stroke-width':3,'circle-stroke-color':'#fff'}});
          map.addLayer({id:'destination-dot',type:'circle',source:'destination',paint:{'circle-radius':6,'circle-color':'#ff9955','circle-stroke-width':2,'circle-stroke-color':'#fff'}});
          ready=true;updateMap(!!route);buildings(el('nav-3d').checked);
        });
      } catch { el('nav-map-state').textContent='浏览器不支持 WebGL；请使用支持硬件加速的浏览器'; }
      connect();
    } catch(e) {error(e.message);}
  }
  el('nav-3d').onchange=()=>buildings(el('nav-3d').checked);
  el('nav-search').onsubmit=async event=>{
    event.preventDefault();error('');const button=event.submitter;button.disabled=true;
    destination=null;el('nav-route').disabled=true;updateMap();
    try {
      const data=await api('/api/navigation/search?'+new URLSearchParams({query:el('nav-query').value.trim(),city:el('nav-city').value.trim()}));
      el('nav-results').replaceChildren();
      if(!data.results.length) error('未找到地点，请更换关键词或城市');
      data.results.forEach(p=>{
        const b=document.createElement('button');b.type='button';b.textContent=p.name+' · '+p.address;
        b.onclick=()=>{destination=p;el('nav-results').querySelectorAll('button').forEach(item=>item.classList.remove('selected'));b.classList.add('selected');
          updateRouteButton();updateMap();if(ready)map.flyTo({center:[p.longitude,p.latitude],zoom:16});};
        el('nav-results').append(b);
      });
    } catch(e){error(e.message);} finally{button.disabled=false;}
  };
  el('nav-route').onclick=async()=>{
    planning=true;updateRouteButton();error('');
    try {
      if(!freshPosition()) await locateBrowser();
      apply(await api('/api/navigation/route',{destination}),true);
    } catch(e){
      error(e.message);
      if(!freshPosition()) el('nav-position').textContent='尚未取得当前定位，请检查系统定位或开启眼镜定位';
    } finally{planning=false;updateRouteButton();}
  };
  el('nav-cancel').onclick=async()=>{try{apply(await api('/api/navigation/cancel',{}));error('');}catch(e){error(e.message);}};
  el('nav-fit').onclick=()=>updateMap(true);
  el('nav-locate').onclick=async()=>{
    const b=el('nav-locate');b.disabled=true;error('');
    try{await locateBrowser();}catch(e){error(e.message);apply({route,position:null,error:e.message});}finally{b.disabled=false;}
  };
  el('nav-key-form').onsubmit=async event=>{
    event.preventDefault();error('');
    try{
      const result=await api('/api/navigation/key',{ak:el('nav-key').value.trim()});
      el('nav-key').value='';el('nav-key-state').textContent=result.environmentOverride?'使用环境变量中的 AK':'AK 已保存至电脑服务端';el('nav-key-details').open=false;
    }catch(e){error(e.message);}
  };
  setInterval(()=>{if(position && Date.now()-position.receivedAt>15000)apply({route,position:null});},1000);
  window.addEventListener('beforeunload',()=>{clearTimeout(retry);if(socket){socket.onclose=null;socket.close();}});
  init();
})();
