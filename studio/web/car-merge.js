// Building a car's geometry, shared by the page (vehicle.js) and the
// background builder (car-worker.js): merge the model's parts into a few
// batches, and pack a merged car into plain arrays that can move between the
// two (and unpack it again) without changing a single value.
import * as T from "./vendor/three.module.min.js";

// The body paint. The page adds its colour and sweep shader (vehicle.js).
export function paintMaterial() {
  return new T.MeshPhysicalMaterial({
    clearcoatRoughness: 0.145,
    side: T.DoubleSide,
  });
}

// Merge a model's built parts (model.build) into one mesh per finish and
// selectable region. Returns { car, materials }.
export function mergeCar(built) {
  // Batch stationary geometry by finish and selectable region. The complete
  // model remains raycastable with far fewer draw calls than separate spokes.
  const group = new T.Group();
  group.add(...built);
  group.updateMatrixWorld(true);
  const batches = new Map(),
    materials = new Set(),
    sourceGeometry = new Set();
  group.traverse((o) => {
    if (!o.isMesh) return;
    const key = o.material.uuid + o.userData.id;
    if (!batches.has(key))
      batches.set(key, { material: o.material, id: o.userData.id, parts: [] });
    batches.get(key).parts.push(o);
    materials.add(o.material);
    sourceGeometry.add(o.geometry);
  });
  const car = new T.Group();
  for (const { material, id, parts } of batches.values()) {
    const count = parts.reduce(
      (n, o) => n + o.geometry.attributes.position.count,
      0,
    );
    const pos = new Float32Array(count * 3),
      normals = new Float32Array(count * 3);
    const uv = material.map ? new Float32Array(count * 2) : null;
    // Keep shared vertices from the body lofts, lamp lenses and tire casings.
    // The cast rim faces already carry independent normals along their bevels.
    let indices;
    if (parts.some((o) => o.geometry.index)) {
      const indexCount = parts.reduce(
        (n, { geometry: g }) =>
          n + (g.index?.count ?? g.attributes.position.count),
        0,
      );
      indices =
        count > 65535
          ? new Uint32Array(indexCount)
          : new Uint16Array(indexCount);
    }
    let vertex = 0,
      index = 0;
    for (const mesh of parts) {
      const part = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
      pos.set(part.attributes.position.array, vertex * 3);
      normals.set(part.attributes.normal.array, vertex * 3);
      if (uv) uv.set(part.attributes.uv.array, vertex * 2);
      if (indices) {
        const source = part.index?.array,
          size = source?.length ?? part.attributes.position.count;
        for (let i = 0; i < size; i++)
          indices[index++] = vertex + (source ? source[i] : i);
      }
      vertex += part.attributes.position.count;
      part.dispose();
    }
    const merged = new T.BufferGeometry();
    merged.setAttribute("position", new T.BufferAttribute(pos, 3));
    merged.setAttribute("normal", new T.BufferAttribute(normals, 3));
    if (uv) merged.setAttribute("uv", new T.BufferAttribute(uv, 2));
    if (indices) merged.setIndex(new T.BufferAttribute(indices, 1));
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    const o = new T.Mesh(merged, material);
    o.castShadow = o.receiveShadow = true;
    o.userData.id = id;
    car.add(o);
  }
  sourceGeometry.forEach((g) => g.dispose());
  return { car, materials };
}

// Materials travel as their type and the properties that differ from a new
// material of that type. Physical materials keep some values behind setters
// (`_clearcoat` for clearcoat), which are set through the public name.
const blank = new Map();
function packValue(value, transfer) {
  if (value === null || typeof value !== "object") return { value };
  if (value.isColor) return { color: [value.r, value.g, value.b] };
  if (value.isVector2) return { vector2: [value.x, value.y] };
  if (value.isDataTexture) {
    const data = value.image.data.slice();
    transfer.push(data.buffer);
    const t = {};
    for (const k of ["format", "type", "colorSpace", "wrapS", "wrapT", "magFilter", "minFilter", "generateMipmaps", "flipY", "anisotropy", "unpackAlignment"])
      t[k] = value[k];
    return { texture: { data, width: value.image.width, height: value.image.height, ...t } };
  }
  if (Array.isArray(value)) return { value: [...value] };
  if (Object.getPrototypeOf(value) === Object.prototype) return { value: structuredClone(value) };
  throw new Error("Cannot pack material value " + value.constructor?.name);
}
function packMaterial(material, transfer) {
  if (!blank.has(material.type)) blank.set(material.type, new T[material.type]());
  const base = blank.get(material.type);
  const props = {};
  for (const [key, value] of Object.entries(material)) {
    if (["uuid", "id", "type", "version"].includes(key) || typeof value === "function") continue;
    const name = key.startsWith("_") && key.slice(1) in material ? key.slice(1) : key;
    if (key.startsWith("_") && name === key) continue;
    const was = base[key];
    if (value === was) continue;
    if (value?.isColor && value.equals(was)) continue;
    if (value?.isVector2 && value.equals(was)) continue;
    if (value && typeof value === "object" && !value.isTexture && JSON.stringify(value) === JSON.stringify(was)) continue;
    props[name] = packValue(value, transfer);
  }
  return { type: material.type, props };
}
function unpackMaterial({ type, props }) {
  const material = new T[type]();
  for (const [name, packed] of Object.entries(props)) {
    if ("color" in packed) material[name].setRGB(...packed.color);
    else if ("vector2" in packed) material[name].set(...packed.vector2);
    else if ("texture" in packed) {
      const { data, width, height, ...t } = packed.texture;
      const texture = new T.DataTexture(data, width, height);
      Object.assign(texture, t);
      texture.needsUpdate = true;
      material[name] = texture;
    } else material[name] = packed.value;
  }
  return material;
}

// A merged car as plain arrays (with the list of buffers to transfer).
export function packCar({ car, materials }, paint) {
  const transfer = [];
  const list = [...materials];
  const meshes = car.children.map(({ geometry: g, material, userData }) => {
    const mesh = { id: userData.id, material: list.indexOf(material), sphere: [...g.boundingSphere.center.toArray(), g.boundingSphere.radius] };
    for (const name of ["position", "normal", "uv"]) {
      const a = g.attributes[name];
      if (!a) continue;
      mesh[name] = a.array;
      transfer.push(a.array.buffer);
    }
    if (g.index) {
      mesh.index = g.index.array;
      transfer.push(g.index.array.buffer);
    }
    const box = g.boundingBox;
    mesh.box = [...box.min.toArray(), ...box.max.toArray()];
    return mesh;
  });
  return {
    data: { meshes, materials: list.map((m) => packMaterial(m, transfer)), paint: list.indexOf(paint) },
    transfer,
  };
}

// The car again: { car, materials, paint }.
export function unpackCar({ meshes, materials: packed, paint }) {
  const materials = packed.map(unpackMaterial);
  const car = new T.Group();
  for (const m of meshes) {
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(m.position, 3));
    g.setAttribute("normal", new T.BufferAttribute(m.normal, 3));
    if (m.uv) g.setAttribute("uv", new T.BufferAttribute(m.uv, 2));
    if (m.index) g.setIndex(new T.BufferAttribute(m.index, 1));
    g.boundingBox = new T.Box3().setFromArray(m.box);
    g.boundingSphere = new T.Sphere(new T.Vector3(...m.sphere), m.sphere[3]);
    const o = new T.Mesh(g, materials[m.material]);
    o.castShadow = o.receiveShadow = true;
    o.userData.id = m.id;
    car.add(o);
  }
  return { car, materials: new Set(materials), paint: materials[paint] };
}
