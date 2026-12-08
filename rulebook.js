const sourceNames = {
  mva: 'Motor Vehicles Act, 1988',
  cmvr: 'Central Motor Vehicles Rules, 1989',
  kmvr: 'Karnataka Motor Vehicles Rules, 1989',
  ktca: 'Karnataka Traffic Control Act, 1960'
};

const rules = [
  ['Phone use while driving', 'Karnataka · Motor vehicle drivers', 'The supplied rule prohibits using or holding a mobile phone while driving a motor vehicle in a public place. If the driver is alone in or on the vehicle, the rule says the phone must be switched off during the journey.', [['kmvr', 'Rule 230-A']]],
  ['Speed limits and local restrictions', 'India and Karnataka · Motor vehicle drivers', 'Follow the limits that apply to your road and vehicle class. Watch for posted restrictions on where and when your vehicle may travel. The demo’s 40 km/h limit is illustrative.', [['mva', 'Sections 112 and 115'], ['kmvr', 'Rule 221-A'], ['ktca', 'Section 3']]],
  ['Signs, signals and stop lines', 'India and Karnataka · Road users', 'Follow mandatory signs, road markings, traffic signals and directions from police directing traffic. Stop at the marked line when required and signal before changing direction.', [['mva', 'Sections 119 and 121'], ['cmvr', 'Rule 138(1)'], ['kmvr', 'Rules 217–219'], ['ktca', 'Sections 6–7 and Schedules I–III']]],
  ['Parking and breakdowns', 'India and Karnataka · Drivers', 'Use designated parking where required, secure the vehicle before leaving, and avoid obstructing or endangering others. If stranded, move the vehicle clear when safe and use the warning equipment applicable to your vehicle.', [['mva', 'Sections 117, 122 and 126'], ['cmvr', 'Rule 138(4)'], ['ktca', 'Sections 8 and 10']]],
  ['Driving licence, registration and insurance', 'India · Motor vehicle drivers and owners', 'Check that your licence covers the vehicle you are driving, the vehicle is registered and insured as required, and documents are available for inspection.', [['mva', 'Sections 3–5, 39, 130 and 146'], ['cmvr', 'Rule 139']]],
  ['Emissions and pollution certificate', 'India · Applicable motor vehicles', 'Keep emissions within the prescribed limits and carry a valid Pollution Under Control certificate where required. Check the current validity requirements for your vehicle.', [['cmvr', 'Rule 115'], ['kmvr', 'Rule 231-B']]],
  ['Seat belts and safety equipment', 'India · Applicable motor vehicles', 'Ensure occupants wear required seat belts while the vehicle is in motion. Carry the safety equipment applicable to the vehicle, including warning triangles where required.', [['cmvr', 'Rules 125 and 138']]],
  ['Motorcycle helmets and pillion riders', 'India and Karnataka · Motorcyclists and passengers', 'Check the applicable helmet standards and exceptions. Fasten your helmet securely and carry at most one pillion on a proper fixed seat with the required safety measures.', [['mva', 'Sections 128–129'], ['cmvr', 'Rules 123 and 138(2)'], ['kmvr', 'Rule 230']]],
  ['Vehicle condition and number plates', 'India and Karnataka · Applicable vehicles', 'Check tyres, brakes and required lamps before travel. Keep registration marks legible and required lights visible. Use lights without dazzling others.', [['cmvr', 'Rules 50, 94 and 96'], ['kmvr', 'Rules 215–216'], ['ktca', 'Section 15']]],
  ['Horn use and reversing', 'Karnataka · Motor vehicle drivers', 'Use the horn only as needed for safety, subject to local restrictions. Check that reversing can be done without danger or undue inconvenience and limit the manoeuvre to what is necessary.', [['kmvr', 'Rules 211 and 213']]],
  ['Unguarded railway crossings', 'India and Karnataka · Motor vehicle drivers', 'Stop before an unguarded railway crossing and establish that no train or trolley is approaching from either direction before you proceed. Check the provision for who must verify the crossing is clear.', [['mva', 'Section 131'], ['kmvr', 'Rule 220']]],
  ['Accidents and police directions', 'India and Karnataka · Drivers and owners', 'Stop as required. Take reasonable steps to obtain medical help, give required information, and report promptly where required. The supplied accident provisions include a 24-hour reporting limit in specified circumstances.', [['mva', 'Sections 132–134'], ['ktca', 'Sections 11–13']]],
  ['Dangerous or impaired driving', 'India and Karnataka · Drivers', 'Drive at a safe speed and with due care for the road, traffic and conditions. Avoid driving under the influence of alcohol or drugs.', [['mva', 'Sections 184–185'], ['ktca', 'Section 19']]],
  ['Transport vehicles and permits', 'India and Karnataka · Transport operators', 'Check vehicle fitness, permit requirements and permit conditions for your route and operation. Confirm transport-specific documents and any requirements for the driver or attendant.', [['mva', 'Sections 56 and 66'], ['cmvr', 'Rule 90 for national permits'], ['kmvr', 'Rules 86 and 229']]],
  ['Loads, trailers and dangerous goods', 'India and Karnataka · Goods and trailer operators', 'Check weight limits, load projection, trailer requirements and hazardous goods restrictions before travel. The exact conditions depend on the vehicle and load.', [['mva', 'Sections 113–114'], ['cmvr', 'Rules 129–137'], ['kmvr', 'Rules 209–210 and 222–228']]],
  ['Cycles and segregated routes', 'Karnataka · Cyclists and other road users', 'Use designated parts of the road as required. Drivers must not tow a cyclist, and cyclists must not allow themselves to be towed by another vehicle.', [['kmvr', 'Rule 208'], ['ktca', 'Sections 6 and 9 and Schedule II']]]
];

