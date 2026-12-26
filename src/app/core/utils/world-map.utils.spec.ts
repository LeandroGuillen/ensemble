import {
  emptyWorldMap, emptyWorldMaps, includeMapLocation, isDrawnMap, isMapMember, normalizeAreaPoints,
  parseWorldMap, parseWorldMaps, removeAreaPin, removeLocationArea, removePin,
  serializeWorldMap, serializeWorldMaps, setLocationArea, setMapRules,
  setPinPosition, setRoadLabel, toggleRoad,
} from './world-map.utils';

describe('world-map.utils', () => {
  it('parses, sanitizes, validates, and round-trips single world-map files with backgrounds', () => {
    const parsed = parseWorldMap(`---
pins:
  - { location: a1, name: Grey Harbor, x: 120.4, y: -40 }
  - { location: a1, x: 9, y: 9 }
  - { location: b2, x: "10.6", y: 0 }
  - { location: c3, x: nope, y: 0 }
  - "garbage"
roads:
  - { from: a1, to: a1 }
  - { from: a1, to: b2, label: Coast road }
  - { from: b2, to: a1 }
---

Rough sketch.
`);
    expect(parsed.error).toBeUndefined();
    expect(parsed.map).toEqual({
      pins: [{ locationId: 'a1', x: 120.4, y: -40 }, { locationId: 'b2', x: 10.6, y: 0 }],
      roads: [{ from: 'a1', to: 'b2', label: 'Coast road' }],
      notes: 'Rough sketch.',
    });
    expect(parseWorldMap('   \n').map).toEqual(emptyWorldMap());
    expect(parseWorldMap('---\npins: [\n---\n').error).toBeTruthy();

    const withBg = {
      ...parsed.map,
      background: { file: 'assets/maps/coast.svg', name: 'Coast.svg', x: -500, y: -250, width: 1000, height: 500, opacity: 0.65, visible: false },
    };
    const text = serializeWorldMap(withBg, new Map([['a1', 'Grey Harbor']]));
    expect(text).toContain('name: Grey Harbor');
    expect(parseWorldMap(text).map).toEqual(withBg);

    expect(parseWorldMap('---\nbackground: {"file":"../outside.svg","width":100,"height":100,"x":0,"y":0}\n---').error).toBeTruthy();
    expect(parseWorldMap('---\nbackground: {"file":"assets/maps/a.svg","width":-1,"height":100,"x":0,"y":0}\n---').error).toBeTruthy();
  });

  it('edits pins and roads immutably', () => {
    const map = setPinPosition(setPinPosition(setPinPosition(emptyWorldMap(), 'a', 10, 20), 'b', 0, 0), 'a', 15.7, 20);
    expect(map.pins).toEqual([{ locationId: 'a', x: 16, y: 20 }, { locationId: 'b', x: 0, y: 0 }]);

    const withRoad = toggleRoad(map, 'a', 'b');
    expect(withRoad.roads).toEqual([{ from: 'a', to: 'b' }]);
    expect(toggleRoad(withRoad, 'b', 'a').roads).toEqual([]);
    expect(toggleRoad(map, 'a', 'a')).toBe(map);

    const labelled = setRoadLabel(withRoad, 'b', 'a', '  Ford  ');
    expect(labelled.roads).toEqual([{ from: 'a', to: 'b', label: 'Ford' }]);
    expect(setRoadLabel(labelled, 'a', 'b', ' ').roads).toEqual([{ from: 'a', to: 'b' }]);

    const removed = removePin(labelled, 'a');
    expect(removed.pins).toEqual([{ locationId: 'b', x: 0, y: 0 }]);
    expect(removed.roads).toEqual([]);
    expect(labelled.pins.length).toBe(2);
  });

  it('round-trips legacy and v2 named map collections and rejects invalid collections', () => {
    const legacyMap = { pins: [{ locationId: 'city', x: -20, y: 50 }], roads: [], notes: 'Coast notes.' };
    const legacyText = serializeWorldMap(legacyMap);
    const loaded = parseWorldMaps(legacyText);
    expect(loaded.collection.maps).toEqual([{ id: 'world', name: 'World map', map: legacyMap }]);
    expect(serializeWorldMaps(loaded.collection)).toBe(legacyText);

    const collection = emptyWorldMaps();
    collection.maps[0].map = { pins: [{ locationId: 'city', x: 10, y: -20 }], roads: [], notes: 'World notes.' };
    collection.maps.push({ id: 'capital', name: 'Capital City', map: {
      pins: [{ locationId: 'city', x: 999, y: 500 }], roads: [], notes: 'City notes.',
      background: { file: 'assets/maps/city.svg', name: 'City.svg', x: -500, y: -300, width: 1000, height: 600, opacity: 0.8, visible: true },
    } });
    const text = serializeWorldMaps(collection);
    expect(text).toContain('version: 2');
    expect(text.endsWith('World notes.\n')).toBeTrue();
    expect(parseWorldMaps(text).collection).toEqual(collection);

    for (const bad of [
      '---\nversion: 3\nmaps: []\n---', '---\nversion: 2\nmaps: []\n---',
      '---\nversion: 2\nmaps:\n  - {id: city, name: City, pins: [], roads: []}\n  - {id: city, name: Other, pins: [], roads: []}\n---',
      '---\nversion: 2\nmaps:\n  - {id: city, name: City, pins: [], roads: []}\n  - {id: other, name: city, pins: [], roads: []}\n---',
    ]) {
      expect(parseWorldMaps(bad).error).toBeTruthy();
    }
  });

  it('applies map membership rules, preserves hidden/deleted pins, and supports exclude/restore', () => {
    const map = { ...emptyWorldMap(), membership: { types: ['country', 'settlement'], include: ['palace'], exclude: ['hidden'] } };
    expect(parseWorldMap(serializeWorldMap(map)).map).toEqual(map);
    expect(parseWorldMap(serializeWorldMap({ ...map, membership: { ...map.membership, types: ['typo'] } })).error).toBeTruthy();
    expect(isMapMember(map, { id: 'new-city', type: 'settlement' })).toBeTrue();
    expect(isMapMember(map, { id: 'hidden', type: 'settlement' })).toBeFalse();
    expect(isMapMember(map, { id: 'palace', type: 'building' })).toBeTrue();
    expect(isMapMember(map, { id: 'other', type: 'building' })).toBeFalse();

    const populated = {
      pins: [{ locationId: 'country', x: 5, y: 6 }, { locationId: 'building', x: 50, y: 60 }, { locationId: 'gone', x: 70, y: 80 }],
      roads: [{ from: 'country', to: 'building' }, { from: 'country', to: 'gone' }], notes: 'Keep',
    };
    const next = setMapRules(populated, { types: ['country', 'settlement'], include: [], exclude: [] },
      [{ id: 'country', type: 'country' }, { id: 'building', type: 'building' }]);
    expect(next.pins).toEqual([populated.pins[0], populated.pins[2]]);
    expect(next.roads).toEqual([{ from: 'country', to: 'gone' }]);

    const hiddenOff = {
      ...emptyWorldMap(), membership: { types: ['settlement'], include: ['lh'], exclude: [] },
      pins: [{ locationId: 'port', x: 0, y: 0 }, { locationId: 'lh', x: 200, y: 50 }],
      roads: [{ from: 'port', to: 'lh' }],
    };
    const locs = [{ id: 'port', type: 'district' as const }, { id: 'lh', type: 'building' as const }];
    expect(setMapRules(hiddenOff, { types: ['settlement'], include: ['lh', 'new'], exclude: [] }, locs).pins).toEqual(hiddenOff.pins);
    expect(setMapRules(hiddenOff, { types: [], include: [], exclude: [] }, locs).pins).toEqual([hiddenOff.pins[0]]);

    const autoMap = { ...emptyWorldMap(), membership: { types: ['settlement'], include: [], exclude: [] }, pins: [{ locationId: 'city', x: 20, y: 30 }] };
    const removed = removePin(autoMap, 'city');
    expect(isMapMember(removed, { id: 'city', type: 'settlement' })).toBeFalse();
    expect(isMapMember(includeMapLocation(removed, 'city'), { id: 'city', type: 'settlement' })).toBeTrue();
  });

  it('round-trips, edits, removes, and validates location areas', () => {
    const pts = [{ x: -100, y: -50 }, { x: 100, y: -50 }, { x: 0, y: 100 }];
    const areaMap = setLocationArea({ ...emptyWorldMap(), notes: 'Keep' }, 'region', pts, '#123456');
    expect(isMapMember(areaMap, { id: 'region' })).toBeTrue();
    expect(parseWorldMap(serializeWorldMap(areaMap, new Map([['region', 'The North']]))).map).toEqual(areaMap);
    const col = { maps: [{ id: 'n', name: 'N', map: areaMap }, { id: 's', name: 'S', map: areaMap }] };
    expect(parseWorldMaps(serializeWorldMaps(col)).collection).toEqual(col);

    const withPin = setLocationArea({ ...emptyWorldMap(), pins: [{ locationId: 'a', x: 10, y: 20 }, { locationId: 'b', x: 30, y: 40 }], roads: [{ from: 'a', to: 'b' }] }, 'a', pts);
    const pinGone = removeAreaPin(withPin, 'a');
    expect(pinGone.areas).toEqual(withPin.areas);
    expect(pinGone.pins).toEqual([{ locationId: 'b', x: 30, y: 40 }]);
    expect(pinGone.roads).toEqual([]);
    expect(removeAreaPin(withPin, 'b')).toBe(withPin);

    const replaced = setLocationArea(withPin, 'a', pts.map(p => ({ x: p.x + 10, y: p.y })), '#abcdef');
    expect(replaced.areas!.length).toBe(1);
    expect(removeLocationArea(replaced, 'a').areas).toEqual([]);
    expect(removePin(withPin, 'a').areas).toEqual([]);
    expect(setMapRules(withPin, { types: [], include: [], exclude: [] }, [{ id: 'a' }]).areas).toEqual([]);

    for (const bad of [[], [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }], [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 0 }]]) {
      expect(normalizeAreaPoints(bad)).toBeNull();
    }
    expect(parseWorldMap('---\nareas: invalid\n---\n').error).toBeTruthy();
    expect(parseWorldMap(serializeWorldMap(setLocationArea(emptyWorldMap(), 'a', pts)).replace('#6c8ebf', 'invalid')).error).toBeTruthy();
  });

  it('keeps fine positions on drawn maps and whole units on images', () => {
    const background = { file: 'assets/maps/isle.inkmap.json', name: 'Isle', x: -100, y: -50, width: 200, height: 100, opacity: 1, visible: true };
    const drawn = { ...emptyWorldMap(), background }, image = { ...drawn, background: { ...background, file: 'assets/maps/isle.png' } };
    expect(isDrawnMap(drawn)).toBeTrue();
    expect(isDrawnMap(image)).toBeFalse();
    expect(setPinPosition(drawn, 'a', 189.51234, 100.6).pins).toEqual([{ locationId: 'a', x: 189.5123, y: 100.6 }]);
    expect(setPinPosition(image, 'a', 189.51234, 100.6).pins).toEqual([{ locationId: 'a', x: 190, y: 101 }]);
    const block = [{ x: 0.01, y: 0 }, { x: 0.02, y: 0 }, { x: 0.01, y: 0.03 }];
    const withArea = setLocationArea(setPinPosition(drawn, 'a', 189.5123, 100.6), 'b', block);
    expect(withArea.areas![0].points).toEqual(block);
    expect(parseWorldMap(serializeWorldMap(withArea)).map).toEqual(withArea);
  });
});
