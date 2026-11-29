import test from 'node:test';
import assert from 'node:assert/strict';
import { LogStore } from '../scripts/log-store.mjs';

test('重复事件更新分组、次数和时间；容量淘汰最久未出现的分组', () => {
    const store = new LogStore(); store.maxLogs = 2;
    const entry = (content, level = 'error') => ({content, type:'console', level, timestamp:'12:00'});
    const first = new Date(0), last = new Date(100);
    const error = {stack:'at app (http://localhost/modules/demo/main.js:8)\nat foundry (http://localhost/scripts/foundry.mjs:5)'};
    store.add(entry(error), first); store.add(entry('other'), first); store.add(entry(error), last); store.add(entry(error, 'warning'), last);
    assert.equal(store.evicted, 1); assert.equal(store.logs.length, 2);
    const [group] = store.logs;
    assert.deepEqual(group.sources, ['模组:demo','Foundry 核心']); assert.equal(group.count, 2);
    assert.equal(group.firstSeen,first.toISOString()); assert.equal(group.lastSeen,last.toISOString());
    store.clear([group]); assert.equal(store.logs[0].level,'warning'); store.clear(null); assert.equal(store.evicted,0);
});

test('采集集成：控制台兜底、规则、刷新节流、钩子配对、筛选清理', async () => {
    const hooks = new Map(), calls = [], timers = []; const originals = {};
    const set = (k,v) => { originals[k] = Object.getOwnPropertyDescriptor(globalThis,k); Object.defineProperty(globalThis,k,{value:v,configurable:true,writable:true}); };
    try {
        set('window',{addEventListener(){},confirm:()=>true}); set('Application',class {}); set('HTMLElement',class {});
        set('Hooks',{on:(name,cb)=>hooks.set(name,cb)}); set('document',{getElementById:()=>null});
        set('game',{version:'14',system:{id:'demo',version:'1'},settings:{get:()=>[false,'regex:[','regex:^quiet']}});
        set('setTimeout',cb=>timers.push(cb)); set('console',Object.fromEntries(['error','info','warn','log'].map(k=>[k,(...values)=>calls.push([k,...values])])));
        await import('../scripts/main.js');
        const c = window.ErrorLog; c.showToast=()=>{}; c.loadIgnoreRules();
        const notices = [];
        set('ui', {notifications:{warn:msg=>notices.push(msg), info:msg=>notices.push(msg)}});
        set('navigator', {});
        assert.equal(await c.copyText('test', 'copied'), false);
        assert.match(notices.pop(), /无法复制/);
        let copied;
        navigator.clipboard = {writeText:async text=>{copied=text;}};
        assert.equal(await c.copyText('test', 'copied'), true);
        assert.equal(copied, 'test'); assert.equal(notices.pop(), 'copied');
        console.info('quiet'); assert.equal(c.logs.length,0); console.info('keep'); console.info('keep'); assert.equal(c.logs[0].count,2); assert.equal(timers.length,1);
        const err = new Error('handled'); console.error(err); hooks.get('error')('Hooks.callback',err); await Promise.resolve();
        assert.equal(c.logs.length,2); assert.equal(c.logs[1].location,'Hooks.callback'); assert.equal(c.logs[1].count,1);
        hooks.get('error')('no console',new Error('hook only')); assert.equal(c.logs.length,3);
        const viewer=c.viewer; viewer.searchQuery='Hooks.callback'; assert.equal(viewer.getFilteredLogs().length,1);
        const format=c._formatContentString;
        c._formatContentString=()=>assert.fail('未改变的搜索不应再次序列化已有分组');
        assert.equal(viewer.getFilteredLogs().length,1); c._formatContentString=format;
        viewer.isRegexSearch=true; viewer.searchQuery='^Hooks\\.callback'; assert.equal(viewer.getFilteredLogs().length,1);
        viewer.searchQuery='['; assert.deepEqual(viewer.getFilteredLogs(),[]); assert.equal(viewer.invalidSearch,true);
        viewer.isRegexSearch=false; viewer.searchQuery='Hooks.callback';
        window.confirm=()=>false; c.clearLogs(); assert.equal(c.logs.length,3); window.confirm=()=>true; c.clearLogs(viewer.getFilteredLogs()); assert.equal(c.logs.length,2);
        const bad = c.capture; c.capture=()=>{throw Error('collector failure');}; console.warn('original'); assert.ok(calls.some(([k,v])=>k==='warn'&&v==='original')); c.capture=bad;
        c.clearLogs(); assert.equal(c.logs.length,0);

        // Player workflow: the same oversized payload before and after the mark.
        const rows = Array.from({length:5000}, (_,id)=>({id, label:'ordinary-row', enabled:true}));
        console.info(rows); c.store.startReproduction(); console.info(rows); console.info(rows);
        assert.equal(c.logs[0].count,3);
        assert.equal(c.store.reproductionSnapshot().logs[0].count,2);
        assert.ok(c.store.keys.get(c.logs[0]).length < 20000);
        assert.match(c.getTxtReport(), /截断/);
        assert.equal(rows.length,5000);
    } finally { for(const [k,v] of Object.entries(originals)) { if(v) Object.defineProperty(globalThis,k,v); else delete globalThis[k]; } }
});
