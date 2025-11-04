import type {
  GaussianDataset,
  GaussianSplat,
  Vec3,
  Vec4,
} from "../types/gaussian";

export class DatasetParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatasetParseError";
  }
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);
const sigmoid = (value: number) => 1 / (1 + Math.exp(-value));

const isVecN = (value: unknown, length: number): value is number[] =>
  Array.isArray(value) &&
  value.length === length &&
  value.every((component) => Number.isFinite(component));

const clampColor = (value: number[]): Vec3 => [
  clamp(value[0], 0, 1),
  clamp(value[1], 0, 1),
  clamp(value[2], 0, 1),
];

const coerceGaussianArray = (
  value: number[],
  messagePrefix: string
): [Vec3, Vec3, Vec3, number, Vec4 | undefined] => {
  if (value.length < 10) {
    throw new DatasetParseError(
      `${messagePrefix} has too few numeric entries.`
    );
  }
  const position: Vec3 = [value[0], value[1], value[2]];
  const color: Vec3 = [value[3], value[4], value[5]];
  const scale: Vec3 = [value[6], value[7], value[8]];
  const opacity = value[9];
  const rotation =
    value.length >= 14
      ? ([value[10], value[11], value[12], value[13]] as Vec4)
      : undefined;
  return [position, color, scale, opacity, rotation];
};

const normalizeDataset = (
  value: unknown,
  sourceLabel: string
): GaussianDataset => {
  if (!value || typeof value !== "object") {
    throw new DatasetParseError("Dataset root must be an object.");
  }

  const record = value as Record<string, unknown>;
  const name =
    typeof record.name === "string" && record.name.trim()
      ? record.name.trim()
      : sourceLabel;

  if (!Array.isArray(record.gaussians) || record.gaussians.length === 0) {
    throw new DatasetParseError(
      'Dataset requires a non-empty "gaussians" array.'
    );
  }

  const gaussians: GaussianSplat[] = record.gaussians.map((entry, index) => {
    if (Array.isArray(entry)) {
      const [position, color, scale, opacity, rotation] = coerceGaussianArray(
        entry,
        `Gaussian ${index}`
      );
      return {
        position,
        color: clampColor(color),
        scale,
        opacity: clamp(opacity, 0, 1.5),
        rotation,
      };
    }

    if (!entry || typeof entry !== "object") {
      throw new DatasetParseError(`Gaussian ${index} must be an object.`);
    }

    const gaussian = entry as Record<string, unknown>;

    if (!isVecN(gaussian.position, 3)) {
      throw new DatasetParseError(
        `Gaussian ${index} is missing position [x, y, z].`
      );
    }

    if (!isVecN(gaussian.color, 3)) {
      throw new DatasetParseError(
        `Gaussian ${index} is missing color [r, g, b].`
      );
    }

    if (!isVecN(gaussian.scale, 3)) {
      throw new DatasetParseError(
        `Gaussian ${index} is missing scale [sx, sy, sz].`
      );
    }

    const opacityRaw = gaussian.opacity;
    const rotationRaw = gaussian.rotation;

    return {
      position: gaussian.position as Vec3,
      color: clampColor(gaussian.color as number[]),
      scale: gaussian.scale as Vec3,
      opacity: typeof opacityRaw === "number" ? clamp(opacityRaw, 0, 1.5) : 1,
      rotation: isVecN(rotationRaw, 4) ? (rotationRaw as Vec4) : undefined,
    };
  });

  let camera: GaussianDataset["camera"] | undefined;
  if (record.camera && typeof record.camera === "object") {
    const cameraRecord = record.camera as Record<string, unknown>;
    if (isVecN(cameraRecord.position, 3) && isVecN(cameraRecord.target, 3)) {
      camera = {
        position: cameraRecord.position as Vec3,
        target: cameraRecord.target as Vec3,
      };
    }
  }

  return { name, gaussians, camera };
};

