import test from 'node:test';
import assert from 'node:assert/strict';
import {loadStationery,loadStudio,svg} from './helpers-stationery.mjs';

const S=loadStationery();
const line=(text,attrs='')=>`<text x="408" y="45" text-anchor="middle" ${attrs}>${text}</text>`;

test('a requested title survives design, simplification and a second validation',async()=>{
  const studio=loadStudio(S);
  const title=line('Alice &amp; 李 · &lt;Winter&gt;','font-size="32" font-weight="bold" font-family="serif"');
  const raw=svg('<defs><filter id="f"><feTurbulence numOctaves="99"/></filter></defs>'+title);
  const result=await studio.design(async prompt=>{
    assert.match(prompt,/real <text>/);
    assert.match(prompt,/Keep horizontal top borders above y=20/);
    assert.match(prompt,/x="408" text-anchor="middle"/);
    return {ok:true,text:raw};
  },'Center the title');
  assert.ok(result.ok,result.reason);
  assert.ok(result.note);
  assert.match(result.svg,/Alice &amp; 李 · &lt;Winter&gt;<\/text>/);
  assert.equal(S.sanitize(result.svg).svg,result.svg);
  assert.equal(S.sanitize(svg(line('abcd'))).cost-S.sanitize(svg(line('a'))).cost,3);
});

test('only bounded plain lettering is accepted and remains escaped',()=>{
  for(const input of [line('x'.repeat(97)),line('Title').repeat(9),line('<g/>'),line('&#1;'),line('&unknown;'),
    line('a','font-size="99999"'),line('a','font-family="url(#x)"'),line('a','onclick="run()"'),
    line('a','id="repeat"'),line('a','transform="scale(8)"'),line('a','fill="url(#a)"'),
    '<defs>'+line('x')+'</defs>','<text x="0 1" y="3">a</text>','<text x="5">a</text>']){
    assert.equal(S.simplify(svg(input)).ok,false,input);
  }
  const escaped=S.sanitize(svg(line('&lt;script&gt; &amp; &#x4E2D;')));
  assert.ok(escaped.ok,escaped.reason);
  assert.match(escaped.svg,/&lt;script&gt; &amp; 中/);
});
