// Conservative detection in free text; the caller redacts the whole line so
// ports, zone IDs and suffixes cannot accidentally remain in the preview.
export function containsIpAddress(text) {
    for (const match of text.matchAll(/(?<!\d)(?:\d{1,3}\.){3}\d{1,3}(?!\d)/g)) {
        if (match[0].split('.').every(part => Number(part) <= 255)) return true;
    }
    // Compressed and full IPv6 forms; do not treat HH:MM:SS as an address.
    for (const [candidate] of text.matchAll(/[\da-f:]+/gi)) {
        if (!candidate.includes('::') && candidate.split(':').length < 8) continue;
        // A colon may separate the address from a label such as "peer:2001:db8::1".
        // Validate locally with the browser's URL parser. No network request.
        const suffix = candidate.slice(candidate.indexOf(':') + 1);
        for (const literal of [candidate, suffix]) {
            try { new URL(`http://[${literal}]/`); return true; } catch { /* not IPv6 */ }
        }
    }
    return false;
}
