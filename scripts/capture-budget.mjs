// Sizes are UTF-16 code units. The aggregate limit includes JSON escaping,
// property names, separators and truncation markers, not just leaf strings.
export const LIMITS = Object.freeze({ json: 16384, text: 4096, key: 128, location: 512, depth: 6, items: 32, nodes: 256 });
const CUT = '…[截断]';
const UNREADABLE = '[不可读取]';
const size = value => JSON.stringify(value).length;

function clip(text, limit) {
    if (text.length <= limit) return text;
    // Detach the prefix: V8 sliced strings can otherwise retain a multi-MB input.
    return text.slice(0, Math.max(0, limit - CUT.length)).split('').join('') + CUT;
}

export function captureLocation(value) {
    return typeof value === 'string' ? clip(value, LIMITS.location) : '[未知位置]';
}

export function readField(value, key) {
    try { return value?.[key]; } catch { return UNREADABLE; }
}

export function isErrorValue(value) {
    try { return value instanceof Error; } catch { return false; }
}

function ownValue(value, key) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor) return null;
    return Object.hasOwn(descriptor, 'value') ? descriptor.value : '[访问器]';
}

// For rejection objects with a stack, avoid executing non-Error accessors.
export function rejectionStack(reason) {
    if (isErrorValue(reason)) return readField(reason, 'stack') ?? null;
    try { return typeof reason === 'object' && reason !== null ? ownValue(reason, 'stack') : null; }
    catch { return UNREADABLE; }
}

// No user toJSON/toString, no cloning before applying bounds. Only already-
// bounded strings are measured; the original graph is never JSON.stringify'd.
export function captureSnapshot(input) {
    let nodes = 0;
    const path = new WeakSet();
    function visit(value, depth, budget) {
        nodes++;
        try {
            if (value === null || typeof value === 'boolean') return value;
            if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
            if (typeof value !== 'object') {
                let text;
                switch (typeof value) {
                    case 'string': text = value; break;
                    case 'function': text = '[Function]'; break;
                    case 'bigint': text = value >= -9007199254740991n && value <= 9007199254740991n ? String(value) : '[BigInt 已截断]'; break;
                    case 'symbol': text = 'Symbol(' + clip(value.description ?? '', LIMITS.text) + ')'; break;
                    default: text = 'undefined';
                }
                text = clip(text, LIMITS.text);
                if (size(text) <= budget) return text;
                // A UTF-16 unit costs at most six JSON characters (\uXXXX).
                return text.slice(0, Math.floor((budget - size(CUT)) / 6)) + CUT;
            }
            if (value instanceof Date) {
                return Number.isFinite(Date.prototype.getTime.call(value)) ? Date.prototype.toISOString.call(value) : null;
            }
            if (depth >= LIMITS.depth) return CUT;
            if (path.has(value)) return '[Circular]';
            if (typeof HTMLElement !== 'undefined' && value instanceof HTMLElement) {
                const field = key => { const s = readField(value, key); return typeof s === 'string' ? clip(s, LIMITS.key) : ''; };
                return visit(`<${field('tagName').toLowerCase()} class="${field('className')}" id="${field('id')}">...`, depth, budget);
            }
            if (isErrorValue(value)) {
                const field = key => { const s = readField(value, key); return typeof s === 'string' ? s : UNREADABLE; };
                value = {isError: true, message: field('message'), stack: field('stack')};
            }
            path.add(value);
            try {
                const array = Array.isArray(value), out = array ? [] : Object.create(null);
                let remaining = budget - 2, count = 0;
                // Reserve a marker for this container before descending. Using
                // the compact JSON size of bounded children keeps accounting local.
                const reserve = array ? size(CUT) + 1 : size(CUT) + size(true) + 2;
                const append = key => {
                    // Do not shorten a key and keep its value: that could hide a
                    // sensitive key suffix from downstream report redaction.
                    if (!array && key.length > LIMITS.key) { out[CUT] = true; return false; }
                    const name = array ? '' : key;
                    const overhead = (count ? 1 : 0) + (array ? 0 : size(name) + 1);
                    const available = remaining - overhead - reserve;
                    if (count >= LIMITS.items || nodes >= LIMITS.nodes || available < 32 || (!array && Object.hasOwn(out, name))) {
                        if (array) out.push(CUT); else out[CUT] = true;
                        return false;
                    }
                    const child = visit(ownValue(value, key), depth + 1, available);
                    if (array) out.push(child); else out[name] = child;
                    remaining -= overhead + size(child);
                    count++;
                    return true;
                };
                if (array) {
                    for (let i = 0, n = value.length; i < n; i++) {
                        if (!append(i)) break;
                    }
                } else {
                    // Stop at the first omitted key instead of cloning all values.
                    for (const key in value) {
                        if (!Object.hasOwn(value, key)) break;
                        if (!append(key)) break;
                    }
                }
                return out;
            } finally { path.delete(value); }
        } catch { return UNREADABLE; }
    }
    return visit(input, 0, LIMITS.json);
}
