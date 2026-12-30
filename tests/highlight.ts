import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync,strFromU8} from 'fflate';
import {loadZmd,OPT_ALL,OPT_GFM} from '../web/lib/zmd.ts';
const z=await loadZmd(readFileSync(new URL('../zig-out/bin/zmd.wasm',import.meta.url)));
z.init(OPT_ALL);
const cases=[
 ['==hello==','<mark>hello</mark>'],
 ['==bold **inside** and *italic*==','<mark>bold <strong>inside</strong> and <em>italic</em></mark>'],
 ['**==nested==**','<strong><mark>nested</mark></strong>'],
 ['==[link](https://example.com)==','<mark><a href="https://example.com">link</a></mark>'],
 ['==café 😀==','<mark>café 😀</mark>'],
 ['==one== and ==two==','<mark>one</mark> and <mark>two</mark>'],
 ['| A |\n| --- |\n| ==cell== |','<mark>cell</mark>'],
];
for(const [source,expected] of cases){z.setText(source);assert(z.html().includes(expected),z.html());assert.equal(z.htmlOf(source),z.html());}
for(const source of ['`==code==`','```txt\n==code==\n```','\\==escaped==','=single=','===triple===','== unfinished','unfinished ==','== spaced ==','$a == b$']){
 z.setText(source);assert(!z.html().includes('<mark>'),source);
}
z.setText('==keep==');z.setOptions(OPT_GFM);assert(!z.html().includes('<mark>'));z.setOptions(OPT_ALL);assert(z.html().includes('<mark>keep</mark>'));
const decoder=new TextDecoder();
assert.match(decoder.decode(z.exportDocument(0,'')),/#highlight\[keep\]/);
assert.match(decoder.decode(z.exportDocument(2,'')),/\\colorbox\{yellow!35\}\{keep\}/);
const epub=unzipSync(z.exportDocument(1,''));assert(Object.values(epub).some(bytes=>strFromU8(bytes).includes('<mark>keep</mark>')));
const docx=unzipSync(z.exportDocument(3,JSON.stringify({serif:false,leading:1.5,after:8})));
assert.match(strFromU8(docx['word/document.xml']),/FFF2A8/);
console.log('PASS: highlight syntax, nesting, escapes, code isolation, options and HTML/PDF-source/EPUB/LaTeX/DOCX exports');
