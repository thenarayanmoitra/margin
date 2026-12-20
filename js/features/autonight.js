// Automatic night. Paper by day, Sepia from local sunset, Night from 10 pm to 6 am.
// Sunset comes from a simple solar calculation for a latitude and longitude, so no location permission is needed.

const rad = (d) => d * Math.PI / 180;
const deg = (r) => r * 180 / Math.PI;

// Sunset as minutes after local midnight, using the clock of this device.
export function sunsetMinutes(date, latitude, longitude) {
  const start = new Date(date.getFullYear(), 0, 0);
  const day = Math.floor((date - start) / 86400000);
  const g = (2 * Math.PI / 365) * (day - 1 + 0.25);
  const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const lat = rad(latitude);
  const cosH = Math.cos(rad(90.833)) / (Math.cos(lat) * Math.cos(decl)) - Math.tan(lat) * Math.tan(decl);
  if (cosH > 1) return 12 * 60;      // the sun does not rise
  if (cosH < -1) return 24 * 60;     // the sun does not set
  const ha = deg(Math.acos(cosH));
  const utc = 720 - 4 * (longitude - ha) - eq;
  return ((utc - date.getTimezoneOffset()) % 1440 + 1440) % 1440;
}

export function themeFor(date, latitude, longitude) {
  const m = date.getHours() * 60 + date.getMinutes();
  if (m >= 22 * 60 || m < 6 * 60) return 'night';
  return m >= sunsetMinutes(date, latitude, longitude) ? 'sepia' : 'paper';
}

export function currentTheme(settings, date = new Date()) {
  return settings.autoNight ? themeFor(date, settings.latitude, settings.longitude) : (settings.theme || 'paper');
}
