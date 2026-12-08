const tripFields = [...document.querySelectorAll('.trip-fields select, .trip-options input')];
const tripProgress = document.querySelector('#trip-progress');
const tripState = document.querySelector('#trip-state');
const tripMeter = document.querySelector('#trip-meter');
const reminderList = document.querySelector('#trip-reminders');
const tripAudio = document.querySelector('#trip-audio');
const tripStorage = 'roadwise-trip-v1';

let reviewed = new Set();
let activeReminders = [];
let currentSpeech = null;

try {
  const saved = JSON.parse(localStorage.getItem(tripStorage));
  for (const field of tripFields) {
    const value = saved?.setup?.[field.id];
    if (field.type === 'checkbox') field.checked = value === true;
    else if ([...field.options].some((option) => option.value === value)) field.value = value;
  }
  if (Array.isArray(saved?.reviewed)) reviewed = new Set(saved.reviewed);
} catch {}

function saveTrip() {
  const setup = Object.fromEntries(tripFields.map((field) => [field.id, field.type === 'checkbox' ? field.checked : field.value]));
  try { localStorage.setItem(tripStorage, JSON.stringify({ setup, reviewed: [...reviewed] })); } catch {}
}

function remindersForTrip() {
  const vehicle = document.querySelector('#trip-vehicle').value;
  const karnataka = document.querySelector('#trip-area').value === 'ka';
  const solo = document.querySelector('#trip-party').value === 'solo';
  const night = document.querySelector('#trip-night').checked;
  const towing = document.querySelector('#trip-towing').checked;
  const hazardous = document.querySelector('#trip-hazard').checked;
  const motor = vehicle !== 'cycle';
  const transport = vehicle === 'passenger' || vehicle === 'goods';
  const reminders = [];
  const motorRefs = (reference) => motor ? [['mva', reference]] : [];
  function add(id, phase, title, detail, refs) {
    reminders.push({ id, phase, title, detail, refs });
  }

  add('route', 'Before leaving', 'Check the route and restrictions', 'Check applicable speed limits, access restrictions, parking, and any orders for the route, time or vehicle class.', [...motorRefs('Sections 112, 115 and 117'), ...(karnataka ? [['kmvr', 'Rule 221-A'], ['ktca', 'Sections 3–6']] : [])]);
  if (motor) {
    add('documents', 'Before leaving', 'Check your documents', 'Confirm the driver is licensed for this class, registration and insurance are valid, and the required proof is available. Check your Pollution Under Control certificate where applicable.', [['mva', 'Sections 3–5, 39, 130 and 146'], ['cmvr', 'Rules 115 and 139']]);
    add('equipment', 'Before leaving', 'Inspect the vehicle and equipment', 'Check tyres, brakes, lights, and number plates. Carry the spares, tools and warning equipment applicable to your vehicle.', [['cmvr', 'Rules 50, 94, 96 and 138(4)'], ...(karnataka ? [['kmvr', 'Rule 216'], ['ktca', 'Section 15']] : [])]);
    if (vehicle === 'motorcycle') {
      add('helmet', 'Before leaving', 'Fasten helmets and check the pillion seat', 'Wear the required protective headgear, subject to applicable exceptions. Carry at most one pillion on a properly secured seat with the required safety measures.', [['mva', 'Sections 128–129'], ['cmvr', 'Rules 123 and 138(2)'], ...(karnataka ? [['kmvr', 'Rule 230']] : [])]);
    } else {
      add('belts', 'Before leaving', 'Buckle up', 'Ensure occupants who must wear seat belts do so before moving.', [['cmvr', 'Rules 125 and 138(3)']]);
    }
    add('phone', 'Before leaving', 'Put the phone away', karnataka
      ? 'Do not use or hold a phone while driving a motor vehicle in a public place.' + (solo ? ' Because you are travelling alone, switch the phone off for the journey.' : ' Rule 230-A also requires a solo driver to switch the phone off during the journey.')
      : 'Finish using Roadwise before moving and check the phone restrictions for your location.', karnataka ? [['kmvr', 'Rule 230-A', 94]] : []);
  }
  if (transport) {
    add('permit', 'Before leaving', 'Confirm fitness, permits and operating conditions', 'Check the fitness certificate, route and permit conditions, and required documents for the driver and vehicle. Confirm whether a conductor or attendant is required.', [['mva', 'Sections 56, 66 and 130'], ['cmvr', 'Rule 90 for national permits'], ...(karnataka ? [['kmvr', 'Rules 86 and 229']] : [])]);
  }
  if (motor && (vehicle === 'goods' || towing)) {
    add('load', 'Before leaving', 'Check the load and trailer', 'Verify permissible weight, dimensions, projection, visibility of lights and plates, and any limits or equipment required for the trailer.', [['mva', 'Sections 113–114'], ['cmvr', 'Rule 97'], ...(karnataka ? [['kmvr', 'Rules 209, 216 and 222–228']] : [])]);
  }
  if (motor && hazardous) {
    add('hazard', 'Before leaving', 'Verify dangerous-goods requirements', 'Check restrictions for this vehicle and load, including packaging, labels, emergency information, equipment and driver training where applicable.', [['cmvr', 'Rules 129–137'], ...(karnataka ? [['kmvr', 'Rule 210']] : [])]);
  }
  if (motor && night) {
    add('visibility', 'On the road', 'Use lights for the conditions', 'Ensure required lamps are visible, use appropriate lighting and avoid dazzling others.', [['cmvr', 'Rules 105–106'], ...(karnataka ? [['kmvr', 'Rules 214–216']] : [])]);
  }
  add('signals', 'On the road', 'Follow signs, markings and directions', 'Follow applicable limits, signals, stop lines, lane restrictions and directions from traffic police. Signal before manoeuvring.', [...motorRefs('Sections 112, 119 and 121'), ...(karnataka ? [['kmvr', 'Rules 217–219'], ['ktca', 'Sections 6–7 and Schedules I–III']] : [])]);
  if (karnataka && vehicle === 'cycle') {
    add('cycle', 'On the road', 'Use designated routes and never ride while being towed', 'Follow the rules for segregated routes, and do not allow another vehicle to tow you while riding.', [['kmvr', 'Rule 208'], ['ktca', 'Sections 6 and 9 and Schedule II']]);
  }
  add('care', 'On the road', 'Drive with care', 'Adjust to traffic, visibility and road conditions. Motor vehicle drivers must follow the laws on dangerous and impaired driving.', [...motorRefs('Sections 184–185'), ...(karnataka ? [['ktca', 'Section 19']] : [])]);
  if (motor && karnataka) {
    add('horn', 'On the road', 'Respect horn and reversing restrictions', 'Observe any posted horn restrictions. Avoid unnecessary or continuous horn use and reverse only when it can be done without danger or undue inconvenience.', [['kmvr', 'Rules 211 and 213']]);
  }
  if (motor) {
    add('rail', 'On the road', 'Stop at unguarded railway crossings', 'Stop before the crossing and follow the procedure to verify that no train or trolley is approaching before crossing.', [['mva', 'Section 131'], ...(karnataka ? [['kmvr', 'Rule 220']] : [])]);
  }
  add('park', 'If you stop', 'Park safely and secure the vehicle', 'Observe applicable parking signs and restrictions. Keep traffic clear and secure the vehicle before leaving it.', [...motorRefs('Sections 117, 122 and 126'), ...(karnataka ? [['ktca', 'Sections 8 and 10']] : [])]);
  if (motor) {
    add('breakdown', 'If you stop', 'Know what to do at a breakdown', 'If possible, move out of the way without creating danger. Use the warning equipment applicable to your vehicle.', [['mva', 'Section 122'], ['cmvr', 'Rule 138(4)']]);
  }
  add('accident', 'If you stop', 'Know the accident duties', 'Stop as required, take reasonable steps to obtain medical help, provide the required information and report promptly when required.', [...motorRefs('Sections 132–134'), ...(karnataka ? [['ktca', 'Sections 11–13']] : [])]);
  return reminders;
}

