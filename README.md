# PPSSPP WebAssembly (`v1.20.4-5653-gcac5340fd5`)

Browser port of **PPSSPP** compiled to WebAssembly with Emscripten (`-pthread`, SIMD128, WebGL 2, SDL3), paired with a custom web frontend, persistent browser Memory Stick storage (`OPFS` with IndexedDB fallback), three-mode game importing, and crash/freeze recovery controls.

**Live GitHub Pages site:** https://lucas222111.github.io/ppsspp-wasm/

## Features

- **Real PSP Emulation in WebAssembly**: Runs `PPSSPPSDL` compiled to WebAssembly (`PPSSPPSDL.js`, `PPSSPPSDL.wasm`, `PPSSPPSDL.data`) with WebGL 2 rendering, audio output, save states, and preloaded `assets/`.
- **GitHub Pages `SharedArrayBuffer` Support**: Includes [`web/coi-serviceworker.js`](web/coi-serviceworker.js) so static hosts without custom HTTP headers still provide `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` required by WebAssembly pthreads.
- **Three-Mode Game & Firmware Import**:
  - **Boot instantly** — Writes into `/games` and launches right away.
  - **Install in PPSSPP** — Installs into PPSSPP Games (`/games`) and Quick Library without booting.
  - **Install in System Menu (XMB)** — Places `.pbp` packages and folders into `ms0:/PSP/GAME/<Name>/EBOOT.PBP`, disc images (`.iso`, `.cso`, `.chd`) into `ms0:/ISO/`, and PSP official firmware updaters (`MSTKUPDATE` `.pbp`) into `PSP/GAME/UPDATE/EBOOT.PBP`.
- **System Menu (XMB) & Memory Stick Explorer**: Launch installed XMB firmware directly from the toolbar (`XMB`), mount ISO/CSO discs in XMB (`In XMB`), and browse/import/export files across `/games`, `PSP/GAME`, `ISO`, `PSP/SAVEDATA`, `PSP/PPSSPP_STATE`, `PSP/NAND`, `PSP/CHEATS`, and `PSP/TEXTURES`.
- **Responsive Recovery Controls**: Bounded main-loop time slices, main-thread `Atomics.wait` guards, WebAssembly/worker trap listeners, **Pause**, **Reset**, **Menu**, **Hard Reset**, and the on-page crash recovery banner prevent browser-tab lockups on invalid or misbehaving ROMs.
- **Bundled Test Homebrew**: Includes `celshading.pbp`, `cube.cso`, `cube.iso`, `HelloWorldPSP.pbp`, and `minifire.pbp` under `samples/`.

## Run Locally

Requires Node.js (v18+ recommended). [`serve.mjs`](serve.mjs) serves `web/` and `samples/` with native `COOP`/`COEP`/`CORP` headers:

```sh
node serve.mjs --port 8080
```

Then open `http://127.0.0.1:8080/` in Chrome, Edge, or Firefox.

## Repository Layout

```text
.
├── .github/workflows/deploy-pages.yml   # GitHub Actions Pages deployment workflow
├── build-wasm.ps1                       # Windows CMake/Ninja Emscripten build script
├── serve.mjs                            # Local Node static server with COOP/COEP headers
├── patches/
│   ├── ppsspp-wasm.patch                # Emscripten + JS bridge + crash/XMB patch vs upstream PPSSPP
│   └── aemu_postoffice-wasm.patch       # Socket/thread portability patch for ext/aemu_postoffice
├── ppsspp-src/                          # Upstream PPSSPP submodule pinned at cac5340fd5
├── samples/                             # Bundled test homebrew + static manifest.json
└── web/
    ├── index.html                       # Emulator workspace, dialogs, and virtual pad UI
    ├── app.js                           # Emscripten loader, OPFS sync, 3-mode import, crash recovery
    ├── opfs.js                          # OPFS / IndexedDB Memory Stick persistence helpers
    ├── styles.css                       # Responsive 16:9 stage & layout styles
    ├── coi-serviceworker.js             # Static-host COOP/COEP Service Worker bridge
    └── wasm/                            # Prebuilt PPSSPPSDL.{js,wasm,data}
```

## Building WASM from Source (Windows)

`ppsspp-src` tracks upstream PPSSPP at commit `cac5340fd5`. After cloning recursively, apply the patches and build with Emscripten:

```powershell
git submodule update --init --recursive
git -C ppsspp-src apply ../patches/ppsspp-wasm.patch
git -C ppsspp-src/ext/aemu_postoffice apply ../../../patches/aemu_postoffice-wasm.patch

# Requires Emscripten SDK (tested with emsdk 5.0.7), CMake, and Ninja
./build-wasm.ps1
```

`build-wasm.ps1` compiles into `build-wasm/` and copies `PPSSPPSDL.js`, `PPSSPPSDL.wasm`, and `PPSSPPSDL.data` into `web/wasm/`.

## GitHub Pages Deployment

Pushes to `main` automatically run [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml), assembling `web/` + `samples/` into `dist/` with `.nojekyll` and deploying via `actions/deploy-pages`.

## License & Credits

Built on upstream [PPSSPP](https://github.com/hrydgard/ppsspp) by Henrik Rydgård and contributors (GPL 2.0+).

## Where to Get ROMS Unblocked?

This link is my personal drive with a few roms on it. (currently 1)
https://drive.google.com/drive/folders/1Ag8hx5a5gN46u5A-N68H-QC_kjO11y3p?usp=sharing
