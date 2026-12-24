import { TextDocument, TextSearchIndex } from './text-search.utils';

describe('TextSearchIndex', () => {
  let index: TextSearchIndex;
  const page = (changes: Partial<TextDocument> = {}): TextDocument => ({
    id: 'mara', type: 'Characters', title: 'Mara', text: 'A scar on her left hand.', route: ['/character', 'mara'], ...changes,
  });
  beforeEach(() => index = new TextSearchIndex());

  it('searches body text with accent/Unicode highlight offsets, centered snippets, and replacement cleanup', () => {
    index.replace([page(), page({ id: 'harbor', title: 'Harbor', type: 'Locations', text: 'A scar on the cliff.' })]);
    expect(index.search('scar').map(r => r.type)).toEqual(['Characters', 'Locations']);
    expect(index.search('scar')[0].snippet.find(p => p.hit)?.text).toBe('scar');
    expect(index.search(' ')).toEqual([]);

    index.replace([page({ text: '😀 A Jose\u0301 met José at the café.' })]);
    expect(index.search('JOSE')[0].snippet.find(p => p.hit)?.text).toBe('Jose\u0301');
    expect(index.search('cafe')[0].snippet.find(p => p.hit)?.text).toBe('café');

    index.replace([page({ text: 'Prologue. '.repeat(80) + 'José remembers the scar.', book: 'Winter', queryParams: { book: 'winter' } })]);
    const late = index.search('jose')[0];
    expect([late.book, late.queryParams, late.snippet[0].text.startsWith('…'), late.snippet.find(p => p.hit)?.text])
      .toEqual(['Winter', { book: 'winter' }, true, 'José']);

    index.replace([page({ text: 'No marks.' })]);
    expect(index.search('scar')).toEqual([]);
  });

  it('reconciles incrementally reusing normalized text and discards cancelled runs', async () => {
    index.replace([page(), page({ id: 'removed', text: 'Obsolete page' })]);
    const normalize = spyOn(String.prototype, 'normalize').and.callThrough();
    await index.reconcile([page({ route: ['/character', 'renamed'], book: 'Spring' })], () => true);
    expect(normalize).not.toHaveBeenCalled();
    expect(index.search('obsolete')).toEqual([]);
    expect(index.search('scar')[0]).toEqual(jasmine.objectContaining({ route: ['/character', 'renamed'], book: 'Spring' }));

    expect(await index.reconcile([page({ text: 'Cancelled' })], () => false)).toBeFalse();
    expect(index.search('cancelled')).toEqual([]);
    expect(index.search('scar').length).toBe(1);
  });
});
