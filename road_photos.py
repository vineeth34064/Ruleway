"""Retrieve public, privacy-processed KartaView photos for a small map area."""
import base64
import binascii
import json
import math
import re
from urllib.parse import urlencode
from urllib.request import Request, urlopen

API = 'https://api.kartaview.org/2.0/photo/'
CDN = 'https://cdn.kartaview.org/pr:sharp/'
TOKEN = re.compile(r'[A-Za-z0-9_-]{24,420}')
SOURCE_IMAGE = re.compile(r'https://storage\d+\.openstreetcam\.org/files/photo/\d+/\d+/\d+/lth/[A-Za-z0-9_-]+\.jpg')
USER_AGENT = 'Roadwise prototype/1.0 (interactive street imagery)'
MAX_BYTES = 3 * 1024 * 1024


def valid_token(token):
    if not TOKEN.fullmatch(token):
        return False
    try:
        source = base64.urlsafe_b64decode(token + '=' * (-len(token) % 4)).decode('ascii')
    except (ValueError, UnicodeDecodeError, binascii.Error):
        return False
    return SOURCE_IMAGE.fullmatch(source) is not None


def fetch(url, limit):
    request = Request(url, headers={'User-Agent': USER_AGENT})
    with urlopen(request, timeout=10) as response:
        data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError('Response exceeds limit')
        return data


def nearby_photos(lat, lon):
    params = urlencode({'lat': round(lat, 4), 'lng': round(lon, 4), 'radius': 110, 'itemsPerPage': 30})
    data = json.loads(fetch(API + '?' + params, MAX_BYTES))
    results = data.get('result') or {}
    photos = results.get('data') or []
    if not isinstance(photos, list):
        raise ValueError('Unexpected photo data')
    records = []
    for photo in photos:
        processing = photo.get('autoImgProcessingResult')
        if (photo.get('visibility') != 'public' or processing != 'BLURRED'
                or photo.get('autoImgProcessingStatus') != 'FINISHED'
                or photo.get('projection') != 'PLANE'):
            continue
        source = photo.get('imageLthUrl') or ''
        if not source.startswith(CDN):
            continue
        token = source[len(CDN):]
        if not valid_token(token):
            continue
        try:
            latitude, longitude = float(photo['lat']), float(photo['lng'])
            sequence, frame = str(int(photo['sequenceId'])), str(int(photo['sequenceIndex']))
        except (KeyError, TypeError, ValueError):
            continue
        if not math.isfinite(latitude) or not math.isfinite(longitude):
            continue
        user = photo.get('user') or {}
        author = user.get('username') if isinstance(user, dict) else None
        records.append({
            'lat': latitude, 'lon': longitude,
            'road': str(photo.get('wayId', '')),
            'bearing': photo.get('headers'),
            'date': (photo.get('shotDate') or '')[:10],
            'author': author or 'KartaView contributors',
            'source': f'https://kartaview.org/details/{sequence}/{frame}/track-info',
            'image': 'road-photo/' + token + '.jpg'
        })
    return records


def photo_image(token):
    if not valid_token(token):
        raise ValueError('Invalid public street photo')
    data = fetch(CDN + token, MAX_BYTES)
    if not data.startswith(b'\xff\xd8\xff'):
        raise ValueError('Photo is unavailable')
    return data
