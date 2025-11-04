import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ChangeEvent } from 'react'
import GaussianSplatViewer from './components/GaussianSplatViewer'
import { DatasetParseError, parseJsonDataset, parsePlyDataset, parseSplatDataset } from './utils/datasetParsers'
import type { GaussianDataset, GaussianSplat, Vec3 } from './types/gaussian'
import './App.css'

const SAMPLE_DATASET_PATH = '/data/sample-gaussians.json'
const MAX_RENDERED_GAUSSIANS = 120_000

type LoadState = 'idle' | 'loading' | 'error' | 'ready'

function App() {
  const [dataset, setDataset] = useState<GaussianDataset | undefined>(undefined)
  const [gaussians, setGaussians] = useState<GaussianSplat[]>([])
  const [globalScale, setGlobalScale] = useState(1.0)
  const [background, setBackground] = useState('#05060a')
  const [exposure, setExposure] = useState(1.1)
  const [autoCenter, setAutoCenter] = useState(true)
  const [loadState, setLoadState] = useState<LoadState>('idle')
  const [statusMessage, setStatusMessage] = useState('Load a dataset (.json, .ply, .splat) to begin.')
  const [activeSource, setActiveSource] = useState('Sample Orbiting Blobs')
  const [rawDataset, setRawDataset] = useState<GaussianDataset | undefined>(undefined)
  const [rawSourceLabel, setRawSourceLabel] = useState('Sample Orbiting Blobs')
  const [flipYAxis, setFlipYAxis] = useState(false)
  const [recenterSignal, setRecenterSignal] = useState(0)
  const [renderInfo, setRenderInfo] = useState({ rendered: 0, original: 0 })

  const updateDataset = useCallback((data: GaussianDataset, sourceLabel: string) => {
    const normalizedLabel = sourceLabel.toLowerCase()
    if (normalizedLabel.endsWith('.ply') || normalizedLabel.endsWith('.splat')) {
      setFlipYAxis(true)
    } else if (normalizedLabel.endsWith('.json') || normalizedLabel.includes('sample')) {
      setFlipYAxis(false)
    }

    setRawDataset(data)
    setRawSourceLabel(sourceLabel)
    setActiveSource(sourceLabel)
  }, [])

  const attemptLoad = useCallback(async (path: string, label: string) => {
    setLoadState('loading')
    setStatusMessage(`Loading dataset ${label}...`)
    try {
      const response = await fetch(path)
      if (!response.ok) {
        throw new Error(`Failed to fetch ${label}: ${response.status} ${response.statusText}`)
      }
      const text = await response.text()
      const parsed = parseJsonDataset(text, label)
      updateDataset(parsed, label)
    } catch (error: unknown) {
      console.error(error)
      setLoadState('error')
      if (error instanceof DatasetParseError) {
        setStatusMessage(error.message)
      } else if (error instanceof Error) {
        setStatusMessage(error.message)
      } else {
        setStatusMessage('Unknown error while loading dataset.')
      }
    }
  }, [updateDataset])

  useEffect(() => {
    attemptLoad(SAMPLE_DATASET_PATH, 'Sample Orbiting Blobs')
  }, [attemptLoad])

  useEffect(() => {
    if (!rawDataset) {
      return
    }

    const prepared = prepareDatasetForRender(rawDataset, { flipYAxis })
    setDataset(prepared.dataset)
    setGaussians(prepared.dataset.gaussians)
    setRenderInfo({ rendered: prepared.renderedCount, original: prepared.originalCount })
    setLoadState('ready')

    if (prepared.originalCount > prepared.renderedCount) {
      setStatusMessage(
        `Loaded ${prepared.renderedCount.toLocaleString()} of ${prepared.originalCount.toLocaleString()} splats from ${rawSourceLabel} (downsampled).`
      )
    } else {
      setStatusMessage(`Loaded ${prepared.renderedCount.toLocaleString()} splats from ${rawSourceLabel}.`)
    }

    setRecenterSignal((value) => value + 1)
  }, [rawDataset, rawSourceLabel, flipYAxis])

  const handleFileInput = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      if (!event.target.files?.length) {
        return
      }
      const file = event.target.files[0]
      setLoadState('loading')
      setStatusMessage(`Loading ${file.name}...`)
      try {
        const extension = file.name.split('.').pop()?.toLowerCase()
        let parsed: GaussianDataset

        if (extension === 'ply') {
          const buffer = await file.arrayBuffer()
          parsed = parsePlyDataset(buffer, file.name)
        } else if (extension === 'splat') {
          const buffer = await file.arrayBuffer()
          parsed = parseSplatDataset(buffer, file.name)
        } else {
          const text = await file.text()
          parsed = parseJsonDataset(text, file.name)
        }

        updateDataset(parsed, file.name)
      } catch (error: unknown) {
        console.error(error)
        setLoadState('error')
        if (error instanceof DatasetParseError) {
          setStatusMessage(error.message)
        } else if (error instanceof Error) {
          setStatusMessage(error.message)
        } else {
          setStatusMessage('Unable to read dataset file.')
        }
      } finally {
        event.target.value = ''
      }
    },
    [updateDataset]
  )

  const gaussianStats = useMemo(() => {
    if (!gaussians.length) {
      return { min: [0, 0, 0] as Vec3, max: [0, 0, 0] as Vec3 }
    }
    const min: Vec3 = [...gaussians[0].position]
    const max: Vec3 = [...gaussians[0].position]
    gaussians.forEach((g) => {
      g.position.forEach((value, index) => {
        min[index] = Math.min(min[index], value)
        max[index] = Math.max(max[index], value)
      })
    })
    return { min, max }
  }, [gaussians])

  const statusClass = `status-bar status-${loadState}`

  return (
    <div className="app-shell">
      <aside className="controls-panel">
        <header className="panel-header">
          <h1>Gaussian Splat Viewer</h1>
          <p>Inspect 3D Gaussian splat datasets directly in the browser.</p>
        </header>

        <section className="control-group">
          <label htmlFor="dataset-select">Built-in dataset</label>
          <div className="control-row">
            <select
              id="dataset-select"
              value={activeSource === 'Sample Orbiting Blobs' ? 'sample' : 'custom'}
              onChange={(event) => {
                if (event.target.value === 'sample') {
                  attemptLoad(SAMPLE_DATASET_PATH, 'Sample Orbiting Blobs')
                }
              }}
            >
              <option value="sample">Sample Orbiting Blobs</option>
              <option value="custom" disabled>
                Custom file (use loader below)
              </option>
            </select>
            <button type="button" onClick={() => attemptLoad(SAMPLE_DATASET_PATH, 'Sample Orbiting Blobs')}>
              Reload
            </button>
          </div>
          <small className="help-text">Load your own dataset via JSON, PLY, or SPLAT using the loader below.</small>
        </section>

        <section className="control-group">
          <label htmlFor="dataset-file">Import dataset (.json, .ply, .splat)</label>
          <input
            id="dataset-file"
            type="file"
            accept=".json,.ply,.splat,application/json"
            onChange={handleFileInput}
          />
          <details className="help-details">
            <summary>Supported formats</summary>
            <p>
              JSON expects an object with a <code>gaussians</code> array. PLY loads common Gaussian Splatting exports with vertex
              properties such as <code>x</code>, <code>y</code>, <code>z</code>, <code>f_dc_0</code>-<code>f_dc_2</code>,
              <code>opacity</code>, <code>scale_0</code>-<code>scale_2</code>, and <code>rot_0</code>-<code>rot_3</code>. SPLAT reads the
              binary format produced by Gaussian Splatting training pipelines.
            </p>
            <pre>{`{
  "name": "Example",
  "gaussians": [
    {
      "position": [x, y, z],
      "color": [r, g, b], // 0-1 range
      "opacity": 0-1,
      "scale": [sx, sy, sz]
    }
  ]
}`}</pre>
          </details>
        </section>

        <section className="control-group">
          <label htmlFor="scale-slider">Global scale: {globalScale.toFixed(2)}×</label>
          <input
            id="scale-slider"
            type="range"
            min="0.25"
            max="4"
            step="0.05"
            value={globalScale}
            onChange={(event) => setGlobalScale(Number(event.target.value))}
          />
        </section>

        <section className="control-group">
          <label htmlFor="exposure-slider">Gaussian brightness: {exposure.toFixed(2)}×</label>
          <input
            id="exposure-slider"
            type="range"
            min="0.5"
            max="2.5"
            step="0.05"
            value={exposure}
            onChange={(event) => setExposure(Number(event.target.value))}
          />
        </section>

        <section className="control-group horizontal">
          <label htmlFor="background-color">Background</label>
          <input
            id="background-color"
            type="color"
            value={background}
            onChange={(event) => setBackground(event.target.value)}
          />
          <label className="checkbox">
            <input
              type="checkbox"
              checked={autoCenter}
              onChange={(event) => setAutoCenter(event.target.checked)}
            />
            Auto-frame
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={flipYAxis}
              onChange={(event) => setFlipYAxis(event.target.checked)}
            />
            Flip Y axis
          </label>
          <button type="button" onClick={() => setRecenterSignal((value) => value + 1)}>
            Reframe
          </button>
        </section>

        <section className="metadata">
          <h2>Dataset info</h2>
          {dataset ? (
            <ul>
              <li>
                <strong>Name:</strong> {dataset.name}
              </li>
              <li>
                <strong>Source:</strong> {activeSource}
              </li>
              <li>
                <strong>Splats:</strong> {renderInfo.rendered.toLocaleString()}
                {renderInfo.original > renderInfo.rendered ? (
                  <span className="render-note"> (downsampled from {renderInfo.original.toLocaleString()})</span>
                ) : null}
              </li>
              <li>
                <strong>Bounds:</strong> x [{gaussianStats.min[0].toFixed(2)}, {gaussianStats.max[0].toFixed(2)}], y [{' '}
                {gaussianStats.min[1].toFixed(2)}, {gaussianStats.max[1].toFixed(2)}], z [{gaussianStats.min[2].toFixed(2)}, {' '}
                {gaussianStats.max[2].toFixed(2)}]
              </li>
            </ul>
          ) : (
            <p>No dataset loaded.</p>
          )}
        </section>
      </aside>

      <main className="viewer-panel">
        <GaussianSplatViewer
          key={dataset?.name ?? 'viewer'}
          dataset={dataset}
          gaussians={gaussians}
          globalScale={globalScale}
          background={background}
          exposure={exposure}
          autoCenter={autoCenter}
          recenterSignal={recenterSignal}
        />
        <div className={statusClass} role="status" aria-live="polite">
          {statusMessage}
        </div>
      </main>
    </div>
  )
}

