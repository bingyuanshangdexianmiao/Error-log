import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {findLogMatch, readingView} from '../scripts/log-reading.mjs';

const record = (content, summary='概要') => ({content, summary, sources:[],category:'未分类',level:'error',type:'console',timestamp:'12:00'});

test('短消息只显示原文，源路径仍可复制；对象与多行日志折叠并按实际行计数', () => {
    const source = 'modules/demo/main.js:10:2';
    const short = readingView(record([source], source));
    assert.ok(short.same); assert.equal(short.fold,false);
    assert.deepEqual(short.parts, [{source:true, text:source}]);
    assert.equal(readingView(record([{}])).fold,true);
    const multi = readingView(record(['one\r\ntwo\u2028three']));
    assert.equal(multi.lines,3); assert.ok(multi.fold);
});

test('隐藏原文内的普通/跨行正则命中给出有界片段；标题命中不重复解释', () => {
    const log = record(['first\r\n'+'x'.repeat(1000)+'here <b>error</b> '+ 'Z'.repeat(400)+'\nfinal']);
    for (const regex of [/here/i,/HERE[\s\S]*?final/i]) {
        const hint = readingView(log, findLogMatch(log, regex)).hint;
        assert.match(hint,/命中第 2 行：….*here <b>error<\/b>/); assert.ok(hint.length < 185);
    }
    assert.equal(readingView(log,findLogMatch(log,/概要/)).hint,'');
    assert.ok(findLogMatch(log,/\\r\\n/).serialized);
});

test('原生按钮切换状态，刷新或切换筛选后同一组保持展开，清除重建则默认折叠', async t => {
    const set = (key,value) => {const old=Object.getOwnPropertyDescriptor(globalThis,key); Object.defineProperty(globalThis,key,{value,configurable:true}); t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key]);};
    set('window',{addEventListener(){}}); set('Hooks',{on(){}}); set('Application',class{activateListeners(){} _replaceHTML(){} }); set('console',{warn(){},error(){},info(){},log(){}});
    await import('../scripts/main.js'); const {store,viewer} = window.ErrorLog;
    const entry = () => record(['first\nHTML <img>\nmodules/demo.js:123']);
    const now = new Date(0); store.add(entry(),now);
    viewer.searchQuery='<img>'; const item=viewer.getData().logs[0]; assert.equal(item.expanded,false); assert.match(item.hint, /第 2 行：HTML <img>/);
    let click, srcClick;
    viewer.activateListeners({find:sel=>({on(){},click(fn){if(sel === '.log-disclosure') click=fn; if(sel === '.source-copy') srcClick=fn;}})});
    const body={hidden:true}, hint={hidden:false};
    const row={dataset:{rowId:item.rowId},querySelector:s=>s==='.log-body'?body:hint};
    const button={dataset:{lines:3}, setAttribute(k,v){this[k]=v;},closest:()=>row,matches:s=>s==='.log-disclosure'};
    click({currentTarget:button}); assert.equal(button['aria-expanded'],'true'); assert.equal(body.hidden,false); assert.equal(hint.hidden,true);
    let focused=false; const root={querySelector:s=>s==='.error-log-layout'?{contains:()=>true}:s.includes('data-row-id')?{querySelector:()=>({focus(){focused=true;}})}:null};
    set('document',{activeElement:button}); set('CSS',{escape:String}); viewer._replaceHTML([root],{},{}); assert.ok(focused);
    let copied=''; window.ErrorLog.copyText=text=>{copied=text;}; srcClick({currentTarget:{innerText:'modules/demo.js:123'}}); assert.equal(copied,'modules/demo.js:123');
    viewer.searchQuery='absent'; assert.equal(viewer.getData().logs.length,0);
    store.add(entry(),now); viewer.searchQuery=''; assert.equal(viewer.getData().logs[0].expanded,true);
    const selection=store.logs; store.clear(selection); store.add(entry(),now);
    const replacement=viewer.getData().logs[0]; assert.notEqual(replacement.rowId,item.rowId); assert.equal(replacement.expanded,false);
    const tpl=readFileSync(new URL('../templates/log-viewer.html',import.meta.url),'utf8');
    assert.match(tpl,/<button type="button" class="log-disclosure"[^>]+aria-expanded=/); assert.match(tpl,/\{\{this\.hint\}\}/); assert.doesNotMatch(tpl,/\{\{\{|\{\{&/);
});