function updateTripProgress() {
  const pending = activeReminders.filter(({ id }) => !reviewed.has(id)).length;
  const total = activeReminders.length;
  tripProgress.textContent = pending + ' of ' + total + ' reminders pending';
  tripMeter.max = total;
  tripMeter.value = total - pending;
  tripState.textContent = pending
    ? 'Tick each item once you have reviewed it. Leave unresolved items unchecked.'
    : 'Trip reminders reviewed. Follow signs and directions on the road.';
  tripAudio.disabled = !canSpeak || (pending === 0 && !currentSpeech);
}

function renderTrip() {
  const bicycle = document.querySelector('#trip-vehicle').value === 'cycle';
  for (const id of ['trip-party', 'trip-night', 'trip-towing', 'trip-hazard']) {
    document.getElementById(id).disabled = bicycle;
  }
  activeReminders = remindersForTrip();
  reminderList.replaceChildren();
  let group;
  let phase;
  for (const reminder of activeReminders) {
    if (phase !== reminder.phase) {
      phase = reminder.phase;
      group = document.createElement('section');
      group.className = 'trip-group';
      const heading = document.createElement('h3');
      heading.textContent = phase;
      group.append(heading);
      reminderList.append(group);
    }
    const card = document.createElement('div');
    card.className = 'trip-item';
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = reviewed.has(reminder.id);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) reviewed.add(reminder.id);
      else reviewed.delete(reminder.id);
      saveTrip();
      updateTripProgress();
    });
    label.append(checkbox, reminder.title);
    const detail = document.createElement('p');
    detail.textContent = reminder.detail;
    card.append(label, detail);
    for (const [id, reference, page] of reminder.refs) {
      const link = document.createElement('a');
      link.href = sourceUrl(id, page);
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = sourceNames[id] + ' · ' + reference;
      card.append(link);
    }
    group.append(card);
  }
  updateTripProgress();
}

function stopTripAudio() {
  if (!currentSpeech) return;
  currentSpeech = null;
  window.speechSynthesis.cancel();
  tripAudio.textContent = 'Read pending reminders aloud';
  updateTripProgress();
}

function resetReview() {
  stopTripAudio();
  reviewed.clear();
  saveTrip();
  renderTrip();
}

tripFields.forEach((field) => field.addEventListener('change', resetReview));
document.querySelector('#trip-refresh').addEventListener('click', resetReview);
document.querySelectorAll('[data-page]').forEach((button) => {
  if (button.dataset.page !== 'trip') button.addEventListener('click', stopTripAudio);
});
tripAudio.addEventListener('click', () => {
  if (currentSpeech) {
    stopTripAudio();
    return;
  }
  const pending = activeReminders.filter(({ id }) => !reviewed.has(id));
  function readNext() {
    const reminder = pending.shift();
    if (!reminder) {
      stopTripAudio();
      return;
    }
    const message = new SpeechSynthesisUtterance(reminder.title + '. ' + reminder.detail);
    message.onend = () => { if (currentSpeech === message) readNext(); };
    message.onerror = () => { if (currentSpeech === message) stopTripAudio(); };
    currentSpeech = message;
    window.speechSynthesis.speak(message);
  }
  tripAudio.textContent = 'Stop reading';
  readNext();
});
renderTrip();
