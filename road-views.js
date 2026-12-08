import { distance } from './roads.js';

export function setupRoadViews(basemap) {
  const byId = (id) => document.getElementById(id);
  const map = byId('osm-map');
  const photos = byId('road-photo-view');
  const frame = byId('road-photo-frame');
  const caption = byId('road-photo-caption');
  const status = byId('road-photo-status');
  const street = byId('view-street');
  const credits = byId('satellite-credits');
  const controls = ['map', 'satellite', 'photos'].map((style) => [style, byId('view-' + style)]);
  let active = 'map';
  let view;
  let requested;
  let requestedAt = 0;
  let loading = false;
  let revision = 0;
  let delay = null;

  function photoScore(photo, selected) {
    const roadPenalty = selected.roadId && String(selected.roadId) !== photo.road ? 140 : 0;
    const bearing = Number.parseFloat(photo.bearing);
    const heading = selected.heading;
    const angle = Number.isFinite(heading) && bearing >= 0 && bearing < 360
      ? Math.abs((bearing - heading + 540) % 360 - 180) : 0;
    return distance(photo, selected.center) + roadPenalty + angle / 4;
  }

  function showPhoto(image, photo, selected) {
    frame.querySelector('img')?.remove();
    frame.append(image);
    status.hidden = true;
    caption.hidden = false;
    const nearby = Math.round(distance(photo, selected.center));
    const relation = selected.roadId && String(selected.roadId) === photo.road ? 'Same mapped road' : nearby + ' m from selected point';
    byId('road-photo-meta').textContent = [relation, photo.date ? 'Taken ' + photo.date : 'Capture date unknown'].join(' · ');
    const source = byId('road-photo-source');
    source.href = photo.source;
    source.textContent = photo.author;
  }

  function clearPhoto(message) {
    frame.querySelector('img')?.remove();
    status.textContent = message;
    status.hidden = false;
    caption.hidden = true;
  }

  async function refreshPhotos() {
    if (active !== 'photos' || !view || loading) return;
    const selected = view;
    const moved = requested ? distance(requested, selected.center) : Infinity;
    if (moved < 45) return;
    const remaining = 10000 - (Date.now() - requestedAt);
    if (requested && remaining > 0) {
      if (moved >= 110) clearPhoto('Looking for photos near the current position…');
      if (delay === null) {
        delay = setTimeout(() => {
          delay = null;
          refreshPhotos();
        }, remaining);
      }
      return;
    }
    const current = ++revision;
    requested = selected.center;
    requestedAt = Date.now();
    loading = true;
    function stillCurrent() {
      return current === revision && active === 'photos' && distance(selected.center, view.center) < 110;
    }
    if (moved >= 110 || !frame.querySelector('img')) clearPhoto('Loading nearby road photos…');
    try {
      const params = new URLSearchParams({lat: selected.center.lat.toFixed(4), lon: selected.center.lon.toFixed(4)});
      const response = await fetch('api/road-photos?' + params, { signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error('Photo service unavailable');
      const nearby = (await response.json()).filter((photo) => distance(photo, selected.center) <= 110);
      nearby.sort((a, b) => photoScore(a, selected) - photoScore(b, selected));
      for (const photo of nearby.slice(0, 3)) {
        if (!stillCurrent()) return;
        const image = new Image();
        image.alt = 'Historical street-level photo near the selected road';
        image.src = photo.image;
        try {
          await Promise.race([image.decode(), new Promise((_, reject) => {
            setTimeout(() => reject(new Error('Photo timed out')), 6000);
          })]);
        } catch {
          continue;
        }
        if (stillCurrent()) showPhoto(image, photo, selected);
        return;
      }
      if (stillCurrent()) clearPhoto(nearby.length ? 'These road photos are temporarily unavailable.' : 'No road photos are available here. Try Satellite or open Street View.');
    } catch {
      if (stillCurrent()) clearPhoto('Road photos are temporarily unavailable. Try Satellite or open Street View.');
    } finally {
      if (current === revision) {
        loading = false;
        if (distance(selected.center, view.center) >= 45) refreshPhotos();
      }
    }
  }

  for (const [style, button] of controls) {
    button.addEventListener('click', () => {
      if (active === style) return;
      active = style;
      revision += 1;
      loading = false;
      clearTimeout(delay);
      delay = null;
      for (const [key, control] of controls) control.setAttribute('aria-pressed', String(key === style));
      map.hidden = style === 'photos';
      byId('osm-map-help').hidden = style === 'photos';
      photos.hidden = style !== 'photos';
      credits.hidden = style !== 'satellite';
      if (style === 'photos') {
        requested = null;
        clearPhoto('Loading nearby road photos…');
        refreshPhotos();
      } else {
        basemap.setStyle(style);
      }
    });
  }
  return {
    update(next) {
      if (view && distance(view.center, next.center) < .5 && view.heading === next.heading && view.roadId === next.roadId) return;
      view = next;
      const params = new URLSearchParams({ api: '1', map_action: 'pano', viewpoint: next.center.lat.toFixed(6) + ',' + next.center.lon.toFixed(6) });
      if (Number.isFinite(next.heading)) params.set('heading', String(Math.round(next.heading) % 360));
      street.href = 'https://www.google.com/maps/@?' + params;
      refreshPhotos();
    }
  };
}
