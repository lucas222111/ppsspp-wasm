import {
  BUCKETS,
  deleteBucketFile,
  deleteBucketPrefix,
  ensureFSDir,
  getBucketFileBlob,
  getStorageMode,
  listBucketFiles,
  saveBucketFile,
  streamBlobToEmscriptenFS,
} from './opfs.js';

const GAME_EXT_RE = /\.(iso|cso|chd|pbp|elf|prx)$/i;
const DISC_EXT_RE = /\.(iso|cso|chd)$/i;
const VIRTUAL_GAMES_DIR = '/games';
const PERSIST_CONFIG_ROOT = '/home/web_user/.config/ppsspp';
const PERSIST_PSP_ROOT = `${PERSIST_CONFIG_ROOT}/PSP`;
const PERSIST_PSP_GAME_ROOT = `${PERSIST_PSP_ROOT}/GAME`;
const PERSIST_XMB_ISO_ROOT = `${PERSIST_CONFIG_ROOT}/ISO`;

const el = {
  isolationBadge: document.getElementById('isolation-badge'),
  statusBadge: document.getElementById('status-badge'),
  fpsBadge: document.getElementById('fps-badge'),
  libraryCount: document.getElementById('library-count'),
  storageModeLabel: document.getElementById('storage-mode-label'),
  canvas: document.getElementById('canvas'),
  bootOverlay: document.getElementById('boot-overlay'),
  bootMessage: document.getElementById('boot-message'),
  bootProgress: document.getElementById('boot-progress'),
  bootDetail: document.getElementById('boot-detail'),
  dropOverlay: document.getElementById('drop-overlay'),
  crashBanner: document.getElementById('crash-banner'),
  crashTitle: document.getElementById('crash-title'),
  crashReason: document.getElementById('crash-reason'),
  crashResetBtn: document.getElementById('crash-reset-btn'),
  crashMenuBtn: document.getElementById('crash-menu-btn'),
  crashHardResetBtn: document.getElementById('crash-hard-reset-btn'),
  crashDismissBtn: document.getElementById('crash-dismiss-btn'),
  activeGameLabel: document.getElementById('active-game-label'),
  transferStatus: document.getElementById('transfer-status'),
  transferProgress: document.getElementById('transfer-progress'),
  quickDropzone: document.getElementById('quick-dropzone'),
  modalDropzone: document.getElementById('modal-dropzone'),
  quickGameList: document.getElementById('quick-game-list'),
  drawerGameList: document.getElementById('drawer-game-list'),
  samplesPanel: document.getElementById('samples-panel'),
  samplesList: document.getElementById('samples-list'),
  librarySearch: document.getElementById('library-search'),
  importDialog: document.getElementById('import-dialog'),
  importChoiceDialog: document.getElementById('import-choice-dialog'),
  importChoiceSummary: document.getElementById('import-choice-summary'),
  choiceBootBtn: document.getElementById('choice-boot-btn'),
  choicePpssppBtn: document.getElementById('choice-ppsspp-btn'),
  choiceXmbBtn: document.getElementById('choice-xmb-btn'),
  choiceCancelBtn: document.getElementById('choice-cancel-btn'),
  xmbInfoDialog: document.getElementById('xmb-info-dialog'),
  xmbInfoStatus: document.getElementById('xmb-info-status'),
  xmbImportFwBtn: document.getElementById('xmb-import-fw-btn'),
  xmbLaunchAnywayBtn: document.getElementById('xmb-launch-anyway-btn'),
  inputFirmware: document.getElementById('input-firmware'),
  memstickDialog: document.getElementById('memstick-dialog'),
  controlsDialog: document.getElementById('controls-dialog'),
  libraryDrawer: document.getElementById('library-drawer'),
  toggleLibraryBtn: document.getElementById('toggle-library-btn'),
  drawerCloseBtn: document.getElementById('drawer-close'),
  importTargetSelect: document.getElementById('import-target-select'),
  askOnDropCheckbox: document.getElementById('ask-on-drop-checkbox'),
  persistCheckbox: document.getElementById('persist-checkbox'),
  importLog: document.getElementById('import-log'),
  inputGames: document.getElementById('input-games'),
  inputFolder: document.getElementById('input-folder'),
  inputAnyFiles: document.getElementById('input-any-files'),
  inputMemstickFile: document.getElementById('input-memstick-file'),
  memstickDirSelect: document.getElementById('memstick-dir-select'),
  memstickFileList: document.getElementById('memstick-file-list'),
  slotSelect: document.getElementById('slot-select'),
  btnPause: document.getElementById('btn-pause'),
  btnReset: document.getElementById('btn-reset'),
  btnHardReset: document.getElementById('btn-hard-reset'),
  btnStop: document.getElementById('btn-stop'),
  btnXmb: document.getElementById('btn-xmb'),
  btnSaveState: document.getElementById('btn-save-state'),
  btnLoadState: document.getElementById('btn-load-state'),
  btnTouchPad: document.getElementById('btn-touch-pad'),
  btnScreenshot: document.getElementById('btn-screenshot'),
  btnSyncMemstick: document.getElementById('btn-sync-memstick'),
  btnFullscreen: document.getElementById('btn-fullscreen'),
  virtualPad: document.getElementById('virtual-pad'),
  analogBase: document.getElementById('analog-base'),
  analogNub: document.getElementById('analog-nub'),
  stageContainer: document.getElementById('stage-container'),
  emulatorToolbar: document.getElementById('emulator-toolbar'),
};

const state = {
  runtimeReady: false,
  inGame: false,
  aborted: false,
  exited: false,
  crashed: false,
  crashDismissedKey: '',
  hasXmb: false,
  xmbVersion: '',
  lastBootPath: null,
  module: null,
  games: [],
  memstickFiles: [],
  samples: [],
  paused: false,
  statusTimer: null,
  syncTimer: null,
  memstickDigests: new Map(),
};

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function splitFileName(name) {
  const slash = name.lastIndexOf('/');
  const base = slash >= 0 ? name.slice(slash + 1) : name;
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return { stem: name, ext: '' };
  const prefix = slash >= 0 ? name.slice(0, slash + 1) : '';
  return { stem: prefix + base.slice(0, dot), ext: base.slice(dot) };
}

function createFilenameSpan(fullName) {
  const { stem, ext } = splitFileName(fullName);
  const outer = document.createElement('span');
  outer.className = 'filename';
  outer.title = fullName;
  const inner = document.createElement('span');
  inner.textContent = stem;
  outer.append(inner, document.createTextNode(ext));
  return outer;
}

function logImport(msg) {
  const line = document.createElement('div');
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  el.importLog.prepend(line);
  el.transferStatus.textContent = msg;
}

function setTransferProgress(loaded, total) {
  if (total <= 0) {
    el.transferProgress.hidden = true;
    return;
  }
  el.transferProgress.hidden = false;
  el.transferProgress.max = total;
  el.transferProgress.value = Math.min(loaded, total);
  if (loaded >= total) {
    setTimeout(() => {
      el.transferProgress.hidden = true;
    }, 600);
  }
}

function checkIsolationStatus() {
  if (window.crossOriginIsolated) {
    el.isolationBadge.textContent = 'SharedArrayBuffer Ready';
    el.isolationBadge.className = 'badge badge-ok';
  } else {
    el.isolationBadge.textContent = 'COOP/COEP Missing';
    el.isolationBadge.className = 'badge badge-err';
  }
}

/* ── Progressive enhancement fallbacks per Modern Web Guidance ── */
function installDialogFallbacks() {
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close();
      });
    }
  }
  if (!('commandForElement' in HTMLButtonElement.prototype)) {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('button[command="show-modal"][commandfor]');
      if (!btn) return;
      const target = document.getElementById(btn.getAttribute('commandfor'));
      if (target && typeof target.showModal === 'function') target.showModal();
    });
  }
}

