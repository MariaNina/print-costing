// Owner-provided expected values for the sample screenshots (requirements/samples/EXPECTED.md).
// Keys follow the Extraction.fields names (OCR_SPEC §5).
export const EXPECTED = {
  'sample-01.png': {
    'slot1.Total': 200.04, 'slot2.Total': 2.90, 'total.Total': 202.94,
    'total.Model': 187.37, 'total.Support': 13.81, 'total.Purged': 0.84, 'total.Tower': 0.92,
    'plate1.time': '4h15m', 'plate2.time': '4h10m', 'time.total': '8h25m',
  },
  'sample-02.png': {
    'slot1.Total': 66.29, 'slot3.Total': 67.61, 'total.Total': 133.90,
    'total.Model': 107.12, 'total.Support': 0.78, 'total.Purged': 22.19, 'total.Tower': 3.81,
    'plate1.time': '7h51m', 'plate2.time': '1h14m', 'plate3.time': '1h14m', 'time.total': '10h18m',
  },
  'sample-03.png': {
    'slot1.Total': 71.59, 'slot2.Total': 1.42, 'total.Total': 73.01,
    'total.Model': 69.16, 'total.Support': 2.30, 'total.Purged': 0.84, 'total.Tower': 0.71,
    'plate1.time': '2h25m', 'plate2.time': '1h5m', 'time.total': '3h30m',
  },
  // Single filament, no Purged/Tower columns and no Total row (a "Total cost:" line instead):
  // the slicer table cropped from the owner's Review-step screenshot, upscaled 2×. total.* are
  // derived from the only slot. total.Purged / total.Tower are absent (column not shown).
  'sample-04.png': {
    'slot1.Total': 398.73, 'total.Total': 398.73,
    'total.Model': 397.62, 'total.Support': 1.11,
    'plate1.time': '4h49m', 'plate2.time': '2h47m', 'plate3.time': '3h30m', 'plate4.time': '1h20m', 'time.total': '12h27m',
  },
  // Same template as sample-04 (Model | Support | Total, one slot, no Total row, "Total cost: 7.97"),
  // but the owner's ORIGINAL full-resolution slicer screenshot (351×237), not cropped/upscaled.
  'sample-04-original.png': {
    'slot1.Total': 398.73, 'total.Total': 398.73,
    'total.Model': 397.62, 'total.Support': 1.11,
    'plate1.time': '4h49m', 'plate2.time': '2h47m', 'plate3.time': '3h30m', 'plate4.time': '1h20m', 'time.total': '12h27m',
  },
  // Nine slots, small text, tightly packed columns ("140.34 m 0.00 m"), a plate time with seconds
  // and no hours (44m34s) and a "Total cost: 12.33" line. Owner's phone screenshot, original
  // 398×644. Plates add up to 19h30m34s, within tolerance of the 19h30m total.
  'sample-05.png': {
    'slot1.Total': 419.16, 'slot2.Total': 209.02, 'slot3.Total': 2.21, 'slot4.Total': 25.51, 'slot5.Total': 2.10,
    'slot6.Total': 2.09, 'slot7.Total': 2.10, 'slot8.Total': 1.79, 'slot9.Total': 2.25, 'total.Total': 666.24,
    'total.Model': 653.75, 'total.Support': 1.17, 'total.Purged': 3.71, 'total.Tower': 7.61,
    'plate1.time': '5h47m', 'plate2.time': '4h7m', 'plate3.time': '44m34s', 'plate4.time': '2h31m',
    'plate5.time': '2h31m', 'plate6.time': '2h31m', 'plate7.time': '1h19m', 'time.total': '19h30m',
  },
  // Only a "Model" column (so it is also the Total column), and each cell has meters AND grams
  // on one line ("32.74 m   99.21 g"). A "Total cost: 2.74" line under the Total row. Owner's
  // screenshot, original resolution. Plates add up to 5h13m25s, within tolerance of 5h13m.
  'sample-06.png': {
    'slot1.Total': 99.21, 'slot2.Total': 47.78, 'slot3.Total': 24.26, 'total.Total': 171.25,
    'total.Model': 171.25,
    'plate1.time': '1h29m', 'plate2.time': '46m18s', 'plate3.time': '29m7s', 'plate4.time': '2h29m', 'time.total': '5h13m',
  },
};

/** Columns a sample does not show: the field is blank with `absent: true`, never red. */
export const EXPECTED_ABSENT = { 'sample-04.png': ['total.Purged', 'total.Tower'], 'sample-04-original.png': ['total.Purged', 'total.Tower'], 'sample-06.png': ['total.Support', 'total.Purged', 'total.Tower'] };
/** Fields derived from the slots because the screenshot has no Total row (amber, `derived: true`). */
export const EXPECTED_DERIVED = { 'sample-04.png': ['total.Total', 'total.Model', 'total.Support'], 'sample-04-original.png': ['total.Total', 'total.Model', 'total.Support'] };

export const EXPECTED_SLOTS = { 'sample-01.png': [1, 2], 'sample-02.png': [1, 3], 'sample-03.png': [1, 2], 'sample-04.png': [1], 'sample-04-original.png': [1], 'sample-05.png': [1, 2, 3, 4, 5, 6, 7, 8, 9], 'sample-06.png': [1, 2, 3] };
export const EXPECTED_PLATES = { 'sample-01.png': [1, 2], 'sample-02.png': [1, 2, 3], 'sample-03.png': [1, 2], 'sample-04.png': [1, 2, 3, 4], 'sample-04-original.png': [1, 2, 3, 4], 'sample-05.png': [1, 2, 3, 4, 5, 6, 7], 'sample-06.png': [1, 2, 3, 4] };
