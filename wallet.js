const get = (id) => document.getElementById(id);
const list = get('wallet-list');
const status = get('wallet-status');
const form = get('wallet-form');
const input = get('wallet-file');
const submit = form.querySelector('button[type="submit"]');

const database = new Promise((resolve, reject) => {
  if (!window.indexedDB) {
    reject(new Error('Browser storage unavailable'));
    return;
  }
  const open = indexedDB.open('roadwise-wallet', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('documents', { keyPath: 'id' });
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(open.error);
});

async function walletOperation(mode, operation) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('documents', mode);
    const request = operation(transaction.objectStore('documents'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = transaction.onerror = () => reject(transaction.error ?? request.error);
  });
}

async function signatureType(file) {
  const bytes = [...new Uint8Array(await file.slice(0, 8).arrayBuffer())];
  const startsWith = (sequence) => sequence.every((value, index) => bytes[index] === value);
  if (startsWith([37, 80, 68, 70, 45])) return 'application/pdf';
  if (startsWith([255, 216, 255])) return 'image/jpeg';
  if (startsWith([137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png';
  return null;
}

async function renderWallet() {
  let records;
  try {
    records = await walletOperation('readonly', (store) => store.getAll());
  } catch {
    status.textContent = 'This browser could not open local document storage.';
    return;
  }
  list.replaceChildren();
  if (!records.length) {
    const empty = document.createElement('p');
    empty.textContent = 'No documents saved yet.';
    list.append(empty);
    return;
  }
  const rows = document.createElement('div');
  rows.className = 'data-list';
  for (const record of records.sort((a, b) => b.created - a.created)) {
    const row = document.createElement('div');
    row.className = 'data-row';
    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = record.kind;
    const file = document.createElement('p');
    file.textContent = record.name;
    info.append(title, file);
    const actions = document.createElement('div');
    actions.className = 'wallet-list-actions';
    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'text-button';
    open.textContent = 'Open copy';
    open.setAttribute('aria-label', 'Open copy of ' + record.name);
    open.addEventListener('click', () => {
      const url = URL.createObjectURL(record.blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'text-button';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', 'Remove ' + record.name);
    remove.addEventListener('click', async () => {
      if (!window.confirm('Remove this copy from Roadwise on this device?')) return;
      try {
        await walletOperation('readwrite', (store) => store.delete(record.id));
        await renderWallet();
        status.textContent = 'Copy removed.';
      } catch {
        status.textContent = 'Could not remove this copy.';
      }
    });
    actions.append(open, remove);
    row.append(info, actions);
    rows.append(row);
  }
  list.append(rows);
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const [file] = input.files;
  if (!file || file.size > 12 * 1024 * 1024) {
    status.textContent = 'Choose a file up to 12 MB.';
    return;
  }
  submit.disabled = true;
  try {
    const type = await signatureType(file);
    if (!type) {
      status.textContent = 'Choose a PDF, JPEG or PNG file.';
      return;
    }
    const extension = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg' }[type];
    const name = file.name.replace(/\.[^.]+$/, '') + extension;
    await walletOperation('readwrite', (store) => store.put({
      id: crypto.randomUUID(), created: Date.now(), kind: get('wallet-type').value,
      name, blob: file.slice(0, file.size, type)
    }));
    input.value = '';
    await renderWallet();
    status.textContent = 'Copy saved on this device.';
  } catch {
    status.textContent = 'Could not save a local copy. Check browser storage and try again.';
  } finally {
    submit.disabled = false;
  }
});
renderWallet();
