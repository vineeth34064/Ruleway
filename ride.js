import { distance, travelBearing, offset, nearbyMap, mapCell, mapCovers, roadMatch, roadDirection, roadSide, speedLimit } from './roads.js';
import { setupBasemap } from './basemap.js';
import { setupRoadViews } from './road-views.js';

const $ = (id) => document.getElementById(id);
const historyKey = 'roadwise-ride-history-v1';
const historyLimit = 40;
let history = readHistory();
let ride = null;
let watch = null;
let clock = null;
let simulation = null;
let lastFix = null;
let distanceAnchor = null;
let drawnPosition = null;
let drawnHeading = null;
let drawnRoad = null;
let drawnRoadId = null;
let drawnWarning = false;
let roadData = null;
let requestedCell = '';
let lastLookup = 0;
let lastSaved = 0;
let alertState = {};
let parkingRequest = 0;
let spokenAlert = null;

const basemap = setupBasemap($('osm-map'), $('ride-map'), (view) => roadViews.update(view));
const roadViews = setupRoadViews(basemap);
const metrics = { speed: $('ride-speed'), limit: $('ride-limit'), road: $('ride-road'), map: $('ride-map-status') };
const start = $('ride-start');
const mode = $('ride-mode');
const consent = $('ride-consent');
const phoneUse = $('ride-phone-use');
const voiceAvailable = typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';

function readHistory() {
  try {
    const records = JSON.parse(localStorage.getItem(historyKey));
    return Array.isArray(records) ? records : [];
  } catch {
    return [];
  }
}

function saveHistory() {
  try {
    localStorage.setItem(historyKey, JSON.stringify(history));
    return true;
  } catch {
    return false;
  }
}

function saveRide() {
  if (!ride || ride.demo || !ride.points.length) return true;
  const record = { ...ride, points: [...ride.points], events: [...ride.events] };
  history = [record, ...history.filter(({ id }) => id !== ride.id)].slice(0, historyLimit);
  lastSaved = Date.now();
  const stored = saveHistory();
  if (document.querySelector('#history:not([hidden])')) renderHistory();
  return stored;
}

