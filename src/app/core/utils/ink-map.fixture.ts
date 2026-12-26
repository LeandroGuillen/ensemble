/** A small drawn map for specs: one island with a port city, its plan and a hamlet. */
export const INK_MAP_FIXTURE = {
  format: 'ensemble-ink-map', version: 1, name: 'Isle', kmPerUnit: 2, origin: [100, 50], frame: [0, 0, 200, 100],
  views: [{ name: 'Isle', x: 100, y: 50, width: 200, height: 100 }, { name: 'Port', x: 100, y: 50, width: 2, height: 2 }],
  coast: [{ q: 10, r: [[600, 200, 800, 0, 0, 600, -800, 0]] }],
  borders: [[[60, 40], [140, 40]]],
  relief: { grids: [], peaks: [[120, 30, 4]] },
  labels: [{ name: 'Realm', x: 100, y: 35, kind: 'land', size: 30, zoom: [1, 1.5, 9, 16] }],
  places: [
    { name: 'Port', x: 100, y: 50, kind: 'capital', zoom: 1 },
    { name: 'Hamlet', x: 110, y: 60, kind: 'village', zoom: 4 },
    { name: 'Ruin', x: 80, y: 60, kind: 'other', zoom: 1 },
  ],
  roads: [{ kind: 'royal', name: 'High Road', points: [[100, 50], [105, 58], [110, 60]] }],
  railways: [{ name: 'Railway', points: [[100, 50], [80, 60]] }],
  plans: [{
    place: 'Port', x: 100, y: 50, perKm: 1000, scale: 1,
    layers: [{ id: 'ground', fill: '#ead2b6', stroke: '#2b241c', width: 0.01, shapes: [[1, -3000, -3000, 6000, 0, 0, 6000, -6000, 0]] }],
    labels: [{ text: 'North|Quarter', x: 0, y: -1, kind: 'district', rotate: 0 }],
    marks: [{ glyph: 'tower', name: 'Academia', x: 2, y: 0 }],
  }],
  glyphs: { tower: ['M-5 0V-20H5V0Z', 'M-5 -10H5'] },
};