export default App

interface PreparedDataset {
  dataset: GaussianDataset
  renderedCount: number
  originalCount: number
}

interface PrepareOptions {
  flipYAxis: boolean
}

const prepareDatasetForRender = (data: GaussianDataset, options: PrepareOptions): PreparedDataset => {
  const { flipYAxis } = options

  const baseGaussians: GaussianSplat[] = flipYAxis
    ? data.gaussians.map((gaussian) => ({
      ...gaussian,
      position: [gaussian.position[0], -gaussian.position[1], gaussian.position[2]] as Vec3
    }))
    : data.gaussians

  const originalCount = baseGaussians.length

  let finalGaussians = baseGaussians
  if (originalCount > MAX_RENDERED_GAUSSIANS) {
    const stride = Math.ceil(originalCount / MAX_RENDERED_GAUSSIANS)
    const subset: GaussianSplat[] = []
    for (let index = 0; index < originalCount && subset.length < MAX_RENDERED_GAUSSIANS; index += stride) {
      subset.push(baseGaussians[index])
    }
    if (!subset.length) {
      subset.push(baseGaussians[0])
    }
    finalGaussians = subset
  }

  let camera = data.camera
  if (flipYAxis && data.camera) {
    camera = {
      position: [data.camera.position[0], -data.camera.position[1], data.camera.position[2]] as Vec3,
      target: [data.camera.target[0], -data.camera.target[1], data.camera.target[2]] as Vec3
    }
  }

  const datasetChanged = finalGaussians !== data.gaussians || camera !== data.camera
  const preparedDataset: GaussianDataset = datasetChanged
    ? {
      ...data,
      gaussians: finalGaussians,
      camera
    }
    : data

  return {
    dataset: preparedDataset,
    renderedCount: finalGaussians.length,
    originalCount
  }
}
