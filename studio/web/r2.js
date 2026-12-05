// Rivian R2 for the 3D viewer (vehicle.js): builds the model and holds the
// settings that follow its size and shape. Metres, +Y up, front toward −X,
// driver's side +Z. Another model provides the same fields in its own file and
// is listed in models.js.
import { buildBody, buildBodyInk, face, side, sideReturn, RUNNING_GEAR } from "./r2-body.js?v=r1s";
import { buildCabin } from "./r2-cabin.js?v=mirror";
import { buildFascias } from "./r2-fascias.js?v=smooth";
import { buildWheels } from "./r2-wheels.js";

const { frontAxle, rearAxle, centerY, halfTrack } = RUNNING_GEAR;
const wheel = (x, s) => ({ at: [x, centerY, s * (halfTrack + 0.139)] });

export default Object.freeze({
  id: "r2",
  // Axle positions, track and wheel centre height.
  runningGear: RUNNING_GEAR,
  // The car's parts, painted with the shared paint material.
  build: (paint) => [
    buildBody(paint),
    buildCabin(paint),
    buildFascias({ face, side, sideReturn }),
    buildWheels(RUNNING_GEAR),
  ],
  // Painted strokes for Cel Shade.
  buildInk: buildBodyInk,
  // The point the camera orbits.
  focus: [0, 0.815, 0],
  // Bounding box of the body with mirrors, used to frame every angle.
  bounds: { x: [-2.361, 2.361], y: [0, 1.76], z: [-0.97, 0.97] },
  // Hotspot anchors. `nearSide` moves a hotspot to the side facing the camera.
  // `eyeX` shows it only while the camera's direction along the car is in this
  // range (−1 looking from the nose, 1 from the tail). `tail` slides it to this
  // centre-line point (x, y) as the camera comes round behind the car, between
  // the two `eyeX` values in `tailFrom`. Hotspots without `eyeX` are wheels,
  // shown while their side faces the camera.
  hotspots: {
    nav: { at: [-0.7, 1.446, 0.34], nearSide: true, eyeX: [-Infinity, 0.53] },
    battery: { at: [-1.71, 1.148, 0.36], nearSide: true, eyeX: [-Infinity, 0.36] },
    history: {
      at: [1.6, 1.49, 0.85],
      nearSide: true,
      eyeX: [-0.93, Infinity],
      tail: [2.3, 0.99],
      tailFrom: [0.24, 0.91],
    },
    fl: wheel(frontAxle, 1),
    fr: wheel(frontAxle, -1),
    rl: wheel(rearAxle, 1),
    rr: wheel(rearAxle, -1),
  },
  // Camera poses: [yaw, pitch, framing scale]. The opening view is shared by
  // every model (ORBIT in vehicle.js).
  views: {
    front: [-Math.PI / 2, 0.027, 1.06],
    side: [0.018, 0.058, 1.065],
    rear: [Math.PI / 2, 0.032, 1.04],
    battery: [-0.76, 0.3, 1.065],
    nav: [-0.67, 0.28, 1.08],
    history: [0.67, 0.23, 1.05],
    fl: [-0.46, 0.15, 1.12],
    fr: [-Math.PI + 0.46, 0.15, 1.12],
    rl: [0.43, 0.15, 1.12],
    rr: [Math.PI - 0.43, 0.15, 1.12],
  },
  // Soft floor shadow: the floor's size in metres and the body's shadow lobes
  // as [x, y, radius x, radius y, opacity] on a 768 × 384 canvas. Each wheel
  // adds its own lobe under the tyre.
  shadow: {
    size: [6.4, 3.4],
    lobes: [
      [382, 193, 359, 133, 0.34],
      [384, 192, 317, 93, 0.65],
      [299, 192, 172, 68, 0.38],
      [469, 192, 172, 68, 0.38],
    ],
  },
});
