import { parseStructuredJson } from './ai.service';

describe('parseStructuredJson', () => {
  it('extracts objects and arrays from plain, fenced, or prose-wrapped output and rejects invalid JSON', () => {
    expect(parseStructuredJson<{ name: string }>('{"name": "Dessir"}')).toEqual({ name: 'Dessir' });
    expect(parseStructuredJson<{ name: string }>('```json\n{"name": "Dessir"}\n```')).toEqual({ name: 'Dessir' });
    expect(parseStructuredJson<{ name: string }>('Sure!\n{"name": "Dessir"}\nHope that helps.')).toEqual({ name: 'Dessir' });
    expect(parseStructuredJson<Array<{ name: string }>>('Result: [{"name": "A"}, {"name": "B"}]')).toEqual([
      { name: 'A' }, { name: 'B' },
    ]);
    for (const bad of ['not json at all', '{"name": "Dess']) {
      expect(() => parseStructuredJson(bad)).toThrowError('AI choked answering. Please try again.');
    }
  });
});
