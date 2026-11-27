const rad = n => n * Math.PI / 180;
function validPoint(p) {
  return !!p && Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 85.05112878
    && Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180;
}
function distance(a, b) {
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2
    + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
}
function wgsToGcj(p) {
  const { latitude: lat, longitude: lng } = p;
  if (lng < 72.004 || lng > 137.8347 || lat < .8293 || lat > 55.8271) return { ...p };
  const x = lng - 105, y = lat - 35;
  let dy = -100 + 2*x + 3*y + .2*y*y + .1*x*y + .2*Math.sqrt(Math.abs(x));
  let dx = 300 + x + 2*y + .1*x*x + .1*x*y + .1*Math.sqrt(Math.abs(x));
  const waves = (a, b, c, d) => (a*Math.sin(b*Math.PI) + c*Math.sin(d*Math.PI))*2/3;
  dy += waves(20,6*x,20,2*x)+waves(20,y,40,y/3)+waves(160,y/12,320,y/30);
  dx += waves(20,6*x,20,2*x)+waves(20,x,40,x/3)+waves(150,x/12,300,x/30);
  const r = rad(lat), magic = 1 - .00669342162296594323 * Math.sin(r) ** 2;
  dy = dy*180 / ((6378245*(1-.00669342162296594323)/(magic*Math.sqrt(magic)))*Math.PI);
  dx = dx*180 / ((6378245/Math.sqrt(magic))*Math.cos(r)*Math.PI);
  return { latitude: lat+dy, longitude: lng+dx };
}
function bdToWgs(p) {
  const x = p.longitude-.0065, y = p.latitude-.006;
  const z = Math.sqrt(x*x+y*y)-.00002*Math.sin(y*Math.PI*3000/180);
  const t = Math.atan2(y,x)-.000003*Math.cos(x*Math.PI*3000/180);
  const gcj = { latitude: z*Math.sin(t), longitude: z*Math.cos(t) };
  let wgs = { ...gcj };
  for (let i=0;i<6;i++) {
    const forward = wgsToGcj(wgs);
    wgs.latitude -= forward.latitude-gcj.latitude;
    wgs.longitude -= forward.longitude-gcj.longitude;
  }
  return wgs;
}
module.exports = { validPoint, distance, bdToWgs, wgsToGcj };
