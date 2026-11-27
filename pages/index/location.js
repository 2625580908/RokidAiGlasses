export function createLocationMonitor(publish) {
  let watchId = null, generation = 0, running = false;
  function stop(status = '定位已停止') {
    generation++;
    running = false;
    if (watchId !== null) {
      try { navigator.geolocation.clearWatch(watchId); } catch (error) { console.warn('停止定位失败', error); }
      watchId = null;
    }
    publish({ locationRunning: false, locationStatus: status });
  }
  function start() {
    if (running) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation ||
        typeof navigator.geolocation.watchPosition !== 'function') {
      publish({ locationRunning: false, locationStatus: '设备不支持定位' });
      return;
    }
    const token = ++generation;
    running = true;
    publish({
      locationRunning: true, locationStatus: '正在定位 / 等待授权',
      latitude: '--', longitude: '--', locationAccuracy: '--',
      locationTime: '--', locationTimestamp: 0, locationAge: '--',
    });
    try {
      const id = navigator.geolocation.watchPosition(position => {
        if (!running || generation !== token) return;
        const coords = position && position.coords;
        if (!coords || !Number.isFinite(coords.latitude) || Math.abs(coords.latitude) > 90 ||
            !Number.isFinite(coords.longitude) || Math.abs(coords.longitude) > 180 ||
            !Number.isFinite(coords.accuracy) || coords.accuracy < 0 ||
            !Number.isFinite(position.timestamp) || position.timestamp <= 0) {
          publish({ locationStatus: '定位结果无效 / 等待更新' });
          return;
        }
        const time = new Date(position.timestamp);
        const pad = value => String(value).padStart(2, '0');
        publish({
          locationStatus: '定位成功 · WGS-84',
          latitude: coords.latitude.toFixed(6), longitude: coords.longitude.toFixed(6),
          locationAccuracy: coords.accuracy.toFixed(1),
          locationTime: pad(time.getHours()) + ':' + pad(time.getMinutes()) + ':' + pad(time.getSeconds()),
          locationTimestamp: position.timestamp,
          locationAge: String(Math.max(0, Math.floor((Date.now() - position.timestamp) / 1000))),
        });
      }, error => {
        if (!running || generation !== token) return;
        const code = error && error.code;
        if (code === 1) stop('定位权限被拒绝 / 点击重试');
        else publish({ locationStatus: code === 3 ? '定位超时 / 等待更新' : '定位不可用 / 等待更新' });
      }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
      // A host may invoke a callback synchronously before returning its watch id.
      if (running && generation === token) watchId = id;
      else navigator.geolocation.clearWatch(id);
    } catch (error) {
      if (generation === token) stop('定位启动失败 / 点击重试');
    }
  }
  return { start, stop };
}
