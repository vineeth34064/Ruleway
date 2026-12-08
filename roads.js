export const radians = Math.PI / 180;
const meters = 111195;
const roadTypes = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|road)(_link)?$/;

export function offset(origin, point) {
  return {
    east: (point.lon - origin.lon) * meters * Math.cos(origin.lat * radians),
    north: (point.lat - origin.lat) * meters
  };
}

export function distance(a, b) {
  const { east, north } = offset(a, b);
  return Math.hypot(east, north);
}

export function travelBearing(a, b) {
  const { east, north } = offset(a, b);
  return (Math.atan2(east, north) / radians + 360) % 360;
}

function angle(a, b) {
  return Math.abs(((a - b + 540) % 360) - 180);
}

export function unpackMap(elements) {
  const points = new Map(elements.filter(({ type }) => type === 'node').map(({ id, lat, lon }) => [id, { lat, lon }]));
  const roads = [];
  const parking = [];
  for (const { type, id, tags = {}, nodes } of elements) {
    const path = (nodes ?? []).map((node) => points.get(node)).filter(Boolean);
    if (type === 'way' && roadTypes.test(tags.highway) && path.length >= 2) roads.push({ id, tags, path });
    if (tags.amenity !== 'parking') continue;
    // Require mapped public access or an explicit public-parking name, and honor access restrictions.
    const access = tags.motor_vehicle ?? tags.vehicle ?? tags.access;
    if (access ? !['yes', 'public', 'permissive'].includes(access) : !/\bpublic parking\b/i.test(tags.name ?? '')) continue;
    if (tags.parking === 'street_side' || tags['access:conditional'] || tags['motor_vehicle:conditional'] || tags['vehicle:conditional']) continue;
    const first = path[0] ?? (type === 'node' ? points.get(id) : null);
    if (first) parking.push({ id: type + '/' + id, ...first, tags });
  }
  return { roads, parking };
}

function nearestSegment(position, road) {
  let nearest = null;
  let traveled = 0;
  for (let i = 1; i < road.path.length; i += 1) {
    const origin = offset(position, road.path[i - 1]);
    const end = offset(position, road.path[i]);
    const x = end.east - origin.east;
    const y = end.north - origin.north;
    const length = x * x + y * y;
    if (!length) continue;
    const segmentLength = Math.sqrt(length);
    const fraction = -(origin.east * x + origin.north * y) / length;
    const along = Math.max(0, Math.min(1, fraction));
    const gap = Math.hypot(origin.east + along * x, origin.north + along * y);
    if (!nearest || gap < nearest.gap) {
      nearest = {
        road, gap, bearing: (Math.atan2(x, y) / radians + 360) % 360,
        leftOffset: (y * origin.east - x * origin.north) / segmentLength,
        fromStart: traveled + along * segmentLength,
        projectedOntoRoad: fraction >= 0 && fraction <= 1
      };
    }
    traveled += segmentLength;
  }
  if (nearest) nearest.fromEnd = traveled - nearest.fromStart;
  return nearest;
}

export function roadMatch(position, roads) {
  if (!Number.isFinite(position.accuracy) || position.accuracy > 16) return null;
  const candidates = roads.map((road) => nearestSegment(position, road)).filter(Boolean).sort((a, b) => a.gap - b.gap);
  const [first, second] = candidates;
  if (!first || first.gap > Math.min(20, position.accuracy + 8)) return null;
  if (second && second.gap - first.gap < Math.max(5, position.accuracy)) return null;
  return first;
}

export function roadDirection(match, heading) {
  if (!match || !Number.isFinite(heading)) return 'unknown';
  const { oneway, ...tags } = match.road.tags;
  if (Object.keys(tags).some((key) => key.startsWith('oneway:'))) return 'unknown';
  if (oneway === 'no' || (!oneway && tags.junction !== 'roundabout')) return 'unverified';
  if (!['yes', '1', '-1', 'true'].includes(oneway) && !(tags.junction === 'roundabout' && !oneway)) return 'unknown';
  const legalBearing = oneway === '-1' ? (match.bearing + 180) % 360 : match.bearing;
  const difference = angle(heading, legalBearing);
  if (difference >= 135) return 'opposing';
  return difference <= 45 ? 'aligned' : 'unknown';
}

