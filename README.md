# Ruleway

![Roadwise landing page showing the ride monitor link and feature cards](docs/screenshots/landing.webp)

Smart Traffic Regulation Application

Roadwise is the rider-facing app in this repository. It includes GPS ride
monitoring, parked simulations, parking lookup, trip history, a local document
wallet, and a searchable India and Karnataka rulebook.

## Run locally

From the repository root, run:

```sh
python3 server.py
```

Open `http://localhost:3000/` for the landing page, or
`http://localhost:3000/app.html` for Ride Monitor. The server uses the Python
standard library. Live map and photo features need outbound internet access.
Browser GPS requires a secure context such as HTTPS or localhost.

For a hosted instance, set `ROADWISE_SITE_URL` to the public app URL so
requests to OpenStreetMap can include the site's Referer.

## Data sources

- Road data and the central Bengaluru parking snapshot come from
  [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under
  the Open Database License. The hosted map tiles have a separate
  [usage policy](https://operations.osmfoundation.org/policies/tiles/).
- Satellite imagery comes from
  [Esri World Imagery](https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9).
  Historical road photos come from [KartaView](https://kartaview.org/) and carry
  source and license information in the app.
- The rulebook links to the four supplied legal PDFs in `sources/`. Check
  current amendments, local orders, and posted signs when needed.
