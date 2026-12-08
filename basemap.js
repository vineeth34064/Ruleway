const bengaluru = { lat: 12.9775, lon: 77.5995 };
const tileSize = 256;
const minZoom = 12;
const maxZoom = 19;
const tileCacheSize = 64;
const tapSlop = 8;

function project({ lat, lon }, zoom) {
  const size = tileSize * 2 ** zoom;
  const latitude = Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI / 180;
  return {
    x: (lon + 180) / 360 * size,
    y: (1 - Math.asinh(Math.tan(latitude)) / Math.PI) * size / 2
  };
}

function unproject({ x, y }, zoom) {
  const size = tileSize * 2 ** zoom;
  return {
    lon: ((x / size * 360) % 360 + 360) % 360 - 180,
    lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * Math.max(0, Math.min(size, y)) / size))) * 180 / Math.PI
  };
}

export function setupBasemap(view, canvas, onViewChange) {
  const layer = view.querySelector('.osm-tiles');
  const notice = view.querySelector('.osm-tile-notice');
  const context = canvas.getContext('2d');
  const tiles = new Map();
  let zoom = 15;
  let style = 'map';
  let center = bengaluru;
  let state = {};
  let following = true;
  let gesture = null;
  let scheduled = false;

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      render();
    });
  }

  function requestTile({ x, y, key }, priority) {
    let tile = tiles.get(key);
    if (!tile) {
      const image = new Image();
      image.alt = '';
      image.draggable = false;
      image.decoding = 'async';
      image.fetchPriority = priority;
      image.dataset.state = 'loading';
      image.onload = () => { image.dataset.state = 'ready'; schedule(); };
      image.onerror = () => { image.dataset.state = 'error'; schedule(); };
      tile = { image, x, y, zoom, style };
      const address = key.slice(key.indexOf('/') + 1);
      image.src = style === 'satellite' ? 'satellite/' + address + '.jpg' : 'tiles/' + address + '.png';
      layer.append(image);
    }
    // Keep recently displayed tiles at the end for bounded reuse.
    tiles.delete(key);
    tiles.set(key, tile);
  }

  function renderTiles(origin, width, height, centerPixel) {
    const count = 2 ** zoom;
    const visible = new Map();
    for (let x = Math.floor(origin.x / tileSize); x <= Math.floor((origin.x + width - 1) / tileSize); x += 1) {
      for (let y = Math.max(0, Math.floor(origin.y / tileSize)); y <= Math.min(count - 1, Math.floor((origin.y + height - 1) / tileSize)); y += 1) {
        const key = style + '/' + zoom + '/' + ((x % count + count) % count) + '/' + y;
        visible.set(key, { x, y, key, distance: Math.hypot((x + .5) * tileSize - centerPixel.x, (y + .5) * tileSize - centerPixel.y) });
      }
    }
    [...visible.values()].sort((a, b) => a.distance - b.distance).forEach((tile, index) => {
      requestTile(tile, index === 0 ? 'high' : 'auto');
    });

    const states = [...visible.keys()].map((key) => tiles.get(key).image.dataset.state);
    const ready = states.filter((state) => state === 'ready').length;
    const pending = states.includes('loading');
    let fallback = false;
    const worldWidth = tileSize * count;
    for (const [key, tile] of tiles) {
      const { image } = tile;
      const isVisible = visible.has(key);
      const state = image.dataset.state;
      if (!isVisible && state === 'error') {
        image.remove();
        tiles.delete(key);
        continue;
      }
      // Display previously loaded imagery in geographic alignment while exact tiles arrive.
      const difference = zoom - tile.zoom;
      const scale = 2 ** difference;
      const size = tileSize * scale;
      const left = tile.x * size;
      const x = (isVisible ? visible.get(key).x * tileSize
        : left + Math.round((centerPixel.x - left - size / 2) / worldWidth) * worldWidth) - origin.x;
      const y = tile.y * size - origin.y;
      const reused = !isVisible && tile.style === style && difference !== 0 && Math.abs(difference) <= 2 && state === 'ready'
        && x < width && x + size > 0 && y < height && y + size > 0 && ready < visible.size;
      image.hidden = !isVisible && !reused;
      if (!image.hidden) {
        image.style.zIndex = isVisible ? '3' : String(3 - Math.abs(difference));
        image.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px) scale(' + scale + ')';
      }
      fallback ||= reused;
    }
    for (const [key, tile] of tiles) {
      if (tiles.size <= tileCacheSize) break;
      if (!tile.image.hidden) continue;
      tile.image.remove();
      tiles.delete(key);
    }
    notice.hidden = ready > 0 || fallback;
    const message = pending ? (style === 'satellite' ? 'Loading satellite imagery…' : 'Loading OpenStreetMap…') : 'Map tiles unavailable. Pan, zoom or switch map style.';
    if (notice.textContent !== message) notice.textContent = message;
  }

  function render() {
    onViewChange({
      center, heading: following ? state.heading : null, roadId: following ? state.roadId : null
    });
    const { clientWidth: width, clientHeight: height } = view;
    if (!width || !height) return;
    const centerPixel = project(center, zoom);
    const origin = { x: centerPixel.x - width / 2, y: centerPixel.y - height / 2 };
    const count = 2 ** zoom;
    renderTiles(origin, width, height, centerPixel);

    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    function screen(point) {
      const projected = project(point, zoom);
      const worldWidth = tileSize * count;
      let dx = projected.x - centerPixel.x;
      if (dx > worldWidth / 2) dx -= worldWidth;
      if (dx < -worldWidth / 2) dx += worldWidth;
      return [dx + width / 2, projected.y - origin.y];
    }

    function line(points, color, size, dashed = false) {
      if (!points || points.length < 2) return;
      context.strokeStyle = color;
      context.lineWidth = size;
      context.lineJoin = 'round';
      context.lineCap = 'round';
      context.setLineDash(dashed ? [5, 5] : []);
      context.beginPath();
      points.forEach((point, index) => {
        const [x, y] = screen(point);
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
      context.stroke();
      context.setLineDash([]);
    }

    line(state.road, '#405571', 3, true);
    line(state.route, '#fff', 6);
    line(state.route, state.warning ? '#cc573a' : '#078676', 3);
    if (!state.position) return;
    const [x, y] = screen(state.position);
    const groundScale = (40075016.7 * Math.cos(state.position.lat * Math.PI / 180)) / (tileSize * count);
    const radius = Number.isFinite(state.position.accuracy) ? state.position.accuracy / groundScale : 0;
    context.fillStyle = '#228ad525';
    context.beginPath();
    context.arc(x, y, Math.max(8, radius), 0, Math.PI * 2);
    context.fill();
    context.save();
    context.translate(x, y);
    context.beginPath();
    if (Number.isFinite(state.heading)) {
      context.rotate(state.heading * Math.PI / 180);
      context.moveTo(0, -11);
      context.lineTo(7, 7);
      context.lineTo(0, 4);
      context.lineTo(-7, 7);
      context.closePath();
    } else {
      context.arc(0, 0, 7, 0, Math.PI * 2);
    }
    context.lineWidth = 2;
    context.strokeStyle = '#fff';
    context.fillStyle = state.warning ? '#bd492f' : '#086d9b';
    context.fill();
    context.stroke();
    context.restore();
  }

  function pan(dx, dy) {
    const { x, y } = project(center, zoom);
    following = false;
    center = unproject({ x: x + dx, y: y + dy }, zoom);
    schedule();
  }

  function zoomOutAt(clientX, clientY) {
    const bounds = view.getBoundingClientRect();
    const { x, y } = project(center, zoom);
    center = unproject({
      x: x + clientX - bounds.left - view.clientLeft - view.clientWidth / 2,
      y: y + clientY - bounds.top - view.clientTop - view.clientHeight / 2
    }, zoom);
    following = false;
    setZoom(zoom - 1);
  }

  view.addEventListener('pointerdown', (event) => {
    if (gesture && event.pointerId !== gesture.id) {
      gesture.suppressTap = true;
      return;
    }
    if (!event.isPrimary || event.button !== 0 || event.target.closest('button, a')) return;
    view.setPointerCapture(event.pointerId);
    gesture = {
      id: event.pointerId, x: event.clientX, y: event.clientY, moving: false, suppressTap: false
    };
  });
  view.addEventListener('pointermove', (event) => {
    if (event.pointerId !== gesture?.id || gesture.suppressTap) return;
    const dx = gesture.x - event.clientX;
    const dy = gesture.y - event.clientY;
    if (!gesture.moving && Math.hypot(dx, dy) < tapSlop) return;
    gesture.moving = true;
    pan(dx, dy);
    gesture.x = event.clientX;
    gesture.y = event.clientY;
  });
  view.addEventListener('pointerup', (event) => {
    if (event.pointerId !== gesture?.id) return;
    if (!gesture.moving && !gesture.suppressTap &&
        Math.hypot(gesture.x - event.clientX, gesture.y - event.clientY) < tapSlop) {
      zoomOutAt(event.clientX, event.clientY);
    }
    gesture = null;
  });
  function cancelGesture(event) {
    if (event.pointerId === gesture?.id) gesture = null;
  }
  view.addEventListener('pointercancel', cancelGesture);
  view.addEventListener('lostpointercapture', cancelGesture);
  view.addEventListener('keydown', (event) => {
    if (event.target !== view) return;
    const movement = { ArrowLeft: [-70, 0], ArrowRight: [70, 0], ArrowUp: [0, -70], ArrowDown: [0, 70] }[event.key];
    if (movement) {
      event.preventDefault();
      pan(...movement);
    } else if (event.key === '-' || event.key === '+') {
      event.preventDefault();
      setZoom(zoom + (event.key === '+' ? 1 : -1));
    }
  });

  const zoomIn = view.querySelector('#map-zoom-in');
  const zoomOut = view.querySelector('#map-zoom-out');
  function setZoom(value) {
    zoom = Math.min(maxZoom, Math.max(minZoom, value));
    zoomIn.disabled = zoom === maxZoom;
    zoomOut.disabled = zoom === minZoom;
    schedule();
  }
  zoomIn.addEventListener('click', () => setZoom(zoom + 1));
  zoomOut.addEventListener('click', () => setZoom(zoom - 1));
  view.querySelector('#map-recenter').addEventListener('click', () => {
    following = true;
    center = state.position ?? bengaluru;
    schedule();
  });

  new ResizeObserver(schedule).observe(view);
  schedule();
  return {
    setStyle(next) {
      style = next;
      schedule();
    },
    update(next) {
      if (next.position && !state.position && following) setZoom(next.demo ? 19 : 18);
      state = next;
      if (following && state.position) center = state.position;
      schedule();
    },
    reset() {
      state = {};
      following = true;
      center = bengaluru;
      setZoom(15);
    }
  };
}
