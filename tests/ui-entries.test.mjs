import test from 'node:test';
import assert from 'node:assert/strict';
import { addSceneTools, addSettingsButton, registerViewerKeybinding, updateFloatingLock } from '../scripts/ui-entries.mjs';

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

test('设置入口优先 V14 游戏设置区，支持包装的旧版根节点与布局回退，重复渲染不重复添加', () => {
    for (const targetSelector of ['#settings-game', 'section.settings', null]) {
        const original = {};
        const children = [original];
        const target = {prepend: panel => children.unshift(panel)};
        let called = 0;
        const root = {
            ...target,
            querySelector: selector => selector === '[data-error-log-open]'
                ? children[0]?.parts?.[0]
                : selector === targetSelector ? target : null,
            ownerDocument: {createElement: tag => ({tag, dataset: {}, append(...parts) {this.parts = parts;}, addEventListener(k, fn) {this[k] = fn;}})}
        };
        const html = targetSelector === 'section.settings' ? [root] : root;
        for (let i = 0; i < 2; i++) addSettingsButton(html, () => ++called);
        assert.equal(children.length, 2);
        assert.equal(children[1], original);
        const [button, tip] = children[0].parts;
        assert.equal(button.type, 'button');
        assert.match(button.innerHTML, /Error Log/);
        assert.match(tip.textContent, /Alt\+L（默认）/);
        button.click();
        assert.equal(called, 1);
    }
});

test('快捷键可供玩家修改、延后处理，只在可用且无输入焦点时打开', t => {
    const previousConst = globalThis.CONST;
    globalThis.CONST = {KEYBINDING_PRECEDENCE: {DEFERRED: 2}};
    t.after(() => {
        if (previousConst === undefined) delete globalThis.CONST;
        else globalThis.CONST = previousConst;
    });
    const calls = [];
    let opened = 0;
    const game = {ready: false, keyboard: {hasFocus: false}, keybindings: {register: (...args) => calls.push(args)}};
    registerViewerKeybinding(game, () => ++opened);
    assert.equal(calls.length, 1);
    const [namespace, action, config] = calls[0];
    assert.deepEqual([namespace, action], ['Error-log', 'openViewer']);
    assert.deepEqual(config.editable, [{key: 'KeyL', modifiers: ['Alt']}]);
    assert.equal(config.restricted, false);
    assert.equal(config.uneditable, undefined);
    assert.equal(config.precedence, CONST.KEYBINDING_PRECEDENCE.DEFERRED);
    assert.equal(config.onDown({}), false);
    game.ready = true;
    game.keyboard.hasFocus = true;
    assert.equal(config.onDown({}), false);
    game.keyboard.hasFocus = false;
    for (const context of [
        {repeat: true},
        {event: {repeat: true}},
        {event: {isComposing: true}},
        {event: {defaultPrevented: true}},
        {event: {target: {isContentEditable: true}}},
        {event: {target: {closest: selector => selector.includes('dialog[open]')}}},
        {event: {composedPath: () => [{closest: selector => selector.includes('input')}]}}
    ]) assert.equal(config.onDown(context), false);
    assert.equal(opened, 0);
    // Opening the viewer must not consume this key for other Foundry actions.
    assert.equal(config.onDown({event: {target: {}}}), false);
    assert.equal(opened, 1);
});

test('悬浮按钮锁定状态即时同步可见标识、标题及读屏名称', () => {
    assert.doesNotThrow(() => updateFloatingLock(null, true));
    const button = {dataset: {}, setAttribute(name, value) {this[name] = value;}};
    for (const locked of [false, true, false]) {
        updateFloatingLock(button, locked);
        const status = locked ? /已锁定/ : /未锁定，可拖动/;
        assert.equal(button.dataset.positionLocked, String(locked));
        assert.match(button.title, status);
        assert.match(button['aria-label'], status);
        assert.match(button['aria-label'], /打开 Error Log/);
    }
});
