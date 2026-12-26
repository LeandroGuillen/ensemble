import {
  inspectMapSvg, inspectRasterMapImage, MAP_IMAGE_ACCEPT, mapImageExtension,
  mapSvgUrl, MAX_MAP_SVG_BYTES, readMapImageFile,
} from './map-background.utils';

describe('map-background.utils', () => {
  const svg = (attrs: string, body = '') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;

  it('validates SVG dimensions, data URLs, size limits, and self-contained artwork rules', () => {
    expect(inspectMapSvg(svg('viewBox="-400 100 1200 800"'))).toEqual({ width: 1200, height: 800 });
    expect(inspectMapSvg(svg('width="10cm" height="5cm"')).width).toBeCloseTo(377.95, 2);
    const source = svg('width="800" height="400"', '<text>山 &amp; sea</text>');
    expect(decodeURIComponent(mapSvgUrl(source).split(',')[1])).toBe(source);

    for (const bad of ['<svg', '<html/>', svg(''), svg('viewBox="0 0 -1 50"'), svg('width="100%" height="20%"'), svg('viewBox="0 0 1e10 5"')]) {
      expect(() => inspectMapSvg(bad)).toThrow();
    }
    expect(() => inspectMapSvg(' '.repeat(MAX_MAP_SVG_BYTES + 1))).toThrowError(/10 MB/);

    for (const body of ['<image href="coast.png"/>', '<image href="https://example.com/a.png"/>', '<style>path{fill:url(a.svg)}</style>', '<style>@import "f.css";</style>']) {
      expect(() => inspectMapSvg(svg('viewBox="0 0 100 50"', body))).toThrowError(/self-contained/);
    }
    expect(() => inspectMapSvg(svg('viewBox="0 0 100 50"', '<use href="#c"/><image href="data:image/png;base64,AA=="/><path fill="url(#s)"/>'))).not.toThrow();
  });

  it('inspects and reads raster map formats and rejects invalid extensions, signatures, or corrupt bytes', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 8; canvas.height = 4;
    for (const [ext, mime] of [['png', 'image/png'], ['jpeg', 'image/jpeg'], ['webp', 'image/webp']]) {
      const url = canvas.toDataURL(mime);
      const image = await inspectRasterMapImage(url, `map.${ext}`);
      expect([image.width, image.height, image.url, image.base64]).toEqual([8, 4, url, url.split(',')[1]]);
    }
    const gif = await inspectRasterMapImage('data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'map.gif');
    expect([gif.width, gif.height]).toEqual([1, 1]);

    const pngUrl = canvas.toDataURL('image/png');
    const file = new File([Uint8Array.from(atob(pngUrl.split(',')[1]), c => c.charCodeAt(0))], 'map.PNG');
    expect((await inspectRasterMapImage(await readMapImageFile(file), file.name)).url).toBe(pngUrl);
    for (const ext of ['.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif']) expect(MAP_IMAGE_ACCEPT).toContain(ext);

    expect(mapImageExtension('World.inkmap.json')).toBe('inkmap.json');
    expect(await readMapImageFile(new File(['{}'], 'World.inkmap.json'))).toBe('{}');
    expect(() => mapImageExtension('map.json')).toThrow();
    expect(() => mapImageExtension('map.pdf')).toThrow();
    await expectAsync(inspectRasterMapImage('data:image/png;base64,' + btoa('<svg/>'), 'map.png')).toBeRejected();
    await expectAsync(inspectRasterMapImage('data:image/png;base64,' + btoa('\x89PNG\r\n\x1a\nbroken'), 'map.png')).toBeRejected();
  });
});
