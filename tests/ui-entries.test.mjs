import test from 'node:test';
import assert from 'node:assert/strict';
import { addSceneTools, addSettingsButton } from '../scripts/ui-entries.mjs';

test('GM 工具保留已有按钮、支持 keyed/array 两种结构且不重复注册', () => {
    for (const modern of [true, false]) {
        const original = {name: 'select', order: 3};
        const tools = modern ? {select: original} : [original];
        const controls = modern ? {tokens: {tools}} : [{name: 'token', tools}];
        let opened = 0, cleared = 0;
        const args = [() => ++opened, () => ++cleared];
        addSceneTools(controls, false, ...args);
        assert.deepEqual(Object.values(tools), [original]);
        for (let i = 0; i < 2; i++) addSceneTools(controls, true, ...args);
        const buttons = Object.values(tools);
        assert.equal(buttons.length, 3);
        assert.equal(buttons[0], original);
        buttons[1][modern ? 'onChange' : 'onClick']();
        buttons[2][modern ? 'onChange' : 'onClick']();
        assert.deepEqual([opened, cleared], [1, 1]);
    }
});

test('设置入口支持原生及 jQuery 包装根节点，重复渲染不重复添加', () => {
    for (const wrapper of [false, true]) {
        const added = []; let called = 0;
        const root = {
            querySelector: selector => selector.startsWith('[') ? added[0] : {append: b => added.push(b)},
            ownerDocument: {createElement: () => ({dataset: {}, addEventListener(k, fn) {this[k] = fn;}})}
        };
        for (let i = 0; i < 2; i++) addSettingsButton(wrapper ? [root] : root, () => ++called);
        assert.equal(added.length, 1);
        added[0].click(); assert.equal(called, 1);
    }
});
