import test from 'node:test';
import assert from 'node:assert/strict';
import { captureSnapshot, captureLocation, LIMITS } from '../scripts/capture-budget.mjs';

const huge = 'x'.repeat(100_000);
const check = value => {
    const snapshot = captureSnapshot(value);
    const json = JSON.stringify(snapshot);
    assert.ok(json.length <= LIMITS.json);
    assert.match(json, /截断/);
    return snapshot;
};

test('限制深度、单字符串、键、数组和对象宽度，并保留循环及截断标记', () => {
    let deep = 'end';
    for (let i = 0; i < 20000; i++) deep = {child: deep};
    assert.ok(!JSON.stringify(check(deep)).includes('end'));
    assert.equal(check(huge).length, LIMITS.text);
    assert.equal(captureLocation(huge).length, LIMITS.location);
    assert.ok(!JSON.stringify(check({[huge]: 'private'})).includes('private'));
    assert.equal(check(new Array(1e8)).length, LIMITS.items + 1);
    const wide = Object.fromEntries(Array.from({length: 4096}, (_, i) => ['k' + i, i]));
    assert.equal(Object.keys(check(wide)).length, LIMITS.items + 1);
    const loop = {}; loop.me = loop;
    assert.equal(captureSnapshot(loop).me, '[Circular]');
});

test('转义字符计入总预算；总节点数限制低字节量的大树', () => {
    for (const ch of ['\0', '\ud800', '"', '\\', '汉']) {
        check(Array.from({length: 30}, (_, i) => ({[ch.repeat(100) + i]: ch.repeat(10000)})));
    }
    const small = new Array(32).fill(1);
    const tree = check(new Array(32).fill(small));
    assert.ok(tree.flat().filter(x => x === 1).length < LIMITS.nodes);
});

test('快照不执行普通对象的 getter、toJSON 或类型转换，保留特殊键和可读小值', () => {
    let calls = 0;
    const bad = {get token() { calls++; }, toJSON() { calls++; }, toString() { calls++; }};
    const copy = captureSnapshot([bad, 12n, Symbol('tag'), undefined, Infinity, JSON.parse('{"__proto__":"value"}')]);
    assert.equal(calls, 0);
    assert.equal(copy[0].token, '[访问器]');
    assert.deepEqual(copy.slice(1, 5), ['12', 'Symbol(tag)', 'undefined', 'Infinity']);
    assert.equal(copy[5].__proto__, 'value');
    const when = new Date(0);
    when.toJSON = when.toISOString = () => { throw new Error('should use intrinsic'); };
    assert.equal(captureSnapshot(when), '1970-01-01T00:00:00.000Z');
    assert.equal(captureSnapshot(new Date(NaN)), null);
    assert.match(captureSnapshot(10n ** 10000n), /截断/);
    const revocable = Proxy.revocable({}, {}); revocable.revoke();
    assert.equal(captureSnapshot(revocable.proxy), '[不可读取]');
});

test('console、Foundry 钩子、window.error 和 rejection 均在入库前执行预算', async t => {
    const hooks = new Map(), events = new Map(), originals = [];
    function install(name, value) {
        const old = Object.getOwnPropertyDescriptor(globalThis, name);
        Object.defineProperty(globalThis, name, {configurable: true, writable: true, value});
        t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
    }
    install('window', {addEventListener: (k, v) => events.set(k, v)});
    install('Application', class {}); install('Hooks', {on: (k, v) => hooks.set(k, v)});
    install('console', Object.fromEntries(['log', 'warn', 'error', 'info'].map(k => [k, (...args) => originals.push(args)])));
    await import('../scripts/main.js');
    const collector = window.ErrorLog;
    collector.showToast = collector.scheduleRefresh = () => {};
    const err = new Error(huge); err.stack = huge;
    console.info(huge, ...new Array(50).fill(huge));
    console.error(err); hooks.get('error')(huge, err);
    events.get('error')({message: huge, filename: huge, error: err});
    events.get('unhandledrejection')({reason: err});
    await Promise.resolve();
    const logs = collector.logs;
    assert.deepEqual(logs.map(l => l.type), ['console', 'foundry', 'uncaught', 'promise']);
    assert.equal(logs[1].location.length, LIMITS.location);
    assert.equal(logs[1].content[0].stack.length, LIMITS.text);
    for (const log of logs) {
        const text = JSON.stringify(log.content);
        assert.ok(text.length <= LIMITS.json); assert.match(text, /截断/);
        assert.ok(log.rawText.length <= 500);
    }
    assert.ok(originals.some(args => args[0] === huge));
});
