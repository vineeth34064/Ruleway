const select = (selector) => document.querySelector(selector);
const icon = (name) => '<svg aria-hidden="true"><use href="#' + name + '"/></svg>';
const titles = { dashboard: 'Parked demo', ride: 'Ride monitor', history: 'Travel history', parking: 'Parking', documents: 'Documents', trip: 'Trip check', rules: 'Rulebook', vehicle: 'My vehicle' };

function showPage(page) {
  document.querySelectorAll('.page').forEach((section) => {
    section.hidden = section.id !== page;
  });
  document.querySelectorAll('nav button').forEach((button) => {
    if (button.dataset.page === page) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  select('#breadcrumb').textContent = titles[page];
  window.scrollTo(0, 0);
}

document.querySelectorAll('[data-page]').forEach((button) => {
  button.addEventListener('click', () => showPage(button.dataset.page));
});

const initialSection = location.hash.slice(1);
if (Object.hasOwn(titles, initialSection)) showPage(initialSection);

const items = [
  'Vehicle class, licence, registration and insurance checked',
  'Pollution certificate checked, where required',
  'Transport permit and fitness certificate checked, where required',
  'Required seat belts or approved motorcycle helmets ready',
  'Tyres, brakes, lights and number plates checked',
  'Required warning equipment and tools present',
  'Route restrictions reviewed and phone put away before departure. Solo drivers in Karnataka should switch it off under supplied Rule 230-A.'
];
const checklist = select('#checklist');
let saved = [];
try { saved = JSON.parse(localStorage.getItem('roadwise-checklist-v2')) || []; } catch {}
checklist.innerHTML = items.map((item) => '<label class="check-row"><input type="checkbox">' + item + '</label>').join('');
const checks = [...checklist.querySelectorAll('input')];
checks.forEach((checkbox, index) => {
  checkbox.checked = saved[index] === true;
});

function updateChecklist() {
  const values = checks.map((checkbox) => checkbox.checked);
  select('#check-progress').textContent = values.filter(Boolean).length + ' of ' + items.length + ' checked';
  try { localStorage.setItem('roadwise-checklist-v2', JSON.stringify(values)); } catch {}
}
checklist.addEventListener('change', updateChecklist);
select('#reset').addEventListener('click', () => {
  checks.forEach((checkbox) => { checkbox.checked = false; });
  updateChecklist();
});
updateChecklist();

const alerts = [
  ['light', 'amber', 'Signal ahead', 'Prepare to stop at the line'],
  ['park', 'blue', 'Parking restriction', 'Check signs before stopping']
];
select('#alert-list').innerHTML = alerts.map(([name, color, title, detail]) =>
  '<div class="alert-row"><span class="tile ' + color + '">' + icon(name) + '</span><div><strong>' + title + '</strong><small>' + detail + '</small></div></div>'
).join('');

const points = [[53,52],[57,51],[62,49],[67,46],[70,42],[75,38],[78,36],[82,34]];
const samples = [18, 28, 36, 46, 42, 35, 23, 0];
const status = select('#speed-status');
const drive = select('#drive');
const vehicleDemo = select('#vehicle-demo');
const voice = select('#voice');
const canSpeak = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
let interval = null;
let previousSpeed = 0;
if (!canSpeak) {
  voice.disabled = true;
  voice.parentElement.append(' unavailable in this browser');
}
voice.addEventListener('change', () => {
  if (!canSpeak) return;
  if (voice.checked) speak('Demo voice alerts enabled.');
  else window.speechSynthesis.cancel();
});

function speak(message) {
  if (!canSpeak || !voice.checked) return;
  window.speechSynthesis.speak(new SpeechSynthesisUtterance(message));
}

function readSpeed(speed, message) {
  select('#speed').textContent = speed;
  select('.gauge').style.setProperty('--gauge', Math.min(280, 22 + speed * 5) + 'deg');
  status.classList.toggle('over', speed > 40);
  status.innerHTML = icon(speed > 40 ? 'bell' : 'check') + '<span>' + message + '</span>';
  if (speed > 40 && previousSpeed <= 40) {
    select('#announce').textContent = 'Above the sample speed limit.';
    speak('Demo alert. Ease off the accelerator. You are above the sample speed limit.');
  }
  previousSpeed = speed;
}

function moveMarker(index) {
  const [left, top] = points[index];
  select('.position').style.left = left + '%';
  select('.position').style.top = top + '%';
}

function stopDemo(finished) {
  clearInterval(interval);
  interval = null;
  readSpeed(0, finished ? 'Demo drive complete' : 'Demo stopped');
  if (!finished) {
    moveMarker(0);
    if (canSpeak) window.speechSynthesis.cancel();
  }
  select('#map-status').textContent = 'Demo route';
  select('#integration-status').textContent = finished ? 'Vehicle demo complete' : 'Vehicle demo idle';
  select('#announce').textContent = finished ? 'Demo drive complete.' : 'Demo stopped.';
  drive.innerHTML = icon('nav') + ' Start parked demo';
  vehicleDemo.textContent = 'Start vehicle demo';
}

function startDemo() {
  let index = 0;
  drive.innerHTML = icon('nav') + ' Stop parked demo';
  vehicleDemo.textContent = 'Stop vehicle demo';
  select('#map-status').textContent = 'Demo in progress';
  select('#integration-status').textContent = 'Receiving simulated vehicle speed';
  select('#announce').textContent = 'Demo drive started.';
  function tick() {
    if (index === samples.length - 1) {
      moveMarker(index);
      stopDemo(true);
      return;
    }
    const speed = samples[index];
    moveMarker(index);
    readSpeed(speed, speed > 40 ? 'Above sample limit' : 'Within sample limit');
    index += 1;
  }
  tick();
  interval = setInterval(tick, 1800);
}
const parkedConfirmation = select('#parked-confirmation');
function requestDemo() {
  if (interval !== null) {
    stopDemo(false);
    return;
  }
  parkedConfirmation.returnValue = '';
  parkedConfirmation.showModal();
}
parkedConfirmation.addEventListener('close', () => {
  if (parkedConfirmation.returnValue !== 'parked' || interval !== null) return;
  showPage('dashboard');
  startDemo();
});
drive.addEventListener('click', requestDemo);
vehicleDemo.addEventListener('click', requestDemo);

const canvas = select('#map-art');
const ctx = canvas.getContext('2d');

function path(coordinates, color, width, fill) {
  ctx.beginPath();
  coordinates.forEach(([x, y], index) => {
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  if (fill) {
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }
}

ctx.fillStyle = '#e8ece5';
ctx.fillRect(0, 0, 840, 390);
path([[0,18],[175,35],[288,89],[328,162],[269,187],[209,201],[163,253],[61,222],[0,242]], '#cfe1ce', 0, true);
path([[562,10],[680,15],[723,53],[695,103],[613,113],[557,69]], '#d3e4d1', 0, true);
path([[0,306],[126,293],[154,329],[106,390],[0,390]], '#d0e4cf', 0, true);
path([[632,292],[720,255],[840,273],[840,390],[738,390]], '#d5e5d2', 0, true);

for (let row = 0; row < 16; row += 1) {
  for (let col = 0; col < 28; col += 1) {
    const x = col * 31 + (row % 2) * 8;
    const y = row * 25 + (col % 4) * 3;
    if ((x < 285 && y < 200) || (x > 550 && x < 715 && y < 118) || (x > 650 && y > 303)) continue;
    ctx.fillStyle = (row + col) % 3 === 0 ? '#dce4dd' : '#dfe6df';
    ctx.fillRect(x, y, 12 + (col % 3) * 4, 8 + (row % 4) * 2);
  }
}

const streets = [
  [[10,73],[160,81],[296,106],[467,63],[556,61],[736,102],[850,79]],
  [[0,144],[138,130],[310,150],[440,137],[530,115],[668,132],[850,118]],
  [[-10,220],[127,193],[262,215],[361,201],[491,209],[625,189],[850,199]],
  [[-10,293],[126,271],[249,276],[415,284],[530,260],[713,245],[850,249]],
  [[-10,346],[151,329],[270,320],[428,352],[631,315],[751,324],[850,306]],
  [[44,-10],[68,110],[61,186],[83,269],[69,400]],
  [[163,-10],[145,102],[184,185],[158,272],[186,400]],
  [[254,-10],[257,85],[287,174],[269,229],[299,303],[271,400]],
  [[365,-10],[348,94],[389,154],[365,242],[385,324],[364,400]],
  [[468,-10],[477,90],[447,165],[471,232],[449,298],[495,400]],
  [[585,-10],[568,101],[540,150],[558,225],[541,309],[565,400]],
  [[732,-10],[745,88],[706,158],[727,233],[685,316],[704,400]],
  [[799,-10],[815,85],[781,163],[802,227],[790,295],[814,400]]
];
streets.forEach((street) => path(street, '#fafbf6', 6));
const mainRoad = [[-10,258],[103,242],[222,253],[314,224],[445,203],[521,191],[563,179],[630,148],[688,132],[850,117]];
path(mainRoad, '#cfd8cf', 16);
path(mainRoad, '#fffdf2', 12);
path([[300,-10],[315,83],[330,152],[314,224],[338,300],[321,405]], '#fffdf2', 11);
const route = [[222,253],[314,224],...points.map(([x,y]) => [8.4*x,3.9*y])];
path(route, '#f9fffa', 10);
path(route, '#158c78', 6);
