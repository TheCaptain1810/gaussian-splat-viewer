export type Vec3 = [number, number, number];
export type Vec4 = [number, number, number, number];

export interface GaussianSplat {
  /** Center of the Gaussian in world space (meters). */
  position: Vec3;
  /** RGB color with components between 0 and 1. */
  color: Vec3;
  /** Opacity in [0, 1]; values >1 are clamped. */
  opacity: number;
  /** Per-axis standard deviation in world units. */
  scale: Vec3;
  /** Optional orientation as a quaternion [x, y, z, w]. */
  rotation?: Vec4;
}

export interface GaussianDataset {
  name: string;
  gaussians: GaussianSplat[];
  /** Optional camera suggestion { position, target }. */
  camera?: {
    position: Vec3;
    target: Vec3;
  };
}
