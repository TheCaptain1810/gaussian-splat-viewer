# Gaussian Splat Viewer

A web-based viewer for exploring 3D Gaussian splat datasets. The app is built with React, TypeScript, and Vite, and uses Three.js with custom shaders to render thousands of bill-boarded splats with adjustable scale, exposure, and framing.

## Quick start

```bash
npm install
npm run dev
```

The development server starts on `http://localhost:5173`. The app auto-loads the bundled sample dataset and supports hot module reloading while you iterate.

### Production build

```bash
npm run build
npm run preview
```

`npm run build` produces static assets in `dist/`. `npm run preview` serves the production build locally for smoke testing.

## Dataset format

Datasets are JSON files following this shape:

```json
{
  "name": "Example",
  "camera": {
    "position": [0.0, 1.5, 4.0],
    "target": [0.0, 0.5, 0.0]
  },
  "gaussians": [
    {
      "position": [x, y, z],
      "color": [r, g, b],
      "opacity": 0.0 - 1.0,
      "scale": [sigmaX, sigmaY, sigmaZ]
    }
  ]
}
```

All colors are normalized (0–1). Optional `camera` hints are used to seed the orbit controls. Additional properties are ignored safely, making it easy to extend the format downstream.

The repository ships with `public/data/sample-gaussians.json`, a compact 3D blob scene ideal for manual testing.

## Controls

- `Global scale` multiplier to stretch or shrink all splats.
- `Gaussian brightness` adjusts shader exposure for legibility.
- `Background` color picker switches the renderer clear color.
- `Auto-frame` keeps the camera framing in sync with dataset and scale changes; toggle off for manual control.
- `Reframe` button runs the centering logic on demand.
- Dataset info panel summarises count and axis-aligned bounds.

## Implementation notes

- Rendering pipeline lives in `src/components/GaussianSplatViewer.tsx` and uses instanced quads plus a Gaussian falloff fragment shader.
- UI and data management live in `src/App.tsx`, including dataset validation and file loading.
- Sample types for splats are defined in `src/types/gaussian.ts`.

Feel free to extend the loader to custom formats (e.g. `.splat`, `.ply`) or wire a server endpoint—`parseDataset` is the central validation choke point.
