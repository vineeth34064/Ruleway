"""Serve Roadwise and request basemap imagery and nearby road data."""
import gzip
import json
import math
import os
import re
import threading
import time
from collections import OrderedDict
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen

from road_photos import nearby_photos, photo_image

SOURCE = 'https://api.openstreetmap.org/api/0.6/map.json'
ROOT = Path(__file__).resolve().parent
CACHE_TTL = 600
CACHE_SIZE = 18
MAX_RESPONSE = 16 * 1024 * 1024
cache = OrderedDict()
cache_lock = threading.Lock()
requests_in_flight = threading.BoundedSemaphore(3)
tile_requests = threading.BoundedSemaphore(12)
tile_cache = OrderedDict()
tile_pattern = re.compile(r'/tiles/(1[2-9])/(\d{1,6})/(\d{1,6})\.png')
satellite_pattern = re.compile(r'/satellite/(1[2-9])/(\d{1,6})/(\d{1,6})\.jpg')
road_photo_pattern = re.compile(r'/road-photo/([A-Za-z0-9_-]{24,420})\.jpg')
photo_requests = threading.BoundedSemaphore(4)
IMAGERY = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile'
site_url = os.environ.get('ROADWISE_SITE_URL')

def get_tile(tile, satellite):
    key = (satellite, *tile)
    now = time.monotonic()
    with cache_lock:
        cached = tile_cache.get(key)
        if cached and now < cached[0]:
            tile_cache.move_to_end(key)
            return cached[1], int(cached[0] - now)
    if not tile_requests.acquire(blocking=False):
        raise OSError('Tile service busy')
    try:
        z, x, y = tile
        url = f'{IMAGERY}/{z}/{y}/{x}' if satellite else f'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
        content_type = 'image/jpeg' if satellite else 'image/png'
        signature = b'\xff\xd8\xff' if satellite else b'\x89PNG\r\n\x1a\n'
        headers = {'User-Agent': 'Roadwise prototype/1.0 (interactive map)'}
        if site_url:
            headers['Referer'] = site_url
        request = Request(url, headers=headers)
        with urlopen(request, timeout=8) as response:
            data = response.read(1024 * 1024 + 1)
            cache_control = response.headers.get('Cache-Control', '')
            if response.headers.get('X-Blocked') or response.headers.get_content_type() != content_type:
                raise OSError('Basemap tile unavailable')
        if not data.startswith(signature) or len(data) > 1024 * 1024:
            raise OSError('Unexpected tile response')
        max_age = re.search(r'max-age=(\d+)', cache_control)
        seconds = 0 if ('no-cache' in cache_control or 'no-store' in cache_control) else int(max_age[1]) if max_age else 604800
        with cache_lock:
            tile_cache[key] = (time.monotonic() + seconds, data)
            tile_cache.move_to_end(key)
            while len(tile_cache) > 256:
                tile_cache.popitem(last=False)
        return data, seconds
    finally:
        tile_requests.release()


def get_map(lat, lon):
    center = (round(lat * 200) / 200, round(lon * 200) / 200)
    with cache_lock:
        previous = cache.get(center)
        if previous and time.monotonic() - previous[0] < CACHE_TTL:
            cache.move_to_end(center)
            return previous[1]
    if not requests_in_flight.acquire(blocking=False):
        raise OSError('Map service busy')
    try:
        lat, lon = center
        bbox = [max(-180, lon - .006), max(-90, lat - .006),
                min(180, lon + .006), min(90, lat + .006)]
        params = urlencode({'bbox': ','.join(f'{value:.4f}' for value in bbox)})
        request = Request(SOURCE + '?' + params, headers={
            'User-Agent': 'Roadwise prototype/1.0 (interactive OpenStreetMap area lookup)',
            'Accept': 'application/json',
        })
        with urlopen(request, timeout=11) as response:
            data = response.read(MAX_RESPONSE + 1)
        if not data or len(data) > MAX_RESPONSE:
            raise ValueError('Unexpected map data size')
        if not isinstance(json.loads(data).get('elements'), list):
            raise ValueError('Unexpected map data')
        compressed = gzip.compress(data, compresslevel=3)
        with cache_lock:
            cache[center] = (time.monotonic(), compressed)
            cache.move_to_end(center)
            while len(cache) > CACHE_SIZE:
                cache.popitem(last=False)
        return compressed
    finally:
        requests_in_flight.release()


class RoadwiseHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def do_GET(self):
        url = urlsplit(self.path)
        if tile_match := tile_pattern.fullmatch(url.path):
            self.serve_tile(tuple(map(int, tile_match.groups())))
            return
        if tile_match := satellite_pattern.fullmatch(url.path):
            self.serve_tile(tuple(map(int, tile_match.groups())), satellite=True)
            return
        if url.path == '/api/road-photos':
            try:
                params = parse_qs(url.query, max_num_fields=2)
                lat, lon = float(params['lat'][0]), float(params['lon'][0])
                if not (-90 <= lat <= 90 and -180 <= lon <= 180):
                    raise ValueError('Invalid coordinates')
            except (ValueError, KeyError):
                self.send_error(400, 'Invalid photo area')
                return
            self.serve_photos(lambda: json.dumps(nearby_photos(lat, lon)).encode(),
                              'application/json', 'private, max-age=120')
            return
        if photo_match := road_photo_pattern.fullmatch(url.path):
            self.serve_photos(lambda: photo_image(photo_match[1]), 'image/jpeg', 'private, max-age=3600')
            return
        if url.path != '/api/map':
            super().do_GET()
            return
        try:
            params = parse_qs(url.query, max_num_fields=2)
            lat = float(params['lat'][0])
            lon = float(params['lon'][0])
            if not math.isfinite(lat) or not math.isfinite(lon) or abs(lat) > 90 or abs(lon) > 180:
                raise ValueError('Coordinates out of range')
        except (ValueError, KeyError):
            self.send_error(400, 'Invalid map area')
            return
        try:
            data = get_map(lat, lon)
        except (OSError, ValueError, AttributeError):
            self.send_error(502, 'Map data temporarily unavailable')
            return
        self.send_response(200)
        if 'gzip' in self.headers.get('Accept-Encoding', ''):
            self.send_header('Content-Encoding', 'gzip')
        else:
            data = gzip.decompress(data)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'private, max-age=600')
        self.send_header('Vary', 'Accept-Encoding')
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def serve_photos(self, load, content_type, cache_control):
        if not photo_requests.acquire(blocking=False):
            self.send_error(503, 'Photo service busy')
            return
        try:
            data = load()
        except (OSError, ValueError, AttributeError, TypeError):
            self.send_error(502, 'Road photos temporarily unavailable')
            return
        finally:
            photo_requests.release()
        self.send_response(200)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', cache_control)
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def serve_tile(self, tile, satellite=False):
        z, x, y = tile
        if x >= 2 ** z or y >= 2 ** z:
            self.send_error(400, 'Invalid map tile')
            return
        try:
            data, seconds = get_tile(tile, satellite)
        except OSError:
            self.send_error(502, 'Basemap tile temporarily unavailable')
            return
        self.send_response(200)
        self.send_header('Content-Type', 'image/jpeg' if satellite else 'image/png')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', f'private, max-age={seconds}')
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_request(self, code='-', size='-'):
        # The request path contains a coarse location, so keep it out of request logs.
        if self.path.split('?', 1)[0] not in ('/api/map', '/api/road-photos') and not self.path.startswith(('/tiles/', '/satellite/', '/road-photo/')):
            super().log_request(code, size)


if __name__ == '__main__':
    ThreadingHTTPServer(('0.0.0.0', 3000), RoadwiseHandler).serve_forever()
