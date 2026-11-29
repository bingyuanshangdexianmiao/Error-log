// Report schema version (not the module or FVTT version).
export const REPORT_VERSION = 1;
const UNKNOWN = 'unknown';
const browsers = [
    ['Electron', /\bElectron\//i], ['Edge', /\bEdg(?:e|A|iOS)?\//i],
    ['Opera', /\b(?:OPR|OPiOS)\//i], ['Firefox', /\b(?:Firefox|FxiOS)\//i],
    ['Chrome/Chromium', /\b(?:Chrome|Chromium|CriOS)\//i], ['Safari', /\bVersion\/[\d.]+.*\bSafari\//i]
];
const operatingSystems = [
    ['Android', /\bAndroid\b/i], ['iOS', /\b(?:iPhone|iPad|iPod)\b/i],
    ['ChromeOS', /\bCrOS\b/i], ['Windows', /\bWindows NT\b/i],
    ['macOS', /\bMacintosh\b/i], ['Linux', /\bLinux\b/i]
];
// Only major/minor; do not infer a marketing version from e.g. Windows NT 10.0.
const osVersionRules = {
    Windows: /Windows NT (\d{1,3}(?:\.\d{1,3})?)/i,
    macOS: /Mac OS X (\d{1,3}(?:[_.]\d{1,3})?)/i,
    iOS: /(?:CPU(?: iPhone)? OS|iPhone OS) (\d{1,3}(?:[_.]\d{1,3})?)/i,
    Android: /Android (\d{1,3}(?:\.\d{1,3})?)/i,
    ChromeOS: /CrOS [^\s();]+ (\d{1,5}(?:\.\d{1,3})?)/i
};
const read = (obj, key) => { try { return obj?.[key]; } catch { return undefined; } };
const token = (value, pattern) => typeof value === 'string' && value.length <= 64 && pattern.test(value) ? value : UNKNOWN;
const version = value => token(value, /^\d[\w.+-]*$/);
const systemId = value => token(value, /^[a-z0-9][a-z0-9._-]*$/i);
const buildNumber = value => Number.isSafeInteger(value) && value >= 0 ? value :
    typeof value === 'string' && /^\d{1,9}$/.test(value) ? Number(value) : UNKNOWN;

// Read only one navigator property at report creation. Never retain the raw
// agent string, brand versions, device model, platform details or hardware IDs.
export function collectEnvironment(game, navigator = read(globalThis, 'navigator')) {
    const release = read(game, 'release'), system = read(game, 'system');
    const primary = version(read(game, 'version'));
    const ua = read(navigator, 'userAgent');
    const family = rules => typeof ua === 'string' && ua.length <= 4096
        ? rules.find(([, re]) => re.test(ua))?.[0] ?? UNKNOWN : UNKNOWN;
    const operatingSystem = family(operatingSystems);
    const operatingSystemVersion = osVersionRules[operatingSystem]?.exec(ua)?.[1]?.replace('_', '.') ?? UNKNOWN;
    return {
        foundry: primary === UNKNOWN ? version(read(release, 'version')) : primary,
        foundryBuild: buildNumber(read(release, 'build')),
        system: {id: systemId(read(system, 'id')), version: version(read(system, 'version'))},
        client: {browser: family(browsers), operatingSystem, operatingSystemVersion}
    };
}

// Also validate direct/older snapshots at export; never spread arbitrary client
// properties into the output. A UA family is only inferred, never verified.
export function reportEnvironment(snapshot) {
    const foundry = version(snapshot.foundry), foundryBuild = buildNumber(snapshot.foundryBuild);
    const system = {id: systemId(snapshot.system?.id), version: version(snapshot.system?.version)};
    const known = (value, rules) => rules.some(([family]) => family === value) ? value : UNKNOWN;
    const client = {browser: known(snapshot.client?.browser, browsers), operatingSystem: known(snapshot.client?.operatingSystem, operatingSystems)};
    client.operatingSystemVersion = client.operatingSystem === UNKNOWN ? UNKNOWN : token(snapshot.client?.operatingSystemVersion, /^\d{1,5}(?:\.\d{1,3})?$/);
    const basis = (value, confidence) => value === UNKNOWN ? UNKNOWN : confidence;
    return {foundry, foundryBuild, system, client, environmentConfidence: {
        foundry: basis(foundry, 'reported'), foundryBuild: basis(foundryBuild, 'reported'),
        system: {id: basis(system.id, 'reported'), version: basis(system.version, 'reported')},
        client: {browser: basis(client.browser, 'inferred'), operatingSystem: basis(client.operatingSystem, 'inferred'),
            operatingSystemVersion: basis(client.operatingSystemVersion, 'ua-compatibility-version')}
    }};
}
