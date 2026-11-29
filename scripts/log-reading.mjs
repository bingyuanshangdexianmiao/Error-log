import {formatLogItem, logParts} from './safe-display.mjs';

export function bodyText(content) {
    return Array.isArray(content) ? content.map(formatLogItem).join('\n') : formatLogItem(content);
}

// Run against the same text the player can read, including real line breaks in
// console arguments. The index lets the renderer explain even cross-line regexes.
export function findLogMatch(log, matcher) {
    const header = [log.location, ...log.sources, log.category, log.summary].join('\n') + '\n';
    const i = (header + bodyText(log.content)).search(matcher);
    if (i >= 0) return {offset: i < header.length ? null : i - header.length};
    // Older searches may explicitly target the serialized console argument array.
    if (Array.isArray(log.content) && (header + formatLogItem(log.content)).search(matcher) >= 0) return {serialized: true};
    return null;
}

const newline = /\r\n|[\n\r\u2028\u2029]/g;
export function readingView(log, match) {
    const parts = logParts(log.content);
    const text = parts.map(p => p.text).join('');
    const lines = 1 + (text.match(newline)?.length ?? 0);
    const same = text === log.summary;
    const object = (Array.isArray(log.content) ? log.content : [log.content]).some(item => item !== null && typeof item === 'object');
    const fold = !same && (lines > 1 || object || text.length > 160);
    let hint = '';
    if (fold && match?.offset != null) {
        const offset = match.offset;
        const prefix = text.slice(0, offset);
        let line = 1, lineStart = 0;
        for (const br of prefix.matchAll(newline)) { line++; lineStart = br.index + br[0].length; }
        const a = Math.max(lineStart, offset - 45);
        const sample = text.slice(a, a + 160).split(/\r\n|[\r\n\u2028\u2029]/,1)[0];
        hint = `命中第 ${line} 行：${a > lineStart ? '…' : ''}${sample}${sample.length === 160 && /[^\r\n\u2028\u2029]/.test(text.charAt(a + 160)) ? '…' : ''}`;
    } else if (fold && match?.serialized) hint = '命中结构化参数的序列化文本';
    // For identical single-line text show only the tokenized original: source
    // references remain keyboard-operable even when the summary is suppressed.
    return {parts, same, fold, lines, hint};
}