export function roadSide(position, match, heading) {
  if (!match) return { state: 'unknown', reason: 'No confident road match' };
  const { tags } = match.road;
  if ((tags.oneway && tags.oneway !== 'no') || tags.junction === 'roundabout') {
    return { state: 'unknown', reason: 'Use the one-way direction check on this road' };
  }
  if (!Number.isFinite(heading)) return { state: 'unknown', reason: 'Waiting for travel heading' };
  if (!Number.isFinite(position.accuracy) || position.accuracy <= 0 || position.accuracy > 4) {
    return { state: 'unknown', reason: 'GPS accuracy is too low to distinguish sides' };
  }
  const lanes = Number(tags.lanes);
  const forward = Number(tags['lanes:forward'] ?? lanes / 2);
  const backward = Number(tags['lanes:backward'] ?? lanes / 2);
  const specialLayout = tags.divider || tags.dual_carriageway === 'yes' || tags['lanes:both_ways'] ||
    Object.keys(tags).some((key) => /^(oneway:|lanes:.*conditional|width:lanes)/.test(key));
  if (![2, 4, 6, 8].includes(lanes) || forward !== lanes / 2 || backward !== lanes / 2 || specialLayout ||
      !/^(trunk|primary|secondary|tertiary|residential|unclassified)$/.test(tags.highway)) {
    return { state: 'unknown', reason: 'The map lacks a clear, symmetric two-way road layout' };
  }
  if (!match.projectedOntoRoad || Math.min(match.fromStart, match.fromEnd) < 16) {
    return { state: 'unknown', reason: 'Too close to a mapped road end or junction' };
  }
  const width = tags.width === undefined
    ? lanes * 3.25
    : /^\d+(\.\d+)?\s*(m)?$/.test(tags.width) ? parseFloat(tags.width) : NaN;
  const alignment = angle(heading, match.bearing);
  if (alignment > 25 && alignment < 155) {
    return { state: 'unknown', reason: 'Heading is not aligned with this road' };
  }
  // Allow for GPS error and an imperfect map centerline. Suppress estimates near either boundary.
  const lateral = alignment <= 25 ? match.leftOffset : -match.leftOffset;
  const buffer = position.accuracy * 1.25 + 1.5;
  if (!(width >= lanes * 2 && width <= lanes * 5) || Math.abs(lateral) <= buffer ||
      Math.abs(lateral) + position.accuracy > width / 2) {
    return { state: 'unknown', reason: 'Position overlaps the centerline uncertainty or road edge' };
  }
  return { state: lateral > 0 ? 'left' : 'right', reason: 'Estimated using GPS, heading and the mapped centerline' };
}

export function speedLimit(match, heading) {
  if (!match) return null;
  const { tags } = match.road;
  if (Object.keys(tags).some((key) => key.startsWith('maxspeed:') && !['maxspeed:forward', 'maxspeed:backward', 'maxspeed:type', 'maxspeed:source'].includes(key))) return null;
  let value = tags.maxspeed;
  if (tags['maxspeed:forward'] || tags['maxspeed:backward']) {
    if (!Number.isFinite(heading)) return null;
    const difference = angle(heading, match.bearing);
    if (difference > 45 && difference < 135) return null;
    value = tags[difference <= 45 ? 'maxspeed:forward' : 'maxspeed:backward'] ?? value;
  }
  if (!/^\d{1,3}(?:\s*(?:km\/h|kph))?$/.test(value ?? '')) return null;
  const limit = parseInt(value, 10);
  return limit > 0 ? limit : null;
}

const cache = new Map();

function mapCenter({ lat, lon }) {
  return { lat: Math.round(lat * 200) / 200, lon: Math.round(lon * 200) / 200 };
}

export function mapCovers(origin, position) {
  const center = mapCenter(origin);
  return Math.abs(position.lat - center.lat) < .0048 && Math.abs(position.lon - center.lon) < .0048;
}

export function nearbyMap(position) {
  const { lat: centerLat, lon: centerLon } = mapCenter(position);
  const key = centerLat + ',' + centerLon;
  const existing = cache.get(key);
  if (existing && Date.now() - existing.time < 600000) return existing.promise;
  if (cache.size >= 12) cache.delete(cache.keys().next().value);
  const area = new URLSearchParams({ lat: centerLat.toFixed(3), lon: centerLon.toFixed(3) });
  const request = fetch('api/map?' + area, { signal: AbortSignal.timeout(14000)
  }).then(async (response) => {
    if (!response.ok) throw new Error('Map unavailable');
    const { elements } = await response.json();
    return unpackMap(elements);
  }).catch((error) => {
    cache.delete(key);
    throw error;
  });
  cache.set(key, { time: Date.now(), promise: request });
  return request;
}

export function mapCell({ lat, lon }) {
  return Math.round(lat * 200) + ',' + Math.round(lon * 200);
}