export const parseJsonDataset = (
  text: string,
  sourceLabel: string
): GaussianDataset => {
  try {
    const json = JSON.parse(text);
    return normalizeDataset(json, sourceLabel);
  } catch (error) {
    if (error instanceof DatasetParseError) {
      throw error;
    }
    const reason =
      error instanceof Error ? error.message : "Unknown JSON parse error.";
    throw new DatasetParseError(reason);
  }
};

interface PlyProperty {
  name: string;
  type: string;
}

const END_HEADER = new TextEncoder().encode("end_header");

const findPattern = (bytes: Uint8Array, pattern: Uint8Array, limit: number) => {
  outer: for (let index = 0; index <= limit - pattern.length; index += 1) {
    for (let offset = 0; offset < pattern.length; offset += 1) {
      if (bytes[index + offset] !== pattern[offset]) {
        continue outer;
      }
    }
    return index;
  }
  return -1;
};

const decodeHeader = (
  bytes: Uint8Array
): { header: string; dataOffset: number } => {
  const limit = Math.min(bytes.length, 1024 * 1024);
  const endIndex = findPattern(bytes, END_HEADER, limit);
  if (endIndex === -1) {
    throw new DatasetParseError(
      'PLY header is missing "end_header" terminator.'
    );
  }

  const endHeaderExclusive = endIndex + END_HEADER.length;
  let dataOffset = endHeaderExclusive;
  while (
    dataOffset < bytes.length &&
    (bytes[dataOffset] === 10 || bytes[dataOffset] === 13)
  ) {
    dataOffset += 1;
  }

  const headerBytes = bytes.slice(0, endHeaderExclusive);
  const header = new TextDecoder().decode(headerBytes);

  return { header, dataOffset };
};

const parseHeader = (headerText: string) => {
  const lines = headerText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines[0] !== "ply") {
    throw new DatasetParseError('PLY header must start with "ply".');
  }

  const formatLine = lines.find((line) => line.startsWith("format "));
  if (!formatLine) {
    throw new DatasetParseError("PLY header is missing format declaration.");
  }
  const [, format, version] = formatLine.split(/\s+/);
  if (version !== "1.0") {
    throw new DatasetParseError(`Unsupported PLY format version "${version}".`);
  }
  if (format !== "ascii" && format !== "binary_little_endian") {
    throw new DatasetParseError(
      `Unsupported PLY format "${format}". Only ascii and binary_little_endian are supported.`
    );
  }

  const vertexLineIndex = lines.findIndex((line) =>
    line.startsWith("element vertex ")
  );
  if (vertexLineIndex === -1) {
    throw new DatasetParseError(
      'PLY header is missing "element vertex" declaration.'
    );
  }
  const vertexParts = lines[vertexLineIndex].split(/\s+/);
  const vertexCount = Number.parseInt(vertexParts[2] ?? "", 10);
  if (!Number.isFinite(vertexCount) || vertexCount <= 0) {
    throw new DatasetParseError("PLY vertex count must be a positive integer.");
  }

  const properties: PlyProperty[] = [];
  for (let index = vertexLineIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.startsWith("element ") || line === "end_header") {
      break;
    }
    if (line.startsWith("property ")) {
      const parts = line.split(/\s+/);
      if (parts.length >= 3 && parts[1] !== "list") {
        properties.push({ type: parts[1], name: parts[2] });
      }
    }
  }

  if (!properties.length) {
    throw new DatasetParseError("PLY file declares no vertex properties.");
  }

  return { format, vertexCount, properties };
};

