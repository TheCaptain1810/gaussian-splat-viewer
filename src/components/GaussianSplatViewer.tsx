import { memo, useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { GaussianDataset, GaussianSplat, Vec3 } from '../types/gaussian'

export interface GaussianSplatViewerProps {
    dataset?: GaussianDataset
    gaussians: GaussianSplat[]
    globalScale: number
    background: string
    exposure: number
    autoCenter: boolean
    recenterSignal: number
}

const clampOpacity = (value: number) => Math.max(0, Math.min(1.5, value))

const GAUSSIAN_PLANE_EXTENT = 3.0

const GaussianSplatViewer = memo(
    ({ dataset, gaussians, globalScale, background, exposure, autoCenter, recenterSignal }: GaussianSplatViewerProps) => {
        const containerRef = useRef<HTMLDivElement | null>(null)
        const rendererRef = useRef<THREE.WebGLRenderer | null>(null)
        const sceneRef = useRef<THREE.Scene | null>(null)
        const cameraRef = useRef<THREE.PerspectiveCamera | null>(null)
        const controlsRef = useRef<OrbitControls | null>(null)
        const meshRef = useRef<THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial> | null>(null)
        const requestRef = useRef<number | null>(null)
        const gridRef = useRef<THREE.GridHelper | null>(null)
        const axesRef = useRef<THREE.AxesHelper | null>(null)
        const initialBackgroundRef = useRef(background)
        const initialExposureRef = useRef(exposure)

        const splatMesh = useMemo(() => {
            if (!gaussians.length) {
                return null
            }

            const basePlane = new THREE.PlaneGeometry(GAUSSIAN_PLANE_EXTENT, GAUSSIAN_PLANE_EXTENT, 1, 1)
            const geometry = new THREE.InstancedBufferGeometry()
            geometry.index = basePlane.index
            geometry.attributes.position = basePlane.attributes.position

            const count = gaussians.length
            geometry.instanceCount = count

            const centers = new Float32Array(count * 3)
            const scales = new Float32Array(count * 3)
            const colors = new Float32Array(count * 3)
            const opacities = new Float32Array(count)

            gaussians.forEach((splat, i) => {
                const center = splat.position
                const scale = splat.scale
                const color = splat.color
                centers.set(center, i * 3)
                scales.set(scale, i * 3)
                colors.set(color, i * 3)
                opacities[i] = clampOpacity(splat.opacity ?? 1)
            })

            geometry.setAttribute('instanceCenter', new THREE.InstancedBufferAttribute(centers, 3))
            geometry.setAttribute('instanceScale', new THREE.InstancedBufferAttribute(scales, 3))
            geometry.setAttribute('instanceColor', new THREE.InstancedBufferAttribute(colors, 3))
            geometry.setAttribute('instanceOpacity', new THREE.InstancedBufferAttribute(opacities, 1))

            const material = new THREE.ShaderMaterial({
                transparent: true,
                depthTest: true,
                depthWrite: false,
                blending: THREE.CustomBlending,
                blendSrc: THREE.SrcAlphaFactor,
                blendDst: THREE.OneMinusSrcAlphaFactor,
                blendEquation: THREE.AddEquation,
                uniforms: {
                    uGlobalScale: { value: globalScale },
                    uExposure: { value: exposure }
                },
                vertexShader: /* glsl */ `
          attribute vec3 instanceCenter;
          attribute vec3 instanceScale;
          attribute vec3 instanceColor;
          attribute float instanceOpacity;

          uniform float uGlobalScale;

          varying vec3 vColor;
          varying float vOpacity;
          varying vec2 vLocal;

          void main() {
            vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
            vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

            vec2 local = position.xy; // Normalised quad coordinates (-extent/2 -> extent/2)
            vec2 scaled = local * instanceScale.xy * uGlobalScale;
            vec3 worldPos = instanceCenter + right * scaled.x + up * scaled.y;
            vec4 mvPosition = viewMatrix * vec4(worldPos, 1.0);

            gl_Position = projectionMatrix * mvPosition;

            vColor = instanceColor;
            vOpacity = instanceOpacity;
            vLocal = local;
          }
        `,
                fragmentShader: /* glsl */ `
          precision highp float;

          varying vec3 vColor;
          varying float vOpacity;
          varying vec2 vLocal;

          uniform float uGlobalScale;
          uniform float uExposure;

          void main() {
            float radiusSq = dot(vLocal, vLocal);
            float gaussian = exp(-0.5 * radiusSq);
            float alpha = gaussian * vOpacity;
            if (alpha < 0.01) {
              discard;
            }

            vec3 color = vColor * gaussian * uExposure;
            gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
          }
        `
            })

            basePlane.dispose()

            return { geometry, material }
        }, [gaussians, globalScale, exposure])

        const bounds = useMemo(() => {
            if (!gaussians.length) {
                return null
            }
            return computeBounds(gaussians, globalScale)
        }, [gaussians, globalScale])

        useEffect(() => {
            const container = containerRef.current
            if (!container) {
                return
            }

            const scene = new THREE.Scene()
            sceneRef.current = scene
            scene.background = new THREE.Color(initialBackgroundRef.current)

            const width = container.clientWidth || container.offsetWidth || 640
            const height = container.clientHeight || container.offsetHeight || 480

            const camera = new THREE.PerspectiveCamera(60, width / height, 0.01, 100)
            camera.position.set(0, 0, 5)
            cameraRef.current = camera

            const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
            renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
            renderer.setSize(width, height)
            renderer.outputColorSpace = THREE.SRGBColorSpace
            renderer.toneMapping = THREE.ACESFilmicToneMapping
            renderer.toneMappingExposure = initialExposureRef.current
            rendererRef.current = renderer

            container.appendChild(renderer.domElement)

            const controls = new OrbitControls(camera, renderer.domElement)
            controls.enableDamping = true
            controlsRef.current = controls

            const grid = new THREE.GridHelper(20, 20, 0x444444, 0x222222)
            scene.add(grid)
            gridRef.current = grid

            const axes = new THREE.AxesHelper(1.5)
            scene.add(axes)
            axesRef.current = axes

            const resize = () => {
                if (!rendererRef.current || !cameraRef.current || !containerRef.current) {
                    return
                }
                const { clientWidth, clientHeight } = containerRef.current
                cameraRef.current.aspect = clientWidth / Math.max(clientHeight, 1)
                cameraRef.current.updateProjectionMatrix()
                rendererRef.current.setSize(clientWidth, clientHeight)
            }

            window.addEventListener('resize', resize)

            const renderLoop = () => {
                if (!rendererRef.current || !sceneRef.current || !cameraRef.current) {
                    return
                }
                controlsRef.current?.update()
                rendererRef.current.render(sceneRef.current, cameraRef.current)
                requestRef.current = requestAnimationFrame(renderLoop)
            }

            renderLoop()

            return () => {
                if (requestRef.current) {
                    cancelAnimationFrame(requestRef.current)
                }
                window.removeEventListener('resize', resize)
                controls.dispose()
                scene.remove(grid)
                scene.remove(axes)
                gridRef.current = null
                axesRef.current = null
                grid.geometry.dispose()
                if (Array.isArray(grid.material)) {
                    grid.material.forEach((material) => material.dispose())
                } else {
                    grid.material.dispose()
                }
                axes.geometry?.dispose()
                if (Array.isArray(axes.material)) {
                    axes.material.forEach((material) => material.dispose())
                } else {
                    axes.material.dispose()
                }
                scene.clear()
                renderer.dispose()
                container.removeChild(renderer.domElement)
            }
        }, [])

        useEffect(() => {
            if (sceneRef.current) {
                sceneRef.current.background = new THREE.Color(background)
            }
            if (rendererRef.current) {
                rendererRef.current.toneMappingExposure = exposure
            }
        }, [background, exposure])

        useEffect(() => {
            if (!sceneRef.current) {
                return
            }

            const scene = sceneRef.current

            if (meshRef.current) {
                scene.remove(meshRef.current)
                meshRef.current.geometry.dispose()
                meshRef.current.material.dispose()
                meshRef.current = null
            }

            if (!splatMesh) {
                return
            }

            const mesh = new THREE.Mesh(splatMesh.geometry, splatMesh.material)
            mesh.frustumCulled = false
            scene.add(mesh)
            meshRef.current = mesh

            return () => {
                if (meshRef.current) {
                    scene.remove(meshRef.current)
                    meshRef.current.geometry.dispose()
                    meshRef.current.material.dispose()
                    meshRef.current = null
                }
            }
        }, [splatMesh])

        useEffect(() => {
            const grid = gridRef.current
            const axes = axesRef.current

            if (!grid && !axes) {
                return
            }

            if (!bounds) {
                if (grid) {
                    grid.position.set(0, 0, 0)
                }
                if (axes) {
                    axes.position.set(0, 0, 0)
                    axes.scale.set(1.5, 1.5, 1.5)
                }
                return
            }

            if (grid) {
                grid.position.set(bounds.center[0], bounds.min[1], bounds.center[2])
            }

            if (axes) {
                axes.position.set(bounds.center[0], bounds.center[1], bounds.center[2])
                const axisScale = Math.max(bounds.radius * 0.2, 1.5)
                axes.scale.set(axisScale, axisScale, axisScale)
            }
        }, [bounds, globalScale])

        useEffect(() => {
            if (!autoCenter || !bounds || !cameraRef.current || !controlsRef.current) {
                return
            }

            void recenterSignal

            const { center, radius } = bounds
            const camera = cameraRef.current
            const controls = controlsRef.current

            const target: Vec3 = dataset?.camera?.target ?? center
            controls.target.set(target[0], target[1], target[2])

            const distance = radius / Math.sin((camera.fov * (Math.PI / 180)) / 2)
            const direction = new THREE.Vector3().subVectors(camera.position, controls.target).normalize()
            if (dataset?.camera) {
                camera.position.set(dataset.camera.position[0], dataset.camera.position[1], dataset.camera.position[2])
            } else {
                camera.position.set(
                    center[0] + direction.x * distance,
                    center[1] + direction.y * distance,
                    center[2] + direction.z * distance
                )
            }
            controls.update()
        }, [dataset, autoCenter, bounds, recenterSignal])

        return <div ref={containerRef} className="viewer-canvas" />
    }
)

GaussianSplatViewer.displayName = 'GaussianSplatViewer'

interface BoundsInfo {
    center: Vec3
    radius: number
    min: Vec3
    max: Vec3
}

const computeBounds = (gaussians: GaussianSplat[], scale: number): BoundsInfo => {
    const count = gaussians.length
    const sum: Vec3 = [0, 0, 0]
    const min: Vec3 = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
    const max: Vec3 = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]

    gaussians.forEach((g) => {
        sum[0] += g.position[0]
        sum[1] += g.position[1]
        sum[2] += g.position[2]
        for (let axis = 0; axis < 3; axis += 1) {
            min[axis] = Math.min(min[axis], g.position[axis])
            max[axis] = Math.max(max[axis], g.position[axis])
        }
    })

    const center: Vec3 = [sum[0] / count, sum[1] / count, sum[2] / count]
    let radius = 1

    gaussians.forEach((g) => {
        const dx = g.position[0] - center[0]
        const dy = g.position[1] - center[1]
        const dz = g.position[2] - center[2]
        const distance = Math.sqrt(dx * dx + dy * dy + dz * dz)
        const maxScale = Math.max(g.scale[0], g.scale[1], g.scale[2]) * scale * (GAUSSIAN_PLANE_EXTENT * 0.5)
        radius = Math.max(radius, distance + maxScale)
        min[0] = Math.min(min[0], g.position[0] - maxScale)
        min[1] = Math.min(min[1], g.position[1] - maxScale)
        min[2] = Math.min(min[2], g.position[2] - maxScale)
        max[0] = Math.max(max[0], g.position[0] + maxScale)
        max[1] = Math.max(max[1], g.position[1] + maxScale)
        max[2] = Math.max(max[2], g.position[2] + maxScale)
    })

    return { center, radius, min, max }
}

export default GaussianSplatViewer
