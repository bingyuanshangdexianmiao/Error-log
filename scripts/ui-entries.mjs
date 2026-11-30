// V13/V14 use a keyed token tool collection. Accept legacy array-shaped
// collections as well; no synthetic InteractionLayer is required for buttons.
export function addSceneTools(controls, isGM, openViewer, clearLogs) {
    if (!isGM || !controls) return;
    const tokens = Array.isArray(controls)
        ? controls.find(c => c.name === 'token' || c.name === 'tokens')
        : controls.tokens ?? controls.token;
    const tools = tokens?.tools;
    if (!tools) return;
    for (const [name, title, icon, action] of [
        ['error-log-open', '查看错误日志', 'fas fa-bug', openViewer],
        ['error-log-clear', '清空错误日志', 'fas fa-trash', clearLogs]
    ]) {
        const button = {name, title, icon, button: true, visible: true};
        if (Array.isArray(tools)) {
            if (!tools.some(t => t.name === name)) tools.push({...button, onClick: action});
        } else if (!Object.hasOwn(tools, name)) {
            const order = Math.max(0, ...Object.values(tools).map(t => Number(t.order) || 0)) + 1;
            tools[name] = {...button, order, onChange: action};
        }
    }
}

export function addSettingsButton(html, openViewer) {
    const root = html?.querySelector ? html : html?.[0];
    if (!root || root.querySelector('[data-error-log-open]')) return;
    // V14 renders the settings tab as a native element, including when popped out.
    const target = root.querySelector('#settings-game') ?? root.querySelector('section.settings') ?? root;
    const doc = root.ownerDocument;
    const panel = doc.createElement('div');
    panel.className = 'error-log-settings-entry';
    const button = doc.createElement('button');
    button.type = 'button';
    button.dataset.errorLogOpen = '';
    button.innerHTML = '<i class="fas fa-bug" aria-hidden="true"></i> Error Log · 查看错误日志';
    button.addEventListener('click', openViewer);
    const tip = doc.createElement('p');
    tip.textContent = '也可点悬浮按钮或按 Alt+L（默认）；可在「配置按键」中修改。';
    panel.append(button, tip);
    target.prepend(panel);
}

export function registerViewerKeybinding(game, openViewer) {
    game.keybindings?.register('Error-log', 'openViewer', {
        name: '打开 Error Log 查看器',
        hint: '查看本机采集的错误日志。可修改或取消绑定。',
        editable: [{key: 'KeyL', modifiers: ['Alt']}],
        restricted: false,
        precedence: CONST.KEYBINDING_PRECEDENCE.DEFERRED,
        onDown: context => {
            const event = context?.event;
            if (!game.ready || game.keyboard?.hasFocus || context?.repeat || event?.repeat
                || event?.isComposing || event?.defaultPrevented) return false;
            // Covers editors and custom controls that may opt out of Foundry's focus handling.
            const target = event?.composedPath?.()[0] ?? event?.target;
            if (target?.isContentEditable || target?.closest?.('input, textarea, select, [role="textbox"], dialog[open], [aria-modal="true"]')) return false;
            openViewer();
            // Leave the event unconsumed even if another action has the same deferred priority.
            return false;
        }
    });
}

export function updateFloatingLock(button, locked) {
    if (!button) return;
    const status = locked ? '位置已锁定' : '位置未锁定，可拖动';
    button.dataset.positionLocked = String(locked);
    button.setAttribute('aria-label', `打开 Error Log（${status}）`);
    button.title = `打开 Error Log · ${status}；右键清空日志`;
}
