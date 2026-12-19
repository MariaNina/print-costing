// Public entry for src/ocr (ARCHITECTURE §3, OCR_SPEC). Screens import only from here.
export { createOcrClient, tesseractOptions, OCR_TIMEOUT_MS, MESSAGES } from './ocr-client.js';
export { validateImageFile, pickImageFile, imageFromPaste, LIMITS, INTAKE_MESSAGES } from './intake.js';
export { checkConsistency, SLOT_SUM_TOL_G, PLATE_TOL_MIN_PER_PLATE } from './checks.js';
export { extractFromTexts, blankExtraction } from './extract.js';
export { parseTime } from './timeParser.js';
