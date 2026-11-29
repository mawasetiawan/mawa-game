import { transferType } from './editor-assets.mjs?v=2';

export function mountEditorScene(THREE, { world, canvas, scene, camera, signal, loadModel, disposeModel }) {
  const panel = world.querySelector('#developerPanel');
  const group = new THREE.Group();
  scene.add(group);
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const point = new THREE.Vector3();
  const records = new Map();
  const box = new THREE.BoxHelper(undefined, 0x73e5c2);
  box.visible = false;
  scene.add(box);
  const opts = { signal };
  let selected, tool, start;
  const enabled = () => !!panel && !panel.hidden && !world.hasAttribute('data-edit-hud') && !world.hasAttribute('data-edit-spawn');
  const emit = (name, detail) => world.dispatchEvent(new CustomEvent('mawa:scene-' + name, { detail }));
  function setTool(mode, id) {
    tool = mode ? { mode, id } : undefined;
    canvas.classList.toggle('editor-placing', !!tool);
    emit('mode', tool);
  }
  function pointRay(event) {
    const bounds = canvas.getBoundingClientRect();
    pointer.set((event.clientX - bounds.left) / bounds.width * 2 - 1, 1 - (event.clientY - bounds.top) / bounds.height * 2);
    ray.setFromCamera(pointer, camera);
  }
  function place(event, mode, id) {
    pointRay(event);
    if (!ray.ray.intersectPlane(plane, point) || Math.abs(point.x) > 49 || Math.abs(point.z) > 49) {
      emit('error', 'Pilih titik pada lantai map.');
      return;
    }
    emit(mode, { id, x: Math.round(point.x * 100) / 100, z: Math.round(point.z * 100) / 100 });
    setTool();
  }
  function transform(root, item) {
    root.position.set(item.x, item.y, item.z);
    root.rotation.y = THREE.MathUtils.degToRad(item.yaw);
    root.scale.setScalar(item.scale);
  }
  function makeMarker() {
    const geometry = new THREE.BoxGeometry(.8, .8, .8);
    const material = new THREE.MeshStandardMaterial({ color: 0x77b6b3, wireframe: true });
    const marker = new THREE.Mesh(geometry, material);
    marker.position.y = .4;
    return marker;
  }
  function remove(record) {
    record.root.removeFromParent();
    disposeModel(record.root);
  }
  function sync(items) {
    const wanted = new Set(items.map(item => item.id));
    for (const [id, record] of records) {
      if (wanted.has(id)) continue;
      records.delete(id);
      remove(record);
    }
    for (const item of items) {
      const previous = records.get(item.id);
      if (previous && previous.file === item.file) {
        transform(previous.root, item);
        continue;
      }
      if (previous) remove(previous);
      const root = new THREE.Group();
      root.userData.editorPlacement = item.id;
      const record = { root, file: item.file };
      records.set(item.id, record);
      root.add(makeMarker());
      transform(root, item);
      group.add(root);
      if (!item.file) continue;
      void loadModel(item.file).then(model => {
        if (signal.aborted || records.get(item.id) !== record) { disposeModel(model); return; }
        const bounds = new THREE.Box3().setFromObject(model);
        if (bounds.isEmpty()) { disposeModel(model); throw Error('File tidak punya geometri 3D.'); }
        const marker = root.children[0];
        marker.removeFromParent();
        disposeModel(marker);
        const anchor = new THREE.Group();
        anchor.position.y = -bounds.min.y;
        anchor.add(model);
        root.add(anchor);
      }).catch(error => {
        if (!signal.aborted && records.get(item.id) === record) emit('error', item.name + ': ' + error.message);
      });
    }
  }
  world.addEventListener('mawa:scene-sync', event => sync(event.detail), opts);
  world.addEventListener('mawa:scene-highlight', event => { selected = event.detail; }, opts);
  world.addEventListener('mawa:scene-place-mode', event => setTool('place', event.detail), opts);
  world.addEventListener('mawa:scene-move-mode', event => setTool('move', event.detail), opts);
  world.addEventListener('mawa:scene-cancel', () => setTool(), opts);
  canvas.addEventListener('dragover', event => {
    if (enabled() && event.dataTransfer.types.includes(transferType)) event.preventDefault();
  }, opts);
  canvas.addEventListener('drop', event => {
    if (!enabled() || !event.dataTransfer.types.includes(transferType)) return;
    event.preventDefault();
    place(event, 'place', event.dataTransfer.getData(transferType));
  }, opts);
  canvas.addEventListener('pointerdown', event => {
    start = enabled() && event.isPrimary && event.button === 0 ? { x: event.clientX, y: event.clientY } : undefined;
  }, opts);
  canvas.addEventListener('pointerup', event => {
    if (!start || !enabled() || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 7) return;
    start = undefined;
    if (tool) { place(event, tool.mode, tool.id); return; }
    pointRay(event);
    const hit = ray.intersectObjects(group.children, true)[0];
    let object = hit?.object;
    while (object && !object.userData.editorPlacement) object = object.parent;
    emit('select', object?.userData.editorPlacement);
  }, opts);
  window.addEventListener('keydown', event => { if (event.key === 'Escape' && tool) setTool(); }, opts);
  signal.addEventListener('abort', () => {
    canvas.classList.remove('editor-placing');
    box.removeFromParent();
    disposeModel(box);
    for (const record of records.values()) remove(record);
    records.clear();
    group.removeFromParent();
  }, { once: true });
  emit('request');
  return () => {
    if (tool && (!panel || panel.hidden)) setTool();
    const root = records.get(selected)?.root;
    box.visible = !!root && enabled();
    if (box.visible) box.setFromObject(root);
  };
}
