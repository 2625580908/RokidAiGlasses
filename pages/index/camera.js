// One frame at a time; late results from hidden/unloaded pages are released.
export function createCameraPreview(context, onState, {
  width = 226, height = 128, fps = 30, captureWidth = 320, captureHeight = 240,
} = {}) {
  let session = null;
  function stop(clear = true) {
    if (session) {
      session.active = false;
      if (session.timer !== null) clearTimeout(session.timer);
      if (session.stream) session.stream.getTracks().forEach(track => track.stop());
      session = null;
    }
    if (clear) { context.clearRect(0, 0, width, height); context.flush(); }
  }
  async function waitFor(task, current, release, timeoutMs = 8000) {
    let timeout;
    const result = Promise.resolve(task).then(value => {
      if (!current.active) { release(value); return null; }
      return value;
    });
    try {
      return await Promise.race([
        result,
        new Promise((resolve, reject) => {
          timeout = setTimeout(() => reject(new Error('摄像头响应超时，请重试')), timeoutMs);
        }),
      ]);
    } finally { clearTimeout(timeout); }
  }
  async function start() {
    if (session) return;
    const current = { active: true, stream: null, timer: null, live: false, frames: 0, reportAt: Date.now() };
    session = current;
    onState({
      cameraStatus: '摄像头正在开启', cameraOpening: true, cameraLive: false,
      cameraFps: '0', cameraFrameMs: '0', cameraDrawMs: '0', cameraSize: '--',
    });
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices
          || typeof navigator.mediaDevices.getUserMedia !== 'function' || typeof ImageCapture === 'undefined')
        throw new Error('当前环境不支持摄像头取帧');
      const opening = navigator.mediaDevices.getUserMedia({
        audio: false, video: {
          width: { ideal: captureWidth, max: captureWidth },
          height: { ideal: captureHeight, max: captureHeight },
          frameRate: { ideal: fps, max: fps },
        },
      }).catch(error => {
        if (!current.active || error.name !== 'OverconstrainedError') throw error;
        // Some cameras have fixed capture sizes. Keep their real size visible.
        return navigator.mediaDevices.getUserMedia({
          audio: false, video: { width: { ideal: captureWidth }, height: { ideal: captureHeight }, frameRate: { ideal: fps } },
        });
      });
      const stream = await waitFor(opening, current, stream => stream.getTracks().forEach(track => track.stop()));
      if (!current.active || !stream) return;
      current.stream = stream;
      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error('未找到摄像头视频轨道');
      const capture = new ImageCapture(track);
      async function frame() {
        if (!current.active) return;
        const startedAt = Date.now();
        let bitmap;
        try {
          bitmap = await waitFor(capture.grabFrame(), current, image => image.close(), 1500);
          if (!current.active || !bitmap) return;
          if (!(bitmap.width > 0 && bitmap.height > 0)) throw new Error('摄像头帧尺寸无效');
          const capturedAt = Date.now();
          // Direct preview, no full-frame filter, blending or RGBA readback.
          const scale = Math.max(width / bitmap.width, height / bitmap.height);
          const sw = width / scale, sh = height / scale;
          context.drawImage(bitmap, (bitmap.width - sw) / 2, (bitmap.height - sh) / 2, sw, sh, 0, 0, width, height);
          context.flush();
          const submittedAt = Date.now();
          current.frames++;
          const elapsed = Date.now() - current.reportAt;
          if (!current.live) {
            current.live = true;
            current.frames = 0; current.reportAt = submittedAt;
            onState({
              cameraStatus: '摄像头 · 实时', cameraOpening: false, cameraLive: true,
              cameraSize: bitmap.width + '×' + bitmap.height,
            });
          } else if (elapsed >= 1000) {
            onState({
              cameraFps: (current.frames * 1000 / elapsed).toFixed(1),
              cameraFrameMs: String(capturedAt - startedAt),
              cameraDrawMs: String(submittedAt - capturedAt),
              cameraSize: bitmap.width + '×' + bitmap.height,
            });
            current.frames = 0; current.reportAt = Date.now();
          }
          const delay = 1000 / fps - (Date.now() - startedAt);
          // An already slow capture must not wait for another host timer tick.
          if (delay > 1) current.timer = setTimeout(frame, delay);
          else Promise.resolve().then(frame);
        } catch (error) { fail(error, current); }
        finally { if (bitmap) bitmap.close(); }
      }
      await frame();
    } catch (error) { fail(error, current); }
  }
  function fail(error, current) {
    if (!current.active) return;
    stop();
    const status = error.name === 'NotAllowedError' ? '摄像头权限被拒绝'
      : error.name === 'NotFoundError' ? '未找到可用摄像头'
        : error.name === 'NotReadableError' ? '摄像头被占用或无法读取'
          : error.message || '摄像头开启失败';
    onState({
      cameraStatus: status, cameraOpening: false, cameraLive: false,
      cameraFps: '0', cameraFrameMs: '0', cameraDrawMs: '0', cameraSize: '--',
    });
  }
  return { start, stop };
}
