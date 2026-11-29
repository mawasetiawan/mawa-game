import { mountEditorAssets } from './editor-assets.mjs?v=3';

function element(tag, className, label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label) node.textContent = label;
  return node;
}

export function mountDeveloperWorkspace(world, signal, account) {
  const panel = world.querySelector('#developerPanel');
  const form = panel.querySelector('form');
  const tabs = panel.querySelector('.developer-tabs');
  if (!tabs) return;
  const toolbar = panel.querySelector('header');
  const assets = panel.querySelector('[data-editor-assets]');
  const timeline = panel.querySelector('[data-editor-timeline]');
  const inspector = element('h3', 'editor-inspector-title', 'Properties');
  const tools = element('nav', 'editor-tools editor-surface');
  const info = element('output', 'editor-information editor-surface');
  const navigation = element('nav', 'editor-navigation editor-surface');
  const dock = element('section', 'editor-dock editor-surface');
  const dockTabs = element('div', 'editor-dock-tabs');
  const assetPage = element('div', 'editor-assets');
  const timelinePage = element('div', 'editor-timeline');
  const scenePage = element('div', 'editor-assets editor-scene-list');
  const playback = element('output', 'editor-playback', 'Belum ada animasi aktif');
  const progress = element('progress');
  progress.max = 1;
  progress.value = 0;
  progress.setAttribute('aria-label', 'Posisi playback animasi');
  tools.setAttribute('aria-label', 'Editor tools');
  navigation.setAttribute('aria-label', 'Navigasi viewport');
  dock.setAttribute('aria-label', 'Asset browser dan timeline');
  const opts = { signal };
  function button(parent, label, action, accessible = label) {
    const node = element('button', '', label);
    node.type = 'button';
    node.title = accessible;
    node.setAttribute('aria-label', accessible);
    node.addEventListener('click', action, opts);
    parent.append(node);
    return node;
  }
  function pressed(node, active) { node.setAttribute('aria-pressed', String(active)); }
  function command(value) {
    world.dispatchEvent(new CustomEvent('mawa:editor-navigation', { detail: value }));
  }

  const actions = element('div', 'editor-toolbar-actions');
  const view = element('select');
  view.setAttribute('aria-label', 'Kamera viewport');
  for (const [value, label] of [['game','Kamera Game'], ['free','Kamera Bebas'], ['top','Tampak Atas']]) {
    view.add(new Option(label, value));
  }
  view.addEventListener('change', () => { panel.dataset.editorView = view.value; }, opts);
  actions.append(view);
  const grid = button(actions, 'Grid', () => {
    const off = panel.toggleAttribute('data-editor-hide-grid');
    pressed(grid, !off);
  }, 'Tampilkan grid');
  pressed(grid, true);
  const properties = button(actions, 'Properti', () => {
    const hidden = panel.toggleAttribute('data-editor-hide-inspector');
    pressed(properties, !hidden);
  }, 'Tampilkan properti');
  pressed(properties, true);
  button(actions, 'Layar Penuh', () => world.querySelector('#fullscreen')?.click());
  button(actions, 'Main', () => panel.querySelector('[data-close-developer]').click(), 'Tutup editor dan kembali bermain');
  toolbar.insertBefore(actions, toolbar.querySelector('[data-close-developer]'));

  const selectProperty = id => {
    panel.querySelector('#developer-tab-' + id)?.click();
    panel.removeAttribute('data-editor-hide-inspector');
    pressed(properties, true);
  };
  let gizmoMode = 'translate', space = 'world';
  const gizmoButtons = new Map();
  const sendGizmo = () => world.dispatchEvent(new CustomEvent('mawa:scene-gizmo', { detail: { mode: gizmoMode, space } }));
  for (const [value, label] of [['translate', 'Move'], ['rotate', 'Rotate'], ['scale', 'Scale']]) {
    const control = button(navigation, label, () => {
      gizmoMode = value;
      for (const [mode, item] of gizmoButtons) pressed(item, mode === value);
      sendGizmo();
    });
    pressed(control, value === gizmoMode);
    gizmoButtons.set(value, control);
  }
  const spaceButton = button(navigation, 'World', () => {
    space = space === 'world' ? 'local' : 'world';
    spaceButton.textContent = space === 'world' ? 'World' : 'Local';
    pressed(spaceButton, space === 'local');
    sendGizmo();
  }, 'Ganti sumbu World atau Local');
  pressed(spaceButton, false);
  button(navigation, '◎', () => command('focus'), 'Fokus kamera ke karakter');
  button(navigation, '+', () => command('zoom-in'), 'Dekatkan kamera');
  button(navigation, '−', () => command('zoom-out'), 'Jauhkan kamera');
  button(navigation, 'HUD', () => {
    selectProperty('hud');
    panel.querySelector('[data-editor-hud-gizmo]')?.click();
  }, 'Gizmo pengaturan HUD');
  button(navigation, 'Spawn', () => {
    selectProperty('combat');
    const trigger = panel.querySelector('[data-editor-spawn-gizmo]');
    if (trigger?.closest('details')) trigger.closest('details').open = true;
    trigger?.click();
  }, 'Gizmo titik respawn');
  world.addEventListener('mawa:scene-mode', ({ detail }) => {
    if (!detail) return;
    if (world.hasAttribute('data-edit-hud')) panel.querySelector('[data-editor-hud-gizmo]')?.click();
    if (world.hasAttribute('data-edit-spawn')) world.dispatchEvent(new Event('mawa:spawn-edit'));
  }, opts);

  const assetTab = button(dockTabs, 'Asset Browser', () => selectDock('assets'));
  const timelineTab = button(dockTabs, 'Timeline', () => selectDock('timeline'));
  const sceneTab = button(dockTabs, 'Scene', () => selectDock('scene'));
  const collapse = button(dockTabs, '−', () => {
    const hidden = dock.toggleAttribute('data-collapsed');
    collapse.textContent = hidden ? '+' : '−';
    collapse.setAttribute('aria-expanded', String(!hidden));
  }, 'Ciutkan atau buka panel bawah');
  collapse.setAttribute('aria-expanded', 'true');
  function selectDock(page) {
    dock.dataset.page = page;
    dock.removeAttribute('data-collapsed');
    collapse.textContent = '−';
    collapse.setAttribute('aria-expanded', 'true');
    assetPage.hidden = page !== 'assets';
    timelinePage.hidden = page !== 'timeline';
    scenePage.hidden = page !== 'scene';
    pressed(sceneTab, page === 'scene');
    pressed(assetTab, page === 'assets');
    pressed(timelineTab, page === 'timeline');
    if (page === 'timeline') selectProperty('character');
  }
  const browserTabs = element('div', 'editor-library-tools');
  const localAssets = element('div', 'editor-local-assets');
  const characterAssets = element('div', 'editor-character-assets');
  const localTab = button(browserTabs, 'Aset Lokal', () => showLibrary(false));
  const githubTab = button(browserTabs, 'Karakter GitHub', () => showLibrary(true));
  githubTab.hidden = !assets;
  function showLibrary(github) {
    localAssets.hidden = github;
    characterAssets.hidden = !github;
    pressed(localTab, !github);
    pressed(githubTab, github);
  }
  assetPage.append(browserTabs, localAssets, characterAssets);
  mountEditorAssets(localAssets, signal, { account, world, sceneHost: scenePage, showScene: () => selectDock('scene'), loadCharacter(file) {
    selectProperty('character');
    const trigger = panel.querySelector('[data-editor-import]');
    if (trigger?.closest('details')) trigger.closest('details').open = true;
    world.dispatchEvent(new CustomEvent('mawa:editor-import-character', { detail: file }));
  } });
  showLibrary(false);
  if (assets) {
    const importButton = button(characterAssets, 'Impor Karakter', () => {
      selectProperty('character');
      const trigger = panel.querySelector('[data-editor-import]');
      if (trigger?.closest('details')) trigger.closest('details').open = true;
      trigger?.click();
    });
    characterAssets.append(assets);
    assetPage.addEventListener('click', event => {
      if (event.target.closest('.character-card-pick')) selectProperty('character');
    }, opts);
    importButton.className = 'editor-asset-import';
  }
  if (timeline) timelinePage.append(timeline);
  timelinePage.append(playback, progress);
  dock.append(dockTabs, assetPage, timelinePage, scenePage);
  tools.append(tabs);
  form.prepend(inspector);
  panel.append(tools, info, navigation, dock);
  panel.classList.add('editor-workspace');
  selectDock('assets');
  const selected = tabs.querySelector('[aria-selected=true]');
  inspector.textContent = selected?.lastChild?.textContent || 'Properti';
  panel.addEventListener('mawa:developer-tab', event => {
    inspector.textContent = panel.querySelector('#developer-tab-' + event.detail)?.lastChild?.textContent || 'Properti';
    panel.removeAttribute('data-editor-hide-inspector');
    pressed(properties, true);
  }, opts);
  world.addEventListener('mawa:editor-frame', ({ detail }) => {
    const { x, y, z, hp, gait, mode, clip } = detail;
    info.textContent = 'X ' + x.toFixed(1) + ' · Y ' + y.toFixed(1) + ' · Z ' + z.toFixed(1) +
      '\nHP ' + hp + ' · ' + gait + ' · ' + mode;
    playback.textContent = clip ? clip.name + ' · ' + clip.time.toFixed(2) + ' / ' + clip.duration.toFixed(2) + ' dtk' : 'Belum ada animasi aktif';
    progress.value = clip?.duration ? clip.time / clip.duration : 0;
  }, opts);
  signal.addEventListener('abort', () => {
    panel.classList.remove('editor-workspace');
    delete panel.dataset.editorView;
    panel.removeAttribute('data-editor-hide-grid');
    panel.removeAttribute('data-editor-hide-inspector');
    for (const node of [actions, tools, info, navigation, dock, inspector]) node.remove();
  }, { once: true });
}
