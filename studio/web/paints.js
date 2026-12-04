// R2 exterior paints, as listed in Rivian's R2 configurator. Colours are
// tuned by eye for this studio's lighting; they are approximations, not
// manufacturer colour data. `swatch` is the CSS colour of the picker chip.
export const PAINTS = [
  {
    id: "catalina-cove",
    name: "Catalina Cove",
    color: 0x355967,
    swatch: "#3d5f6c",
    metalness: 0.59,
    roughness: 0.24,
    clearcoat: 0.78,
    // A slight blue-to-green shift at grazing angles.
    iridescence: 0.12,
  },
  {
    id: "esker-silver",
    name: "Esker Silver",
    color: 0x9ea4a3,
    swatch: "#a3a9a7",
    metalness: 0.72,
    roughness: 0.27,
    clearcoat: 0.8,
  },
  {
    id: "glacier-white",
    name: "Glacier White",
    color: 0xe2e3df,
    swatch: "#ecece8",
    metalness: 0.04,
    roughness: 0.33,
    clearcoat: 1,
  },
  {
    id: "midnight",
    name: "Midnight",
    color: 0x16171b,
    swatch: "#1c1d22",
    metalness: 0.46,
    roughness: 0.22,
    clearcoat: 0.92,
  },
  {
    id: "half-moon-grey",
    name: "Half Moon Grey",
    color: 0x575a59,
    swatch: "#5f6261",
    metalness: 0.55,
    roughness: 0.26,
    clearcoat: 0.8,
  },
  {
    id: "forest-green",
    name: "Forest Green",
    color: 0x34453a,
    swatch: "#3b4b3f",
    metalness: 0.5,
    roughness: 0.25,
    clearcoat: 0.82,
  },
  {
    id: "launch-green",
    name: "Launch Green",
    color: 0x5f6854,
    swatch: "#68715c",
    metalness: 0.3,
    roughness: 0.3,
    clearcoat: 0.78,
  },
  {
    id: "borealis",
    name: "Borealis",
    color: 0x46365a,
    swatch: "#4f3e63",
    metalness: 0.64,
    roughness: 0.22,
    clearcoat: 0.88,
    // Rivian describes Borealis as a light-shifting purple.
    iridescence: 0.45,
  },
];
export const DEFAULT_PAINT = PAINTS[0];
export const paintById = (id) =>
  PAINTS.find((p) => p.id === id) ?? DEFAULT_PAINT;
