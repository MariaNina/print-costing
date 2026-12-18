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
};

export const EXPECTED_SLOTS = { 'sample-01.png': [1, 2], 'sample-02.png': [1, 3], 'sample-03.png': [1, 2] };
export const EXPECTED_PLATES = { 'sample-01.png': [1, 2], 'sample-02.png': [1, 2, 3], 'sample-03.png': [1, 2] };