let sourceDocuments = null;
let searchTimer;
const sourceSearch = document.querySelector('#source-search');
const sourceFilter = document.querySelector('#source-filter');
const sourceResults = document.querySelector('#source-results');
const sourceUrl = (id, page) => 'sources/' + id + '.pdf' + (page ? '#page=' + page : '');

function renderRules() {
  const query = document.querySelector('#rule-search').value.trim().toLowerCase();
  const results = rules.filter(([title, scope, detail, refs]) =>
    [title, scope, detail, ...refs.flatMap(([id, ref]) => [sourceNames[id], ref])].join(' ').toLowerCase().includes(query)
  );
  document.querySelector('#rule-list').innerHTML = results.length
    ? results.map(([title, scope, detail, refs]) => '<article class="card panel"><small class="scope">' + scope + '</small><h2>' + title + '</h2><p>' + detail + '</p><ul class="citations">' +
      refs.map(([id, ref]) => '<li><a target="_blank" rel="noopener" href="' + sourceUrl(id) + '">' + sourceNames[id] + ' · ' + ref + '</a></li>').join('') + '</ul></article>').join('')
    : '<p>No matching guides. Search the source PDFs for the full text.</p>';
}

const catalog = document.querySelector('#source-catalog');
for (const [id, title] of Object.entries(sourceNames)) {
  const link = document.createElement('a');
  link.href = sourceUrl(id);
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = title + ' (PDF)';
  catalog.append(link);
  sourceFilter.add(new Option(title, id));
}

function renderSourceResults() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(searchSources, 180);
}

function normalize(text) {
  return text.replace(/\s+/g, ' ').trim();
}

async function searchSources() {
  const query = normalize(sourceSearch.value).toLowerCase();
  const selected = sourceFilter.value;
  if (!query) {
    sourceResults.replaceChildren();
    return;
  }
  sourceResults.textContent = 'Searching source pages…';
  try {
    if (!sourceDocuments) {
      const response = await fetch('sources/index.json');
      if (!response.ok) throw new Error('Source index unavailable');
      sourceDocuments = await response.json();
    }
  } catch {
    if (normalize(sourceSearch.value).toLowerCase() === query && sourceFilter.value === selected) {
      sourceResults.textContent = 'Search is unavailable. Open the original PDFs above.';
    }
    return;
  }
  if (normalize(sourceSearch.value).toLowerCase() !== query || sourceFilter.value !== selected) return;
  const matches = [];
  for (const doc of sourceDocuments) {
    if (selected && doc.id !== selected) continue;
    doc.pages.forEach((page, index) => {
      const text = normalize(page);
      const start = text.toLowerCase().indexOf(query);
      if (start < 0) return;
      const excerpt = text.slice(Math.max(0, start - 55), start + query.length + 110);
      matches.push({ id: doc.id, title: doc.title, page: index + 1, excerpt });
    });
  }
  const count = document.createElement('p');
  count.textContent = matches.length ? matches.length + ' matching PDF pages' : 'No matching PDF pages.';
  const list = document.createElement('ul');
  for (const { id, title, page, excerpt } of matches) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = sourceUrl(id, page);
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = title + ' · PDF page ' + page;
    const snippet = document.createElement('p');
    snippet.textContent = excerpt;
    item.append(link, snippet);
    list.append(item);
  }
  sourceResults.replaceChildren(count, list);
}

document.querySelector('#rule-search').addEventListener('input', renderRules);
sourceSearch.addEventListener('input', renderSourceResults);
sourceFilter.addEventListener('change', renderSourceResults);
renderRules();