function setupToolbarNavigation() {
  const toolbar = el.emulatorToolbar;
  const getItems = () => [...toolbar.querySelectorAll('button, select')];
  toolbar.addEventListener('keydown', (e) => {
    const items = getItems();
    const idx = items.indexOf(document.activeElement);
    if (idx === -1) return;
    let next = -1;
    if (e.key === 'ArrowRight') next = (idx + 1) % items.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    if (next !== -1) {
      e.preventDefault();
      items[idx].tabIndex = -1;
      items[next].tabIndex = 0;
      items[next].focus();
    }
  });
}

function setupDrawer() {
  const drawer = el.libraryDrawer;
  const scroller = drawer.querySelector('.Drawer-scroller');
  const sheet = drawer.querySelector('.Drawer-sheet');
  const openBtn = el.toggleLibraryBtn;

  if (!CSS.supports('animation-timeline: scroll()')) {
    scroller.addEventListener('scroll', () => {
      const ratio = 1 - scroller.scrollLeft / Math.max(1, sheet.offsetWidth);
      drawer.style.setProperty('--drawer-backdrop', String(Math.max(0, Math.min(1, ratio))));
    });
  }

  async function openDrawer() {
    drawer.showModal();
    if (!CSS.supports('scroll-initial-target', 'nearest')) {
      scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
    scroller.scrollTo({ left: 0, behavior: 'auto' });
  }

  function closeDrawer() {
    scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'auto' });
  }

  const visibleThreshold = 1 / Math.max(1, window.innerWidth);
  const observer = new IntersectionObserver(
    (entries) => {
      const entry = entries.at(-1);
      if (!entry) return;
      if (entry.intersectionRatio < visibleThreshold && drawer.open) {
        drawer.close();
        openBtn.setAttribute('aria-expanded', 'false');
      } else if (entry.intersectionRatio === 1) {
        openBtn.setAttribute('aria-expanded', 'true');
      }
    },
    { root: drawer, threshold: [visibleThreshold, 1] },
  );
  observer.observe(sheet);

  openBtn.addEventListener('click', openDrawer);
  el.drawerCloseBtn.addEventListener('click', closeDrawer);
  drawer.addEventListener('click', (e) => {
    if (!sheet.contains(e.target)) closeDrawer();
  });
  drawer.addEventListener('cancel', (e) => {
    if (e.cancelable) {
      e.preventDefault();
      closeDrawer();
    }
  });
  return { closeDrawer };
}

/* ── Crash Recovery & Emscripten Bridge ── */
function showCrashBanner(title, reason) {
  el.crashTitle.textContent = title || 'Emulator encountered an error';
  el.crashReason.textContent = reason || 'The running game crashed or stopped unexpectedly.';
  el.crashBanner.hidden = false;
}

function hideCrashBanner() {
  el.crashBanner.hidden = true;
}

function handleFatalRuntimeCrash(reason, title = 'WebAssembly core stopped') {
  state.aborted = true;
  state.runtimeReady = false;
  if (state.statusTimer) {
    clearInterval(state.statusTimer);
    state.statusTimer = null;
  }
  if (state.syncTimer) {
    clearInterval(state.syncTimer);
    state.syncTimer = null;
  }
  el.bootOverlay.hidden = true;
  el.statusBadge.textContent = 'Crashed';
  el.statusBadge.className = 'badge badge-err';
  el.fpsBadge.hidden = true;
  showCrashBanner(title, String(reason || 'Unexpected WASM runtime abort'));
}

function performHardReset(relaunchLastGame = false) {
  if (relaunchLastGame && state.lastBootPath) {
    sessionStorage.setItem('ppsspp_auto_boot', state.lastBootPath);
  } else {
    sessionStorage.removeItem('ppsspp_auto_boot');
  }
  window.location.reload();
}

function ccallSafe(fnName, returnType, argTypes, args) {
  if (!state.runtimeReady || state.aborted || state.exited || !state.module?.ccall) return null;
  try {
    return state.module.ccall(fnName, returnType, argTypes, args);
  } catch (err) {
    console.warn(`ccall ${fnName} failed:`, err);
    const msg = String(err?.message || err || '');
    if (err instanceof WebAssembly.RuntimeError || /abort|unreachable|out of bounds/i.test(msg)) {
      handleFatalRuntimeCrash(msg, 'WebAssembly Runtime Trap');
    }
    return null;
  }
}

function getFS() {
  return state.module?.FS || null;
}

function statDigest(st) {
  const mtime = st?.mtime instanceof Date ? st.mtime.getTime() : Number(st?.mtime || 0);
  return `${st?.size || 0}:${mtime}`;
}

async function syncMemstickFromOPFS(FS) {
  ensureFSDir(FS, VIRTUAL_GAMES_DIR);
  ensureFSDir(FS, PERSIST_XMB_ISO_ROOT);
  ensureFSDir(FS, PERSIST_PSP_GAME_ROOT);
  ensureFSDir(FS, `${PERSIST_PSP_ROOT}/SAVEDATA`);
  ensureFSDir(FS, `${PERSIST_PSP_ROOT}/PPSSPP_STATE`);
  ensureFSDir(FS, `${PERSIST_PSP_ROOT}/SYSTEM`);
  ensureFSDir(FS, `${PERSIST_PSP_ROOT}/CHEATS`);
  ensureFSDir(FS, `${PERSIST_PSP_ROOT}/TEXTURES`);

  // Write sensible web defaults into ppsspp.ini if none exists yet
  const savedFiles = await listBucketFiles(BUCKETS.MEMSTICK);
  for (const item of savedFiles) {
    const blob = await getBucketFileBlob(BUCKETS.MEMSTICK, item.relPath);
    if (blob) {
      const fullPath = `${PERSIST_CONFIG_ROOT}/${item.relPath}`;
      await streamBlobToEmscriptenFS(FS, blob, fullPath);
      try {
        state.memstickDigests.set(item.relPath, statDigest(FS.stat(fullPath)));
      } catch {}
    }
  }

  const iniPath = `${PERSIST_PSP_ROOT}/SYSTEM/ppsspp.ini`;
  let hasIni = false;
  try {
    hasIni = Boolean(FS.stat(iniPath));
  } catch {}
  if (!hasIni) {
    const defaultIni = [
      '[General]',
      `CurrentDirectory = ${VIRTUAL_GAMES_DIR}`,
      'ShowTouchControls = False',
      'FirstRun = False',
      'IgnoreBadMemAccess = True',
      '[CPU]',
      'CPUCore = 2',
      'FastMemoryAccess = True',
      '[Graphics]',
      'GraphicsBackend = 0 (OPENGL)',
      'DisplayRefreshRate = 60',
      'AutoFrameSkip = False',
      'FrameSkip = 0',
      'ShowFPSCounter = 1',
      '[Sound]',
      'Enable = True',
      'AudioSyncMode = 0',
      'AudioBufferSize = 1024',
      '',
    ].join('\n');
    FS.writeFile(iniPath, new TextEncoder().encode(defaultIni));
  }

  const storedGames = await listBucketFiles(BUCKETS.GAMES);
  for (const g of storedGames) {
    const blob = await getBucketFileBlob(BUCKETS.GAMES, g.relPath);
    if (blob) {
      await streamBlobToEmscriptenFS(FS, blob, `${VIRTUAL_GAMES_DIR}/${g.relPath}`);
    }
  }
}