export const parsePlyDataset = (
  buffer: ArrayBuffer,
  sourceLabel: string
): GaussianDataset => {
  const bytes = new Uint8Array(buffer);
  const { header, dataOffset } = decodeHeader(bytes);
  const { format, vertexCount, properties } = parseHeader(header);

  const gaussians: GaussianSplat[] = [];

  if (format === "ascii") {
    const textBody = new TextDecoder().decode(bytes.slice(dataOffset));
    const lines = textBody
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    if (lines.length < vertexCount) {
      throw new DatasetParseError(
        "PLY ASCII body has fewer lines than declared vertices."
      );
    }

    for (let i = 0; i < vertexCount; i += 1) {
      const parts = lines[i].split(/\s+/);
      if (parts.length < properties.length) {
        throw new DatasetParseError(
          `PLY vertex ${i} has insufficient components.`
        );
      }
      const values = parts
        .slice(0, properties.length)
        .map((part) => Number.parseFloat(part));
      if (values.some((value) => Number.isNaN(value))) {
        throw new DatasetParseError(
          `PLY vertex ${i} has invalid numeric data.`
        );
      }
      gaussians.push(buildGaussianFromPropertyMap(values, properties, i));
    }
  } else {
    const view = new DataView(buffer, dataOffset);
    let offset = 0;
    for (let i = 0; i < vertexCount; i += 1) {
      const values: number[] = [];
      for (const property of properties) {
        const { value, nextOffset } = readBinaryValue(
          view,
          offset,
          property.type
        );
        offset = nextOffset;
        values.push(value);
      }
      gaussians.push(buildGaussianFromPropertyMap(values, properties, i));
    }
  }

  return { name: sourceLabel, gaussians };
};

const buildGaussianFromPropertyMap = (
  values: number[],
  properties: PlyProperty[],
  index: number
): GaussianSplat => {
  const propMap = new Map<string, number>();
  properties.forEach((property, propertyIndex) => {
    propMap.set(property.name, values[propertyIndex]);
  });

  const position: Vec3 = [
    expectNumber(propMap, "x", index),
    expectNumber(propMap, "y", index),
    expectNumber(propMap, "z", index),
  ];

  let color: Vec3 | undefined;
  if (propMap.has("red") && propMap.has("green") && propMap.has("blue")) {
    color = [
      normalizeColor(propMap.get("red")!),
      normalizeColor(propMap.get("green")!),
      normalizeColor(propMap.get("blue")!),
    ];
  } else if (
    propMap.has("f_dc_0") &&
    propMap.has("f_dc_1") &&
    propMap.has("f_dc_2")
  ) {
    color = [
      sigmoid(propMap.get("f_dc_0")!),
      sigmoid(propMap.get("f_dc_1")!),
      sigmoid(propMap.get("f_dc_2")!),
    ];
  } else {
    color = [0.9, 0.9, 0.9];
  }

  let opacity = 1;
  if (propMap.has("opacity")) {
    opacity = sigmoid(propMap.get("opacity")!);
  } else if (propMap.has("alpha")) {
    opacity = normalizeColor(propMap.get("alpha")!);
  }

  const scale: Vec3 = [1, 1, 1];
  if (
    propMap.has("scale_0") &&
    propMap.has("scale_1") &&
    propMap.has("scale_2")
  ) {
    scale[0] = Math.exp(propMap.get("scale_0")!);
    scale[1] = Math.exp(propMap.get("scale_1")!);
    scale[2] = Math.exp(propMap.get("scale_2")!);
  } else if (
    propMap.has("scaleX") &&
    propMap.has("scaleY") &&
    propMap.has("scaleZ")
  ) {
    scale[0] = Math.max(propMap.get("scaleX")!, 1e-3);
    scale[1] = Math.max(propMap.get("scaleY")!, 1e-3);
    scale[2] = Math.max(propMap.get("scaleZ")!, 1e-3);
  }

  let rotation: Vec4 | undefined;
  if (
    propMap.has("rot_0") &&
    propMap.has("rot_1") &&
    propMap.has("rot_2") &&
    propMap.has("rot_3")
  ) {
    rotation = [
      propMap.get("rot_0")!,
      propMap.get("rot_1")!,
      propMap.get("rot_2")!,
      propMap.get("rot_3")!,
    ];
  }

  return {
    position,
    color,
    scale,
    opacity: clamp(opacity, 0, 1.5),
    rotation,
  };
};

