const degrees = value => value * 180 / Math.PI;
const wrap = value => ((value + 180) % 360 + 360) % 360 - 180;
const axes = ['-Z', '+Y', '-Y', '+Z'];

export function orientationPose(quaternion, axis = '-Z') {
  if (!Array.isArray(quaternion) || quaternion.length !== 4 || !quaternion.every(Number.isFinite)) return null;
  const norm = Math.hypot(...quaternion);
  if (norm < 0.000001) return null;
  const [x, y, z, w] = quaternion.map(value => value / norm);
  const vector = axis === '+Y' || axis === '-Y'
    ? [-2 * (w * z - x * y), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)]
    : [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
  if (axis[0] === '-') vector.forEach((value, index) => { vector[index] = -value; });
  return {
    heading: Math.hypot(vector[0], vector[1]) < 0.15 ? null : degrees(Math.atan2(vector[0], vector[1])),
    tilt: degrees(Math.asin(Math.max(-1, Math.min(1, vector[2])))),
    yaw: degrees(Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))),
    pitch: degrees(Math.asin(Math.max(-1, Math.min(1, 2 * (w * y - z * x))))),
    roll: degrees(Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y))),
  };
}

export function createImuMonitor(publish) {
  let running = false, generation = 0, timer = null, context = null;
  let channels = [], axisIndex = 0, baseline = null, reportAt = 0;
  let candidate = null, lastSampleAt = null, axisLocked = false;
  let drawnAngle;
  const fresh = channel => channel && channel.lastAt !== null && Date.now() - channel.lastAt <= 1500 && !channel.error;
  function draw(angle) {
    if (!context) return;
    const rounded = angle === null ? null : Math.round(angle);
    if (rounded === drawnAngle) return;
    drawnAngle = rounded;
    context.clearRect(0, 0, 100, 64);
    if (angle !== null) {
      const radians = angle * Math.PI / 180;
      const dx = Math.sin(radians), dy = -Math.cos(radians);
      const tip = { x: 50 + dx * 26, y: 32 + dy * 26 };
      context.strokeStyle = '#69FF93'; context.lineWidth = 4;
      context.beginPath(); context.moveTo(50 - dx * 17, 32 - dy * 17); context.lineTo(tip.x, tip.y); context.stroke();
      context.fillStyle = '#69FF93'; context.beginPath(); context.moveTo(tip.x, tip.y);
      context.lineTo(tip.x - dx * 12 - dy * 8, tip.y - dy * 12 + dx * 8);
      context.lineTo(tip.x - dx * 12 + dy * 8, tip.y - dy * 12 - dx * 8);
      context.closePath(); context.fill();
    }
    context.flush();
  }
  function snapshot() {
    const now = Date.now(), elapsed = now - reportAt;
    if (elapsed >= 1000) {
      channels.forEach(channel => { channel.hz = (channel.periodCount * 1000 / elapsed).toFixed(1); channel.periodCount = 0; });
      reportAt = now;
    }
    const describe = channel => {
      if (!channel) return '--';
      const status = channel.error || (channel.lastAt === null
        ? now - channel.startedAt > 8000 ? '未返回读数' : '等待读数'
        : fresh(channel) ? '读数正常' : '读数过期');
      return status + ' · ' + (fresh(channel) ? channel.hz : '0') + ' Hz · ' + channel.count + ' 次';
    };
    const [orientation, acceleration, gyro] = channels;
    const current = fresh(orientation) ? orientationPose(orientation.value, axes[axisIndex]) : null;
    const ready = !!current && current.heading !== null;
    const angle = ready && baseline !== null ? wrap(current.heading - baseline) : null;
    const raw = channel => channel && channel.value ? channel.value.map(value => value.toFixed(3)).join(' / ') : '--';
    publish({
      imuRunning: running, imuAxis: axes[axisIndex], imuCanCalibrate: ready,
      imuStatus: !running ? 'IMU 已停止' : !fresh(orientation) ? '姿态不可用 / 请看 IMU 详情'
        : !ready ? '前向轴接近竖直 / 等待姿态' : baseline === null ? '自动校准中 / 保持头部不动' : '已校准 / 转头验证',
      imuOrientation: describe(orientation), imuAcceleration: describe(acceleration), imuGyroscope: describe(gyro),
      imuQuaternion: raw(orientation), imuAccelValues: raw(acceleration), imuGyroValues: raw(gyro),
      imuEuler: current ? [current.yaw, current.pitch, current.roll].map(value => value.toFixed(1)).join(' / ') : '--',
      imuAge: orientation && orientation.lastAt !== null ? ((now - orientation.lastAt) / 1000).toFixed(1) : '--',
      imuHeadAngle: angle === null ? '--' : angle.toFixed(1),
      imuArrowText: angle === null ? '等待有效姿态和校准' : '相对校准转向 · ' + angle.toFixed(1) + '°',
    });
    draw(angle);
  }
  function stop() {
    generation++; running = false;
    if (timer !== null) { clearInterval(timer); timer = null; }
    channels.forEach(channel => {
      if (!channel.sensor) return;
      channel.sensor.removeEventListener('reading', channel.read);
      channel.sensor.removeEventListener('error', channel.fail);
      try { channel.sensor.stop(); } catch (error) { console.warn('停止 IMU 失败', error); }
    });
    baseline = null; candidate = null; lastSampleAt = null;
    draw(null);
    publish({ imuRunning: false, imuCanCalibrate: false, imuStatus: 'IMU 已停止',
      imuHeadAngle: '--', imuArrowText: '监听停止 / 箭头无效',
      imuOrientation: '监听停止', imuAcceleration: '监听停止', imuGyroscope: '监听停止' });
  }
  function start() {
    if (running) return;
    running = true; baseline = null; candidate = null; lastSampleAt = null; axisLocked = false; reportAt = Date.now();
    const token = ++generation;
    const constructors = [
      typeof AbsoluteOrientationSensor === 'undefined' ? null : AbsoluteOrientationSensor,
      typeof Accelerometer === 'undefined' ? null : Accelerometer,
      typeof Gyroscope === 'undefined' ? null : Gyroscope,
    ];
    channels = constructors.map((Constructor, index) => {
      const channel = { sensor: null, value: null, lastAt: null, timestamp: null, error: null,
        count: 0, periodCount: 0, hz: '0', startedAt: Date.now() };
      if (!Constructor) { channel.error = '接口不可用'; return channel; }
      try {
        const sensor = new Constructor({ frequency: 30 });
        channel.sensor = sensor;
        channel.read = () => {
          if (!running || generation !== token || channel.error) return;
          const value = index === 0 ? sensor.quaternion : [sensor.x, sensor.y, sensor.z];
          if (!Number.isFinite(sensor.timestamp) || sensor.timestamp === channel.timestamp) return;
          if (index === 0 ? !orientationPose(value, axes[axisIndex]) : !value.every(Number.isFinite)) return;
          channel.value = Array.from(value); channel.timestamp = sensor.timestamp; channel.lastAt = Date.now();
          channel.count++; channel.periodCount++;
          if (index === 0 && baseline === null) {
            let pose = orientationPose(value, axes[axisIndex]);
            // Choose a usable test axis once; never switch it while turning.
            if (!axisLocked && pose.heading === null) {
              axisIndex = axes[axisIndex].endsWith('Z') ? 1 : 0;
              pose = orientationPose(value, axes[axisIndex]);
            }
            axisLocked = true;
            const unit = value.map(component => component / Math.hypot(...value));
            const dot = candidate ? Math.abs(unit.reduce((sum, component, i) => sum + component * candidate.unit[i], 0)) : 0;
            const moved = degrees(2 * Math.acos(Math.min(1, dot))) > 3;
            if (pose.heading === null) candidate = null;
            else if (!candidate || moved || (lastSampleAt !== null && channel.lastAt - lastSampleAt > 300)) {
              candidate = { unit, at: channel.lastAt, count: 1 };
            } else {
              candidate.count++;
              if (channel.lastAt - candidate.at >= 800 && candidate.count >= 8) {
                baseline = pose.heading;
                candidate = null;
              }
            }
            lastSampleAt = channel.lastAt;
          }
        };
        channel.fail = event => {
          if (!running || generation !== token) return;
          channel.error = String(event && (event.message || (event.error && (event.error.message || event.error.name))) || '传感器错误').slice(0, 32);
          try { sensor.stop(); } catch {}
          snapshot();
        };
        sensor.addEventListener('reading', channel.read); sensor.addEventListener('error', channel.fail);
        sensor.start();
      } catch (error) {
        channel.error = String(error.message || '启动失败').slice(0, 32);
        if (channel.sensor) { try { channel.sensor.stop(); } catch {} }
      }
      return channel;
    });
    snapshot();
    timer = setInterval(snapshot, 100);
  }
  return {
    start, stop,
    attach(canvas) { context = canvas; drawnAngle = undefined; if (running) snapshot(); else draw(null); },
    calibrate() {
      if (!running || !fresh(channels[0])) return;
      const pose = orientationPose(channels[0].value, axes[axisIndex]);
      if (pose && pose.heading !== null) { baseline = pose.heading; candidate = null; snapshot(); }
    },
    changeAxis() {
      axisIndex = (axisIndex + 1) % axes.length; baseline = null; candidate = null; lastSampleAt = null; axisLocked = true;
      if (running) snapshot();
    },
  };
}
