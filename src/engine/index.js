// Public entry for src/engine (API_CONTRACT §1). Other modules import only from here.
export { ENGINE_VERSION, computeQuote, autoDepreciationPerHour } from './costing.js';
export { parseDuration, checkPlateTimes } from './duration.js';
export { validateSettings, validateInput } from './validate.js';
export { defaultSettings } from './settings.js';
