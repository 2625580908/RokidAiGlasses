const $ = id => document.getElementById(id);
const cells = Array.from({ length: 64 }, (_, i) => {
  const el = document.createElement('button');
  el.className = 'cell'; el.textContent = '×'; el.style.background = '#28363e';
  el.onclick = () => { selected = i; renderSelection(); };
  $('grid').appendChild(el); return el;
});
let frame = null, displayed = null, selected = -1, paused = false, socket;
let staleMs = 3000;
let simulation = null, simBusy = false;
function renderSimulator(state) {
  simulation = state;
  const connected = socket && socket.readyState === WebSocket.OPEN;
  $('sim-start').disabled = simBusy || !connected || !state;
  $('sim-stop').disabled = simBusy || !connected || !state || !state.running;
  $('sim-start').textContent = state && state.running ? '按设置重新开始' : '开始模拟';
  $('sim-status').textContent = !connected ? '连接断开，暂时无法控制'
    : !state ? '连接中' : `${state.running ? '正在发送' : state.frames && state.sent >= state.frames ? '发送完成' : '已停止发送'} · 已发送 ${state.sent}${state.frames ? ' / ' + state.frames : ''} 帧 · ${state.fps} 帧/秒`;
  if (state && state.error) $('sim-error').textContent = state.error;
}
async function controlSimulator(action) {
  simBusy = true; $('sim-error').textContent = ''; renderSimulator(simulation);
  try {
    const response = await fetch('/api/simulator', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, fps: $('sim-fps').valueAsNumber, frames: $('sim-frames').valueAsNumber }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '操作失败');
    renderSimulator(result);
  } catch (error) { $('sim-error').textContent = '操作失败：' + error.message; }
  finally { simBusy = false; renderSimulator(simulation); }
}
const metres = v => v == null ? '--' : v.toFixed(3);
function renderSelection() {
  cells.forEach((el, i) => el.classList.toggle('chosen', i === selected));
  if (selected >= 0 && displayed)
    $('selected').textContent = `第 ${Math.floor(selected / 8) + 1} 行，第 ${selected % 8 + 1} 列 · ${metres(displayed.depth[selected])} m`;
}
function render(f) {
  displayed = f;
  cells.forEach((el, i) => {
    const v = f.depth[i];
    const t = Math.max(0, Math.min(1, (v - f.nearM) / (f.farM - f.nearM)));
    el.style.background = v == null ? '#28363e' : `hsl(${12 + 218 * t},85%,52%)`;
    el.style.color = v == null ? '#7d949c' : (t > 0.7 ? '#fff' : '#091216');
    el.textContent = v == null ? '×' : metres(v);
    el.title = `行 ${Math.floor(i / 8) + 1} 列 ${i % 8 + 1}: ${v == null ? '无效' : metres(v) + ' m'}`;
  });
  $('nearest').innerHTML = metres(f.nearest) + '<small> m</small>';
  $('mean').textContent = metres(f.mean) + ' m'; $('farthest').textContent = metres(f.farthest) + ' m';
  $('valid').textContent = f.valid + ' / 64';
  $('near').textContent = '近 ' + metres(f.nearM) + ' m'; $('far').textContent = '远 ' + metres(f.farM) + ' m';
  renderSelection();
}
function updateState() {
  const connected = socket && socket.readyState === WebSocket.OPEN;
  const stale = !frame || Date.now() - frame.receivedAt > staleMs;
  $('state').textContent = !connected ? '连接断开 · 重连中' : stale ? '等待 UDP · 数据未更新' : frame.source === 'mock' ? '模拟数据 · 实时' : '传感器数据 · 实时';
  $('state').className = 'badge ' + (connected && !stale ? frame.source === 'mock' ? 'mock' : 'live' : '');
}
function connect() {
  socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    staleMs = message.staleMs || staleMs;
    if (message.type === 'connection') {
      $('relay-ip').textContent = message.relayIp;
      $('receiver-ip').textContent = message.receiverIp;
    } else if (message.type === 'frame') {
      frame = message;
      $('source').textContent = frame.source === 'mock' ? '模拟发送器' : 'UDP 传感器';
      $('sender').textContent = frame.sender;
      $('updated').textContent = new Date(frame.receivedAt).toLocaleTimeString();
      if (!paused) render(frame);
    } else if (message.type === 'status') {
      $('port').textContent = message.udpPort;
      $('counts').textContent = message.received + ' / ' + message.rejected;
      $('fps').textContent = message.fps + ' FPS';
      renderSimulator(message.simulator);
    }
    updateState();
  };
  socket.onclose = () => { $('receiver-ip').textContent = '--'; renderSimulator(simulation); updateState(); setTimeout(connect, 1500); };
  socket.onerror = () => socket.close();
}
$('pause').onclick = () => {
  paused = !paused; $('pause').textContent = paused ? '恢复显示' : '暂停显示';
  if (!paused && frame) render(frame);
};
$('numbers').onchange = event => $('grid').classList.toggle('hide-numbers', !event.target.checked);
$('simulator-form').onsubmit = event => { event.preventDefault(); controlSimulator('start'); };
$('sim-stop').onclick = () => controlSimulator('stop');
setInterval(updateState, 500);
connect();
