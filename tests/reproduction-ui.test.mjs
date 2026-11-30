import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('查看器停止复现后保留日志及报告入口；新标记可重新计数', async t => {
    const set = (key, value) => {
        const saved = Object.getOwnPropertyDescriptor(globalThis, key);
        Object.defineProperty(globalThis, key, {value, configurable:true, writable:true});
        t.after(() => saved ? Object.defineProperty(globalThis, key, saved) : delete globalThis[key]);
    };
    let renders = 0, confirmReplacement = false;
    set('window', {addEventListener(){}, confirm:() => confirmReplacement});
    set('Hooks', {on(){}});
    set('Application', class {activateListeners() {} render() {renders++;}});
    set('console', {log(){}, error(){}, warn(){}, info(){}});
    await import('../scripts/main.js');
    const {viewer, store} = window.ErrorLog;
    const handlers = new Map();
    viewer.activateListeners({find: key => ({click: cb => handlers.set(key, cb), on(){}})});
    const click = name => handlers.get(`button[name="${name}"]`)();
    const add = () => store.add({type:'console', content:'same', level:'error', timestamp:'12:30'}, new Date());

    assert.equal(viewer.getData().reproductionTime, null);
    click('stop-reproduction');
    assert.equal(renders, 0);
    add();
    click('start-reproduction');
    assert.ok(viewer.getData().reproductionTime);
    assert.equal(viewer.getData().reproductionStoppedTime, null);
    add();
    click('stop-reproduction');
    assert.equal(renders, 2);
    assert.ok(viewer.getData().reproductionStoppedTime);
    const snapshot = store.reproductionSnapshot();
    assert.equal(snapshot.logs[0].count, 1);
    add();
    assert.equal(store.logs[0].count, 3);
    assert.equal(store.reproductionSnapshot().logs[0].count, 1);
    click('stop-reproduction');
    assert.equal(renders, 2);
    click('start-reproduction');
    assert.equal(renders, 2);
    assert.ok(viewer.getData().reproductionStoppedTime);
    confirmReplacement = true;
    click('start-reproduction');
    assert.equal(renders, 3);
    assert.equal(viewer.getData().reproductionStoppedTime, null);
    assert.equal(store.logs[0].count, 3);
    assert.deepEqual(store.reproductionSnapshot().logs, []);

    const template = readFileSync(new URL('../templates/log-viewer.html', import.meta.url), 'utf8');
    assert.match(template, /{{#if reproductionTime}}\s*{{#if reproductionStoppedTime}}[^{}]*{{reproductionStoppedTime}}[^{}]*{{else}}[\s\S]*?name="stop-reproduction"[^{}]*{{\/if}}\s*<button[^>]*name="reproduction-report"/);
});
