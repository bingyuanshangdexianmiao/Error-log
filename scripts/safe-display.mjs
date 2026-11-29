// Return data, never markup. Handlebars is responsible for escaping each token.
export function formatLogItem(item) {
    if (item?.isError === true && typeof item.message === 'string' && (item.stack == null || typeof item.stack === 'string')) {
        return item.stack ? `${item.message}\n${item.stack}` : item.message;
    }
    return item !== null && typeof item === 'object' ? JSON.stringify(item, null, 2) : String(item);
}

export function logParts(content) {
    const parts = [];
    const items = Array.isArray(content) ? content : [content];
    items.forEach((item, index) => {
        if (index) parts.push({text: '\n'});
        const text = formatLogItem(item);
        // Anchor each match at a token boundary; long non-path strings are scanned once.
        const refs = /(?<![^\s("'`])(?:[^\s<>"'`()]+\.(?:js|mjs|ts|css|html|json):\d+(?::\d+)?)(?![\w:])/gi;
        let end = 0;
        for (const match of text.matchAll(refs)) {
            if (end < match.index) parts.push({text: text.slice(end, match.index)});
            parts.push({text: match[0], source: true});
            end = match.index + match[0].length;
        }
        if (end < text.length) parts.push({text: text.slice(end)});
    });
    return parts;
}

export function populateRuleList(container, rules) {
    const doc = container.ownerDocument;
    const fragment = doc.createDocumentFragment();
    const make = (tag, cls, text) => {
        const el = doc.createElement(tag);
        el.className = cls;
        if (text !== undefined) el.textContent = text;
        return el;
    };
    if (!rules.size) fragment.append(make('div', 'no-rules-msg', '暂无屏蔽规则'));
    for (const rule of rules) {
        if (typeof rule !== 'string') continue;
        const isRegex = rule.startsWith('regex:');
        const display = isRegex ? rule.slice(6) : rule;
        const row = make('div', 'filter-item');
        const label = make('span', 'filter-text');
        label.title = display;
        if (isRegex) label.append(make('span', 'filter-type-badge', 'REGEX'));
        label.append(doc.createTextNode(display));
        const remove = make('button', 'filter-delete');
        remove.type = 'button';
        remove.dataset.rule = rule;
        remove.append(make('i', 'fas fa-trash'), doc.createTextNode(' 删除'));
        row.append(label, remove);
        fragment.append(row);
    }
    container.replaceChildren(fragment);
}

export function setToastContent(toast, message) {
    const doc = toast.ownerDocument;
    const icon = doc.createElement('i');
    icon.className = 'fas fa-exclamation-circle';
    const label = doc.createElement('span');
    label.textContent = message;
    toast.replaceChildren(icon, label);
}