function element(tag, text, className) {
  const item = document.createElement(tag);
  if (text) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function status(id, message, warning = false) {
  const target = $(id);
  if (target.textContent !== message) target.textContent = message;
  target.dataset.warning = String(warning);
}

function alertRider(kind, message) {
  const { started } = ride;
  ride.alerts += 1;
  if (ride.events.length < 100) ride.events.push({ at: Date.now() - started, kind, message });
  $('ride-alert-count').textContent = ride.alerts;
}
function announceAlerts(messages) {
  if (!messages.length) return;
  const message = messages.join(' ');
  status('ride-alert', (ride.demo ? 'Simulation: ' : '') + message, true);
  if (!voiceAvailable) return;
  const announcement = new SpeechSynthesisUtterance(message);
  if (spokenAlert) speechSynthesis.cancel();
  spokenAlert = announcement;
  announcement.onend = announcement.onerror = () => {
    if (spokenAlert === announcement) spokenAlert = null;
  };
  speechSynthesis.speak(announcement);
}

function condition(key, active, roadId, message, samples = 2) {
  const previous = alertState[key] ?? {};
  const count = active ? (previous.roadId === roadId ? previous.count + 1 : 1) : 0;
  const warned = active && previous.roadId === roadId && previous.warned;
  const fire = count >= samples && !warned;
  alertState[key] = { roadId, count, warned: warned || fire };
  if (fire) alertRider(key, message);
  return fire ? message : null;
}

function processReading(position, speed, heading, match) {
  const limit = speedLimit(match, heading);
  const direction = speed !== null && speed >= 12 ? roadDirection(match, heading) : 'unknown';
  const speeding = speed !== null && limit !== null && speed > limit;
  metrics.speed.textContent = speed === null ? '—' : Number(speed.toFixed(1));
  metrics.limit.textContent = limit ?? '—';
  metrics.road.textContent = match?.road.tags.name ?? (match ? 'Mapped road' : 'Your ride');
  status('ride-speed-state', speeding ? 'Above mapped speed limit' : limit === null
    ? 'Speed limit unavailable' : speed === null ? 'Waiting for GPS speed' : 'Within mapped speed limit', speeding);
  const directionMessages = {
    unknown: 'One-way direction uncertain',
    unverified: 'Two-way road · checking road side',
    aligned: 'Matches mapped one-way direction',
    opposing: 'Possible wrong-way travel'
  };
  status('ride-direction', directionMessages[direction], direction === 'opposing');
  const name = match?.road.id;
  const directionAlert = condition('direction', direction === 'opposing', name, 'Possible wrong-way travel on a one-way road. Follow posted signs and stop safely when possible.');
  const speedAlert = condition('speed', speeding, name, 'Above the mapped ' + limit + ' kilometre per hour limit. Slow down safely.');
  const side = speed !== null && speed >= 12
    ? roadSide(position, match, heading)
    : { state: 'unknown', reason: 'Waiting for steady movement' };
  const wrongSideAlert = condition('side', side.state === 'right', name, 'Possible wrong side of a two-way road. Keep left where safe and follow posted signs.', 3);
  const confirmedRight = side.state === 'right' && alertState.side.count >= 3;
  status('ride-side', confirmedRight ? 'Right side estimated · possible wrong side'
    : side.state === 'left' ? 'Left side estimated'
      : side.state === 'right' ? 'Checking possible right side' : 'Side uncertain', confirmedRight);
  $('ride-side-detail').textContent = side.reason;
  announceAlerts([directionAlert, wrongSideAlert, speedAlert].filter(Boolean));
  drawnPosition = position;
  drawnHeading = heading;
  drawnRoad = match?.road.path;
  drawnRoadId = ride?.demo ? null : match?.road.id;
  drawnWarning = confirmedRight || direction === 'opposing';
  drawRide();
}

function drawRide() {
  basemap.update({
    position: drawnPosition,
    heading: drawnHeading,
    road: drawnRoad,
    roadId: drawnRoadId,
    warning: drawnWarning,
    demo: ride?.demo,
    route: ride?.points.map(([lat, lon]) => ({ lat, lon }))
  });
}

function beginRide(demo) {
  const now = Date.now();
  ride = { id: crypto.randomUUID(), demo, started: now, updated: now, ended: null, meters: 0, maxSpeed: null, alerts: 0, events: [], points: [] };
  lastFix = distanceAnchor = drawnPosition = roadData = null;
  requestedCell = '';
  lastLookup = lastSaved = 0;
  alertState = {};
  drawnHeading = drawnRoad = drawnRoadId = null;
  drawnWarning = false;
  basemap.reset();
  mode.textContent = demo ? 'Simulation' : 'GPS active';
  metrics.map.textContent = demo ? 'Illustrative road and speed data' : 'Waiting for GPS position';
  start.innerHTML = icon('nav') + (demo ? ' End simulation' : ' End GPS ride');
  $('ride-sim').disabled = true;
  $('ride-distance').textContent = '0.0 km';
  $('ride-alert-count').textContent = '0';
  status('ride-alert', demo ? 'Simulated alerts. No GPS trip will be saved.' : 'Listening for GPS. Alerts will be spoken when supported.');
  status('ride-speed-state', 'Waiting for speed and road data');
  status('ride-direction', 'Waiting for travel direction');
  status('ride-side', 'Waiting for GPS and road geometry');
  $('ride-side-detail').textContent = 'India uses left-hand traffic.';
  drawRide();
}

function clearReading(message) {
  metrics.speed.textContent = '—';
  metrics.limit.textContent = '—';
  metrics.road.textContent = 'Your ride';
  metrics.map.textContent = message;
  status('ride-speed-state', 'Current speed limit unavailable');
  status('ride-direction', 'Current direction unavailable');
  status('ride-side', 'Side uncertain');
  $('ride-side-detail').textContent = message;
  drawnWarning = false;
  drawnHeading = drawnRoad = drawnRoadId = null;
  drawRide();
  alertState = {};
}

function stopRide() {
  if (!ride) return;
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  clearInterval(clock);
  clearInterval(simulation);
  watch = clock = simulation = null;
  if (spokenAlert) speechSynthesis.cancel();
  spokenAlert = null;
  ride.ended = Date.now();
  const demo = ride.demo;
  const hadFixes = !!ride.points.length;
  const saved = saveRide();
  ride = null;
  roadData = drawnPosition = lastFix = distanceAnchor = null;
  basemap.reset();
  mode.textContent = 'Ready';
  start.innerHTML = icon('nav') + ' Start GPS ride';
  $('ride-sim').disabled = false;
  clearReading(demo ? 'Simulation complete' : 'GPS is off');
  status('ride-alert', demo ? 'Simulation ended.' : !hadFixes ? 'Ride ended before a usable GPS fix.' : saved ? 'Ride saved to travel history.' : 'Browser storage is unavailable. This trip may be lost after reload.');
  renderHistory();
}

async function updateRoads(position) {
  const cell = mapCell(position);
  const now = Date.now();
  if (cell === requestedCell && now - lastLookup < 600000) return;
  if (now - lastLookup < 8000) return;
  requestedCell = cell;
  lastLookup = now;
  roadData = null;
  const id = ride.id;
  metrics.map.textContent = 'Loading nearby roads';
  try {
    const data = await nearbyMap(position);
    if (ride?.id !== id || !lastFix || !mapCovers(position, lastFix)) return;
    roadData = { ...data, origin: position, fetchedAt: now };
    metrics.map.textContent = data.roads.length ? 'OpenStreetMap · nearby roads loaded' : 'No mapped roads nearby';
    drawRide();
  } catch {
    if (ride?.id !== id || !lastFix || !mapCovers(position, lastFix)) return;
    requestedCell = '';
    metrics.map.textContent = 'Road data unavailable. GPS recording continues.';
  }
}

function receiveFix({ coords, timestamp }) {
  if (!ride || ride.demo || Date.now() - timestamp > 12000) return;
  const { latitude: lat, longitude: lon, accuracy } = coords;
  if (![lat, lon, accuracy].every(Number.isFinite) || accuracy > 45) {
    clearReading('GPS confidence too low for road alerts');
    return;
  }
  const position = { lat, lon, accuracy, timestamp };
  if (lastFix && timestamp <= lastFix.timestamp) return;
  const previous = lastFix;
  const moved = previous ? distance(previous, position) : 0;
  const elapsed = previous ? (timestamp - previous.timestamp) / 1000 : 0;
  const usableMovement = elapsed > 0 && elapsed <= 20 && moved > Math.max(5, previous.accuracy, accuracy) && moved / elapsed < 85;
  const speed = Number.isFinite(coords.speed) && coords.speed >= 0 ? coords.speed * 3.6 : null;
  let heading = Number.isFinite(coords.heading) && coords.heading >= 0 && coords.heading < 360 ? coords.heading : null;
  if (heading === null && usableMovement && moved >= 2 * Math.max(previous.accuracy, accuracy)) heading = travelBearing(previous, position);
  lastFix = position;
  ride.updated = Date.now();
  if (!distanceAnchor || !previous || elapsed > 20 || moved / elapsed >= 85) {
    distanceAnchor = position;
    if (!ride.points.length) ride.points.push([lat, lon]);
  } else {
    const step = distance(distanceAnchor, position);
    if (step >= Math.max(12, distanceAnchor.accuracy + accuracy)) {
      ride.meters += step;
      distanceAnchor = position;
      if (ride.points.length >= 1000) ride.points.splice(1, 1);
      ride.points.push([lat, lon]);
    }
  }
  if (speed !== null) ride.maxSpeed = Math.max(ride.maxSpeed ?? 0, speed);
  $('ride-distance').textContent = (ride.meters / 1000).toFixed(1) + ' km';
  if (ride.updated - lastSaved >= 8000) saveRide();
  const current = roadData && mapCovers(roadData.origin, position) && Date.now() - roadData.fetchedAt < 600000;
  if (!current) {
    roadData = null;
    updateRoads(position);
  }
  const match = current ? roadMatch(position, roadData.roads) : null;
  processReading(position, speed, heading, match);
}

function startGps() {
  if (!navigator.geolocation) {
    status('ride-alert', 'This browser does not provide GPS location access.', true);
    return;
  }
  beginRide(false);
  if (voiceAvailable) {
    // Start speech in the same user action that enables monitoring.
    speechSynthesis.speak(new SpeechSynthesisUtterance('Roadwise GPS monitoring started.'));
  }
  watch = navigator.geolocation.watchPosition(receiveFix, (error) => {
    if (!ride || ride.demo) return;
    if (error.code === 1) {
      stopRide();
      status('ride-alert', 'Location permission was denied.', true);
      return;
    }
    clearReading('Waiting for an accurate GPS fix');
    status('ride-alert', 'GPS signal unavailable. Monitoring will resume when a position is available.', true);
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
  clock = setInterval(() => {
    if (lastFix && Date.now() - lastFix.timestamp > 15000) clearReading('GPS updates paused');
  }, 4000);
}

function startSimulation() {
  if (ride) return;
  beginRide(true);
  const centerLon = 77.5988;
  const path = [{lat: 12.9765, lon: centerLon}, {lat: 12.9791, lon: centerLon}];
  const oneWay = { id: 'demo-oneway', tags: { highway: 'primary', name: 'Sample one-way street', maxspeed: '40', oneway: 'yes' }, path };
  const twoWay = { id: 'demo-twoway', tags: { highway: 'primary', name: 'Sample two-way road', maxspeed: '40', lanes: '4', width: '14', oneway: 'no' }, path };
  const readings = [
    [oneWay, 25, 0, -4], [oneWay, 44, 0, -4], [oneWay, 47, 0, -4],
    [oneWay, 24, 180, -4], [oneWay, 22, 180, -4],
    [twoWay, 25, 0, -4], [twoWay, 24, 0, -4],
    [twoWay, 25, 0, 4], [twoWay, 24, 0, 4], [twoWay, 22, 0, 4],
    [twoWay, 25, 0, -4]
  ];
  let index = 0;
  function tick() {
    if (index >= readings.length) {
      stopRide();
      return;
    }
    const [road, speed, heading, east] = readings[index];
    const point = {
      lat: 12.9770 + [0, 1, 2, 1, 0, 1, 2, 3, 4, 5, 6][index] * .00009,
      lon: centerLon + east / 108350,
      accuracy: 1
    };
    if (index) ride.meters += distance({lat: ride.points.at(-1)[0], lon: ride.points.at(-1)[1]}, point);
    ride.points.push([point.lat, point.lon]);
    $('ride-distance').textContent = (ride.meters / 1000).toFixed(2) + ' km';
    processReading(point, speed, heading, roadMatch(point, [road]));
    index += 1;
  }
  tick();
  simulation = setInterval(tick, 1600);
}

function outboundMap(point) {
  return 'https://www.openstreetmap.org/?mlat=' + point.lat + '&mlon=' + point.lon + '#map=18/' + point.lat + '/' + point.lon;
}

function renderHistory() {
  const container = $('ride-history');
  container.replaceChildren();
  $('clear-history').hidden = !history.length;
  $('clear-history').disabled = !!ride && !ride.demo;
  if (!history.length) {
    container.append(element('p', 'Completed GPS rides will appear here. Simulated rides are excluded.', 'card panel'));
    return;
  }
  const list = element('div', '', 'data-list');
  for (const record of history) {
    const paragraph = element('p');
    const minutes = Math.max(0, Math.round(((record.ended ?? record.updated) - record.started) / 60000));
    paragraph.textContent = (record.meters / 1000).toFixed(2) + ' km · ' + minutes + ' min · ' + record.alerts + ' alerts' +
      (record.maxSpeed !== null ? ' · Peak ' + Math.round(record.maxSpeed) + ' km/h' : '') +
      (record.ended ? '' : ride?.id === record.id ? ' · Recording' : ' · Last saved checkpoint');
    const card = element('article', '', 'card panel');
    card.append(element('h2', new Date(record.started).toLocaleString()), paragraph);
    if (record.points.length) {
      const [lat, lon] = record.points.at(-1);
      const link = element('a', 'Open last recorded position', 'text-button');
      link.href = outboundMap({ lat, lon });
      link.target = '_blank'; link.rel = 'noopener';
      card.append(link);
      if (record.points.length > 1) {
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        path.setAttribute('viewBox', '0 0 300 90');
        path.setAttribute('class', 'history-route');
        path.setAttribute('role', 'img');
        path.setAttribute('aria-label', 'Recorded route trace');
        const [firstLat, firstLon] = record.points[0];
        const coordinates = record.points.map(([lat, lon]) => offset({lat: firstLat, lon: firstLon}, {lat, lon}));
        const east = coordinates.map((point) => point.east);
        const north = coordinates.map((point) => point.north);
        const minEast = Math.min(...east), minNorth = Math.min(...north);
        const scale = Math.min(270 / Math.max(1, Math.max(...east) - minEast), 68 / Math.max(1, Math.max(...north) - minNorth));
        const trace = document.createElementNS(path.namespaceURI, 'polyline');
        trace.setAttribute('points', coordinates.map((point) => [15 + (point.east - minEast) * scale, 79 - (point.north - minNorth) * scale].join(',')).join(' '));
        path.append(trace);
        card.append(path);
      }
    }
    if (record.events.length) {
      const events = element('ul', '', 'ride-events');
      for (const { at, message } of record.events) {
        events.append(element('li', '+' + Math.round(at / 1000) + 's · ' + message));
      }
      card.append(events);
    }
    list.append(card);
  }
  container.append(list);
}

function renderParking(parking, point, area) {
  const container = $('parking-results');
  container.replaceChildren();
  const sites = parking.map((site) => ({ ...site, meters: distance(point, site) })).sort((a, b) => a.meters - b.meters);
  $('parking-status').textContent = sites.length ? sites.length + ' mapped sites · ' + area + ' · nearest first' : 'No public parking sites with clear access tags were found in this map area.';
  const list = element('div', '', 'data-list');
  for (const site of sites) {
    const row = element('div', '', 'data-row');
    const info = element('div');
    const { name, fee, opening_hours: hours, access } = site.tags;
    const metadata = [(site.meters / 1000).toFixed(2) + ' km straight-line', fee === 'yes' ? 'Fee listed' : fee === 'no' ? 'Listed as free' : 'Fee unknown', access === 'permissive' ? 'Owner permits public use' : '', hours ?? ''].filter(Boolean);
    info.append(element('strong', name || 'Public parking area'), element('p', metadata.join(' · ')));
    const link = element('a', 'View on map', 'text-button');
    link.href = outboundMap(site);
    link.target = '_blank'; link.rel = 'noopener';
    row.append(info, link);
    list.append(row);
  }
  container.append(list);
}

$('parking-bengaluru').addEventListener('click', async () => {
  const id = ++parkingRequest;
  $('parking-results').replaceChildren();
  $('parking-status').textContent = 'Loading mapped Bengaluru parking sites…';
  try {
    const response = await fetch('map-data/bengaluru-parking.json');
    if (!response.ok) throw new Error('Parking extract unavailable');
    const { parking, retrieved } = await response.json();
    if (id === parkingRequest) renderParking(parking, { lat: 12.977, lon: 77.597 }, 'central Bengaluru OpenStreetMap snapshot, ' + retrieved);
  } catch {
    if (id === parkingRequest) $('parking-status').textContent = 'Parking lookup unavailable.';
  }
});

$('parking-locate').addEventListener('click', () => {
  const id = ++parkingRequest;
  $('parking-results').replaceChildren();
  if (!navigator.geolocation) {
    $('parking-status').textContent = 'Location is unavailable in this browser.';
    return;
  }
  $('parking-status').textContent = 'Waiting for location. The lookup shares an approximate map area with OpenStreetMap.';
  navigator.geolocation.getCurrentPosition(async ({ coords }) => {
    const point = {lat: coords.latitude, lon: coords.longitude};
    try {
      const { parking } = await nearbyMap(point);
      if (id === parkingRequest) renderParking(parking, point, 'near your reported position');
    } catch {
      if (id === parkingRequest) $('parking-status').textContent = 'OpenStreetMap is unavailable. Try again or browse central Bengaluru.';
    }
  }, () => {
    if (id === parkingRequest) $('parking-status').textContent = 'Could not access your location. Check browser permissions or browse central Bengaluru.';
  }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 });
});

phoneUse.addEventListener('change', () => {
  const solo = phoneUse.value === 'solo';
  $('ride-consent-start').disabled = !phoneUse.value || solo;
  $('ride-consent-note').textContent = solo ? 'The supplied Karnataka Rule 230-A requires a solo driver to switch off the phone during the journey. You can try the simulation while parked.' : '';
});
start.addEventListener('click', () => {
  if (ride) {
    stopRide();
    return;
  }
  phoneUse.value = '';
  phoneUse.dispatchEvent(new Event('change'));
  consent.returnValue = '';
  consent.showModal();
});
consent.querySelector('form').addEventListener('submit', (event) => {
  if (event.submitter?.value !== 'start') return;
  event.preventDefault();
  if (ride || !['passenger', 'permitted'].includes(phoneUse.value)) return;
  consent.close('start');
  startGps();
});
$('ride-sim').addEventListener('click', startSimulation);
$('clear-history').addEventListener('click', () => {
  if ((ride && !ride.demo) || !window.confirm('Delete saved travel history on this device?')) return;
  const previous = history;
  history = [];
  if (!saveHistory()) history = previous;
  renderHistory();
});
document.querySelector('[data-page="history"]').addEventListener('click', renderHistory);
window.addEventListener('pagehide', () => saveRide());
drawRide();
renderHistory();
