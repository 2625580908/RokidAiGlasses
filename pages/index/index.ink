<script def>
{ "navigationBarTitleText": "ROKID 视觉导航" }
</script>
<script setup>
import { endpoint } from './connection.js';
import { createCameraPreview } from './camera.js';
import { depthColor } from './depth.js';
import { createLocationMonitor } from './location.js';
import { createNavigation } from './navigation.js';
import { navigationConfig } from './navigation-config.js';
import { formatNavigationBanner } from './navigation-banner.js';
import { createImuMonitor } from './imu.js';
const blankRows = Array.from({ length: 8 }, (_, y) => ({
  id: y, cells: Array.from({ length: 8 }, (_, x) => ({
    id: y * 8 + x, color: '#071109',
  })),
}));
export default {
  data: {
    pageIndex: 0, pageTitle: '实景', previousTitle: '首页', nextTitle: '地图',
    rows: blankRows, status: '正在连接', source: '等待 UDP 数据',
    nearest: '--', valid: '0', fps: '0', depthFps: '0', hudVisible: true, depthStale: true,
    cameraStatus: '摄像头准备中', cameraOpening: false, cameraLive: false,
    cameraFps: '0', cameraFrameMs: '0', cameraDrawMs: '0', cameraSize: '--',
    locationRunning: false, locationStatus: '定位准备中',
    latitude: '--', longitude: '--', locationAccuracy: '--',
    locationTime: '--', locationTimestamp: 0, locationAge: '--',
    detailsVisible: false, navigationDemo: false, navigationTitle: '导航准备中',
    imuVisible: false, imuRunning: false, imuStatus: 'IMU 准备中', imuCanCalibrate: false,
    imuAxis: '-Z', imuHeadAngle: '--', imuArrowText: '等待有效姿态和校准',
    imuOrientation: '--', imuAcceleration: '--', imuGyroscope: '--',
    imuQuaternion: '--', imuAccelValues: '--', imuGyroValues: '--', imuEuler: '--', imuAge: '--',
    navigationSubtitle: '等待定位', navigationArrow: 'straight',
    navigationTitleLine1: '导航准备中', navigationTitleLine2: '', navigationTitleLine3: '',
    navigationSubtitleLine1: '等待定位', navigationSubtitleLine2: '',
    navigationTitleSize: 19, navigationTitleLineHeight: 25, navigationBannerHeight: 54,
    navigationSubtitleSize: 14, navigationSubtitleHeight: 18,
    navigationOverflow: false, navigationDetailVisible: false, navigationDetailRows: [],
    navigationDetailPage: 1, navigationDetailPageCount: 1,
    mapTitle: '实时地图', mapCaption: '等待定位', mapTiles: [], mapTileError: false,
    brightnessStops: Array.from({ length: 12 }, (_, i) => ({ id: i, color: 'rgb(0,' + Math.round(30 + 225 * i / 11) + ',0)' })),
    near: '0.200', far: '4.000', receiverIp: '--',
    relayIp: endpoint.replace(/^wss?:\/\//, '').split('/')[0].split(':')[0],
  },
  onLoad() {
    this.alive = true; this.lastAt = 0; this.staleMs = 3000;
    this.foreground = true; this.cameraWanted = true;
    this.pointerStart = event => this.beginSwipe(event);
    this.pointerEnd = event => this.endSwipe(event);
    this.pointerMove = event => { if (this.swipeStart) event.preventDefault(); };
    this.pointerCancel = () => this.cancelSwipe();
    this.addEventListener('pointerdown', this.pointerStart);
    this.addEventListener('pointerup', this.pointerEnd);
    this.addEventListener('pointermove', this.pointerMove);
    this.addEventListener('pointercancel', this.pointerCancel);
    this.depthCount = 0; this.depthReportAt = Date.now();
    this.locationWanted = true;
    this.imuWanted = true;
    this.imu = createImuMonitor(state => { if (this.alive) this.updateData(state); });
    this.imu.start();
    this.navigation = createNavigation(state => { if (this.alive) this.updateData(state); },
      { ...navigationConfig, mapWidth: 456, mapHeight: 264,
        mapBase: endpoint.replace(/^ws/, 'http').replace(/\/ws$/, '') });
    this.navigation.refresh();
    this.location = createLocationMonitor(state => {
      if (!this.alive) return;
      this.updateData(state);
      this.navigation.location(this.data);
      this.sendPosition();
    });
    this.location.start();
    this.connect();
    this.statusTimer = setInterval(() => this.updateStatus(), 500);
  },
  onUnload() {
    this.alive = false;
    this.removeEventListener('pointerdown', this.pointerStart);
    this.removeEventListener('pointerup', this.pointerEnd);
    this.removeEventListener('pointermove', this.pointerMove);
    this.removeEventListener('pointercancel', this.pointerCancel);
    if (this.scrollResetTimer) clearTimeout(this.scrollResetTimer);
    if (this.imu) { this.imu.stop(); this.imu = null; }
    if (this.navigation) { this.navigation.stop(); this.navigation = null; }
    if (this.location) { this.location.stop(); this.location = null; }
    if (this.camera) { this.camera.stop(false); this.camera = null; }
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.statusTimer) clearInterval(this.statusTimer);
    if (this.socket) this.socket.close();
  },
  onReady() {
    const imuContext = wx.createCanvasContext('imu-arrow');
    if (imuContext && this.imu) this.imu.attach(imuContext);
    const mapContext = wx.createCanvasContext('navigation-map');
    if (mapContext && this.navigation) this.navigation.attach(mapContext);
    const context = wx.createCanvasContext('camera-preview');
    if (!context) { this.setData({ cameraStatus: '摄像头画布初始化失败' }); return; }
    this.camera = createCameraPreview(context, state => { if (this.alive) this.setData(state); },
      { width: 228, height: 132 });
    if (this.foreground && this.data.pageIndex === 0 && this.cameraWanted) this.camera.start();
  },
  onShow() {
    this.foreground = true;
    if (this.imu && this.imuWanted) this.imu.start();
    if (this.camera && this.data.pageIndex === 0 && this.cameraWanted) this.camera.start();
    if (this.location && this.locationWanted) this.location.start();
  },
  onHide() {
    this.foreground = false; this.swipeStart = null;
    if (this.imu) this.imu.stop();
    if (this.location) this.location.stop('定位已暂停');
    if (this.camera) this.camera.stop();
    this.setData({ cameraStatus: '摄像头已暂停', cameraOpening: false, cameraLive: false, cameraFps: '0', cameraFrameMs: '0' });
  },
  toggleCamera() {
    if (!this.camera || this.data.cameraOpening) return;
    this.cameraWanted = !this.data.cameraLive;
    if (!this.cameraWanted) {
      this.camera.stop();
      this.setData({ cameraStatus: '摄像头已关闭', cameraLive: false, cameraFps: '0', cameraFrameMs: '0' });
    } else if (this.data.pageIndex === 0 && this.foreground) { this.camera.start(); }
  },
  selectPage(index) {
    if (!Number.isInteger(index) || index < 0 || index > 3 || index === this.data.pageIndex) return;
    const titles = ['实景', '地图', 'TOF', '状态'];
    this.setData({ pageIndex: index, pageTitle: titles[index],
      previousTitle: index ? titles[index - 1] : '首页', nextTitle: index < 3 ? titles[index + 1] : '末页',
      detailsVisible: false, imuVisible: false, navigationDetailVisible: false });
    // Native map tiles can extend the fragment's scroll bounds during a drag.
    const root = this.querySelector(':root');
    if (root) { root.scrollLeft = 0; root.scrollTop = 0; }
    if (this.scrollResetTimer) clearTimeout(this.scrollResetTimer);
    this.scrollResetTimer = setTimeout(() => {
      this.scrollResetTimer = null;
      if (this.alive && root) { root.scrollLeft = 0; root.scrollTop = 0; }
    }, 0);
    if (this.camera) {
      if (index === 0 && this.cameraWanted && this.foreground) this.camera.start();
      else {
        this.camera.stop(false);
        this.updateData({ cameraLive: false, cameraOpening: false, cameraFps: '0',
          cameraStatus: this.cameraWanted ? '返回实景页恢复相机' : '摄像头已关闭' });
      }
    }
    if (index === 1 && this.navigation) this.navigation.refresh();
    if (index === 2) {
      this.setData({ hudVisible: true });
      if (this.latestFrame) this.applyFrame(this.latestFrame);
    }
  },
  previousPage() { this.selectPage(this.data.pageIndex - 1); },
  nextPage() { this.selectPage(this.data.pageIndex + 1); },
  showCameraPage() { this.selectPage(0); },
  showMapPage() { this.selectPage(1); },
  showTofPage() { this.selectPage(2); },
  showStatusPage() { this.selectPage(3); },
  swipePoint(event) {
    const point = event.changedTouches && event.changedTouches[0]
      || event.touches && event.touches[0] || event;
    const x = Number.isFinite(point.clientX) ? point.clientX : point.x;
    const y = Number.isFinite(point.clientY) ? point.clientY : point.y;
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  },
  beginSwipe(event) {
    if (event.preventDefault) event.preventDefault();
    this.swipeStart = this.swipePoint(event);
  },
  cancelSwipe() { this.swipeStart = null; },
  endSwipe(event) {
    const start = this.swipeStart, end = this.swipePoint(event);
    this.swipeStart = null;
    if (!start || !end || this.data.detailsVisible || this.data.imuVisible || this.data.navigationDetailVisible) return;
    const dx = end.x - start.x, dy = end.y - start.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (event.preventDefault) event.preventDefault();
    if (dx < 0) this.nextPage(); else this.previousPage();
  },
  zoomIn() { if (this.navigation) this.navigation.zoom(1); },
  zoomOut() { if (this.navigation) this.navigation.zoom(-1); },
  toggleLocation() {
    if (!this.location) return;
    this.locationWanted = !this.data.locationRunning;
    if (this.locationWanted) this.location.start();
    else this.location.stop();
  },
  toggleNavigation() {
    if (this.navigation) this.navigation.toggle();
  },
  mapError() { this.updateData({ mapTileError: true }); },
  sendPosition() {
    const d=this.data;
    if (!this.socket || this.socket.readyState!==1 || !d.locationRunning || !d.locationTimestamp) return;
    const ageMs=Date.now()-d.locationTimestamp;
    if(ageMs<0 || ageMs>15000 || d.latitude==='--' || d.longitude==='--') return;
    this.socket.send(JSON.stringify({type:'position',latitude:Number(d.latitude),longitude:Number(d.longitude),
      accuracy:Number(d.locationAccuracy),ageMs}));
  },
  toggleDetails() {
    this.setData({ imuVisible: false });
    this.setData({ detailsVisible: !this.data.detailsVisible });
  },
  toggleImuPanel() {
    this.setData({ imuVisible: !this.data.imuVisible, detailsVisible: false, navigationDetailVisible: false });
  },
  toggleImu() {
    this.imuWanted = !this.data.imuRunning;
    if (this.imuWanted) this.imu.start(); else this.imu.stop();
  },
  calibrateImu() {
    if (!this.imu) return;
    if (!this.data.imuRunning) { this.imuWanted = true; this.imu.start(); }
    this.imu.calibrate();
  },
  changeImuAxis() { if (this.imu) this.imu.changeAxis(); },
  toggleNavigationDetail() {
    this.setData({ imuVisible: false });
    this.setData({ navigationDetailVisible: !this.data.navigationDetailVisible });
  },
  previousNavigationDetail() { this.showNavigationDetailPage(this.data.navigationDetailPage - 2); },
  nextNavigationDetail() { this.showNavigationDetailPage(this.data.navigationDetailPage); },
  showNavigationDetailPage(index) {
    const pages = this.navigationDetailPages || [];
    if (index < 0 || index >= pages.length) return;
    this.setData({ navigationDetailRows: pages[index], navigationDetailPage: index + 1 });
  },
  toggleHud() {
    this.setData({ hudVisible: !this.data.hudVisible });
    if (this.data.hudVisible && this.latestFrame) this.applyFrame(this.latestFrame);
  },
  updateData(values) {
    if ((Object.prototype.hasOwnProperty.call(values, 'navigationTitle') && values.navigationTitle !== this.data.navigationTitle)
      || (Object.prototype.hasOwnProperty.call(values, 'navigationSubtitle') && values.navigationSubtitle !== this.data.navigationSubtitle)) {
      const layout = formatNavigationBanner(
        Object.prototype.hasOwnProperty.call(values, 'navigationTitle') ? values.navigationTitle : this.data.navigationTitle,
        Object.prototype.hasOwnProperty.call(values, 'navigationSubtitle') ? values.navigationSubtitle : this.data.navigationSubtitle,
        { width: 264, shortSize: 26, longSize: 22, subtitleSize: 14, titleLimit: 2 });
      if (!this.navigationDetailPages || layout.navigationTitle !== this.data.navigationTitle
        || layout.navigationSubtitle !== this.data.navigationSubtitle) {
        this.navigationDetailPages = layout.pages;
        delete layout.pages;
        values = { ...values, ...layout, navigationDetailRows: this.navigationDetailPages[0],
          navigationDetailPage: 1, navigationDetailPageCount: this.navigationDetailPages.length };
      } else {
        values = { ...values, navigationTitle: layout.navigationTitle, navigationSubtitle: layout.navigationSubtitle };
      }
    }
    const changes = {};
    Object.keys(values).forEach(key => { if (this.data[key] !== values[key]) changes[key] = values[key]; });
    if (Object.keys(changes).length) this.setData(changes);
  },
  applyFrame(frame) {
    const nearM = Number.isFinite(frame.nearM) ? frame.nearM : 0.2;
    const farM = Number.isFinite(frame.farM) && frame.farM > nearM ? frame.farM : nearM + 3.8;
    const changes = {};
    if (this.data.hudVisible && this.data.pageIndex === 2) {
      let gridChanged = false;
      const rows = this.data.rows.map((row, y) => {
        let rowChanged = false;
        const cells = row.cells.map((cell, x) => {
          const color = depthColor(frame.depth[y * 8 + x], nearM, farM);
          if (cell.color === color) return cell;
          rowChanged = true;
          return { id: cell.id, color };
        });
        if (!rowChanged) return row;
        gridChanged = true;
        return { id: row.id, cells };
      });
      // Nested path patches do not invalidate Ink's repeated-view bindings.
      if (gridChanged) changes.rows = rows;
    }
    const summary = {
      nearest: frame.nearest == null ? '--' : frame.nearest.toFixed(3), valid: String(frame.valid),
      near: nearM.toFixed(3), far: farM.toFixed(3),
      source: this.mock ? '电脑模拟 UDP → WS' : '传感器 UDP → WS',
    };
    Object.keys(summary).forEach(key => { if (this.data[key] !== summary[key]) changes[key] = summary[key]; });
    if (Object.keys(changes).length) this.setData(changes);
  },
  connect() {
    if (!this.alive) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.setData({ status: '正在连接', receiverIp: '--' });
    let socket;
    try { socket = new WebSocket(endpoint); }
    catch (error) { this.scheduleRetry(); return; }
    this.socket = socket;
    socket.onopen = () => { if (this.alive && this.socket === socket) { this.updateStatus(); this.sendPosition(); } };
    socket.onmessage = event => {
      if (!this.alive || this.socket !== socket) return;
      try {
        const frame = JSON.parse(event.data);
        if (frame.type === 'navigation') {
          if (this.navigation) this.navigation.receive(frame);
          return;
        }
        if (frame.type === 'connection') {
          this.setData({ receiverIp: frame.receiverIp || '--', relayIp: frame.relayIp || this.data.relayIp });
          return;
        }
        if (frame.type === 'status') {
          this.updateData({ fps: String(frame.fps) });
          this.staleMs = frame.staleMs || 3000; return;
        }
        if (frame.type !== 'frame' || !Array.isArray(frame.depth) || frame.depth.length !== 64) return;
        // Relay age is a duration; PC/glasses wall clocks need not match.
        this.lastAt = Date.now() - Math.max(0, frame.relayAgeMs || 0); this.mock = frame.source === 'mock';
        this.depthCount++; this.latestFrame = frame;
        this.staleMs = frame.staleMs || 3000;
        this.applyFrame(frame);
        this.updateStatus();
      } catch (error) { console.warn('Invalid relay message', error); }
    };
    socket.onclose = () => {
      if (this.alive && this.socket === socket) this.scheduleRetry();
    };
    socket.onerror = () => { if (this.socket === socket) socket.close(); };
  },
  scheduleRetry() {
    if (!this.alive) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.setData({ status: '连接断开 · 重连中', receiverIp: '--' });
    this.retryTimer = setTimeout(() => this.connect(), 2000);
  },
  updateStatus() {
    if (!this.alive) return;
    if (this.data.locationTimestamp) {
      this.updateData({ locationAge: String(Math.max(0, Math.floor((Date.now() - this.data.locationTimestamp) / 1000))) });
      if (!this.data.navigationDemo && Number(this.data.locationAge) > 15 && !this.navigationExpired) {
        this.navigationExpired = true;
        this.navigation.location({ locationRunning: false });
      } else if (Number(this.data.locationAge) <= 15) this.navigationExpired = false;
    }
    const connected = this.socket && this.socket.readyState === 1;
    const stale = !this.lastAt || Date.now() - this.lastAt > this.staleMs;
    const elapsed = Date.now() - this.depthReportAt;
    if (elapsed >= 1000) {
      this.updateData({ depthFps: (this.depthCount * 1000 / elapsed).toFixed(1) });
      this.depthCount = 0; this.depthReportAt = Date.now();
    }
    this.updateData({ depthStale: stale || !connected, status: !connected ? '连接断开 · 重连中'
      : stale ? '等待 UDP · 未更新' : this.mock ? '模拟流 · 实时' : '接收中 · 实时' });
  },
  reconnect() {
    if (this.socket) { const old = this.socket; this.socket = null; old.close(); }
    this.connect();
  },
  onKeyUp(event) {
    if (event.code === 'Enter' || event.code === 'GlobalHook') {
      event.preventDefault(); this.calibrateImu();
    } else if (event.code === 'ArrowLeft' || event.code === 'ArrowUp') {
      event.preventDefault(); this.previousPage();
    } else if (event.code === 'ArrowRight' || event.code === 'ArrowDown') {
      event.preventDefault(); this.nextPage();
    } else if (event.code === 'Backspace' && (this.data.detailsVisible || this.data.imuVisible || this.data.navigationDetailVisible)) {
      event.preventDefault();
      this.setData({ detailsVisible: false, imuVisible: false, navigationDetailVisible: false });
    }
  },
};
</script>
<page>
  <view class="screen">
    <view class="header">
      <text class="title">{{ pageTitle }}</text>
      <text class="status">{{ pageIndex === 0 ? cameraStatus : pageIndex === 1 ? locationStatus : pageIndex === 2 ? status : imuStatus }}</text>
      <button ink:if="{{ pageIndex === 0 }}" bindtap="toggleCamera" disabled="{{ cameraOpening }}" class="header-button"><text>{{ cameraOpening ? '开启中' : cameraLive ? '关相机' : '开相机' }}</text></button>
    </view>
    <view class="viewport">
      <view class="camera-page" style="display: {{ pageIndex === 0 ? 'flex' : 'none' }};">
      <canvas id="camera-preview" width="228" height="132" class="camera-canvas"></canvas>
      <view ink:if="{{ !cameraLive }}" class="camera-empty"><text>{{ cameraStatus }}</text><text class="camera-help">点击顶部“开相机”重试</text></view>
      <view class="signal"><text>{{ cameraFps }} FPS</text></view>
      <view ink:if="{{ cameraLive }}" class="reticle"><view class="corner tl"></view><view class="corner tr"></view><view class="corner bl"></view><view class="corner br"></view><view class="cross-h"></view><view class="cross-v"></view></view>
      <view class="camera-distance"><text class="label">{{ depthStale ? '未更新' : '最近' }}</text><text class="camera-nearest">{{ nearest }}</text><text class="unit">m</text></view>
      </view>
      <view class="map-page" style="display: {{ pageIndex === 1 ? 'flex' : 'none' }};">
        <view class="map-body">
          <image ink:for="{{ mapTiles }}" ink:key="id" src="{{ item.src }}" mode="scaleToFill" style="{{ item.style }}" binderror="mapError"></image>
          <canvas id="navigation-map" width="456" height="264" class="map-canvas"></canvas>
          <text ink:if="{{ mapTileError }}" class="map-error">地图加载失败 · 请检查电脑网络</text>
        </view>
        <view class="map-caption"><text>{{ mapCaption }}</text><text>{{ mapTitle }}</text></view>
        <view class="map-position"><text>精度 {{ locationAccuracy }} m</text></view>
        <view class="map-actions"><button bindtap="toggleNavigation" class="map-button"><text>视图</text></button><button bindtap="zoomOut" class="map-button"><text>−</text></button><button bindtap="zoomIn" class="map-button"><text>+</text></button></view>
        <view class="north"><text>N ↑</text></view>
      </view>
      <view ink:if="{{ pageIndex === 0 || pageIndex === 1 }}" class="navigation-banner" style="height: {{ navigationBannerHeight }}px;" bindtap="toggleNavigationDetail">
        <view class="turn-icon">
          <view ink:if="{{ navigationArrow === 'right' }}" class="turn-right"><view class="turn-stem"></view><view class="turn-bar"></view><view class="turn-head"></view></view>
          <view ink:if="{{ navigationArrow === 'left' }}" class="turn-left"><view class="left-stem"></view><view class="left-bar"></view><view class="left-head"></view></view>
          <text ink:if="{{ navigationArrow === 'straight' || navigationArrow === 'back' }}" class="straight-arrow">{{ navigationArrow === 'back' ? '↶' : '↑' }}</text>
        </view>
        <view class="navigation-copy">
          <text class="navigation-title" style="font-size: {{ navigationTitleSize }}px; height: {{ navigationTitleLineHeight }}px; line-height: {{ navigationTitleLineHeight }}px;">{{ navigationTitleLine1 }}</text>
          <text class="navigation-title" style="font-size: {{ navigationTitleSize }}px; height: {{ navigationTitleLine2 ? navigationTitleLineHeight : 0 }}px; line-height: {{ navigationTitleLineHeight }}px;">{{ navigationTitleLine2 }}</text>
          <text class="navigation-title" style="font-size: {{ navigationTitleSize }}px; height: {{ navigationTitleLine3 ? navigationTitleLineHeight : 0 }}px; line-height: {{ navigationTitleLineHeight }}px;">{{ navigationTitleLine3 }}</text>
          <text class="navigation-subtitle" style="font-size: {{ navigationSubtitleSize }}px; height: {{ navigationSubtitleHeight }}px; line-height: {{ navigationSubtitleHeight }}px;">{{ navigationSubtitleLine1 }}</text>
          <text class="navigation-subtitle" style="font-size: {{ navigationSubtitleSize }}px; height: {{ navigationSubtitleLine2 ? navigationSubtitleHeight : 0 }}px; line-height: {{ navigationSubtitleHeight }}px;">{{ navigationSubtitleLine2 }}</text>
          <text class="navigation-more" style="height: {{ navigationOverflow ? 10 : 0 }}px;">{{ navigationOverflow ? '点击查看全文' : '' }}</text>
        </view>
      </view>
      <view class="tof-page" style="display: {{ pageIndex === 2 ? 'flex' : 'none' }};">
      <view class="depth-panel" style="opacity: {{ depthStale ? 0.55 : 1 }};">
        <view class="grid">
          <view ink:for="{{ rows }}" ink:for-item="row" ink:key="id" class="row">
            <view ink:for="{{ row.cells }}" ink:key="id" class="cell" style="background-color: {{ item.color }};"></view>
          </view>
        </view>
        <view class="legend"><text>暗远</text><view class="ramp"><view ink:for="{{ brightnessStops }}" ink:key="id" class="ramp-step" style="background-color: {{ item.color }};"></view></view><text>亮近</text></view>
      </view>
      <view class="tof-summary">
        <text class="label">{{ depthStale ? '最近距离 · 未更新' : '最近距离' }}</text>
        <view class="depth-distance"><text class="nearest" style="font-size: {{ nearest.length > 5 ? 38 : 46 }}px;">{{ nearest }}</text><text class="unit">m</text></view>
        <view class="metric"><text>有效点</text><text class="metric-value">{{ valid }} / 64</text></view>
        <view class="metric"><text>深度帧率</text><text class="metric-value">{{ depthFps }} FPS</text></view>
        <view class="tof-range"><text>色阶范围</text><text>{{ near }}–{{ far }} m</text></view>
        <view class="tof-note"><text>{{ depthStale ? 'TOF · 等待数据' : '近亮 / 远暗' }}</text></view>
      </view>
      </view>
      <view class="status-page" style="display: {{ pageIndex === 3 ? 'flex' : 'none' }};">
      <view class="imu-direction">
        <text class="card-title">IMU / 转头验证</text>
        <text class="imu-direction-title">相对校准方向 · 非真北</text>
        <canvas id="imu-arrow" width="100" height="64" class="imu-arrow"></canvas>
        <text class="imu-angle">{{ imuHeadAngle }}°</text>
        <text class="imu-key-help">自动校准 · 眼镜单击重校</text>
      </view>
      <view class="runtime-card">
        <text class="card-title">运行状态</text>
        <view class="runtime-metric"><text>相机</text><text class="metric-value">{{ cameraFps }} FPS</text></view>
        <view class="runtime-metric"><text>深度</text><text class="metric-value">{{ depthFps }} FPS</text></view>
        <view class="runtime-timing"><text>取帧 / 绘制</text><text>{{ cameraFrameMs }} / {{ cameraDrawMs }} ms</text></view>
        <view class="runtime-metric"><text>定位精度</text><text class="metric-value">{{ locationAccuracy }} m</text></view>
      </view>
      <view class="connection-card">
        <text class="connection-state">{{ status }}</text>
        <text class="connection-address">电脑 {{ relayIp }}</text>
        <view class="connection-actions"><button bindtap="reconnect" class="small-button"><text>重连</text></button><button bindtap="toggleDetails" class="small-button"><text>详情</text></button><button bindtap="toggleImuPanel" class="small-button"><text>IMU</text></button></view>
      </view>
      </view>
      <view ink:if="{{ detailsVisible }}" class="location-panel">
        <view class="location-heading"><text>连接与定位详情</text><button bindtap="toggleDetails" class="location-toggle"><text>关闭</text></button></view>
        <text>{{ locationStatus }}</text>
        <text class="location-coordinates">经度 {{ longitude }} · 纬度 {{ latitude }}</text>
        <text>精度 {{ locationAccuracy }} m · 更新 {{ locationTime }} · {{ locationAge }} 秒前</text>
        <text>相机 {{ cameraSize }} · 取帧 {{ cameraFrameMs }} / 绘制 {{ cameraDrawMs }} ms</text>
        <text>电脑 {{ relayIp }} · 接收 {{ receiverIp }}</text>
        <text class="location-age">{{ source }} · {{ locationRunning ? '持续定位' : '定位停止' }}</text>
        <button bindtap="toggleLocation" class="location-action"><text>{{ locationRunning ? '停止定位' : '开启定位' }}</text></button>
      </view>
      <view ink:if="{{ navigationDetailVisible }}" class="navigation-detail">
        <view class="navigation-detail-heading"><text>导航提示全文</text><button bindtap="toggleNavigationDetail" class="location-toggle"><text>关闭</text></button></view>
        <view class="navigation-detail-body"><text ink:for="{{ navigationDetailRows }}" ink:key="id" class="navigation-detail-line">{{ item.text }}</text></view>
        <view class="navigation-detail-actions"><button bindtap="previousNavigationDetail" disabled="{{ navigationDetailPage <= 1 }}" class="navigation-detail-button"><text>上一页</text></button><text>{{ navigationDetailPage }} / {{ navigationDetailPageCount }}</text><button bindtap="nextNavigationDetail" disabled="{{ navigationDetailPage >= navigationDetailPageCount }}" class="navigation-detail-button"><text>下一页</text></button></view>
      </view>
      <view ink:if="{{ imuVisible }}" class="imu-panel">
        <view class="imu-heading"><text>IMU 真机验证 · 前向轴 {{ imuAxis }}</text><button bindtap="toggleImu" class="imu-button"><text>{{ imuRunning ? '停止' : '重试' }}</text></button><button bindtap="toggleImuPanel" class="imu-button"><text>关闭</text></button></view>
        <text>{{ imuStatus }} · 姿态年龄 {{ imuAge }} 秒</text>
        <text>姿态：{{ imuOrientation }}</text>
        <text>四元数 x/y/z/w：{{ imuQuaternion }}</text>
        <text>欧拉 yaw/pitch/roll：{{ imuEuler }} °</text>
        <text>加速度：{{ imuAcceleration }}</text>
        <text>x/y/z：{{ imuAccelValues }} m/s²</text>
        <text>陀螺仪：{{ imuGyroscope }}</text>
        <text>x/y/z：{{ imuGyroValues }} rad/s</text>
        <view class="imu-actions"><button bindtap="changeImuAxis" class="imu-wide-button"><text>换前向轴 {{ imuAxis }}</text></button><button bindtap="calibrateImu" disabled="{{ !imuCanCalibrate }}" class="imu-wide-button"><text>正前方校准</text></button><text>转头 {{ imuHeadAngle }}°</text></view>
        <text class="imu-note">相对校准方向，不代表真北；模拟器读数不能证明真机有效。</text>
      </view>
    </view>
    <view class="footer">
      <button bindtap="previousPage" disabled="{{ pageIndex === 0 }}" class="page-button"><text>{{ pageIndex === 0 ? '首页' : '‹ ' + previousTitle }}</text></button>
      <view class="page-dots"><button bindtap="showCameraPage" class="dot-button"><view class="dot" style="background-color: {{ pageIndex === 0 ? '#72FF98' : '#225D36' }};"></view></button><button bindtap="showMapPage" class="dot-button"><view class="dot" style="background-color: {{ pageIndex === 1 ? '#72FF98' : '#225D36' }};"></view></button><button bindtap="showTofPage" class="dot-button"><view class="dot" style="background-color: {{ pageIndex === 2 ? '#72FF98' : '#225D36' }};"></view></button><button bindtap="showStatusPage" class="dot-button"><view class="dot" style="background-color: {{ pageIndex === 3 ? '#72FF98' : '#225D36' }};"></view></button></view>
      <button bindtap="nextPage" disabled="{{ pageIndex === 3 }}" class="page-button page-next"><text>{{ pageIndex === 3 ? '末页' : nextTitle + ' ›' }}</text></button>
    </view>
  </view>
