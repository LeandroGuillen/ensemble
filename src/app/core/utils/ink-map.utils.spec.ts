import { InkMap, inkKey, isInkMapFile, parseInkMap } from './ink-map.utils';
import { INK_MAP_FIXTURE as source } from './ink-map.fixture';

describe('ink-map.utils', () => {
  it('reads a drawn map and names the part that is wrong', () => {
    const map = parseInkMap(JSON.stringify(source));
    expect(map.places.length).toBe(3);
    expect(map.minorBorders).toEqual([]);
    expect(map.plans[0].hills).toEqual([]);
    const broken = (change: object) => () => parseInkMap(JSON.stringify({ ...source, ...change }));
    expect(() => parseInkMap('{')).toThrowError(/not valid JSON/);
    expect(() => parseInkMap('{"a":1}')).toThrowError(/not a drawn map/);
    expect(broken({ version: 2 })).toThrowError(/newer version/);
    expect(broken({ coast: [] })).toThrowError(/"coast"/);
    expect(broken({ frame: [0, 0, 0, 0] })).toThrowError(/"frame"/);
    expect(broken({ roads: [{ kind: 'main', points: [[1, 2]] }] })).toThrowError(/"roads"/);
    expect(broken({ relief: { grids: [{ image: 'https://example.com/a.png', box: [0, 0, 1, 1], cell: 1 }] } })).toThrowError(/"relief"/);
    expect(isInkMapFile('assets/maps/a.INKMAP.json')).toBeTrue();
    expect(isInkMapFile('assets/maps/a.json')).toBeFalse();
  });

  it('finds places by name or alias, in canvas coordinates', () => {
    const map = new InkMap(parseInkMap(JSON.stringify(source)));
    expect(inkKey('  Café  del|Río ')).toBe('cafe del rio');
    expect(map.find(['ACADÉMIA'])).toEqual(jasmine.objectContaining({ x: 1, y: 0, glyph: 'tower', text: false }));
    expect(map.find(['Unknown', 'port'])).toEqual(jasmine.objectContaining({ name: 'Port', x: 0, y: 0 }));
    expect(map.find(['North Quarter'])?.text).toBeTrue();
    expect(map.find(['Nowhere'])).toBeUndefined();
  });

  it('shows each place only at the zooms where it is drawn', () => {
    const map = new InkMap(parseInkMap(JSON.stringify(source)));
    const at = (name: string, k: number) => map.visibility(map.find([name])!, k, 1400, 815);
    expect([at('Port', 0.5), at('Port', 2), at('Port', 100)]).toEqual([0, 1, 0]);
    expect([at('Hamlet', 2), at('Hamlet', 5)]).toEqual([0, 1]);
    expect([at('Academia', 40), at('Academia', 200)]).toEqual([0, 1]);
    expect([at('Realm', 0.5), at('Realm', 2), at('Realm', 50)]).toEqual([0, 1, 0]);
  });
});
