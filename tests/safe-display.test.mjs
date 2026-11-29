import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {logParts, populateRuleList, setToastContent} from '../scripts/safe-display.mjs';

const literal = '<em title="sample">&amp; 一段日志</em>';
test('日志消息、对象和堆栈保留原文，只有源码引用带标记', () => {
    const stack = 'at check (modules/Example/main.mjs:24:8)';
    const parts = logParts([{isError: true, message: literal, stack}, {content: literal}]);
    assert.equal(parts.map(p => p.text).join(''), `${literal}\n${stack}\n${JSON.stringify({content: literal}, null, 2)}`);
    assert.deepEqual(parts.filter(p => p.source), [{text: 'modules/Example/main.mjs:24:8', source: true}]);
    const ordinary = {isError: true, message: Object.assign(Object.create(null), {details: 123})};
    assert.equal(logParts(ordinary).map(p => p.text).join(''), JSON.stringify(ordinary, null, 2));
    const tpl = readFileSync(new URL('../templates/log-viewer.html', import.meta.url), 'utf8');
    assert.doesNotMatch(tpl, /\{\{\{|\{\{&/);
    assert.match(tpl, /<span class="source-ref">\{\{text\}\}<\/span>/);
});

// A deliberately small DOM double with no HTML parser. Unexpected HTML writes fail.
function element(tag) {
    return {tag, children: [], dataset: {}, ownerDocument: doc,
        append(...children) {this.children.push(...children);},
        replaceChildren(...children) {this.children = children;},
        set innerHTML(_) {throw Error('仅可写文本');}
    };
}
const doc = {createElement: element, createDocumentFragment: () => element('#fragment'),
    createTextNode: text => ({tag: '#text', textContent: text})};

test('屏蔽规则保留精确文本和删除键；toast 只写文本', () => {
    const container = element('div');
    populateRuleList(container, new Set([literal, 'regex:' + literal]));
    for (const [i, row] of container.children[0].children.entries()) {
        const [label, remove] = row.children;
        assert.equal(label.title, literal);
        assert.deepEqual(label.children.at(-1), {tag: '#text', textContent: literal});
        assert.equal(remove.dataset.rule, (i ? 'regex:' : '') + literal);
    }
    setToastContent(container, literal);
    assert.equal(container.children[1].textContent, literal);
    assert.equal(container.children[1].children.length, 0);
});
