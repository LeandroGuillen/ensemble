import { markdownToHtml } from './markdown.utils';

describe('markdown.utils', () => {
  it('renders headings, lists, emphasis, code, blockquotes, and reference links without emphasis bleed', () => {
    const list = markdownToHtml('* Sonrisa cálida\n\n## Características clave\n\n* Inteligente');
    expect(list).toContain('<h2>Características clave</h2>');
    expect(list).toContain('<ul><li><p>Sonrisa cálida</p></li></ul>');
    expect(list).not.toContain('<em>');

    for (let depth = 1; depth <= 6; depth++) {
      expect(markdownToHtml(`Before\n${'#'.repeat(depth)} Heading\nAfter`))
        .toBe(`<p>Before</p><h${depth}>Heading</h${depth}><p>After</p>`);
    }
    expect(markdownToHtml('*Sonrisa*\n\n## **Clave**')).toBe('<p><em>Sonrisa</em></p><h2><strong>Clave</strong></h2>');
    expect(markdownToHtml('*unfinished\n\n## Heading\n\nending*')).not.toContain('<em>');
    expect(markdownToHtml('```\n## Heading\n**bold**\n```\n\n`*code*`'))
      .toBe('<pre><code>## Heading\n**bold**</code></pre><p><code>*code*</code></p>');

    const blocks = markdownToHtml('> A quote\n\n3. Third\n4. Fourth\n\n[reference][ref]\n\n[ref]: https://example.com');
    expect(blocks).toContain('<blockquote><p>A quote</p></blockquote>');
    expect(blocks).toContain('<ol start="3">');
    expect(blocks).toContain('href="https://example.com"');
  });

  it('escapes raw HTML and blocks unsafe link protocols while escaping safe query strings', () => {
    expect(markdownToHtml('<script>alert(1)</script>')).not.toContain('<script>');
    expect(markdownToHtml('[bad](javascript:alert%281%29)')).not.toContain('href=');
    expect(markdownToHtml('[safe](https://example.com?q=a&b=c)')).toContain('href="https://example.com?q=a&amp;b=c"');
  });
});
