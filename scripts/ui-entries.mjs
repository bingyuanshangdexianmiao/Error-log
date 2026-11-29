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
    const target = root.querySelector('section.settings, #settings-game') ?? root;
    const button = root.ownerDocument.createElement('button');
    button.type = 'button';
    button.dataset.errorLogOpen = '';
    button.innerHTML = '<i class="fas fa-bug" inert></i> 查看错误日志';
    button.addEventListener('click', openViewer);
    target.append(button);
}
