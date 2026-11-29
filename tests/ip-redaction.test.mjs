import {test} from 'node:test';
import assert from 'node:assert/strict';
import {shareReportText} from '../scripts/share-report.mjs';

test('默认分享遮盖日志和摘要中的裸 IPv4、IPv6；正常时间不误判', () => {
    for (const ip of ['192.0.2.42:30000','[2001:db8::1]:30000','::1','2001:db8:0:0:0:0:0:1','fe80::abcd%eth0','::ffff:192.0.2.1']) {
        const text = shareReportText({logs:[{content:`connected to ${ip}`}]});
        assert.ok(!text.includes(ip), ip);
        assert.equal(JSON.parse(text).logs[0].content, '[已脱敏]');
    }
    const text = shareReportText({logs:[{content:'ready at 12:30:45'}]});
    assert.equal(JSON.parse(text).logs[0].content, 'ready at 12:30:45');
});
