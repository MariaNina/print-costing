// In-memory current quote (ARCHITECTURE §3 quote-session.js). Lives only in this tab: going
// Back and forth between the steps never loses values (REQ-038). Nothing here touches storage.
import { manualForm, formFromExtraction, newDetails } from './quote-model.js';

const state = {
  form: null,        // Review form (quote-model.js shape) or null before step 1 is done
  details: null,     // Details order fields
  extraction: null,  // what OCR read before edits (audit, saved by FE-004)
  image: null,       // { name, url } object URL of the screenshot, never uploaded
  memory: {},        // slot number → material id picked in this tab (REQ-012, before any save)
  savedKey: null,    // signature of the form + details last saved (Save quote shows "Saved")
};

export const quoteSession = {
  get form() { return state.form; },
  get details() { return state.details; },
  get extraction() { return state.extraction; },
  get image() { return state.image; },
  get memory() { return state.memory; },

  /** Signature of the current quote's values; changes whenever Review or Details change. */
  key() { return state.form ? JSON.stringify([state.form, state.details]) : null; },
  /** True when the current values were already saved in this tab. */
  get saved() { return state.savedKey !== null && state.savedKey === this.key(); },
  markSaved() { state.savedKey = this.key(); },

  /** Starts a quote from an OCR Extraction and the screenshot file. */
  startFromExtraction(extraction, image, { revoke = (u) => URL.revokeObjectURL(u) } = {}) {
    this.clear({ revoke });
    state.form = formFromExtraction(extraction);
    state.details = newDetails();
    state.extraction = extraction;
    state.image = image;
  },

  /** "Type values instead": empty form, no screenshot. */
  startManual({ revoke = (u) => URL.revokeObjectURL(u) } = {}) {
    this.clear({ revoke });
    state.form = manualForm();
    state.details = newDetails();
  },

  /** Remembers the material picked for a slot number for the rest of this session. */
  rememberMaterial(slot, materialId) {
    if (Number.isInteger(Number(slot)) && materialId !== null) state.memory[Number(slot)] = materialId;
  },

  clear({ revoke = (u) => URL.revokeObjectURL(u) } = {}) {
    if (state.image?.url) {
      try { revoke(state.image.url); } catch { /* already revoked */ }
    }
    state.form = null;
    state.details = null;
    state.extraction = null;
    state.image = null;
    state.savedKey = null;
  },
};
