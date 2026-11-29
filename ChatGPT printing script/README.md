# Print a ChatGPT chat

**Script location:** [`./print-chatgpt-chat.js`](./print-chatgpt-chat.js) (this folder).

1. Open your conversation on [ChatGPT](https://chatgpt.com/).
2. Edit the `printChatGPTPDF({ ... })` call **at the end** of the script.
3. Copy the **whole script**, open **Developer Tools → Console** (`F12` → Console, `Ctrl+Shift+J`, or `Cmd+Option+J` on macOS), click the `>` prompt, paste, and press **Enter**.
4. A new tab displays **Loading…** while the original chat is scanned. The script then automatically opens the browser **Print** dialog if transcript verification succeeds (or `allowPartial: true` is set). Select **Save as PDF**; disable **Headers and footers** and enable **Background graphics**.

The script works without screen sharing, screen recording, or permission prompts for artifacts. It runs automatically when pasted. Edit these options at the **end of the JavaScript file**:

```javascript
printChatGPTPDF({
  page: "A4",
  margin: "5mm",
  theme: "light",
  scan: true,
  retries: 2,
  expand: true,
  expandDelay: 150,
  expandWait: 170,
  expandRetries: 3,
  landscape: false,
  includeReasoning: true,
  includeSources: true,
  captureArtifacts: true,
  allowPartial: false,
  printAutomatically: true
}).catch(error => console.error("[ChatGPT PDF] Export failed:", error));
```

## Options

All options are optional. The table lists internal defaults; the final automatic call overrides `retries` (2), `expandDelay` (150 ms), and `expandWait` (170 ms). Bad values or unknown names produce an error listing accepted values. You can also run `printChatGPTPDF.help()` or `printChatGPTPDF.validate({ page: "A4" })` in the console after loading the script.

| Option | Default | Accepted values / effect |
|---|---|---|
| `page` | `"A4"` | `"A3"`, `"A4"`, `"A5"`, `"Letter"`, `"Legal"` — paper size |
| `margin` | `"5mm"` | `"0"` or 1–4 nonnegative lengths (`mm`, `cm`, `pt`, `in`, `px`) |
| `landscape` | `false` | Boolean — horizontal paper |
| `theme` | `"light"` | `"light"`, `"dark"`, `"current"` |
| `title` | `true` | Boolean — add chat title as `<h1>` |
| `showMessageRoles` | `true` | Boolean — show You / ChatGPT labels |
| `copySiteStyles` | `true` | Boolean — reuse ChatGPT's CSS |
| `scan` | `true` | Boolean — collect virtualized messages by scrolling |
| `scrollDelay` | `250` | Integer `0–10000` — ms between scrolls |
| `retries` | `3` | Integer `0–6` — additional history passes |
| `maxScrollSteps` | `18000` | Integer `1–100000` — per-pass scroll limit |
| `expand` | `true` | Boolean — open recognized disclosures at every nesting level, including thoughts, tool steps, native details, and show-more sections |
| `expandDelay` | `300` | Integer `0–10000` — minimum ms after each expansion click |
| `expandWait` | `1500` | Integer `0–60000` — ms of DOM quiet before looking for more descendants or capturing a message; increase for slow conversations |
| `expandRetries` | `3` | Integer `0–10` — additional attempts when a control stays closed without revealing content |
| `maxExpansionClicks` | `18000` | Integer `0–100000` — expansion click limit |
| `captureArtifacts` | `true` | Boolean — preserve accessible iframe DOM and readable canvas graphics as currently rendered, without screen-sharing permissions |
| `artifactWait` | `850` | Integer `0–60000` — maximum wait for embedded frames to settle in the print tab |
| `maxArtifactPreviews` | `400` | Integer `0–5000` — maximum embedded frames to preserve |
| `allowPartial` | `false` | Boolean — allow automatic printing with missing messages, unfinished expansions, or interrupted capture |
| `printAutomatically` | `true` | Boolean — show print dialog when ready |
| `imageWait` | `14000` | Integer `0–120000` — image load wait in ms |
| `debug` | `false` | Boolean — verbose console logging |
| `expectedTurnCount` | `null` | `null` or positive integer 1–1000000 — independently known turn count |
| `includeReasoning` | `true` | Boolean — include visible reasoning summaries |
| `includeSources` | `true` | Boolean — preserve visible citations and sources |
| `preserveCrossOriginFrames` | `true` | Boolean — retain inaccessible frames as sandboxed previews |
| `maxWidth` | `"none"` | `"none"` or positive CSS length — maximum content width |
| `fontSize` | `13` | Number 8–24 — body font size in CSS px |
| `codeFontSize` | `10.5` | Number 6–24 — code size in CSS px |
| `userLabel` | `"You"` | Nonempty string — user label |
| `assistantLabel` | `"ChatGPT"` | Nonempty string — assistant label |
| `light` | — | Deprecated Boolean alias for `theme`; avoid using both |

## Expansion behavior

Controls are opened **one at a time**, with a fresh search after each render. The script handles native `<details>`, recognized show-more buttons, and closed ARIA controls associated with inline panels or visible reasoning summaries. Unlabelled icon-only chevrons are not clicked. Open controls are left open. Menus, navigation links, file openers, and message actions are excluded.

The default wait is deliberately conservative: **300 ms minimum after a click and 1500 ms without DOM changes** before continuing. Mutations restart the quiet timer; a continuously busy message is bounded by `max(8000, expandWait × 4, expandDelay × 2)` ms per wait. For slower rendering, try `expandDelay: 500, expandWait: 3000`. Keep the original tab available while it scans.

Messages are captured again if their DOM changes later. Repeated labels or shared step keys do not suppress nested or sibling controls, and failed clicks can be retried. `maxExpansionClicks` bounds expansion work; DOM cloning has a depth limit of 300.

If recognized controls remain closed, a limit is reached, or rendering never settles, the preview reports the affected messages and **automatic printing is withheld unless `allowPartial: true`**. The returned result (also available as `printChatGPTPDF.lastResult`) includes `messagesComplete`, `expansionsComplete`, and `pendingExpansions`; `complete` requires both message coverage and expansion completeness. History verification uses an independently supplied turn count or a stable, contiguous full scan of indexed turns; it cannot prove that the server exposed every message. Detection relies on ChatGPT's rendered DOM; a future markup change or content arriving after the quiet window may require a longer wait or updated selectors.

To cancel a scan, run `cancelChatGPTPDF()` in the original tab. The script never calls the screen-capture API. SVG, readable canvas, images and accessible embedded DOM are captured as static content in their currently rendered state when possible. Virtualization can reset widget state; cross-origin frames and offscreen artifacts may be missing or blank. Tables are reflowed, but extremely wide tables may still overflow. Only the active branch is exported. The browser owns the printer destination: **Save as PDF cannot be preselected through `window.print()`**. Browser-provided page numbers and headers/footers must be disabled manually.

## Regression tests

The browser tests run the real export function against fixtures with delayed and replaced DOM, nested controls, duplicate keys, ignored unlabelled icon-only chevrons, failed clicks, show-more pagination, and cancellation. They do not require a ChatGPT account.

With Node.js and npm installed:

```sh
npm install --no-save --package-lock=false playwright@1.62.1
npx playwright install chromium
node --test tests/expansion.test.cjs
```

Run these commands from the repository root. If Chromium is already installed, set `CHROMIUM_PATH` to its executable instead of installing Playwright's browser. The GitHub Actions workflow runs the same checks for pull requests and pushes to `master`.

