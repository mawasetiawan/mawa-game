const root = '';
const index = 'entries';
const transferType = 'application/x-mawa-asset';
const types = ['Player Character', 'Interactive Object', 'Triggerable Object', 'Static Object'];
const modelFile = /\.(glb|fbx)$/i;

function openLibrary(account) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('mawa-editor-assets:' + account, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(index, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function storage(db, mode, operation) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(index, mode);
    const result = operation(tx.objectStore(index));
    tx.oncomplete = () => resolve(result?.result);
    tx.onabort = () => reject(tx.error ?? Error('Penyimpanan aset dibatalkan.'));
  });
}

export function canMoveAsset(entries, id, parent) {
  if (!entries.has(id) || (parent && entries.get(parent)?.kind !== 'folder')) return false;
  const seen = new Set([id]);
  for (let current = parent; current; current = entries.get(current)?.parent) {
    if (seen.has(current)) return false;
    seen.add(current);
  }
  return entries.get(id).parent !== parent;
}

export function mountEditorAssets(host, signal, { account, loadCharacter }) {
  const make = (tag, label) => Object.assign(document.createElement(tag), { textContent: label ?? '' });
  const bar = make('div');
  const breadcrumbs = make('nav');
  const fields = make('div');
  const grid = make('div');
  const status = make('p');
  const filePicker = Object.assign(make('input'), { type: 'file', multiple: true, hidden: true });
  const name = Object.assign(make('input'), { placeholder: 'Nama folder atau objek', maxLength: 100 });
  const type = make('select');
  const destination = make('select');
  const model = make('select');
  const options = { signal };
  const entries = new Map();
  let db, folder = root, selected, busy = false, previewUrl;
  bar.className = fields.className = 'editor-library-tools';
  grid.className = 'editor-library-grid';
  breadcrumbs.className = 'editor-library-path';
  breadcrumbs.setAttribute('aria-label', 'Lokasi folder aset');
  name.setAttribute('aria-label', 'Nama folder atau objek');
  type.setAttribute('aria-label', 'Jenis objek');
  destination.setAttribute('aria-label', 'Folder tujuan');
  model.setAttribute('aria-label', 'Model objek');
  status.setAttribute('role', 'status');
  type.append(...types.map(value => new Option(value, value)));
  host.append(bar, breadcrumbs, fields, grid, status, filePicker);
  function button(parent, label, action) {
    const node = Object.assign(make('button', label), { type: 'button' });
    node.addEventListener('click', action, options);
    parent.append(node);
    return node;
  }
  const upload = button(bar, 'Upload File', () => filePicker.click());
  bar.append(name);
  const createFolder = button(bar, 'New Folder', () => void create('folder'));
  bar.append(type);
  const createObject = button(bar, 'Buat Objek', () => void create('object'));
  const selectionName = make('span');
  fields.append(selectionName, destination);
  const moveSelected = button(fields, 'Pindahkan', () => void move(selected, destination.value));
  fields.append(model);
  model.addEventListener('change', () => {
    const item = entries.get(selected);
    if (item?.kind === 'object') void write([{ ...item, source: model.value || undefined }], 'Model objek diperbarui.');
  }, options);
  const use = button(fields, 'Buka di Editor Karakter', () => {
    const item = entries.get(selected);
    const source = item?.kind === 'file' ? item : entries.get(item?.source);
    if (source?.file && modelFile.test(source.name)) loadCharacter(source.file);
  });
  const download = button(fields, 'Unduh', () => {
    const item = entries.get(selected);
    const url = URL.createObjectURL(item.file);
    const link = Object.assign(make('a'), { href: url, download: item.name });
    host.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const preview = make('div');
  preview.className = 'editor-library-preview';
  fields.append(preview);
  function clearPreview() {
    preview.replaceChildren();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
  }
  function pathOf(id) {
    const path = [];
    const seen = new Set();
    for (let item = entries.get(id); item && !seen.has(item.id); item = entries.get(item.parent)) {
      seen.add(item.id);
      path.unshift(item.name);
    }
    return path.join(' / ');
  }
  function openFolder(id) {
    folder = id;
    selected = undefined;
    render();
  }
  function dropTarget(node, destinationFolder) {
    node.addEventListener('dragover', event => event.preventDefault(), options);
    node.addEventListener('drop', event => {
      event.preventDefault();
      event.stopPropagation();
      const files = [...event.dataTransfer.files];
      const target = typeof destinationFolder === "function" ? destinationFolder() : destinationFolder;
      if (files.length) void importFiles(files, target);
      else void move(event.dataTransfer.getData(transferType), target);
    }, options);
  }
  dropTarget(grid, () => folder);
  function render() {
    breadcrumbs.replaceChildren();
    const chain = [], seen = new Set();
    for (let item = entries.get(folder); item && !seen.has(item.id); item = entries.get(item.parent)) {
      seen.add(item.id);
      chain.unshift(item);
    }
    for (const item of [{ id: root, name: 'Assets' }, ...chain]) {
      dropTarget(button(breadcrumbs, item.name, () => openFolder(item.id)), item.id);
    }
    grid.replaceChildren();
    const visible = [...entries.values()].filter(item => item.parent === folder)
      .sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.name.localeCompare(b.name));
    if (db && !visible.length) grid.append(make('p', 'Tarik file dari komputer ke sini.'));
    for (const item of visible) {
      const card = button(grid, item.name, () => {
        selected = item.id;
        refreshSelection();
      });
      card.dataset.item = item.id;
      card.draggable = true;
      card.append(make('small', item.kind === 'folder' ? 'Folder' : item.kind === 'object' ? item.type :
        item.name.split('.').at(-1).toUpperCase()));
      card.addEventListener('dragstart', event => event.dataTransfer.setData(transferType, item.id), options);
      if (item.kind === 'folder') {
        card.addEventListener('dblclick', () => openFolder(item.id), options);
        card.addEventListener('keydown', event => { if (event.key === 'Enter') openFolder(item.id); }, options);
        dropTarget(card, item.id);
      }
    }
    for (const control of [upload, createFolder, createObject]) control.disabled = !db || busy;
    refreshSelection();
  }
  function refreshSelection() {
    const item = entries.get(selected);
    for (const card of grid.querySelectorAll('[data-item]')) card.setAttribute('aria-pressed', String(card.dataset.item === selected));
    fields.hidden = !item;
    clearPreview();
    if (!item) return;
    selectionName.textContent = item.name + (item.source ? ' · ' + (entries.get(item.source)?.name ?? '') : '');
    const source = item.kind === 'file' ? item : entries.get(item.source);
    model.hidden = item.kind !== 'object';
    if (!model.hidden) {
      const models = [...entries.values()].filter(entry => entry.kind === 'file' && modelFile.test(entry.name));
      model.replaceChildren(new Option('Pilih model GLB / FBX', ''),
        ...models.map(entry => new Option(pathOf(entry.id), entry.id)));
      model.value = item.source ?? '';
    }
    const folders = [...entries.values()].filter(entry => entry.kind === 'folder');
    const locations = [{ id: root, label: 'Assets' }, ...folders.map(entry => ({ id: entry.id, label: pathOf(entry.id) }))];
    destination.replaceChildren(...locations.filter(location => canMoveAsset(entries, item.id, location.id))
      .map(location => new Option(location.label, location.id)));
    moveSelected.disabled = !destination.options.length || busy;
    use.hidden = !source?.file || !modelFile.test(source.name) || (item.kind === 'object' && item.type !== types[0]);
    download.hidden = item.kind !== 'file';
    if (item.kind === 'folder') button(preview, 'Buka Folder', () => openFolder(item.id));
    if (source?.file && /\.(png|jpe?g|webp|gif|avif|bmp|wav|mp3|ogg|m4a|flac)$/i.test(source.name)) {
      const image = /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(source.name);
      const media = make(image ? 'img' : 'audio');
      media.alt = source.name;
      media.controls = true;
      media.preload = 'metadata';
      media.src = previewUrl = URL.createObjectURL(source.file);
      preview.append(media);
    }
  }
  async function write(items, message) {
    if (!db || busy || !items.length || signal.aborted) return;
    busy = true;
    for (const control of [upload, createFolder, createObject, moveSelected, model]) control.disabled = true;
    try {
      await storage(db, 'readwrite', store => {
        for (const item of items) store.put(item);
      });
      for (const item of items) entries.set(item.id, item);
      status.textContent = message;
    } catch (error) {
      status.textContent = error?.name === 'QuotaExceededError' ? 'Penyimpanan browser penuh.' : 'Aset gagal disimpan: ' + error.message;
    } finally {
      busy = false;
      model.disabled = false;
      if (!signal.aborted) render();
    }
  }
  async function importFiles(files, parent) {
    if (parent && entries.get(parent)?.kind !== 'folder') return;
    await write(files.map(file => ({ id: crypto.randomUUID(), parent, kind: 'file', name: file.name, file })),
      files.length + ' file disimpan di browser.');
  }
  async function create(kind) {
    const item = entries.get(selected);
    const source = item?.kind === 'file' && modelFile.test(item.name) ? item.id : undefined;
    const label = name.value.trim() || (kind === 'folder' ? 'Folder Baru' : type.value);
    await write([{ id: crypto.randomUUID(), parent: folder, kind, name: label,
      ...(kind === 'object' ? { type: type.value, source } : {}) }], label + ' dibuat.');
  }
  async function move(id, parent) {
    if (!canMoveAsset(entries, id, parent)) return;
    await write([{ ...entries.get(id), parent }], 'Aset dipindahkan.');
  }
  filePicker.addEventListener('change', () => {
    const files = [...filePicker.files];
    filePicker.value = '';
    if (files.length) void importFiles(files, folder);
  }, options);
  signal.addEventListener('abort', () => { clearPreview(); db?.close(); }, { once: true });
  status.textContent = 'Memuat penyimpanan aset…';
  render();
  void openLibrary(account).then(async result => {
    if (signal.aborted) { result.close(); return; }
    db = result;
    for (const item of await storage(db, 'readonly', store => store.getAll())) entries.set(item.id, item);
    if (signal.aborted) return;
    status.textContent = 'Aset disimpan di browser perangkat ini.';
    render();
  }).catch(error => {
    if (!signal.aborted) status.textContent = 'Penyimpanan aset tidak tersedia: ' + error.message;
  });
}
