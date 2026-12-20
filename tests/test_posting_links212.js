'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'lib', 'posting_store.js'), 'utf8');
const context = {URL, console};
context.globalThis = context;
vm.runInNewContext(source, context, {filename: 'lib/posting_store.js'});
const posts = context.MediaLatchPosts;

const base = {text: '', includeSource: false, delivery: 'text', channel: ''};
const editBase = {text: '', includeSource: false, delivery: 'media', channel: ''};
const links = value => (typeof value === 'string' ? posts.inline(value) : value).parts.filter(part => part.url);
const throwsCode = (fn, code) => assert.throws(fn, error => error && error.message === code);

{
  const input = '🙂 <a href="https://example.com/a?x=1&amp;y=2">L&amp;😀</a> + [MD & <x>](https://example.com/m%28x%29)';
  const parsed = posts.inline(input);
  assert.equal(parsed.text, '🙂 L&😀 + MD & <x>');
  assert.equal(parsed.parts.filter(part => part.url).length, 2);
  assert.equal(parsed.parts[1].start, input.indexOf('<a'));
  assert.equal(parsed.parts[1].end, input.indexOf('</a>') + 4);
  assert.equal(parsed.parts[3].start, input.indexOf('[MD'));
  assert.equal(parsed.parts[3].end, input.length);
  assert.equal(parsed.html, '🙂 <a href="https://example.com/a?x=1&amp;y=2">L&amp;😀</a> + <a href="https://example.com/m%28x%29">MD &amp; &lt;x&gt;</a>');
}

{
  const parsed = posts.inline('[one](https://one.example) / [two](https://two.example)');
  assert.equal(links(parsed).map(part => part.url).join('|'), 'https://one.example/|https://two.example/');
  assert.equal(parsed.text, 'one / two');
  assert.equal(parsed.parts[1].text, ' / ');
  assert.equal(parsed.parts[1].url, undefined);
}

{
  const fallback = posts.render({...base, signatureText: 'plain signature', signatureUrl: 'https://fallback.example'});
  assert.equal(fallback.text, 'plain signature');
  assert.equal(fallback.html, '<a href="https://fallback.example/">plain signature</a>');
  assert.equal(JSON.stringify(fallback.paragraphs), JSON.stringify([[{text: 'plain signature', url: 'https://fallback.example/'}]]));

  const linked = posts.render({...base, signatureText: 'A [linked](https://inline.example) B', signatureUrl: 'https://ignored.example'});
  assert.equal(linked.text, 'A linked B');
  assert.equal(linked.html, 'A <a href="https://inline.example/">linked</a> B');
  assert.equal(linked.html.includes('ignored.example'), false);
  assert.equal(JSON.stringify(linked.paragraphs[0]), JSON.stringify([
    {text: 'A '},
    {text: 'linked', url: 'https://inline.example/', start: 2, end: 34},
    {text: ' B'}
  ]));
}

{
  const parsed = posts.inline('&amp; <a href="https://example.com">&lt;X&gt;</a>');
  assert.equal(parsed.text, '&amp; <X>');
  assert.equal(parsed.html, '&amp;amp; <a href="https://example.com/">&lt;X&gt;</a>');
  const hostile = posts.inline('["><b>](https://safe.example/?q=1&x=2)');
  assert.equal(hostile.text, '"><b>');
  assert.equal(hostile.html, '<a href="https://safe.example/?q=1&amp;x=2">&quot;&gt;&lt;b&gt;</a>');
}

{
  for (const value of [
    '<a href="https://outer.example">outer <a href="https://inner.example">inner</a></a>',
    '<a href="javascript:alert(1)">bad</a>',
    '[bad](http://example.com)',
    '[outer [inner](https://inner.example)](https://outer.example)',
    '<a href="https://outer.example">[inner](https://inner.example)</a>',
    '<a href="https://outer.example">[inner](https://inner.example)</a> [ok](https://ok.example)'
  ]) {
    const parsed = posts.inline(value);
    assert.equal(links(parsed).length, value.endsWith('[ok](https://ok.example)') ? 1 : 0, value);
  }
  assert.equal(posts.inline('[x](https://bad.example/(raw))').parts.some(part => part.url), false);
}

{
  const input = '🙂[label](https://unicode.example)';
  const link = links(posts.inline(input))[0];
  assert.equal(link.start, 2);
  assert.equal(link.end, input.length);
  assert.equal(input.slice(link.start, link.end), '[label](https://unicode.example)');
}

{
  throwsCode(() => posts.wrapLink('prefix [old](https://old.example) suffix', 10, 13, 'https://new.example', 'new'), 'POST_LINK_INVALID');
  throwsCode(() => posts.wrapLink('prefix <a href="https://old.example">old</a> suffix', 22, 25, 'https://new.example', 'new'), 'POST_LINK_INVALID');
  const wrapped = posts.wrapLink('plain', 0, 0, 'https://new.example', 'new');
  assert.equal(wrapped.value, '<a href="https://new.example/">new</a>plain');
}

