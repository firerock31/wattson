// Builds a model's car off the page's main thread, so the page keeps
// animating while it works (about 0.15 s for the R2, 0.4 s for an R1). Gets a
// model id, sends back the merged car as plain arrays (car-merge.js).
import { MODELS } from "./models.js?v=order";
import { mergeCar, packCar, paintMaterial } from "./car-merge.js?v=worker";

onmessage = async ({ data: { id } }) => {
  try {
    const model = (await MODELS.find((m) => m.id === id).load()).default;
    const paint = paintMaterial();
    const { data, transfer } = packCar(mergeCar(model.build(paint)), paint);
    postMessage({ id, data }, transfer);
  } catch (error) {
    postMessage({ id, error: String(error) });
  }
};
