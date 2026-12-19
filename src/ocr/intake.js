// Screenshot intake (REQ-004, SEC-001 SEC-03): one PNG or JPEG, checked by magic bytes, file size
// before reading, and pixel dimensions from the file header before anything decodes it.
// Shared by the file picker, drag-and-drop and clipboard paste.

export const LIMITS = Object.freeze({
  maxBytes: 15 * 1024 * 1024, // ARCH §6 / SEC-03 (2)
  maxSide: 8000,              // SEC-03 (3)
  maxPixels: 40_000_000,      // SEC-03 (3)
});

export const INTAKE_MESSAGES = Object.freeze({
  NO_FILE: 'No image found. Choose, drop or paste a PNG or JPG screenshot.',
  TOO_MANY: 'Add one screenshot at a time.',
  EMPTY: 'That file is empty. Choose a screenshot image.',
  TOO_BIG: 'That file is bigger than 15 MB. Use a screenshot of the slicer summary.',
  WRONG_TYPE: "That file isn't a PNG or JPG. Choose a screenshot image.",
  BAD_HEADER: "That image looks damaged. Take the screenshot again and retry.",
  TOO_LARGE_DIMENSIONS: 'That image is too large (over 8000 px on a side or 40 megapixels). Use a screenshot of the slicer summary only.',
});

const fail = (code) => ({ ok: false, code, message: INTAKE_MESSAGES[code] });

/** @param {Uint8Array} b @returns {'image/png'|'image/jpeg'|null} */
export function sniffType(b) {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
    && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  return null;
}

const u32 = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const u16 = (b, i) => (b[i] << 8) + b[i + 1];

/** PNG: IHDR is always the first chunk (bytes 8..33). */
export function readPngSize(b) {
  if (b.length < 24 || String.fromCharCode(b[12], b[13], b[14], b[15]) !== 'IHDR') return null;
  return { width: u32(b, 16), height: u32(b, 20) };
}

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** JPEG: walk the marker segments to the first SOFn frame header. */
export function readJpegSize(b) {
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    let marker = b[i + 1];
    while (marker === 0xff && i + 2 < b.length) { i++; marker = b[i + 1]; } // fill bytes
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) return null; // end of image / scan data before a frame header
    const len = u16(b, i + 2);
    if (len < 2) return null;
    if (SOF.has(marker)) {
      if (i + 9 > b.length) return null;
      return { height: u16(b, i + 5), width: u16(b, i + 7) };
    }
    i += 2 + len;
  }
  return null;
}

/**
 * Validate one screenshot file before any decoding.
 * @param {Blob|File|null|undefined} file
 * @returns {Promise<{ok:true, type:string, width:number, height:number, size:number} | {ok:false, code:string, message:string}>}
 */
export async function validateImageFile(file) {
  if (!file || typeof file.arrayBuffer !== 'function') return fail('NO_FILE');
  if (file.size === 0) return fail('EMPTY');
  if (file.size > LIMITS.maxBytes) return fail('TOO_BIG');      // checked before reading
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffType(bytes);                                // magic bytes, not name or file.type
  if (!type) return fail('WRONG_TYPE');
  const dim = type === 'image/png' ? readPngSize(bytes) : readJpegSize(bytes);
  if (!dim || !dim.width || !dim.height) return fail('BAD_HEADER');
  if (dim.width > LIMITS.maxSide || dim.height > LIMITS.maxSide || dim.width * dim.height > LIMITS.maxPixels) {
    return fail('TOO_LARGE_DIMENSIONS');
  }
  return { ok: true, type, width: dim.width, height: dim.height, size: file.size };
}

/**
 * Pick the single file from a picker FileList or a drop's DataTransfer.
 * Only real files are used: never text/uri-list or HTML (no network, SEC-01/SEC-03 (5)).
 * @param {FileList|File[]|DataTransfer|null} source
 * @returns {{ok:true, file:File} | {ok:false, code:string, message:string}}
 */
export function pickImageFile(source) {
  const files = source && 'files' in source && !Array.isArray(source) && typeof source.length !== 'number'
    ? source.files : source;
  const list = files ? Array.from(files) : [];
  if (list.length === 0) return fail('NO_FILE');
  if (list.length > 1) return fail('TOO_MANY');
  return { ok: true, file: list[0] };
}

/**
 * Image from a paste event (Ctrl+V) or a ClipboardItem-like list. Uses only items of kind 'file'
 * with type image/png or image/jpeg; pasted HTML/text (and any URL in it) is ignored.
 * @param {ClipboardEvent|DataTransfer|null} eventOrData
 * @returns {{ok:true, file:File} | {ok:false, code:string, message:string}}
 */
export function imageFromPaste(eventOrData) {
  const data = eventOrData && 'clipboardData' in eventOrData ? eventOrData.clipboardData : eventOrData;
  const items = data && data.items ? Array.from(data.items) : [];
  const images = items.filter((it) => it.kind === 'file' && (it.type === 'image/png' || it.type === 'image/jpeg'));
  if (images.length === 0) {
    return items.some((it) => it.kind === 'file') ? fail('WRONG_TYPE') : fail('NO_FILE');
  }
  const file = images[0].getAsFile();
  return file ? { ok: true, file } : fail('NO_FILE');
}
