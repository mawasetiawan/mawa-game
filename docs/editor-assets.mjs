const root = '';
const index = 'entries';
export const transferType = 'application/x-mawa-asset';
export const transferPrefix = 'mawa-asset:';
export function readAssetTransfer(data) {
  const fallback = data.getData('text/plain');
  return data.getData(transferType) || (fallback.startsWith(transferPrefix) ? fallback.slice(transferPrefix.length) : '');
}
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

export function mountEditorAssets(host, signal, { account, loadCharacter, world, sceneHost, showScene }) {
  const make = (tag, label) => Object.assign(document.createElement(tag), { textContent: label ?? '' });
  const bar = make('div');
  const breadcrumbs = make('nav');
  const fields = make('div');
  const grid = make('div');
  const search = Object.assign(make('input'), { type: 'search', placeholder: 'Cari di folder' });
  const status = make('p');
  const filePicker = Object.assign(make('input'), { type: 'file', multiple: true, hidden: true });
  const name = Object.assign(make('input'), { placeholder: 'Nama folder atau objek', maxLength: 100 });
  const type = make('select');
  const destination = make('select');
  const model = make('select');
  const options = { signal };
  const entries = new Map();
  let db, folder = root, selected, picked, tool, busy = false, previewUrl;
  bar.className = fields.className = 'editor-library-tools';
  grid.className = 'editor-library-grid';
  breadcrumbs.className = 'editor-library-path';
  breadcrumbs.setAttribute('aria-label', 'Lokasi folder aset');
  name.setAttribute('aria-label', 'Nama folder atau objek');
  search.setAttribute('aria-label', 'Cari aset di folder ini');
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
  bar.append(search);
  search.addEventListener('input', render, options);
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
    if (source?.file && modelFile.test(source.file.name)) loadCharacter(source.file);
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
  const rename = button(fields, 'Ganti Nama', () => {
    const item = entries.get(selected);
    if (!item) return;
    const next = window.prompt('Nama baru', item.name)?.trim().slice(0, 100);
    if (next && next !== item.name) void write([{ ...item, name: next }], 'Nama diperbarui.');
  });
  const duplicate = button(fields, 'Duplikat', () => {
    const item = entries.get(selected);
    if (item && item.kind !== 'folder') void write([{ ...item, id: crypto.randomUUID(), name: item.name + ' (salinan)' }], 'Salinan dibuat.');
  });
  const erase = button(fields, 'Hapus', () => void eraseAsset());
  const place = button(fields, 'Tempatkan di Scene', () => {
    if (tool?.mode === 'place') { emit('cancel'); return; }
    if (!placeable(selected)) return;
    emit('place-mode', selected);
    status.textContent = 'Klik atau tap lantai viewport untuk menempatkan objek.';
  });
  const sceneRows = make('div');
  sceneRows.className = 'editor-library-grid';
  const placementFields = make('div');
  placementFields.className = 'editor-library-tools editor-transform-fields';
  const sceneStatus = make('p');
  sceneStatus.setAttribute('role', 'status');
  sceneHost.append(sceneRows, placementFields, sceneStatus);
  const transform = {
    x: [-49, 49], y: [-10, 50], z: [-49, 49],
    pitch: [-360, 360], yaw: [-360, 360], roll: [-360, 360],
    scaleX: [.05, 30], scaleY: [.05, 30], scaleZ: [.05, 30],
  };
  const inputs = Object.fromEntries(Object.entries(transform).map(([key, [min, max]]) => {
    const label = make('label', { x: 'X', y: 'Y', z: 'Z', pitch: 'Rotasi X', yaw: 'Rotasi Y', roll: 'Rotasi Z', scaleX: 'Skala X', scaleY: 'Skala Y', scaleZ: 'Skala Z' }[key]);
    const input = Object.assign(make('input'), { type: 'number', min, max, step: 'any', required: true });
    label.append(input);
    placementFields.append(label);
    return [key, input];
  }));
  button(placementFields, 'Terapkan Transform', () => {
    const item = entries.get(picked);
    if (!item) return;
    const invalid = Object.values(inputs).find(input => !input.checkValidity());
    if (invalid) { invalid.reportValidity(); return; }
    void write([{ ...item, ...Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.valueAsNumber])) }], 'Transform disimpan.');
  });
  button(placementFields, 'Pindahkan di Viewport', () => {
    if (!picked) return;
    emit('move-mode', picked);
    sceneStatus.textContent = 'Klik atau tap posisi baru di lantai.';
  });
  button(placementFields, 'Duplikat', () => {
    const item = entries.get(picked);
    if (!item || busy) return;
    const copy = { ...item, id: crypto.randomUUID(), x: Math.min(49, item.x + 1) };
    void write([copy], 'Objek scene diduplikat.').then(ok => { if (ok) selectPlacement(copy.id); });
  });
  button(placementFields, 'Hapus dari Scene', () => {
    if (picked && window.confirm('Hapus instance ini dari scene?')) void write([], 'Objek dilepas dari scene.', [picked]);
  });
  function emit(name, detail) {
    world.dispatchEvent(new CustomEvent('mawa:scene-' + name, { detail }));
  }
  function placeable(id) {
    const item = entries.get(id);
    return item?.kind === 'object' || (item?.kind === 'file' && modelFile.test(item.file.name));
  }
  function selectPlacement(id) {
    picked = id;
    if (id) showScene();
    renderScene();
    emit('highlight', picked);
  }
  function syncScene() {
    const items = [...entries.values()].filter(item => item.kind === 'placement').flatMap(item => {
      const definition = entries.get(item.object);
      if (!definition) return [];
      return [{ ...item, name: definition.name, file: entries.get(definition.source)?.file, type: definition.type }];
    });
    emit('sync', items);
  }
  function renderScene() {
    sceneRows.replaceChildren();
    const placed = [...entries.values()].filter(item => item.kind === 'placement');
    if (!placed.length) sceneRows.append(make('p', 'Tempatkan objek dari Asset Browser.'));
    for (const [i, item] of placed.entries()) {
      const row = button(sceneRows, (entries.get(item.object)?.name ?? 'Objek') + ' · ' + (i + 1), () => selectPlacement(item.id));
      row.setAttribute('aria-pressed', String(item.id === picked));
    }
    const active = entries.get(picked);
    placementFields.hidden = !active;
    if (active) for (const [key, input] of Object.entries(inputs)) input.value = active[key] ?? (key.startsWith('scale') ? active.scale ?? 1 : 0);
  }
  world.addEventListener('mawa:scene-request', syncScene, options);
  world.addEventListener('mawa:scene-select', event => selectPlacement(event.detail), options);
  world.addEventListener('mawa:scene-error', event => { sceneStatus.textContent = event.detail; }, options);
  world.addEventListener('mawa:scene-place', async ({ detail }) => {
    if (!placeable(detail.id) || busy || !db) {
      status.textContent = 'Pilih objek yang sudah dibuat sebelum menaruhnya di scene.';
      return;
    }
    const source = entries.get(detail.id);
    const existing = source.kind === 'file' ? [...entries.values()].find(entry =>
      entry.kind === 'object' && entry.source === source.id && entry.type === 'Static Object') : source;
    const definition = existing ?? { id: crypto.randomUUID(), parent: source.parent,
      kind: 'object', type: 'Static Object', name: source.name.replace(/\.[^.]+$/, ''), source: source.id };
    const item = { id: crypto.randomUUID(), object: definition.id, kind: 'placement',
      x: detail.x, y: 0, z: detail.z, yaw: 0, scale: 1 };
    const records = existing ? [item] : [definition, item];
    if (await write(records, 'Objek ditempatkan.')) selectPlacement(item.id);
  }, options);
  world.addEventListener('mawa:scene-move', ({ detail }) => {
    const item = entries.get(detail.id);
    if (item?.kind === 'placement') void write([{ ...item, x: detail.x, z: detail.z }], 'Posisi disimpan.');
  }, options);
  world.addEventListener('mawa:scene-transform', async ({ detail }) => {
    const item = entries.get(detail.id);
    if (item?.kind !== 'placement') return;
    const values = Object.fromEntries(Object.entries(transform).map(([key, [min, max]]) => [
      key, Math.min(max, Math.max(min, detail[key])),
    ]));
    if (!Object.values(values).every(Number.isFinite) ||
        !await write([{ ...item, ...values }], 'Transform disimpan.')) syncScene();
  }, options);
  const cancelPlace = button(placementFields, 'Batal Menempatkan', () => emit('cancel'));
  world.addEventListener('mawa:scene-mode', ({ detail }) => {
    tool = detail;
    place.textContent = tool?.mode === 'place' ? 'Batal Menempatkan' : 'Tempatkan di Scene';
    cancelPlace.hidden = !detail;
    if (!detail) sceneStatus.textContent = '';
  }, options);
  cancelPlace.hidden = true;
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
    search.value = '';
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
      else void move(readAssetTransfer(event.dataTransfer), target);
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
    const query = search.value.trim().toLowerCase();
    const visible = [...entries.values()].filter(item => item.kind !== 'placement' && item.parent === folder && item.name.toLowerCase().includes(query))
      .sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.name.localeCompare(b.name));
    if (db && !visible.length) grid.append(make('p', query ? 'Aset tidak ditemukan.' : 'Tarik file dari komputer ke sini.'));
    for (const item of visible) {
      const card = button(grid, item.name, () => {
        selected = item.id;
        refreshSelection();
      });
      card.dataset.item = item.id;
      card.draggable = true;
      card.append(make('small', item.kind === 'folder' ? 'Folder' : item.kind === 'object' ? item.type :
        item.file.name.split('.').at(-1).toUpperCase()));
      card.addEventListener('dragstart', event => {
        event.dataTransfer.effectAllowed = 'copyMove';
        event.dataTransfer.setData('text/plain', transferPrefix + item.id);
        event.dataTransfer.setData(transferType, item.id);
      }, options);
      if (item.kind === 'folder') {
        card.addEventListener('dblclick', () => openFolder(item.id), options);
        card.addEventListener('keydown', event => { if (event.key === 'Enter') openFolder(item.id); }, options);
        dropTarget(card, item.id);
      }
    }
    for (const control of [upload, createFolder, createObject]) control.disabled = !db || busy;
    refreshSelection();
    renderScene();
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
      const models = [...entries.values()].filter(entry => entry.kind === 'file' && modelFile.test(entry.file.name));
      model.replaceChildren(new Option('Pilih model GLB / FBX', ''),
        ...models.map(entry => new Option(pathOf(entry.id), entry.id)));
      model.value = item.source ?? '';
    }
    const folders = [...entries.values()].filter(entry => entry.kind === 'folder');
    const locations = [{ id: root, label: 'Assets' }, ...folders.map(entry => ({ id: entry.id, label: pathOf(entry.id) }))];
    destination.replaceChildren(...locations.filter(location => canMoveAsset(entries, item.id, location.id))
      .map(location => new Option(location.label, location.id)));
    moveSelected.disabled = !destination.options.length || busy;
    use.hidden = !source?.file || !modelFile.test(source.file.name) || (item.kind === 'object' && item.type !== types[0]);
    download.hidden = item.kind !== 'file';
    duplicate.hidden = item.kind === 'folder';
    place.hidden = !placeable(item.id);
    if (item.kind === 'folder') button(preview, 'Buka Folder', () => openFolder(item.id));
    if (source?.file && /\.(png|jpe?g|webp|gif|avif|bmp|wav|mp3|ogg|m4a|flac)$/i.test(source.file.name)) {
      const image = /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(source.file.name);
      const media = make(image ? 'img' : 'audio');
      media.alt = source.name;
      media.controls = true;
      media.preload = 'metadata';
      media.src = previewUrl = URL.createObjectURL(source.file);
      preview.append(media);
    }
  }
  async function write(items, message, removals = []) {
    if (!db || busy || (!items.length && !removals.length) || signal.aborted) return false;
    busy = true;
    for (const control of [upload, createFolder, createObject, moveSelected, model]) control.disabled = true;
    try {
      await storage(db, 'readwrite', store => {
        for (const item of items) store.put(item);
        for (const id of removals) store.delete(id);
      });
      for (const item of items) entries.set(item.id, item);
      for (const id of removals) entries.delete(id);
      if (!entries.has(picked)) picked = undefined;
      if (!entries.has(selected)) selected = undefined;
      status.textContent = message;
      if (!signal.aborted) { syncScene(); emit('highlight', picked); }
      return true;
    } catch (error) {
      status.textContent = error?.name === 'QuotaExceededError' ? 'Penyimpanan browser penuh.' : 'Aset gagal disimpan: ' + error.message;
      return false;
    } finally {
      busy = false;
      model.disabled = false;
      if (!signal.aborted) render();
    }
  }
  async function eraseAsset() {
    const item = entries.get(selected);
    if (!item || busy) return;
    const removed = new Set([item.id]);
    for (let size = 0; size !== removed.size;) {
      size = removed.size;
      for (const entry of entries.values()) {
        if (removed.has(entry.parent) || removed.has(entry.object)) removed.add(entry.id);
      }
    }
    const dependent = [...entries.values()].find(entry => removed.has(entry.source) && !removed.has(entry.id));
    if (dependent) {
      status.textContent = 'Aset dipakai oleh ' + dependent.name + '. Lepas atau ganti model objek itu sebelum menghapus.';
      return;
    }
    if (!window.confirm('Hapus ' + item.name + (removed.size > 1 ? ' dan ' + (removed.size - 1) + ' entri terkait' : '') + '?')) return;
    await write([], 'Aset dihapus.', [...removed]);
  }
  async function importFiles(files, parent) {
    if (parent && entries.get(parent)?.kind !== 'folder') return;
    await write(files.map(file => ({ id: crypto.randomUUID(), parent, kind: 'file', name: file.name, file })),
      files.length + ' file disimpan di browser.');
  }
  async function create(kind) {
    const item = entries.get(selected);
    const source = item?.kind === 'file' && modelFile.test(item.file.name) ? item.id : undefined;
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
    syncScene();
  }).catch(error => {
    if (!signal.aborted) status.textContent = 'Penyimpanan aset tidak tersedia: ' + error.message;
  });
}
