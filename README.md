# TreeCarve

Design, CAM and GRBL sender in one desktop app, made for small Two Trees CNC machines and diode lasers. Built with Electron and Svelte 5.

> **Built using AI.** The design and photo editing modes use [PhotoCraft](https://github.com/storytold/photocraft) and [VectorCraft](https://github.com/storytold/vectorcraft) by storytold.

> **Status: early.** TreeCarve has been tested against a simulated GRBL controller and a virtual serial port. It has **not** been run on a physical CNC or laser. Stay with your machine and keep a hand near the power switch.

## Screenshots

| Design | Carve |
| --- | --- |
| ![Design tab](docs/screenshots/design.png) | ![Carve tab](docs/screenshots/carve.png) |
| **Laser** | **Machine** |
| ![Laser test grid](docs/screenshots/laser.png) | ![Machine tab with simulator](docs/screenshots/machine.png) |

### Carving previews (simulated)

| V-carved text | 3D model relief |
| --- | --- |
| ![V-carved text](docs/screenshots/text.png) | ![Flower relief](docs/screenshots/flower.png) |
| **Fluted plaque** | **Peg game board** |
| ![Fluted plaque](docs/screenshots/sign.png) | ![Peg board](docs/screenshots/cribbage.png) |

### Homing without endstops

![Homing guide](docs/screenshots/homing.png)

## Features

- **Design:** shapes, pen, point editing, text, boolean operations, align, offset, layers, bitmap trace. Vector and Photo modes open VectorCraft and PhotoCraft.
- **Import:** SVG, EPS, PostScript-based AI, DXF, images, STL, OBJ, 3MF. **Export:** SVG, G-code.
- **Fonts:** bundled, uploaded (TTF, OTF, WOFF, ZIP) or installed from a Dafont window. Check each font's licence.
- **Relief:** images, heightmaps and 3D models, raised or cut out, with optional on-device subject cut-out and depth.
- **Toolpaths:** 3D rough and finish, profile with tabs, pocket, engrave, V-carve, drill, chamfer, fluting, texture, photo V-carve, inlay, keyhole, PCB isolation, tiling for oversized jobs.
- **Guidance:** bit recommendations, coloured preview by bit, pause at bit changes, homing guide, pre-start checklist.
- **Sender:** jog, zero, trace outline, pause and resume, feed and spindle override, start from line, console, touch-plate probing, surface levelling.
- **Laser:** line, fill and photo layers, material test grid, saved materials, kerf, inner cuts first, framing, air assist, rotary.
- **Workshop:** job log and cost, bit wear reminders, camera alignment.

## Run from source

Needs Node.js 22 LTS or newer.

```bash
git clone https://github.com/BPConcats/treecarve.git
cd treecarve
npm install
npm run dev
```

No machine yet? Choose the **Simulator** port on the Machine tab.

On Linux, serial access needs `sudo usermod -aG dialout $USER`, then log out and back in. On Windows, install the CH340 USB driver if no port appears.

## Releases

No prebuilt downloads are published yet. Build an installer on the system you are targeting:

```bash
npm run dist    # output in release/
```

| Built on | Output | Status |
| --- | --- | --- |
| Linux | `.AppImage` | Builds and starts |
| Windows | `.exe` installer | Untested |
| macOS | `.dmg` | Untested |

Installers are unsigned, so your system may warn you. There is no auto-update.

To cut a release: run both test commands, `npm version patch` (or `minor`), `npm run dist`, `git push --follow-tags`, then attach the installer to a GitHub release.

## Implementation

| Path | What it does |
| --- | --- |
| `electron/` | Main process: serial port, files, fonts, photo models, embedded studios |
| `src/ui/` | Svelte 5 interface; paper.js canvas, three.js preview |
| `src/core/job.js`, `cam.js` | Toolpath generation (run in a web worker) and cut simulation |
| `src/core/gcode.js` | GRBL 1.1 G-code output and estimates |
| `src/core/grbl.js` | Character-counting streamer with bit-change pause |
| `src/core/simgrbl.js` | Simulated controller |
| `src/core/laser.js`, `shop.js` | Laser layers, kerf, rotary, job cost |

The window reaches the computer only through the bridge in `electron/preload.cjs`.

PhotoCraft 0.24.6 and VectorCraft 0.25.3 (MIT OR Apache-2.0) are their official web builds, unmodified. Each is downloaded on first use, checksum verified, then runs offline. The optional photo models (Silueta and Depth Anything V2 Small, 144 MB) download the same way.

## Tests

```bash
npm test                  # carving engine and GRBL driver
npm run test:e2e          # drives the real app with Playwright
node e2e/serial.e2e.js    # serial layer (Linux/macOS, needs Python)
```

## Your first carve (no endstops)

1. **Design:** set stock size and material, then add shapes, text or an image.
2. **Carve:** press **Recommend bits and passes**, then **Calculate toolpaths**.
3. **Machine:** connect.
4. Load the first bit, open the **Homing guide**, and set X0, Y0 and Z0.
5. **Trace outline** with the spindle off and check for clamps.
6. Switch on the spindle and press **Start carving**.
7. At a bit change, swap the bit, set Z only, then continue.

For the very first run, carve in the air with Z0 well above the stock.

## Limits

- The on-screen Stop button is not an emergency stop. Pause leaves the spindle spinning.
- Feeds and depths are starting points, not guarantees.
- EPS import reads paths only, so convert text to outlines first.
- Rotary works for laser jobs only. No automatic tool changer or two-sided jobs.
- Rotary, camera alignment and laser offset are untested on hardware.