{
  assert.doesNotThrow(() => posts.edits({...editBase, signatureText: 'x'.repeat(4096)}));
  throwsCode(() => posts.edits({...editBase, signatureText: 'x'.repeat(4097)}), 'POST_INVALID');
  const value = '[default](https://default.example)';
  const roundTrip = posts.defaults({...editBase, signatureText: value, signatureUrl: 'https://fallback.example'});
  assert.equal(roundTrip.signatureText, value);
  assert.equal(roundTrip.signatureUrl, 'https://fallback.example');
}

{
  const markup = '<a href="https://body.example">body</a>';
  const plain = posts.render({...base, text: markup, textFormat: 'plain'});
  const linked = posts.render({...base, text: markup, textFormat: 'links'});
  assert.equal(plain.text, markup);
  assert.equal(plain.html, '&lt;a href=&quot;https://body.example&quot;&gt;body&lt;/a&gt;');
  assert.equal(linked.text, 'body');
  assert.equal(linked.html, '<a href="https://body.example/">body</a>');
}

{
  const d={...editBase,signatureText:'[One](https://one.example) | [Two](https://two.example)',embedTarget:'signature:1'};
  assert.equal(posts.render(d).linkPreview.url,'https://two.example/');
  assert.equal(posts.signatureLinks(d).length,2);
  assert.equal(posts.render({...d,signatureText:'[One](https://one.example)'}).linkPreview.is_disabled,true);
  assert.equal(posts.previewOptions({...d,embedTarget:'author',source:'https://x.com/a/status/123',includeSource:false}).is_disabled,true);
  assert.equal(posts.defaults(d).embedTarget,'signature:1');
  const author={...editBase,embedTarget:'author',authorLinkTarget:'post',authorProfile:'https://x.com/artist',source:'https://x.com/artist/status/123',includeSource:false};
  assert.equal(posts.previewOptions(author).is_disabled,true,'source OFF also disables the author preview URL');
  assert.equal(posts.previewOptions({...author,includeSource:true}).url,'https://x.com/artist','profile preview uses its own target when source is enabled');
  assert.equal(posts.previewOptions({...author,authorProfile:''}).is_disabled,true,'missing profile never falls back to the post');
  const custom={...editBase,embedTarget:'custom',embedUrl:'https://example.org/page?a=1#section',embedSmall:false,embedAbove:true};
  assert.equal(posts.edits(custom).embedUrl,custom.embedUrl);
  assert.equal(posts.defaults(custom).embedUrl,custom.embedUrl);
  assert.equal(posts.presetFormat(custom).embedUrl,custom.embedUrl);
  assert.equal(posts.previewOptions(custom).url,custom.embedUrl);
  assert.equal(posts.previewOptions(custom).prefer_large_media,true);
  assert.equal(posts.previewOptions({...custom,embedUrl:''}).is_disabled,true);
  for(const embedUrl of ['http://example.org','https://user:pass@example.org','javascript:bad','https://example.org/\n'])throwsCode(()=>posts.edits({...custom,embedUrl}),'POST_LINK_INVALID');
}
{
  const draft={...editBase,channel:'-1001234567890',includeSource:true,source:'https://example.com/post?track=1#fragment',author:'<artist & co>',sourceTemplate:'By {author}: {source}'};
  const rendered=posts.render(draft);
  assert.equal(rendered.text,'By <artist & co>: https://example.com/post');
  assert.equal(rendered.html,'By &lt;artist &amp; co&gt;: <a href="https://example.com/post">https://example.com/post</a>');
  assert.equal(rendered.paragraphs[0][1].text,'<artist & co>');
  assert.equal(rendered.paragraphs[0][3].url,'https://example.com/post');
  assert.equal(posts.render({...draft,author:'',language:'ru'}).text,'Источник: https://example.com/post');
  assert.equal(posts.render({...draft,source:'',author:''}).text,'');
  assert.equal(posts.render({...draft,includeSource:false}).text,'Author: <artist & co>');
  assert.equal(posts.vkCaption(draft),posts.vkCaption({...draft,sourceTemplate:''}));
  assert.equal(posts.defaults(draft).sourceTemplate,draft.sourceTemplate);
  assert.equal(posts.edits(draft).sourceTemplate,draft.sourceTemplate);
  assert.equal(posts.presetFormat(draft).sourceTemplate,draft.sourceTemplate);
  assert.equal(posts.presetFormat({...draft,sourceTemplate:''}).sourceTemplate,'');
  assert.equal('sourceTemplate' in posts.presetFormat(editBase),false,'legacy presets can keep the channel template');
  throwsCode(()=>posts.edits({...draft,sourceTemplate:'{unknown}'}),'POST_INVALID');
  throwsCode(()=>posts.defaults({...draft,sourceTemplate:'x'.repeat(1001)}),'POST_INVALID');
}
console.log('POSTLINK212 focused tests passed');