</page>
<style>
:root { width: 100%; height: 100%; overflow: hidden; }
.screen { width: 100%; height: 100vh; min-height: 352px; padding: 6px 12px; box-sizing: border-box; background-color: #020906; color: #B9FFCA; display: flex; flex-direction: column; overflow: hidden; }
.header { height: 34px; border-bottom: 1px solid #225D36; flex-shrink: 0; display: flex; flex-direction: row; align-items: center; }
.title { width: 76px; font-size: 24px; font-weight: bold; color: #72FF98; }
.status { flex: 1; font-size: 14px; color: #8DDCA5; overflow: hidden; }
.header-button { height: 28px; padding: 0 8px; margin-left: 5px; background-color: #03170B; border: 1px solid #24543B; border-radius: 4px; color: #69FF93; font-size: 14px; display: flex; align-items: center; justify-content: center; }
.viewport { position: relative; width: 456px; height: 272px; margin-top: 6px; flex-shrink: 0; overflow: hidden; }
.camera-page, .map-page, .tof-page, .status-page { position: absolute; top: 0; left: 0; width: 456px; height: 264px; }
.camera-page, .map-page { overflow: hidden; border-radius: 8px; background-color: #06150B; }
.camera-canvas { position: absolute; top: 0; left: 0; width: 456px; height: 264px; }
.camera-empty { position: absolute; top: 135px; left: 10px; right: 10px; display: flex; flex-direction: column; align-items: center; font-size: 18px; color: #B9FFCA; }
.camera-help { margin-top: 8px; font-size: 14px; color: #8BB998; }
.navigation-banner { position: absolute; top: 8px; left: 8px; width: 330px; padding: 7px 8px; box-sizing: border-box; display: flex; flex-direction: row; align-items: center; overflow: hidden; border: 1px solid #24543B; border-radius: 8px; background-color: #03170B; }
.turn-icon { position: relative; width: 38px; height: 34px; flex-shrink: 0; }
.turn-right { position: relative; width: 32px; height: 30px; }
.turn-stem { position: absolute; left: 3px; top: 13px; width: 3px; height: 17px; background-color: #69FF93; }
.turn-bar { position: absolute; left: 3px; top: 12px; width: 23px; height: 3px; background-color: #69FF93; }
.turn-head { position: absolute; left: 22px; top: 7px; width: 0; height: 0; border-top: 7px solid transparent; border-bottom: 7px solid transparent; border-left: 9px solid #69FF93; }
.turn-left { position: relative; width: 32px; height: 30px; }
.left-stem { position: absolute; right: 3px; top: 13px; width: 3px; height: 17px; background-color: #69FF93; }
.left-bar { position: absolute; left: 8px; top: 12px; width: 23px; height: 3px; background-color: #69FF93; }
.left-head { position: absolute; left: 0; top: 7px; width: 0; height: 0; border-top: 7px solid transparent; border-bottom: 7px solid transparent; border-right: 9px solid #69FF93; }
.straight-arrow { font-size: 30px; color: #69FF93; }
.navigation-copy { width: 264px; flex-shrink: 0; display: flex; flex-direction: column; }
.navigation-title { width: 264px; flex-shrink: 0; color: #69FF93; font-weight: bold; }
.navigation-subtitle { width: 264px; flex-shrink: 0; color: #8BB998; }
.navigation-more { width: 264px; flex-shrink: 0; font-size: 10px; line-height: 10px; color: #69FF93; }
.navigation-detail { position: absolute; top: 8px; left: 8px; width: 448px; height: 254px; padding: 10px; box-sizing: border-box; border: 1px solid #69FF93; border-radius: 8px; background-color: #03170B; display: flex; flex-direction: column; overflow: hidden; }
.navigation-detail-heading { height: 24px; flex-shrink: 0; display: flex; flex-direction: row; justify-content: space-between; align-items: center; font-size: 14px; color: #69FF93; }
.navigation-detail-body { width: 426px; height: 180px; flex-shrink: 0; display: flex; flex-direction: column; margin-top: 6px; }
.navigation-detail-line { width: 426px; height: 18px; flex-shrink: 0; font-size: 14px; line-height: 18px; color: #B9FFCA; }
.navigation-detail-actions { height: 22px; flex-shrink: 0; display: flex; flex-direction: row; justify-content: space-between; align-items: center; font-size: 11px; }
.navigation-detail-button { width: 60px; height: 22px; padding: 0; border: 1px solid #24543B; border-radius: 4px; background-color: #03170B; color: #69FF93; font-size: 11px; }
.signal { position: absolute; top: 10px; right: 8px; padding: 6px 8px; border-radius: 5px; background-color: #03170B; font-size: 15px; }
.camera-distance { position: absolute; bottom: 12px; left: 12px; height: 46px; padding: 0 12px; border: 1px solid #24543B; border-radius: 7px; background-color: #03170B; display: flex; flex-direction: row; align-items: center; }
.label { font-size: 18px; color: #8BB998; }
.camera-nearest { margin-left: 12px; font-size: 32px; font-weight: bold; color: #72FF98; }
.imu-direction { position: absolute; left: 0; top: 0; width: 246px; height: 264px; padding: 12px; box-sizing: border-box; background-color: #03170B; border: 1px solid #24543B; border-radius: 7px; display: flex; flex-direction: column; align-items: center; }
.card-title { height: 29px; font-size: 20px; color: #72FF98; font-weight: bold; flex-shrink: 0; }
.imu-direction-title { font-size: 14px; color: #8BB998; height: 22px; flex-shrink: 0; }
.imu-arrow { width: 190px; height: 122px; margin-top: 4px; flex-shrink: 0; }
.imu-angle { height: 38px; font-size: 28px; color: #72FF98; flex-shrink: 0; }
.imu-key-help { height: 22px; font-size: 14px; line-height: 22px; color: #69FF93; flex-shrink: 0; }
.runtime-card { position: absolute; left: 258px; top: 0; width: 198px; height: 166px; padding: 10px 12px; box-sizing: border-box; border: 1px solid #24543B; border-radius: 7px; background-color: #03170B; display: flex; flex-direction: column; }
.runtime-metric { height: 26px; font-size: 15px; flex-shrink: 0; display: flex; flex-direction: row; align-items: center; justify-content: space-between; color: #8BB998; }
.runtime-timing { height: 34px; font-size: 15px; display: flex; flex-direction: column; color: #8BB998; flex-shrink: 0; }
.connection-card { position: absolute; left: 258px; top: 177px; width: 198px; height: 87px; padding: 8px 10px; box-sizing: border-box; border: 1px solid #24543B; border-radius: 7px; background-color: #03170B; display: flex; flex-direction: column; }
.connection-state { font-size: 14px; height: 22px; color: #72FF98; }
.connection-address { font-size: 12px; height: 21px; color: #8BB998; }
.connection-actions { display: flex; flex-direction: row; justify-content: space-between; }
.small-button { width: 52px; height: 24px; padding: 0; border: 1px solid #24543B; border-radius: 4px; background-color: #03170B; color: #69FF93; font-size: 14px; display: flex; align-items: center; justify-content: center; }
.imu-panel { position: absolute; top: 68px; left: 8px; width: 448px; height: 210px; padding: 7px 9px; box-sizing: border-box; background-color: #03170B; border: 1px solid #69FF93; border-radius: 7px; display: flex; flex-direction: column; font-size: 10px; line-height: 16px; overflow: hidden; }
.imu-heading { height: 22px; flex-shrink: 0; display: flex; flex-direction: row; align-items: center; justify-content: space-between; color: #69FF93; }
.imu-button { width: 38px; height: 20px; padding: 0; border: 1px solid #24543B; border-radius: 3px; background-color: #03170B; color: #69FF93; font-size: 10px; }
.imu-actions { height: 23px; margin-top: 3px; display: flex; flex-direction: row; align-items: center; justify-content: space-between; }
.imu-wide-button { width: 102px; height: 21px; padding: 0; border: 1px solid #24543B; border-radius: 3px; background-color: #03170B; color: #69FF93; font-size: 10px; }
.imu-note { font-size: 9px; color: #8BB998; line-height: 15px; }
.map-body { position: relative; width: 456px; height: 264px; overflow: hidden; background-color: #07170e; }
.map-canvas { position: absolute; left: 0; top: 0; width: 456px; height: 264px; }
.map-error { position: absolute; left: 16px; top: 150px; font-size: 16px; color: #a9ffb9; background-color: #03170B; }
.map-caption { position: absolute; bottom: 0; left: 8px; right: 8px; font-size: 10px; color: #8BB998; background-color: #03170B; display: flex; flex-direction: row; justify-content: space-between; }
.map-position { position: absolute; bottom: 19px; left: 10px; height: 32px; padding: 0 8px; background-color: #03170B; border: 1px solid #24543B; border-radius: 4px; font-size: 15px; display: flex; align-items: center; }
.map-actions { position: absolute; bottom: 19px; right: 8px; display: flex; flex-direction: row; }
.map-button { height: 32px; min-width: 36px; margin-left: 4px; padding: 0 8px; font-size: 18px; background-color: #03170B; border: 1px solid #24543B; color: #72FF98; border-radius: 4px; display: flex; align-items: center; justify-content: center; }
.north { position: absolute; right: 10px; top: 12px; padding: 6px 9px; background-color: #03170B; border: 1px solid #24543B; border-radius: 4px; font-size: 20px; color: #72FF98; }
.location-panel { position: absolute; top: 0; left: 0; width: 456px; height: 264px; padding: 12px; box-sizing: border-box; border: 1px solid #69FF93; border-radius: 6px; background-color: #03170B; color: #B9FFCA; font-size: 14px; line-height: 25px; display: flex; flex-direction: column; }
.location-heading { height: 23px; display: flex; flex-direction: row; justify-content: space-between; align-items: center; color: #69FF93; }
.location-toggle { width: 48px; height: 24px; padding: 0; border: 1px solid #69FF93; border-radius: 4px; background-color: #132A1A; color: #B9FFCA; font-size: 14px; display: flex; align-items: center; justify-content: center; }
.location-coordinates { font-size: 14px; line-height: 25px; }
.location-age { color: #8BB998; font-size: 13px; }
.location-action { width: 120px; height: 30px; margin-top: 8px; background-color: #03170B; border: 1px solid #24543B; color: #72FF98; font-size: 16px; }
.depth-panel { position: absolute; left: 0; top: 0; width: 256px; height: 272px; }
.grid { width: 256px; height: 256px; display: flex; flex-direction: column; }
.row { height: 32px; display: flex; flex-direction: row; flex-shrink: 0; }
.cell { width: 28px; height: 28px; margin-right: 4px; margin-bottom: 4px; border-radius: 4px; flex-shrink: 0; }
.legend { height: 16px; display: flex; flex-direction: row; align-items: center; justify-content: space-between; font-size: 11px; color: #8BB998; }
.ramp { display: flex; flex-direction: row; width: 84px; height: 6px; }
.ramp-step { width: 7px; height: 6px; flex-shrink: 0; }
.tof-summary { position: absolute; left: 274px; top: 0; width: 182px; height: 264px; display: flex; flex-direction: column; }
.depth-distance { display: flex; flex-direction: row; align-items: baseline; height: 78px; margin-top: 8px; flex-shrink: 0; border-bottom: 1px solid #24543B; }
.nearest { font-size: 46px; line-height: 60px; font-weight: bold; color: #72FF98; }
.unit { font-size: 18px; margin-left: 6px; color: #8BB998; }
.metric { height: 36px; display: flex; flex-direction: row; align-items: center; justify-content: space-between; font-size: 16px; color: #8BB998; flex-shrink: 0; }
.metric-value { color: #B9FFCA; }
.tof-range { height: 52px; font-size: 16px; line-height: 24px; display: flex; flex-direction: column; color: #8BB998; flex-shrink: 0; }
.tof-note { height: 34px; margin-top: 4px; border: 1px solid #24543B; border-radius: 5px; color: #72FF98; font-size: 16px; display: flex; align-items: center; justify-content: center; }
.reticle { position: absolute; top: 118px; left: 209px; width: 38px; height: 38px; }
.corner { position: absolute; width: 9px; height: 9px; border-color: #69FF93; border-style: solid; }
.tl { top: 0; left: 0; border-width: 2px 0 0 2px; }
.tr { top: 0; right: 0; border-width: 2px 2px 0 0; }
.bl { bottom: 0; left: 0; border-width: 0 0 2px 2px; }
.br { bottom: 0; right: 0; border-width: 0 2px 2px 0; }
.cross-h { position: absolute; top: 19px; left: 14px; width: 10px; height: 1px; background-color: #B9FFCA; }
.cross-v { position: absolute; top: 14px; left: 19px; width: 1px; height: 10px; background-color: #B9FFCA; }
.footer { height: 28px; border-top: 1px solid #24543B; display: flex; flex-direction: row; justify-content: space-between; align-items: center; flex-shrink: 0; }
.page-button { width: 100px; height: 28px; padding: 0; border: none; background-color: #020906; color: #8DDCA5; font-size: 16px; display: flex; align-items: center; justify-content: flex-start; }
.page-next { justify-content: flex-end; }
.page-dots { display: flex; flex-direction: row; }
.dot-button { width: 24px; height: 28px; padding: 0; border: none; background-color: #020906; display: flex; align-items: center; justify-content: center; }
.dot { width: 8px; height: 5px; border-radius: 3px; }
</style>