const expectNumber = (
  map: Map<string, number>,
  name: string,
  index: number
) => {
  if (!map.has(name)) {
    throw new DatasetParseError(
      `PLY vertex ${index} is missing property "${name}".`
    );
  }
  const value = map.get(name)!;
  if (!Number.isFinite(value)) {
    throw new DatasetParseError(
      `PLY vertex ${index} has non-finite value for "${name}".`
    );
  }
  return value;
};

const normalizeColor = (value: number) => {
  if (value > 1) {
    return clamp(value / 255, 0, 1);
  }
  return clamp(value, 0, 1);
};

const readBinaryValue = (
  view: DataView,
  offset: number,
  type: string
): { value: number; nextOffset: number } => {
  switch (type) {
    case "float":
    case "float32":
      return { value: view.getFloat32(offset, true), nextOffset: offset + 4 };
    case "double":
    case "float64":
      return { value: view.getFloat64(offset, true), nextOffset: offset + 8 };
    case "uchar":
    case "uint8":
      return { value: view.getUint8(offset), nextOffset: offset + 1 };
    case "char":
    case "int8":
      return { value: view.getInt8(offset), nextOffset: offset + 1 };
    case "ushort":
    case "uint16":
      return { value: view.getUint16(offset, true), nextOffset: offset + 2 };
    case "short":
    case "int16":
      return { value: view.getInt16(offset, true), nextOffset: offset + 2 };
    case "uint":
    case "uint32":
      return { value: view.getUint32(offset, true), nextOffset: offset + 4 };
    case "int":
    case "int32":
      return { value: view.getInt32(offset, true), nextOffset: offset + 4 };
    default:
      throw new DatasetParseError(`Unsupported PLY property type "${type}".`);
  }
};

export const parseSplatDataset = (
  buffer: ArrayBuffer,
  sourceLabel: string
): GaussianDataset => {
  if (buffer.byteLength < 8) {
    throw new DatasetParseError("SPLAT file is too small to contain data.");
  }

  const headerView = new DataView(buffer, 0, 4);
  const count = headerView.getUint32(0, true);
  if (!Number.isFinite(count) || count <= 0) {
    throw new DatasetParseError("SPLAT file declares an invalid point count.");
  }

  const floatArray = new Float32Array(buffer, 4);
  if (floatArray.length % count !== 0) {
    throw new DatasetParseError(
      "SPLAT file payload length does not match declared count."
    );
  }

  const stride = floatArray.length / count;
  if (!Number.isInteger(stride) || stride < 11) {
    throw new DatasetParseError(`Unsupported SPLAT record stride (${stride}).`);
  }

  const featureCount = stride - 11;
  if (featureCount < 3) {
    throw new DatasetParseError(
      "SPLAT file does not contain enough feature coefficients for color reconstruction."
    );
  }

  const gaussians: GaussianSplat[] = new Array(count);

  for (let index = 0; index < count; index += 1) {
    const base = index * stride;
    const position: Vec3 = [
      floatArray[base],
      floatArray[base + 1],
      floatArray[base + 2],
    ];

    const color: Vec3 = [
      sigmoid(floatArray[base + 3]),
      sigmoid(floatArray[base + 4]),
      sigmoid(floatArray[base + 5]),
    ];

    const featureStart = base + 3;
    const opacityIndex = featureStart + featureCount;
    const scaleIndex = opacityIndex + 1;
    const rotationIndex = scaleIndex + 3;

    const opacity = sigmoid(floatArray[opacityIndex]);
    const scale: Vec3 = [
      Math.exp(floatArray[scaleIndex]),
      Math.exp(floatArray[scaleIndex + 1]),
      Math.exp(floatArray[scaleIndex + 2]),
    ];

    const rotation: Vec4 = [
      floatArray[rotationIndex],
      floatArray[rotationIndex + 1],
      floatArray[rotationIndex + 2],
      floatArray[rotationIndex + 3],
    ];

    gaussians[index] = {
      position,
      color,
      opacity: clamp(opacity, 0, 1.5),
      scale,
      rotation,
    };
  }

  return { name: sourceLabel, gaussians };
};