async function persistMemstickToOPFS({ force = false } = {}) {
  if (state.aborted) return 0;
  const FS = getFS();
  if (!FS) return 0;
  let count = 0;
  async function walk(fsDir, relPrefix) {
    let entries = [];
    try {
      entries = FS.readdir(fsDir);
    } catch {
      return;
    }
    for (const name of entries) {
      if (name === '.' || name === '..') continue;
      const full = `${fsDir}/${name}`;
      const rel = relPrefix ? `${relPrefix}/${name}` : name;
      let st;
      try {
        st = FS.stat(full);
      } catch {
        continue;
      }
      if (FS.isDir(st.mode)) {
        await walk(full, rel);
      } else if (FS.isFile(st.mode)) {
        const digest = statDigest(st);
        if (!force && state.memstickDigests.get(rel) === digest) {
          continue;
        }
        const bytes = FS.readFile(full);
        await saveBucketFile(BUCKETS.MEMSTICK, rel, bytes);
        state.memstickDigests.set(rel, digest);
        count++;
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  }
  await walk(PERSIST_CONFIG_ROOT, '');
  if (count > 0 || force) {
    el.transferStatus.textContent = `Synced ${count} Memory Stick file(s)`;
  }
  return count;
}

function listFSGames() {
  const FS = getFS();
  const items = new Map();
  const scanRoot = (rootDir, locType, bucket, relBase) => {
    if (!FS) return;
    const walk = (dir, prefix = '') => {
      let names = [];
      try {
        names = FS.readdir(dir);
      } catch {
        return;
      }
      for (const name of names) {
        if (name === '.' || name === '..') continue;
        const full = `${dir}/${name}`;
        const rel = prefix ? `${prefix}/${name}` : name;
        try {
          const st = FS.stat(full);
          if (FS.isDir(st.mode)) {
            const eboot = `${full}/EBOOT.PBP`;
            try {
              const est = FS.stat(eboot);
              if (FS.isFile(est.mode)) {
                items.set(`${locType}:${rel}`, {
                  name: rel,
                  fsPath: eboot,
                  removePath: full,
                  size: est.size,
                  locType,
                  bucket,
                  bucketRel: relBase ? `${relBase}/${rel}` : rel,
                  isDir: true,
                });
                continue;
              }
            } catch {}
            walk(full, rel);
          } else if (FS.isFile(st.mode) && GAME_EXT_RE.test(name)) {
            items.set(`${locType}:${rel}`, {
              name: rel,
              fsPath: full,
              removePath: full,
              size: st.size,
              locType,
              bucket,
              bucketRel: relBase ? `${relBase}/${rel}` : rel,
              isDir: false,
            });
          }
        } catch {}
      }
    };
    walk(rootDir);
  };

  scanRoot(VIRTUAL_GAMES_DIR, 'ppsspp', BUCKETS.GAMES, '');
  scanRoot(PERSIST_PSP_GAME_ROOT, 'xmb-game', BUCKETS.MEMSTICK, 'PSP/GAME');
  scanRoot(PERSIST_XMB_ISO_ROOT, 'xmb-iso', BUCKETS.MEMSTICK, 'ISO');

  for (const g of state.games) {
    if (!items.has(`ppsspp:${g.relPath}`)) {
      items.set(`ppsspp:${g.relPath}`, {
        name: g.relPath,
        fsPath: `${VIRTUAL_GAMES_DIR}/${g.relPath}`,
        removePath: `${VIRTUAL_GAMES_DIR}/${g.relPath}`,
        size: g.size,
        locType: 'ppsspp',
        bucket: BUCKETS.GAMES,
        bucketRel: g.relPath,
        isDir: false,
      });
    }
  }
  for (const m of state.memstickFiles) {
    if (m.relPath.startsWith('ISO/') && GAME_EXT_RE.test(m.relPath)) {
      const rel = m.relPath.slice('ISO/'.length);
      if (!items.has(`xmb-iso:${rel}`)) {
        items.set(`xmb-iso:${rel}`, {
          name: rel,
          fsPath: `${PERSIST_CONFIG_ROOT}/${m.relPath}`,
          removePath: `${PERSIST_CONFIG_ROOT}/${m.relPath}`,
          size: m.size,
          locType: 'xmb-iso',
          bucket: BUCKETS.MEMSTICK,
          bucketRel: m.relPath,
          isDir: false,
        });
      }
    } else if (m.relPath.startsWith('PSP/GAME/') && GAME_EXT_RE.test(m.relPath)) {
      const sub = m.relPath.slice('PSP/GAME/'.length);
      const keyName = sub.endsWith('/EBOOT.PBP') ? sub.slice(0, -'/EBOOT.PBP'.length) : sub;
      if (!items.has(`xmb-game:${keyName}`)) {
        items.set(`xmb-game:${keyName}`, {
          name: keyName,
          fsPath: `${PERSIST_CONFIG_ROOT}/${m.relPath}`,
          removePath: `${PERSIST_PSP_GAME_ROOT}/${keyName}`,
          size: m.size,
          locType: 'xmb-game',
          bucket: BUCKETS.MEMSTICK,
          bucketRel: `PSP/GAME/${keyName}`,
          isDir: sub.endsWith('/EBOOT.PBP'),
        });
      }
    }
  }
  return [...items.values()].toSorted((a, b) => a.name.localeCompare(b.name));
}

function renderGameLists() {
  const query = el.librarySearch.value.trim().toLowerCase();
  const games = listFSGames();
  el.libraryCount.textContent = String(games.length);

  const renderInto = (listEl, filterText) => {
    const filtered = filterText
      ? games.filter((g) => g.name.toLowerCase().includes(filterText))
      : games;

    if (filtered.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'empty-state';
      empty.textContent = games.length === 0
        ? 'No games imported yet. Drop an ISO/CSO/PBP/ELF or click Import.'
        : 'No games match your filter.';
      listEl.replaceChildren(empty);
      return;
    }

    const nodes = filtered.map((game) => {
      const li = document.createElement('li');
      li.className = 'game-item';

      const meta = document.createElement('div');
      meta.className = 'game-meta';
      const titleEl = createFilenameSpan(game.name);
      titleEl.title = game.fsPath;
      const pill = document.createElement('span');
      const isXmb = game.locType !== 'ppsspp';
      pill.className = isXmb ? 'loc-pill loc-xmb' : 'loc-pill';
      pill.textContent = game.locType === 'xmb-iso' ? 'XMB · ISO' : isXmb ? 'XMB' : 'PPSSPP';

      const subRow = document.createElement('div');
      subRow.className = 'game-sub';
      const sizeEl = document.createElement('span');
      sizeEl.className = 'game-size';
      sizeEl.textContent = formatBytes(game.size);
      subRow.append(sizeEl, pill);
      meta.append(titleEl, subRow);

      const actions = document.createElement('div');
      actions.className = 'game-actions';

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'btn btn-sm btn-primary';
      playBtn.textContent = 'Play';
      playBtn.addEventListener('click', () => bootGameFromLibrary(game));

      actions.append(playBtn);

      if (game.locType === 'xmb-iso' && state.hasXmb) {
        const xmbPlayBtn = document.createElement('button');
        xmbPlayBtn.type = 'button';
        xmbPlayBtn.className = 'btn btn-sm';
        xmbPlayBtn.textContent = 'In XMB';
        xmbPlayBtn.title = 'Mount disc in PSP System Menu (XMB)';
        xmbPlayBtn.addEventListener('click', () => {
          state.lastBootPath = game.fsPath;
          hideCrashBanner();
          ccallSafe('PPSSPP_LaunchXmb', 'number', ['string'], [game.fsPath]);
          el.canvas.focus();
        });
        actions.append(xmbPlayBtn);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-sm btn-danger';
      delBtn.textContent = 'Remove';
      delBtn.addEventListener('click', () => removeGame(game));

      actions.append(delBtn);
      li.append(meta, actions);
      return li;
    });
    listEl.replaceChildren(...nodes);
  };

  renderInto(el.quickGameList, '');
  renderInto(el.drawerGameList, query);
}

async function refreshStoredGamesList() {
  state.games = await listBucketFiles(BUCKETS.GAMES);
  state.memstickFiles = await listBucketFiles(BUCKETS.MEMSTICK);
  renderGameLists();
}

async function bootGameFromLibrary(game) {
  const FS = getFS();
  if (!FS || !state.runtimeReady) {
    logImport('Emulator runtime is still starting; please wait a moment.');
    return;
  }
  let exists = false;
  try {
    exists = Boolean(FS.stat(game.fsPath));
  } catch {}
  if (!exists) {
    const blob = await getBucketFileBlob(game.bucket || BUCKETS.GAMES, game.bucketRel || game.name);
    if (!blob) {
      logImport(`Could not read ${game.name} from browser storage.`);
      return;
    }
    logImport(`Mounting ${game.name}…`);
    await streamBlobToEmscriptenFS(FS, blob, game.fsPath, setTransferProgress);
  }
  hideCrashBanner();
  state.crashDismissedKey = '';
  state.lastBootPath = game.fsPath;
  ccallSafe('PPSSPP_BootFile', null, ['string'], [game.fsPath]);
  el.canvas.focus();
  logImport(`Booting ${game.name}`);
}

function unlinkRecursiveFS(FS, targetPath) {
  let st;
  try {
    st = FS.stat(targetPath);
  } catch {
    return;
  }
  if (FS.isDir(st.mode)) {
    for (const name of FS.readdir(targetPath)) {
      if (name === '.' || name === '..') continue;
      unlinkRecursiveFS(FS, `${targetPath}/${name}`);
    }
    FS.rmdir(targetPath);
  } else {
    FS.unlink(targetPath);
  }
}

async function removeGame(game) {
  const FS = getFS();
  if (FS) {
    try {
      unlinkRecursiveFS(FS, game.removePath || game.fsPath);
    } catch {}
  }
  try {
    await deleteBucketPrefix(game.bucket || BUCKETS.GAMES, game.bucketRel || game.name);
  } catch {}
  await refreshStoredGamesList();
  ccallSafe('PPSSPP_RefreshGameBrowser', null, [], []);
  logImport(`Removed ${game.name}`);
}

function getSelectedImportMode() {
  return document.querySelector('input[name="import-mode"]:checked')?.value || 'boot';
}

function sanitizeFolderSegment(name) {
  const stem = splitFileName(name).stem.replace(/[^A-Za-z0-9._ -]+/g, '_').trim();
  return stem || 'PSP_HOMEBREW';
}

async function isUpdaterPbp(file) {
  if (!/\.pbp$/i.test(file.name) || file.size < 64) return false;
  try {
    const head = new Uint8Array(await file.slice(0, Math.min(file.size, 8192)).arrayBuffer());
    const text = new TextDecoder('latin1').decode(head);
    return head[0] === 0 && head[1] === 0x50 && head[2] === 0x42 && head[3] === 0x50 && text.includes('MSTKUPDATE');
  } catch {
    return false;
  }
}

function askImportMode(files) {
  const gameCount = files.filter((f) => GAME_EXT_RE.test(f.name)).length;
  const totalBytes = files.reduce((sum, f) => sum + (f.size || 0), 0);
  const label = files.length === 1
    ? `${files[0].name} (${formatBytes(files[0].size)})`
    : `${files.length} files (${gameCount} game(s), ${formatBytes(totalBytes)})`;
  el.importChoiceSummary.textContent = label;

  return new Promise((resolve) => {
    const cleanup = (choice) => {
      el.choiceBootBtn.removeEventListener('click', onBoot);
      el.choicePpssppBtn.removeEventListener('click', onPpsspp);
      el.choiceXmbBtn.removeEventListener('click', onXmb);
      el.choiceCancelBtn.removeEventListener('click', onCancel);
      el.importChoiceDialog.removeEventListener('close', onClose);
      if (el.importChoiceDialog.open) el.importChoiceDialog.close();
      resolve(choice);
    };
    const onBoot = () => cleanup('boot');
    const onPpsspp = () => cleanup('ppsspp');
    const onXmb = () => cleanup('xmb');
    const onCancel = () => cleanup(null);
    const onClose = () => cleanup(null);

    el.choiceBootBtn.addEventListener('click', onBoot);
    el.choicePpssppBtn.addEventListener('click', onPpsspp);
    el.choiceXmbBtn.addEventListener('click', onXmb);
    el.choiceCancelBtn.addEventListener('click', onCancel);
    el.importChoiceDialog.addEventListener('close', onClose);
    el.importChoiceDialog.showModal();
  });
}

async function importFileList(fileList, { forceTarget = null, forceMode = null, promptForGames = false } = {}) {
  const files = [...(fileList || [])];
  if (files.length === 0) return;

  const FS = getFS();
  if (!FS) {
    logImport('Wait for PPSSPP WASM runtime initialization before importing.');
    return;
  }

  const hasGameFile = files.some((f) => GAME_EXT_RE.test(f.name));
  let importMode = forceMode || getSelectedImportMode();
  if (!forceTarget && !forceMode && hasGameFile && (promptForGames || el.askOnDropCheckbox.checked)) {
    const chosen = await askImportMode(files);
    if (!chosen) return;
    importMode = chosen;
  }

  const persist = el.persistCheckbox.checked;
  const generalTarget = forceTarget || el.importTargetSelect.value;
  let lastBootablePath = null;
  let updaterPath = null;
  let importedGames = 0;

  for (const file of files) {
    const relRaw = file.webkitRelativePath ? file.webkitRelativePath : file.name;
    const relClean = relRaw.replace(/\\/g, '/').replace(/^\/+/, '');
    const isGame = GAME_EXT_RE.test(file.name);
    const updater = isGame && (await isUpdaterPbp(file));

    let fsPath = `${generalTarget}/${relClean}`;
    let bucket = null;
    let bucketRel = relClean;

    if (forceTarget) {
      fsPath = `${forceTarget}/${relClean}`;
      if (forceTarget === VIRTUAL_GAMES_DIR) {
        bucket = BUCKETS.GAMES;
      } else if (forceTarget.startsWith(PERSIST_CONFIG_ROOT)) {
        const sub = forceTarget.slice(PERSIST_CONFIG_ROOT.length).replace(/^\/+/, '');
        bucket = BUCKETS.MEMSTICK;
        bucketRel = sub ? `${sub}/${relClean}` : relClean;
      }
    } else if (isGame || relClean.includes('/')) {
      if (importMode === 'xmb') {
        bucket = BUCKETS.MEMSTICK;
        if (updater) {
          bucketRel = 'PSP/GAME/UPDATE/EBOOT.PBP';
          fsPath = `${PERSIST_PSP_GAME_ROOT}/UPDATE/EBOOT.PBP`;
          updaterPath = fsPath;
        } else if (relClean.includes('/')) {
          const stripped = relClean.replace(/^PSP\/GAME\//i, '');
          bucketRel = `PSP/GAME/${stripped}`;
          fsPath = `${PERSIST_PSP_GAME_ROOT}/${stripped}`;
        } else if (DISC_EXT_RE.test(file.name)) {
          bucketRel = `ISO/${relClean}`;
          fsPath = `${PERSIST_XMB_ISO_ROOT}/${relClean}`;
        } else if (/\.pbp$/i.test(file.name)) {
          const folderName = /^eboot\.pbp$/i.test(file.name) ? `HOMEBREW_${Date.now()}` : sanitizeFolderSegment(file.name);
          bucketRel = `PSP/GAME/${folderName}/EBOOT.PBP`;
          fsPath = `${PERSIST_PSP_GAME_ROOT}/${folderName}/EBOOT.PBP`;
        } else {
          const folderName = sanitizeFolderSegment(file.name);
          bucketRel = `PSP/GAME/${folderName}/${file.name}`;
          fsPath = `${PERSIST_PSP_GAME_ROOT}/${folderName}/${file.name}`;
        }
      } else {
        fsPath = `${VIRTUAL_GAMES_DIR}/${relClean}`;
        bucket = BUCKETS.GAMES;
        bucketRel = relClean;
        if (updater) updaterPath = fsPath;
      }
    } else {
      if (generalTarget === VIRTUAL_GAMES_DIR) {
        bucket = BUCKETS.GAMES;
      } else if (generalTarget.startsWith(PERSIST_CONFIG_ROOT)) {
        const sub = generalTarget.slice(PERSIST_CONFIG_ROOT.length).replace(/^\/+/, '');
        bucket = BUCKETS.MEMSTICK;
        bucketRel = sub ? `${sub}/${relClean}` : relClean;
      }
    }

    logImport(`Importing ${relClean} (${formatBytes(file.size)})…`);
    await streamBlobToEmscriptenFS(FS, file, fsPath, setTransferProgress);
    if (bucket === BUCKETS.MEMSTICK) {
      try {
        state.memstickDigests.set(bucketRel, statDigest(FS.stat(fsPath)));
      } catch {}
    }

    if (persist && bucket) {
      await saveBucketFile(bucket, bucketRel, file, setTransferProgress);
    }

    if (isGame) {
      importedGames++;
      if (!lastBootablePath || /(^|\/)EBOOT\.PBP$/i.test(fsPath)) {
        lastBootablePath = fsPath;
      }
    }
  }

  await refreshStoredGamesList();
  ccallSafe('PPSSPP_RefreshGameBrowser', null, [], []);

  if (el.memstickDialog.open) {
    refreshMemstickExplorer();
  }
  if (el.importDialog.open) {
    el.importDialog.close();
  }

  if (updaterPath) {
    hideCrashBanner();
    ccallSafe('PPSSPP_BootFile', null, ['string'], [updaterPath]);
    el.canvas.focus();
    logImport('Opened PSP firmware update installer inside PPSSPP.');
    return;
  }

  if (importMode === 'boot' && importedGames >= 1 && lastBootablePath) {
    hideCrashBanner();
    state.crashDismissedKey = '';
    state.lastBootPath = lastBootablePath;
    ccallSafe('PPSSPP_BootFile', null, ['string'], [lastBootablePath]);
    el.canvas.focus();
    logImport(`Imported and booted ${lastBootablePath.split('/').pop()}`);
  } else if (importMode === 'xmb' && importedGames >= 1) {
    logImport(`Installed ${importedGames} item(s) to System Menu (XMB) Memory Stick (${state.hasXmb ? 'ready in XMB & Homebrew & Demos' : 'ready in Homebrew & Demos / ms0:'}).`);
  } else if (importMode === 'ppsspp' && importedGames >= 1) {
    logImport(`Installed ${importedGames} item(s) to PPSSPP Games (/games).`);
  } else {
    logImport(`Imported ${files.length} file(s).`);
  }
}

/* ── Bundled Samples (if present in /samples) ── */
async function loadSampleList() {
  try {
    let res = await fetch('./samples/manifest.json').catch(() => null);
    if (!res || !res.ok) {
      res = await fetch('./api/samples');
    }
    if (!res.ok) return;
    const data = await res.json();
    const samples = (Array.isArray(data?.samples) ? data.samples : []).map((sample) => ({
      ...sample,
      url: String(sample.url || `./samples/${encodeURIComponent(sample.name)}`).replace(/^\/+/, './'),
    }));
    state.samples = samples;
    if (samples.length === 0) {
      el.samplesPanel.hidden = true;
      return;
    }
    el.samplesPanel.hidden = false;
    const nodes = samples.map((sample) => {
      const li = document.createElement('li');
      li.className = 'game-item';
      const meta = document.createElement('div');
      meta.className = 'game-meta';
      const sz = document.createElement('div');
      sz.className = 'game-size';
      sz.textContent = formatBytes(sample.size);
      meta.append(createFilenameSpan(sample.name), sz);

      const actions = document.createElement('div');
      actions.className = 'game-actions';
      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'btn btn-sm btn-primary';
      playBtn.textContent = 'Run Sample';
      playBtn.addEventListener('click', () => launchBundledSample(sample));
      actions.append(playBtn);
      li.append(meta, actions);
      return li;
    });
    el.samplesList.replaceChildren(...nodes);
  } catch {}
}

async function launchBundledSample(sample) {
  const FS = getFS();
  if (!FS || !state.runtimeReady) return;
  logImport(`Fetching ${sample.name}…`);
  const res = await fetch(sample.url);
  if (!res.ok) {
    logImport(`Failed to fetch ${sample.name}`);
    return;
  }
  const blob = await res.blob();
  const fsPath = `${VIRTUAL_GAMES_DIR}/${sample.name}`;
  await streamBlobToEmscriptenFS(FS, blob, fsPath, setTransferProgress);
  await saveBucketFile(BUCKETS.GAMES, sample.name, blob);
  await refreshStoredGamesList();
  hideCrashBanner();
  state.crashDismissedKey = '';
  state.lastBootPath = fsPath;
  ccallSafe('PPSSPP_BootFile', null, ['string'], [fsPath]);
  el.canvas.focus();
  logImport(`Running ${sample.name}`);
}

/* ── Virtual Memory Stick Explorer ── */
function refreshMemstickExplorer() {
  const FS = getFS();
  const dir = el.memstickDirSelect.value;
  if (!FS) return;
  ensureFSDir(FS, dir);

  let names = [];
  try {
    names = FS.readdir(dir).filter((n) => n !== '.' && n !== '..');
  } catch {
    names = [];
  }

  if (names.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-state';
    empty.textContent = 'Directory is empty.';
    el.memstickFileList.replaceChildren(empty);
    return;
  }

  const items = names.toSorted().map((name) => {
    const full = `${dir}/${name}`;
    let size = 0;
    let isDir = false;
    try {
      const st = FS.stat(full);
      isDir = FS.isDir(st.mode);
      size = st.size;
    } catch {}

    const li = document.createElement('li');
    li.className = 'game-item';
    const meta = document.createElement('div');
    meta.className = 'game-meta';
    const sub = document.createElement('div');
    sub.className = 'game-size';
    sub.textContent = isDir ? 'Directory' : formatBytes(size);
    meta.append(createFilenameSpan(isDir ? `${name}/` : name), sub);

    const actions = document.createElement('div');
    actions.className = 'game-actions';

    if (!isDir) {
      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'btn btn-sm';
      dlBtn.textContent = 'Export';
      dlBtn.addEventListener('click', () => {
        const bytes = FS.readFile(full);
        const url = URL.createObjectURL(new Blob([bytes]));
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
      actions.append(dlBtn);

      if (GAME_EXT_RE.test(name)) {
        const runBtn = document.createElement('button');
        runBtn.type = 'button';
        runBtn.className = 'btn btn-sm btn-primary';
        runBtn.textContent = 'Boot';
        runBtn.addEventListener('click', () => {
          el.memstickDialog.close();
          ccallSafe('PPSSPP_BootFile', null, ['string'], [full]);
          el.canvas.focus();
        });
        actions.append(runBtn);
      }
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-sm btn-danger';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', () => {
      try {
        if (isDir) FS.rmdir(full);
        else FS.unlink(full);
      } catch (e) {
        logImport(`Delete failed (${name}): ${e.message}`);
      }
      refreshMemstickExplorer();
      renderGameLists();
    });

    actions.append(delBtn);
    li.append(meta, actions);
    return li;
  });

  el.memstickFileList.replaceChildren(...items);
}

/* ── Virtual PSP Pad ── */
function setupVirtualPad() {
  const buttons = el.virtualPad.querySelectorAll('button[data-nk]');
  for (const btn of buttons) {
    const code = Number(btn.dataset.nk);
    const press = (down) => (e) => {
      e.preventDefault();
      ccallSafe('PPSSPP_SendKey', null, ['number', 'number'], [code, down ? 1 : 0]);
    };
    btn.addEventListener('pointerdown', (e) => {
      btn.setPointerCapture(e.pointerId);
      press(true)(e);
    });
    btn.addEventListener('pointerup', press(false));
    btn.addEventListener('pointercancel', press(false));
  }

  let stickPointer = null;
  const updateStick = (clientX, clientY) => {
    const rect = el.analogBase.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const radius = rect.width * 0.42;
    let dx = (clientX - cx) / radius;
    let dy = (clientY - cy) / radius;
    const mag = Math.hypot(dx, dy);
    if (mag > 1) {
      dx /= mag;
      dy /= mag;
    }
    el.analogNub.style.transform = `translate(calc(-50% + ${dx * radius * 0.65}px), calc(-50% + ${dy * radius * 0.65}px))`;
    ccallSafe('PPSSPP_SendAxis', null, ['number', 'number'], [0, dx]);
    ccallSafe('PPSSPP_SendAxis', null, ['number', 'number'], [1, dy]);
  };
  const resetStick = () => {
    stickPointer = null;
    el.analogNub.style.transform = 'translate(-50%, -50%)';
    ccallSafe('PPSSPP_SendAxis', null, ['number', 'number'], [0, 0]);
    ccallSafe('PPSSPP_SendAxis', null, ['number', 'number'], [1, 0]);
  };
  el.analogBase.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    stickPointer = e.pointerId;
    el.analogBase.setPointerCapture(e.pointerId);
    updateStick(e.clientX, e.clientY);
  });
  el.analogBase.addEventListener('pointermove', (e) => {
    if (stickPointer === e.pointerId) updateStick(e.clientX, e.clientY);
  });
  el.analogBase.addEventListener('pointerup', (e) => {
    if (stickPointer === e.pointerId) resetStick();
  });
  el.analogBase.addEventListener('pointercancel', resetStick);
}

/* ── Runtime Polling & Canvas Lifecycle ── */
function startStatusPolling() {
  if (state.statusTimer) clearInterval(state.statusTimer);
  const pollStatus = () => {
    if (state.aborted || state.exited) return;
    const rect = el.canvas.getBoundingClientRect();
    el.canvas.dataset.bufferSize = `${el.canvas.width}x${el.canvas.height}`;
    el.canvas.dataset.cssSize = `${Math.round(rect.width)}x${Math.round(rect.height)}`;

    const raw = ccallSafe('PPSSPP_GetRuntimeStatusJson', 'string', [], []);
    if (!raw) return;
    try {
      const s = JSON.parse(raw);
      state.paused = Boolean(s.paused);
      state.crashed = Boolean(s.crashed || s.bootFailed);
      const prevHasXmb = state.hasXmb;
      state.hasXmb = Boolean(s.hasXmb);
      state.xmbVersion = s.xmbVersion || '';
      if (s.currentGamePath) {
        state.lastBootPath = s.currentGamePath;
      }
      if (prevHasXmb !== state.hasXmb) {
        renderGameLists();
      }
      el.btnXmb.textContent = state.hasXmb ? `XMB ${state.xmbVersion || ''}`.trim() : 'XMB';

      el.btnPause.setAttribute('aria-pressed', String(state.paused));
      el.btnPause.textContent = state.paused ? 'Resume' : 'Pause';

      if (s.exited) {
        state.exited = true;
        handleFatalRuntimeCrash('PPSSPP exited.', 'Emulator Stopped');
        return;
      }

      if (state.crashed) {
        const key = `${s.currentGamePath || ''}:${s.crashReason || 'crash'}`;
        el.statusBadge.textContent = s.bootFailed ? 'Boot Error' : 'Crashed';
        el.statusBadge.className = 'badge badge-err';
        el.fpsBadge.hidden = true;
        if (state.crashDismissedKey !== key) {
          state.crashDismissedKey = '';
          showCrashBanner(
            s.bootFailed ? 'Could not boot game' : 'PSP game / core error',
            s.crashReason || 'Click Reset Game or Return to Menu to recover.',
          );
        }
      } else if (s.inGame) {
        state.inGame = true;
        hideCrashBanner();
        state.crashDismissedKey = '';
        const label = s.discId ? `${s.title || 'PSP Game'} (${s.discId})` : (s.title || 'Running Game');
        el.activeGameLabel.textContent = s.paused ? `${label} · Paused` : label;
        el.fpsBadge.hidden = false;
        const baseFps = `${Math.round(s.actualFps || s.fps || 0)} FPS`;
        if (s.fastForward) {
          el.fpsBadge.textContent = `${baseFps} · FF`;
        } else if (s.fpsLimit && s.fpsLimit !== 0) {
          el.fpsBadge.textContent = `${baseFps} · ${s.altSpeedPercent === 0 ? 'Max' : `${s.altSpeedPercent}%`}`;
        } else {
          el.fpsBadge.textContent = baseFps;
        }
        el.statusBadge.textContent = s.paused ? 'Paused' : 'In Game';
        el.statusBadge.className = s.paused ? 'badge badge-warn' : 'badge badge-ok';
      } else {
        state.inGame = false;
        hideCrashBanner();
        state.crashDismissedKey = '';
        el.activeGameLabel.textContent = `PPSSPP Menu · ${s.version || 'v1.20.4-5653-wasm'}`;
        el.fpsBadge.hidden = true;
        el.statusBadge.textContent = s.booting ? 'Booting Game…' : 'Running (Menu)';
        el.statusBadge.className = s.booting ? 'badge badge-warn' : 'badge badge-ok';
      }
    } catch {}
  };
  setTimeout(pollStatus, 0);
  state.statusTimer = setInterval(pollStatus, 400);

  if (state.syncTimer) clearInterval(state.syncTimer);
  state.syncTimer = setInterval(() => {
    persistMemstickToOPFS().catch(() => {});
  }, 30000);
}

async function bootEmscriptenRuntime() {
  const urlParams = new URLSearchParams(window.location.search);
  const autoSample = urlParams.get('sample');
  window.__ppssppLogs = [];

  // Preserve drawing buffer on the emulator canvas so screenshot export always works.
  const protoGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    if (this === el.canvas && (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl')) {
      const merged = { ...(attrs || {}), preserveDrawingBuffer: true };
      const ctx = protoGetContext.call(this, type, merged);
      if (ctx?.getContextAttributes) {
        el.canvas.dataset.preserveBuffer = String(Boolean(ctx.getContextAttributes().preserveDrawingBuffer));
      }
      return ctx;
    }
    return protoGetContext.call(this, type, attrs);
  };

  window.__ppssppOnExit = () => {
    state.exited = true;
    handleFatalRuntimeCrash('PPSSPP exited.', 'Emulator Stopped');
  };

  const extractTrapMessage = (payload) => {
    if (!payload) return '';
    const candidates = [
      payload?.message,
      payload?.error?.message,
      payload?.error?.error?.message,
      payload?.reason?.message,
      typeof payload?.reason === 'string' ? payload.reason : '',
      payload?.error ? String(payload.error) : '',
    ];
    for (const c of candidates) {
      if (c && c !== '[object ErrorEvent]' && c !== '[object Event]') return String(c);
    }
    return '';
  };

  const isWasmTrapEvent = (payload, msg) => (
    payload?.error instanceof WebAssembly.RuntimeError
    || payload?.reason instanceof WebAssembly.RuntimeError
    || payload?.error?.name === 'RuntimeError'
    || payload?.reason?.name === 'RuntimeError'
    || payload?.error instanceof ErrorEvent
    || /wasm|aborted|out of (memory|bounds)|memory access|unreachable|RuntimeError|ErrorEvent/i.test(String(msg || ''))
  );

  if (!window.__ppssppWorkerHooked && typeof window.Worker === 'function') {
    window.__ppssppWorkerHooked = true;
    const NativeWorker = window.Worker;
    window.Worker = class PPSSPPTrackedWorker extends NativeWorker {
      constructor(scriptURL, options) {
        super(scriptURL, options);
        this.addEventListener('error', (wev) => {
          const msg = extractTrapMessage(wev) || 'Pthread worker WebAssembly runtime error';
          if (isWasmTrapEvent(wev, msg) || state.runtimeReady) {
            handleFatalRuntimeCrash(msg, 'WebAssembly Worker Trap');
          }
        });
      }
    };
  }

  window.addEventListener('error', (ev) => {
    const msg = extractTrapMessage(ev) || String(ev?.message || '');
    if (isWasmTrapEvent(ev, msg)) {
      handleFatalRuntimeCrash(msg || 'WebAssembly fatal error', 'WebAssembly Runtime Trap');
    }
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const msg = extractTrapMessage(ev) || String(ev?.reason || '');
    if (isWasmTrapEvent(ev, msg)) {
      handleFatalRuntimeCrash(msg || 'WebAssembly worker rejection', 'WebAssembly Runtime Trap');
    }
  });

  const Module = {
    canvas: el.canvas,
    arguments: ['--xres', '960', '--yres', '544', '--dpi', '1'],
    locateFile(path) {
      return `./wasm/${path}`;
    },
    setStatus(text) {
      if (!text) return;
      el.bootDetail.textContent = text;
      const m = text.match(/\((\d+)\s*\/\s*(\d+)\)/);
      if (m) {
        el.bootProgress.max = Number(m[2]);
        el.bootProgress.value = Number(m[1]);
      } else {
        el.bootProgress.removeAttribute('value');
      }
    },
    preRun: [
      () => {
        Module.addRunDependency('ppsspp-opfs-sync');
        syncMemstickFromOPFS(Module.FS)
          .then(async () => {
            const autoBoot = sessionStorage.getItem('ppsspp_auto_boot');
            if (autoBoot) {
              sessionStorage.removeItem('ppsspp_auto_boot');
              try {
                if (Module.FS.stat(autoBoot)) {
                  Module.arguments.push(autoBoot);
                  state.lastBootPath = autoBoot;
                }
              } catch {}
            } else if (autoSample) {
              const res = await fetch(`./samples/${encodeURIComponent(autoSample)}`);
              if (res.ok) {
                const blob = await res.blob();
                const fsPath = `${VIRTUAL_GAMES_DIR}/${autoSample}`;
                await streamBlobToEmscriptenFS(Module.FS, blob, fsPath);
                Module.arguments.push(fsPath);
                state.lastBootPath = fsPath;
              }
            }
          })
          .catch((err) => {
            console.error('OPFS sync failed:', err);
          })
          .finally(() => {
            Module.removeRunDependency('ppsspp-opfs-sync');
          });
      },
    ],
    onRuntimeInitialized() {
      state.runtimeReady = true;
      state.aborted = false;
      state.exited = false;
      el.bootOverlay.hidden = true;
      el.statusBadge.textContent = 'Running (Menu)';
      el.statusBadge.className = 'badge badge-ok';
      renderGameLists();
      const rect = el.canvas.getBoundingClientRect();
      el.canvas.dataset.bufferSize = `${el.canvas.width}x${el.canvas.height}`;
      el.canvas.dataset.cssSize = `${Math.round(rect.width)}x${Math.round(rect.height)}`;
      startStatusPolling();
      requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
      el.canvas.focus();
    },
    onAbort(what) {
      el.bootOverlay.hidden = false;
      el.bootMessage.textContent = 'Emulator aborted';
      el.bootDetail.textContent = String(what || 'WebAssembly runtime aborted');
      handleFatalRuntimeCrash(what || 'WebAssembly runtime aborted', 'WebAssembly Core Aborted');
    },
    print(text) {
      window.__ppssppLogs.push(String(text));
      if (window.__ppssppLogs.length > 200) window.__ppssppLogs.shift();
      console.log('[PPSSPP]', text);
    },
    printErr(text) {
      window.__ppssppLogs.push(`[err] ${text}`);
      if (window.__ppssppLogs.length > 200) window.__ppssppLogs.shift();
      console.warn('[PPSSPP]', text);
    },
  };

  state.module = Module;
  window.Module = Module;

  const script = document.createElement('script');
  script.src = './wasm/PPSSPPSDL.js';
  script.async = true;
  script.onerror = () => {
    el.bootMessage.textContent = 'Failed to load PPSSPPSDL.js';
    el.bootDetail.textContent = 'Ensure the WASM build artifacts exist under ./wasm/';
    el.statusBadge.textContent = 'Load Error';
    el.statusBadge.className = 'badge badge-err';
  };
  document.body.appendChild(script);
}

/* ── Event Wiring ── */
function wireEvents() {
  installDialogFallbacks();
  setupToolbarNavigation();
  const { closeDrawer } = setupDrawer();
  setupVirtualPad();

  const focusCanvas = () => el.canvas.focus({ preventScroll: true });

  el.canvas.addEventListener('click', focusCanvas);
  el.stageContainer.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('button, select, input, dialog')) {
      focusCanvas();
    }
  });

  window.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    if (document.activeElement === el.canvas && e.code === 'Tab') {
      // Keep Tab inside the emulator canvas so Chrome doesn't steal focus mid-hold.
      e.preventDefault();
      return;
    }
    const tag = document.activeElement?.tagName;
    if (state.inGame && (e.code === 'Tab' || e.code === 'Backquote') && (!document.activeElement || tag === 'BODY')) {
      if (e.code === 'Tab') e.preventDefault();
      focusCanvas();
      el.canvas.dispatchEvent(new KeyboardEvent('keydown', {
        key: e.key,
        code: e.code,
        location: e.location,
        repeat: e.repeat,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        metaKey: e.metaKey,
        bubbles: true,
        cancelable: true,
      }));
    }
  }, { capture: true });

  const releaseAllKeys = () => ccallSafe('PPSSPP_ReleaseAllKeys', null, [], []);
  el.canvas.addEventListener('blur', releaseAllKeys);
  window.addEventListener('blur', releaseAllKeys);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseAllKeys();
  });

  for (const dlg of document.querySelectorAll('dialog')) {
    dlg.addEventListener('close', () => {
      if (!document.querySelector('dialog[open]')) {
        focusCanvas();
      }
    });
  }

  let pendingGamePickerPrompt = false;
  document.getElementById('quick-import-game-btn').addEventListener('click', () => {
    pendingGamePickerPrompt = true;
    el.inputGames.click();
  });
  document.getElementById('quick-import-file-btn').addEventListener('click', () => el.importDialog.showModal());
  document.getElementById('drawer-import-btn').addEventListener('click', () => {
    closeDrawer();
    pendingGamePickerPrompt = true;
    el.inputGames.click();
  });
  document.getElementById('drawer-import-folder-btn').addEventListener('click', () => {
    closeDrawer();
    pendingGamePickerPrompt = true;
    el.inputFolder.click();
  });
  document.getElementById('pick-games-btn').addEventListener('click', () => {
    pendingGamePickerPrompt = false;
    el.inputGames.click();
  });
  document.getElementById('pick-folder-btn').addEventListener('click', () => {
    pendingGamePickerPrompt = false;
    el.inputFolder.click();
  });
  document.getElementById('pick-any-files-btn').addEventListener('click', () => {
    pendingGamePickerPrompt = false;
    el.inputAnyFiles.click();
  });

  el.quickDropzone.addEventListener('click', () => {
    pendingGamePickerPrompt = true;
    el.inputGames.click();
  });
  el.quickDropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pendingGamePickerPrompt = true;
      el.inputGames.click();
    }
  });

  el.inputGames.addEventListener('change', (e) => {
    const prompt = pendingGamePickerPrompt;
    pendingGamePickerPrompt = false;
    importFileList(e.target.files, { promptForGames: prompt });
    e.target.value = '';
  });
  el.inputFolder.addEventListener('change', (e) => {
    const prompt = pendingGamePickerPrompt;
    pendingGamePickerPrompt = false;
    importFileList(e.target.files, { promptForGames: prompt });
    e.target.value = '';
  });
  el.inputAnyFiles.addEventListener('change', (e) => {
    pendingGamePickerPrompt = false;
    importFileList(e.target.files);
    e.target.value = '';
  });

  // Global drag-and-drop
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth++;
    el.dropOverlay.hidden = false;
  });
  window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) el.dropOverlay.hidden = true;
  });
  window.addEventListener('drop', (e) => {
    dragDepth = 0;
    el.dropOverlay.hidden = true;
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    importFileList(e.dataTransfer.files, { promptForGames: !el.importDialog.open });
  });

  el.librarySearch.addEventListener('input', renderGameLists);

  // Toolbar controls
  el.btnPause.addEventListener('click', () => {
    const next = !state.paused;
    ccallSafe('PPSSPP_SetPaused', null, ['number'], [next ? 1 : 0]);
    state.paused = next;
    el.btnPause.setAttribute('aria-pressed', String(next));
    el.btnPause.textContent = next ? 'Resume' : 'Pause';
    focusCanvas();
  });
  el.btnReset.addEventListener('click', () => {
    if (state.aborted || state.exited || !state.runtimeReady) {
      performHardReset(true);
      return;
    }
    hideCrashBanner();
    state.crashDismissedKey = '';
    ccallSafe('PPSSPP_ResetGame', null, [], []);
    focusCanvas();
  });
  el.btnHardReset.addEventListener('click', () => performHardReset(false));
  el.btnStop.addEventListener('click', () => {
    if (state.aborted || state.exited || !state.runtimeReady) {
      performHardReset(false);
      return;
    }
    hideCrashBanner();
    state.crashDismissedKey = '';
    ccallSafe('PPSSPP_StopGame', null, [], []);
    focusCanvas();
  });
  el.btnXmb.addEventListener('click', () => {
    if (state.aborted || state.exited || !state.runtimeReady) {
      performHardReset(false);
      return;
    }
    if (state.hasXmb) {
      hideCrashBanner();
      ccallSafe('PPSSPP_LaunchXmb', 'number', ['string'], ['']);
      el.canvas.focus();
    } else {
      el.xmbInfoStatus.textContent = 'PSP 6.61 firmware (vshmain.prx) is not installed yet.';
      el.xmbLaunchAnywayBtn.hidden = true;
      el.xmbInfoDialog.showModal();
    }
  });
  el.xmbImportFwBtn.addEventListener('click', () => el.inputFirmware.click());
  el.xmbLaunchAnywayBtn.addEventListener('click', () => {
    el.xmbInfoDialog.close();
    ccallSafe('PPSSPP_LaunchXmb', 'number', ['string'], ['']);
    el.canvas.focus();
  });
  el.inputFirmware.addEventListener('change', (e) => {
    el.xmbInfoDialog.close();
    importFileList(e.target.files, { forceMode: 'xmb' });
    e.target.value = '';
  });

  // Crash recovery banner buttons
  el.crashResetBtn.addEventListener('click', () => el.btnReset.click());
  el.crashMenuBtn.addEventListener('click', () => el.btnStop.click());
  el.crashHardResetBtn.addEventListener('click', () => performHardReset(false));
  el.crashDismissBtn.addEventListener('click', () => {
    state.crashDismissedKey = `${state.lastBootPath || ''}:${el.crashReason.textContent}`;
    hideCrashBanner();
  });
  el.btnSaveState.addEventListener('click', () => {
    const slot = Number(el.slotSelect.value) || 0;
    ccallSafe('PPSSPP_SaveStateSlot', null, ['number'], [slot]);
    focusCanvas();
  });
  el.btnLoadState.addEventListener('click', () => {
    const slot = Number(el.slotSelect.value) || 0;
    ccallSafe('PPSSPP_LoadStateSlot', null, ['number'], [slot]);
    focusCanvas();
  });
  el.slotSelect.addEventListener('change', focusCanvas);
  el.btnTouchPad.addEventListener('click', () => {
    const next = el.virtualPad.hidden;
    el.virtualPad.hidden = !next;
    el.btnTouchPad.setAttribute('aria-pressed', String(next));
    focusCanvas();
  });
  el.btnScreenshot.addEventListener('click', () => {
    const capture = () => {
      const url = el.canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `ppsspp-${Date.now()}.png`;
      a.click();
    };
    if (el.canvas.dataset.preserveBuffer === 'true') {
      capture();
    } else {
      requestAnimationFrame(capture);
    }
  });
  el.btnSyncMemstick.addEventListener('click', () => {
    persistMemstickToOPFS({ force: true });
    focusCanvas();
  });
  el.btnFullscreen.addEventListener('click', async () => {
    if (!document.fullscreenElement) {
      await el.stageContainer.requestFullscreen?.();
    } else {
      await document.exitFullscreen?.();
    }
    focusCanvas();
  });
  document.addEventListener('fullscreenchange', () => {
    el.btnFullscreen.setAttribute('aria-pressed', String(Boolean(document.fullscreenElement)));
  });

  // Memory stick explorer
  document.getElementById('open-memstick-btn').addEventListener('click', refreshMemstickExplorer);
  document.getElementById('memstick-refresh-btn').addEventListener('click', refreshMemstickExplorer);
  document.getElementById('memstick-dir-select').addEventListener('change', refreshMemstickExplorer);
  document.getElementById('memstick-sync-btn').addEventListener('click', () => persistMemstickToOPFS({ force: true }));
  document.getElementById('memstick-import-btn').addEventListener('click', () => el.inputMemstickFile.click());
  el.inputMemstickFile.addEventListener('change', (e) => {
    importFileList(e.target.files, { forceTarget: el.memstickDirSelect.value });
    e.target.value = '';
  });

  window.addEventListener('pagehide', () => {
    persistMemstickToOPFS().catch(() => {});
  });
}

async function init() {
  if (window.__ppssppCoiReady) {
    el.bootMessage.textContent = window.crossOriginIsolated
      ? 'Initializing PPSSPP WebAssembly…'
      : 'Enabling Cross-Origin Isolation for SharedArrayBuffer…';
    await window.__ppssppCoiReady;
  }
  checkIsolationStatus();
  el.storageModeLabel.textContent = await getStorageMode();
  wireEvents();
  await refreshStoredGamesList();
  await loadSampleList();
  if (!window.crossOriginIsolated) {
    el.bootOverlay.hidden = false;
    el.bootMessage.textContent = 'SharedArrayBuffer requires Cross-Origin Isolation';
    el.bootDetail.textContent = 'Reload once or serve with COOP/COEP headers (node serve.mjs).';
    el.bootProgress.hidden = true;
    return;
  }
  await bootEmscriptenRuntime();
}

init();
