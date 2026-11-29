'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const script = fs.readFileSync(path.join(__dirname, '../ChatGPT printing script/print-chatgpt-chat.js'), 'utf8');
// Load the real console script but omit its automatic invocation in fixtures.
const definition = script.slice(0, script.lastIndexOf('\nprintChatGPTPDF({'));
let browser;
before(async () => {
  browser = await chromium.launch({ headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--no-sandbox'] });
});
after(async () => { await browser?.close(); });

const row = (content, index = 0, total = 1) => `<section data-testid="conversation-turn-${index + 1}" data-turn-id="turn-${index}" data-turn="assistant" aria-posinset="${index + 1}" aria-setsize="${total}">
  <div data-testid="reasoning-summary"><div data-message-author-role="assistant">${content}</div></div>
</section>`;

async function run(html, setup = () => {}, options = {}) {
  const page = await browser.newPage();
  try {
    await page.setContent(`<style>svg{width:16px;height:16px} #history{height:400px;overflow:auto}
      [role=button]{display:block;min-height:20px}</style><main id="history"><div>${html}</div></main>`);
    await page.addScriptTag({ content: definition });
    await page.evaluate(() => { window.counts = {}; });
    await page.evaluate(setup);
    return await page.evaluate(async options => {
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:-10000px;width:800px;height:600px';
      document.body.append(frame);
      const output = frame.contentWindow;
      let printed = 0, closed = false;
      output.print = () => { printed++; };
      output.focus = () => {};
      output.close = () => { closed = true; };
      window.open = () => output;
      const result = await printChatGPTPDF({ scan: false, copySiteStyles: false,
        captureArtifacts: false, imageWait: 0, printAutomatically: false,
        expandDelay: 0, expandWait: 80,
        expectedTurnCount: document.querySelectorAll('[data-turn-id]').length, ...options });
      const { window: ignored, ...data } = result;
      return { ...data, printed, closed, counts: window.counts,
        text: output.document.querySelector('.gp-chat')?.textContent,
        openDetails: [...document.querySelectorAll('details')].filter(el => el.open).length,
        closedControls: document.querySelectorAll('[aria-expanded="false"]').length };
    }, options);
  } finally { await page.close(); }
}

test('opens all siblings and nested controls even when step keys and labels are identical', async () => {
  const result = await run(row(`<div data-step-key="shared">
    <button aria-expanded="false">Arbitrary heading</button><div hidden>
      <div role="button" aria-expanded="false">Same heading</div><p hidden>Nested payload</p>
      <details><summary>Native heading</summary><details><summary>Deeper</summary>Deep payload</details></details>
    </div><button aria-expanded="false">Arbitrary heading</button><p hidden>Sibling payload</p></div>`), () => {
    document.querySelectorAll('[aria-expanded]').forEach((button, index) => {
      button.addEventListener('click', () => {
        window.counts[index] = (window.counts[index] || 0) + 1;
        button.setAttribute('aria-expanded', 'true');
        button.nextElementSibling.hidden = false;
      });
    });
  });
  assert.equal(result.complete, true);
  assert.deepEqual(result.counts, { 0: 1, 1: 1, 2: 1 });
  assert.equal(result.openDetails, 2);
  assert.match(result.text, /Nested payload/);
  assert.match(result.text, /Sibling payload/);
  assert.match(result.text, /Deep payload/);
});

test('waits for delayed descendants and reacquires a React-style replaced row', async () => {
  const result = await run(row('<button id="parent" aria-expanded="false">Parent</button>'), () => {
    document.querySelector('#parent').onclick = event => {
      window.counts.parent = (window.counts.parent || 0) + 1;
      event.currentTarget.setAttribute('aria-expanded', 'true');
      setTimeout(() => {
        const old = document.querySelector('[data-turn-id]');
        const replacement = old.cloneNode(true);
        old.replaceWith(replacement);
        const message = replacement.querySelector('[data-message-author-role="assistant"]');
        message.insertAdjacentHTML('beforeend', '<div role="button" id="child" aria-expanded="false">Delayed</div><p hidden>Delayed payload</p>');
        document.querySelector('#child').onclick = event => {
          window.counts.child = (window.counts.child || 0) + 1;
          event.currentTarget.setAttribute('aria-expanded', 'true');
          event.currentTarget.nextElementSibling.hidden = false;
        };
      }, 1200);
    };
  }, { expandWait: 1500, expandDelay: 300 });
  assert.equal(result.complete, true);
  assert.deepEqual(result.counts, { parent: 1, child: 1 });
  assert.match(result.text, /Delayed payload/);
});

test('does not guess the state of unlabelled SVG/span chevrons', async () => {
  const result = await run(row(`<button id="svg"><span class="inline-flex text-secondary"><svg viewBox="0 0 16 16"><path d="M5 3 L10 8 L5 13"/></svg></span></button><p hidden>SVG payload</p>
    <div role="button" id="span"><span class="inline-flex text-secondary">›</span></div><p hidden>Span payload</p>
    <button id="open"><span style="display:inline-block;transform:rotate(90deg)">›</span></button>
    <button id="named"><span class="chevron-right" style="display:inline-block;width:12px;height:20px"></span></button><p hidden>Named payload</p>`), () => {
    ['svg', 'span', 'open', 'named'].forEach(id => {
      document.getElementById(id).onclick = event => {
        window.counts[id] = (window.counts[id] || 0) + 1;
        const button = event.currentTarget;
        button.querySelector('span').style.cssText = 'display:inline-block;transform:rotate(90deg)';
        if (id !== 'open') button.nextElementSibling.hidden = false;
      };
    });
  });
  assert.equal(result.complete, true);
  assert.deepEqual(result.counts, {});
  assert.doesNotMatch(result.text, /SVG payload|Span payload|Named payload/);
});

test('retries an ignored click without permanently suppressing the control', async () => {
  const result = await run(row('<button aria-expanded="false">Open details</button><p hidden>Retry payload</p>'), () => {
    document.querySelector('button').onclick = event => {
      window.counts.retry = (window.counts.retry || 0) + 1;
      if (window.counts.retry < 2) return;
      event.currentTarget.setAttribute('aria-expanded', 'true');
      event.currentTarget.nextElementSibling.hidden = false;
    };
  });
  assert.equal(result.complete, true);
  assert.equal(result.counts.retry, 2);
});

test('leaves unlabelled filled and transformed SVG chevrons alone', async () => {
  const result = await run(row(`<p>Visible message</p><button id="filled"><svg viewBox="0 0 16 16"><path d="M4 2 L5 1 L12 8 L5 15 L4 14 L10 8 Z"/></svg></button><p hidden>Filled payload</p>
    <button id="rotated"><span style="display:inline-block;transform:rotate(-90deg)"><svg viewBox="0 0 16 16"><path d="M3 5 L8 10 L13 5"/></svg></span></button><p hidden>Rotated payload</p>`), () => {
    document.getElementById('filled').onclick = event => {
      window.counts.filled = (window.counts.filled || 0) + 1;
      event.currentTarget.querySelector('svg').style.transform = 'rotate(90deg)';
      event.currentTarget.nextElementSibling.hidden = false;
    };
    document.getElementById('rotated').onclick = event => {
      window.counts.rotated = (window.counts.rotated || 0) + 1;
      event.currentTarget.querySelector('span').style.transform = 'none';
      event.currentTarget.nextElementSibling.hidden = false;
    };
  });
  assert.equal(result.complete, true);
  assert.deepEqual(result.counts, {});
  assert.doesNotMatch(result.text, /Filled payload|Rotated payload/);
});

test('preserves the panel when a non-button trigger contains its expanded content', async () => {
  const result = await run(row(`<div role="button" aria-expanded="false" data-testid="reasoning-toggle">
    Parent heading<p hidden>Inside-wrapper payload</p></div>`), () => {
    document.querySelector('[role="button"]').onclick = event => {
      event.currentTarget.setAttribute('aria-expanded', 'true');
      event.currentTarget.querySelector('p').hidden = false;
    };
  });
  assert.equal(result.complete, true);
  assert.match(result.text, /Inside-wrapper payload/);
});

test('opens a plain ARIA container before its hidden nested button', async () => {
  const result = await run(row(`<div aria-expanded="false" id="plain">Parent
    <div hidden><button aria-expanded="false">Child</button><p hidden>Plain ARIA payload</p></div></div>`), () => {
    document.getElementById('plain').onclick = event => {
      if (event.target !== event.currentTarget) return;
      window.counts.parent = (window.counts.parent || 0) + 1;
      event.currentTarget.setAttribute('aria-expanded', 'true');
      event.currentTarget.querySelector('div').hidden = false;
    };
    document.querySelector('button').onclick = event => {
      window.counts.child = (window.counts.child || 0) + 1;
      event.currentTarget.setAttribute('aria-expanded', 'true');
      event.currentTarget.nextElementSibling.hidden = false;
    };
  });
  assert.equal(result.complete, true);
  assert.deepEqual(result.counts, { parent: 1, child: 1 });
  assert.match(result.text, /Plain ARIA payload/);
});

test('does not click a hidden stale chevron inside an already open header', async () => {
  const result = await run(row(`<button><span hidden>›</span><span>⌄</span></button><p>Already visible</p>`), () => {
    document.querySelector('button').onclick = () => { window.counts.unwanted = 1; };
  });
  assert.equal(result.complete, true);
  assert.deepEqual(result.counts, {});
});

test('reports stuck controls and blocks automatic printing after bounded retries', async () => {
  const result = await run(row('<button aria-expanded="false">Stuck</button>'), () => {
    document.querySelector('button').onclick = () => { window.counts.stuck = (window.counts.stuck || 0) + 1; };
  }, { printAutomatically: true, expandRetries: 2 });
  assert.equal(result.counts.stuck, 3);
  assert.equal(result.messagesComplete, true);
  assert.equal(result.complete, false);
  assert.equal(result.expansionsComplete, false);
  assert.equal(result.printed, 0);
  assert.equal(result.pendingExpansions[0].remaining, 1);
  assert.match(result.text, /disclosures that could not be fully expanded/);
});

test('reports expansion budget exhaustion, including a zero-click budget', async () => {
  for (const budget of [0, 1]) {
    const result = await run(row('<button aria-expanded="false">One</button><button aria-expanded="false">Two</button>'), () => {
      document.querySelectorAll('button').forEach(button => {
        button.onclick = () => { button.setAttribute('aria-expanded', 'true'); };
      });
    }, { maxExpansionClicks: budget, printAutomatically: true });
    assert.equal(result.expandedClicks, budget);
    assert.equal(result.complete, false);
    assert.equal(result.printed, 0);
    assert.match(result.pendingExpansions[0].reason, /Expansion limit/);
  }
});

test('keeps loading show-more pages while each click reveals new content', async () => {
  const result = await run(row('<button>Show more</button><div id="items"></div>'), () => {
    document.querySelector('button').onclick = event => {
      window.counts.more = (window.counts.more || 0) + 1;
      document.getElementById('items').insertAdjacentHTML('beforeend', `<p>Page ${window.counts.more}</p>`);
      if (window.counts.more === 7) event.currentTarget.remove();
    };
  }, { expandRetries: 1 });
  assert.equal(result.complete, true);
  assert.equal(result.counts.more, 7);
  assert.match(result.text, /Page 7/);
});

test('refreshes a captured message if another message renders late nested controls', async () => {
  const result = await run(row('<p>First message</p>', 0, 2) + row('<button aria-expanded="false">Second message</button>', 1, 2), () => {
    document.querySelector('button').onclick = event => {
      event.currentTarget.setAttribute('aria-expanded', 'true');
      const first = document.querySelector('[data-turn-id="turn-0"] [data-message-author-role="assistant"]');
      first.insertAdjacentHTML('beforeend', '<button aria-expanded="false">Late first</button><p hidden>Recaptured payload</p>');
      first.querySelector('button').onclick = event => {
        window.counts.late = (window.counts.late || 0) + 1;
        event.currentTarget.setAttribute('aria-expanded', 'true');
        event.currentTarget.nextElementSibling.hidden = false;
      };
    };
  }, { scan: true, scrollDelay: 0, retries: 0 });
  assert.equal(result.complete, true);
  assert.equal(result.counts.late, 1);
  assert.match(result.text, /Recaptured payload/);
});

test('expands deeper than the previous 150-round cutoff', async () => {
  const result = await run(row('<div id="level"></div>'), () => {
    function add(parent, depth) {
      if (depth === 155) { parent.textContent = 'Deepest payload'; return; }
      const button = document.createElement('button');
      button.setAttribute('aria-expanded', 'false'); button.textContent = `Depth ${depth}`;
      const next = document.createElement('div'); parent.append(button, next);
      button.onclick = () => {
        window.counts.depth = (window.counts.depth || 0) + 1;
        button.setAttribute('aria-expanded', 'true'); add(next, depth + 1);
      };
    }
    add(document.getElementById('level'), 0);
  }, { expandWait: 0 });
  assert.equal(result.complete, true);
  assert.equal(result.counts.depth, 155);
  assert.match(result.text, /Deepest payload/);
});

test('ignores open disclosures, menus, file openers, navigation and hidden controls', async () => {
  const result = await run(row(`<button aria-expanded="true" aria-label="Show more">Already open</button>
    <button aria-expanded="false" aria-haspopup="menu">Menu</button>
    <button data-testid="file-card-open" aria-expanded="false" aria-haspopup="dialog">File</button>
    <a href="#"><span role="button" aria-expanded="false">Link</span></a>
    <div hidden><button aria-expanded="false">Hidden</button></div>
    <div data-testid="message-actions"><button aria-expanded="false">Actions</button></div>`), () => {
    document.querySelectorAll('button,[role="button"]').forEach(el => {
      el.onclick = () => { window.counts.unwanted = (window.counts.unwanted || 0) + 1; };
    });
  });
  assert.equal(result.complete, true);
  assert.deepEqual(result.counts, {});
});

test('handles rows indexed only with aria-posinset', async () => {
  const result = await run(row('<div role="button" aria-expanded="false">ARIA row</div><p hidden>ARIA payload</p>').replace(' data-testid="conversation-turn-1"', ''), () => {
    document.querySelector('[role="button"]').onclick = event => {
      event.currentTarget.setAttribute('aria-expanded', 'true');
      event.currentTarget.nextElementSibling.hidden = false;
    };
  });
  assert.equal(result.complete, true);
  assert.match(result.text, /ARIA payload/);
});

test('keeps cancellation responsive while waiting for a busy message', async () => {
  const result = await run(row('<div aria-busy="true"><button aria-expanded="false">Loading</button></div>'), () => {
    setTimeout(() => window.cancelChatGPTPDF?.(), 150);
  }, { expandWait: 1500 });
  assert.equal(result.canceled, true);
  assert.equal(result.closed, true);
});

test('prints automatically once all recognized sections are verified open', async () => {
  const result = await run(row('<details><summary>Open me</summary>Printable payload</details>'), () => {}, { printAutomatically: true });
  assert.equal(result.complete, true);
  assert.equal(result.printed, 1);
  assert.equal(result.openDetails, 1);
});
