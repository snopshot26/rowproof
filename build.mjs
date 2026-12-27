import {readFileSync, writeFileSync} from 'node:fs';
const read = path => readFileSync(new URL(path,import.meta.url),'utf8');
const html=read('src/view.html');
const core=read('src/rowproof.mjs').replace(/^export (?=(?:async )?function )/gm,'');
if (html.split('/*CORE*/').length !== 2 || /<\/script/i.test(core))
  throw Error('Expected one placeholder for the RowProof module');
writeFileSync(new URL('./docs/index.html',import.meta.url),html.replace('/*CORE*/',()=>core));
