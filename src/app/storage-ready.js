// Opens the app's storage once and shares the promise (screens call it on demand, so boot
// order in main.js does not matter). A failed open is retried on the next call.
import { getStorage } from '../storage/index.js';

let ready;

/** @returns {Promise<ReturnType<typeof getStorage>>} the opened storage */
export function storageReady() {
  ready ??= getStorage()
    .open()
    .then(() => getStorage())
    .catch((e) => {
      ready = undefined;
      throw e;
    });
  return ready;
}
