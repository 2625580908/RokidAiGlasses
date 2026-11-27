// Real OSM map; walking routes are planned by the PC's Baidu service.
export const navigationConfig = {
  demo: false,
  realMap: true,
  zoom: 16,
  center: { latitude: 39.9042, longitude: 116.4074 },
  destination: '目的地',
  arrivalRadiusM: 12,
  waypoints: [],
  // Example: [{ latitude: 30.123456, longitude: 120.123456, name: '路口' }, ...]
};
