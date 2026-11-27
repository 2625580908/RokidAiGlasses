const R = 6371000;
const rad = value => value * Math.PI / 180;
function validPoint(point) {
  return point && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90
    && Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180;
}
function distance(a, b) {
  const lat = rad(b.latitude - a.latitude), lon = rad(b.longitude - a.longitude);
  const h = Math.sin(lat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(lon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(Math.min(1, h)));
}
function bearing(a, b) {
  const lon = rad(b.longitude - a.longitude), latA = rad(a.latitude), latB = rad(b.latitude);
  return Math.atan2(Math.sin(lon) * Math.cos(latB),
    Math.cos(latA) * Math.sin(latB) - Math.sin(latA) * Math.cos(latB) * Math.cos(lon)) * 180 / Math.PI;
}
function metres(value) {
  return Math.round(value) + ' m';
}

export function createNavigation(publish, config) {
  const width = config.mapWidth || 126, height = config.mapHeight || 108;
  const halfW = width / 2, halfH = height / 2, innerW = width - 24, innerH = height - 24;
  const configured = Array.isArray(config.waypoints) ? config.waypoints : [];
  const route = configured.length >= 2 && configured.every(validPoint) ? configured : [];
  const invalidRoute = configured.length > 0 && route.length === 0;
  const radius = Number.isFinite(config.arrivalRadiusM) && config.arrivalRadiusM > 0 ? config.arrivalRadiusM : 12;
  let demo = config.demo === true, fix = null, trail = [], target = 0, context = null;
  let active = true;
  let serverRoute = null, progress = 0, zoom = config.zoom || 16;
  let overview = false, routeCenter = null, planning = false, navigationError = null;
  let mapAt = 0, mapCenter = null, tileKey = '';
  const world = point => {
    const size = 256 * Math.pow(2, zoom), lat = Math.max(-85.05112878, Math.min(85.05112878, point.latitude));
    return { x: (point.longitude + 180) / 360 * size,
      y: (1 - Math.log(Math.tan(rad(lat)) + 1 / Math.cos(rad(lat))) / Math.PI) / 2 * size };
  };
  function fitRoute() {
    if (!serverRoute) return;
    zoom = 0;
    const points = serverRoute.points.map(world);
    let minX=points[0].x,maxX=minX,minY=points[0].y,maxY=minY;
    points.forEach(p=>{minX=Math.min(minX,p.x);maxX=Math.max(maxX,p.x);minY=Math.min(minY,p.y);maxY=Math.max(maxY,p.y);});
    zoom=Math.max(0,Math.min(17,Math.floor(Math.log(Math.min(innerW/Math.max(.000001,maxX-minX),innerH/Math.max(.000001,maxY-minY)))/Math.LN2)));
    const x=(minX+maxX)/2, y=(minY+maxY)/2;
    const n=Math.PI*(1-2*y/256);
    routeCenter={longitude:x/256*360-180,latitude:Math.atan((Math.exp(n)-Math.exp(-n))/2)*180/Math.PI};
  }
  function realMap(force = false) {
    if (!active) return;
    const center = overview && routeCenter ? routeCenter : fix
      || (serverRoute && (mapCenter || routeCenter || serverRoute.origin))
      || config.center || { latitude: 39.9042, longitude: 116.4074 };
    const now = Date.now();
    if (force || !mapCenter || (now-mapAt >= 3000 && distance(center,mapCenter)>=3) || distance(center,mapCenter)>=10) {
      mapCenter = { ...center }; mapAt = now;
    }
    const c = world(mapCenter), left=c.x-halfW, top=c.y-halfH, tiles=[];
    const count=Math.pow(2,zoom);
    for (let y=Math.floor(top/256); y<=Math.floor((top+height-1)/256); y++) {
      for (let x=Math.floor(left/256); x<=Math.floor((left+width-1)/256); x++) {
        if (y<0 || y>=count) continue;
        tiles.push({ id:tiles.length, src:config.mapBase+'/api/map/tile/'+zoom+'/'+((x%count+count)%count)+'/'+y+'.png',
          style:'position:absolute;width:256px;height:256px;left:'+Math.round(x*256-left)+'px;top:'+Math.round(y*256-top)+'px;' });
      }
    }
    const nextKey=tiles.map(t=>t.src+t.style).join('|');
    if (nextKey!==tileKey) { tileKey=nextKey; publish({mapTiles:tiles,mapTileError:false}); }
    let title=serverRoute ? '等待定位' : '未设置路线';
    let subtitle=serverRoute ? '百度步行路线 · 等待新位置' : '电脑页面搜索目的地并开始导航';
    let arrow='straight';
    if (serverRoute && fix) {
      const pts=serverRoute.points, radius=config.arrivalRadiusM||12;
      if (fix.accuracy<=radius) {
        let nearest=progress, best=Infinity;
        // Only advance along nearby geometry; a distant/off-route fix cannot consume the route.
        for (let i=progress;i<Math.min(pts.length,progress+120);i++) {
          const d=distance(fix,pts[i]); if(d<best) {best=d;nearest=i;}
        }
        if (best<=25) progress=nearest;
      }
      let stepEnd=0;
      const step=serverRoute.steps.find(s=>{stepEnd+=s.points.length;return progress<stepEnd-1;}) || serverRoute.steps[serverRoute.steps.length-1];
      let remaining=distance(fix,pts[progress]);
      for(let i=progress;i<pts.length-1;i++) remaining+=distance(pts[i],pts[i+1]);
      title=step.instruction || '沿路线步行';
      if (/右/.test(title)) arrow='right'; else if(/左/.test(title)) arrow='left'; else if(/掉头/.test(title)) arrow='back';
      subtitle='至路段终点 '+metres(distance(fix,step.end))+' · 剩余 '+metres(remaining);
      if(fix.accuracy>radius) subtitle='定位精度不足 · 暂不判定到达';
      else if(progress>=pts.length-2 && distance(fix,serverRoute.destination)<=radius) {
        title='已到达目的地';subtitle=serverRoute.destination.name || '目的地';
      }
    }
    if(planning) {title='正在规划路线';subtitle='百度步行规划 · 请稍候';}
    else if(navigationError) {title='路线规划失败';subtitle=navigationError;}
    publish({navigationDemo:false,navigationTitle:title,navigationSubtitle:subtitle,navigationArrow:arrow,
      mapTitle:(overview?'全程路线':'实时地图')+' · z'+zoom,
      mapCaption:'© OpenStreetMap'+(serverRoute&&!fix?' · 等待定位':!fix?' · 浏览':'')});
    if (!context) return;
    context.clearRect(0,0,width,height);
    const convert=p=>{const q=world(p); let dx=q.x-c.x; const size=256*count;
      if(dx>size/2) dx-=size; if(dx<-size/2) dx+=size; return {x:halfW+dx,y:halfH+q.y-c.y};};
    if(serverRoute) {
      const points=serverRoute.points.map(convert);
      path(points,'#03170b',9);path(points,'#65ff93',5);
      marker(points[0],'#65ff93',8);marker(points[points.length-1],'#d4ffe0',10);
    }
    if(fix) { const p=convert(fix);marker(p,'#082614',16);marker(p,'#d4ffe0',8); }
    context.flush();
  }

  function path(points, color, width) {
    if (!points.length) return;
    context.beginPath();
    context.strokeStyle = color; context.lineWidth = width;
    context.moveTo(points[0].x, points[0].y);
    points.slice(1).forEach(point => context.lineTo(point.x, point.y));
    context.stroke();
  }
  function marker(point, color, size = 5) {
    context.fillStyle = color;
    context.fillRect(point.x - size / 2, point.y - size / 2, size, size);
  }
  function draw(points, current, example = false) {
    if (!context || !active) return;
    context.fillStyle = '#06170e'; context.fillRect(0, 0, width, height);
    if (example) {
      context.fillStyle = '#153523';
      for (const x of [3, 43, 91]) {
        for (const y of [3, 42, 83]) context.fillRect(x, y, x === 91 ? 32 : 29, y === 83 ? 22 : 27);
      }
      path([{ x: 37, y: 0 }, { x: 37, y: 108 }], '#32533e', 7);
      path([{ x: 84, y: 0 }, { x: 84, y: 108 }], '#32533e', 7);
      path([{ x: 0, y: 35 }, { x: 126, y: 35 }], '#32533e', 7);
      path([{ x: 0, y: 76 }, { x: 126, y: 76 }], '#32533e', 7);
    } else {
      for (let x = 6; x < 126; x += 20) path([{ x, y: 0 }, { x, y: 108 }], '#112d1c', 1);
      for (let y = 6; y < 108; y += 20) path([{ x: 0, y }, { x: 126, y }], '#112d1c', 1);
    }
    path(points, '#65ff93', 3);
    if (points.length) marker(points[points.length - 1], '#65ff93', 6);
    if (current) {
      marker(current, '#284d35', 13);
      marker(current, '#d4ffe0', 5);
    }
    context.flush();
  }
  function project(points, current) {
    const all = current ? points.concat(current) : points;
    if (!all.length) return { points: [], current: null };
    const origin = all[0], cos = Math.cos(rad(origin.latitude));
    const xy = point => ({
      x: R * rad(point.longitude - origin.longitude) * cos,
      y: -R * rad(point.latitude - origin.latitude),
    });
    const flat = all.map(xy), xs = flat.map(p => p.x), ys = flat.map(p => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const scale = Math.min(innerW / Math.max(40, maxX - minX), innerH / Math.max(40, maxY - minY));
    const convert = point => {
      const p = xy(point);
      return { x: halfW + (p.x - (minX + maxX) / 2) * scale, y: halfH + (p.y - (minY + maxY) / 2) * scale };
    };
    return { points: points.map(convert), current: current ? convert(current) : null };
  }
  function render() {
    if (!active) return;
    if(config.realMap) { realMap(); return; }
    if (demo) {
      publish({
        navigationDemo: true, navigationTitle: '80 m 后右转',
        navigationSubtitle: '路线演示 · 剩余 650 m / 8 分钟',
        navigationArrow: 'right', mapTitle: '演示地图', mapCaption: '示例路线 · 非实时导航',
      });
      draw([{ x: 37, y: 96 }, { x: 37, y: 35 }, { x: 84, y: 35 }, { x: 84, y: 8 }], { x: 37, y: 96 }, true);
      return;
    }
    let title = route.length ? '等待定位' : invalidRoute ? '路线配置无效' : '未设置路线';
    let subtitle = route.length ? '等待新位置后开始指引' : invalidRoute ? '检查 WGS-84 路点配置' : '定位轨迹 · 可切换路线演示';
    let arrow = 'straight';
    if (route.length && fix) {
      // Advance only on an accurate, fresh fix; never infer arrival from stale coordinates.
      if (fix.accuracy <= radius) {
        while (target < route.length && distance(fix, route[target]) <= radius) target++;
      }
      if (target >= route.length) {
        title = '已到达目的地'; subtitle = config.destination || '目的地';
      } else {
        let remaining = distance(fix, route[target]);
        for (let i = target; i < route.length - 1; i++) remaining += distance(route[i], route[i + 1]);
        let turn = '前往路点';
        if (target > 0 && target < route.length - 1) {
          const delta = (bearing(route[target], route[target + 1]) - bearing(route[target - 1], route[target]) + 540) % 360 - 180;
          if (Math.abs(delta) > 150) { turn = '掉头'; arrow = 'back'; }
          else if (delta > 30) { turn = '右转'; arrow = 'right'; }
          else if (delta < -30) { turn = '左转'; arrow = 'left'; }
          else turn = '直行';
        }
        title = metres(distance(fix, route[target])) + ' 后' + turn;
        subtitle = (route[target].name || config.destination || '目的地') + ' · 剩余 ' + metres(remaining);
        if (fix.accuracy > radius) subtitle = '定位精度不足 · 暂不判定到达';
      }
    }
    publish({
      navigationDemo: false, navigationTitle: title, navigationSubtitle: subtitle,
      navigationArrow: arrow, mapTitle: route.length ? '路线示意' : '定位轨迹',
      mapCaption: fix ? 'WGS-84 · 北向上' : '等待定位 · N ↑',
    });
    const projected = project(route.length ? route : trail, fix);
    draw(projected.points, projected.current);
  }
  function location(state) {
    if (!active) return;
    if (!state.locationRunning || !state.locationTimestamp || !['latitude', 'longitude'].every(key => state[key] !== '--')) {
      fix = null; render(); return;
    }
    const point = { latitude: Number(state.latitude), longitude: Number(state.longitude), accuracy: Number(state.locationAccuracy) };
    if (!validPoint(point) || !Number.isFinite(point.accuracy) || Date.now() - state.locationTimestamp > 15000) {
      fix = null; render(); return;
    }
    fix = point;
    if (!trail.length || distance(trail[trail.length - 1], point) >= 2) {
      trail.push(point);
      if (trail.length > 64) trail.shift();
    }
    render();
  }
  function assignStatus(state) {
    const nextPlanning=state.planning===true,nextError=state.error||null;
    if(planning===nextPlanning && navigationError===nextError) return false;
    planning=nextPlanning;navigationError=nextError;return true;
  }
  function assignRoute(value) {
    const next=value && Array.isArray(value.points) && value.points.length>=2 && value.points.every(validPoint)
      && Array.isArray(value.steps) && value.steps.length && value.steps.every(step=>step
        && Array.isArray(step.points) && step.points.length && step.points.every(validPoint) && validPoint(step.end))
      && validPoint(value.destination) ? value : null;
    if(serverRoute===next || (serverRoute && next && serverRoute.id===next.id)) return false;
    serverRoute=next;progress=0;overview=!!serverRoute;
    if(serverRoute) fitRoute();else {routeCenter=null;zoom=config.zoom||16;}
    return true;
  }
  return {
    attach(canvas) { context = canvas; render(); },
    location,
    refresh() { render(); },
    zoom(delta) {
      if (!active || !config.realMap || !Number.isInteger(delta)) return;
      zoom = Math.max(0, Math.min(19, zoom + delta)); overview = false;
      realMap(true);
    },
    toggle() {
      if(config.realMap) {
        if(serverRoute && !overview && zoom===17) {overview=true;fitRoute();}
        else {zoom=overview?16:zoom===16?17:16;overview=false;}
        realMap(true);
      } else {demo = !demo;render();}
    },
    setStatus(state) {
      if(active && assignStatus(state)) render();
    },
    setRoute(value) {
      if(!active) return;
      if(assignRoute(value)) {if(config.realMap) realMap(true);else render();}
    },
    receive(state) {
      if(!active || !state) return;
      const routeChanged=assignRoute(state.route),statusChanged=assignStatus(state);
      if(routeChanged || statusChanged) {
        if(config.realMap) realMap(routeChanged);else render();
      }
    },
    stop() { active = false; context = null; trail = []; fix = null; },
  };
}
