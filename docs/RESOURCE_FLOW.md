# Resource Flow Guide

How Capsule Infinity handles attached files today.

## What happens when...

| Action | What happens in the extension |
|---|---|
| **Attaching a file (auto-capture OFF, default)** | `resource-capture.js` attaches no listeners. Nothing is read or saved by the extension. |
| **Attaching a file (auto-capture ON)** | After the page's own handler runs (`setTimeout(0)`), supported text/markdown/code files (and UTF-8 text files without a known extension) under 10 MB are sliced into 512 KB chunks and stored locally in the background service worker's IndexedDB vault (`CapsuleVault`), and indexed in `ciCaptured:<tabId>` and `ciCapturedByUrl`. Images, PDFs, binaries, and files >10 MB are skipped without reading. |
| **Opening the Capture modal** | Lists attachments reported by the site's adapter, checks the local vault by name/size (`RESOURCE_FIND`), uploads any site-extracted text from Claude payloads if readable, and merges files auto-captured in that tab or URL (`RESOURCE_CAPTURED_FOR_TAB`). |
| **Clicking "Build summary"** | Sends the readable vault hashes and your keyword query to the background worker (`RESOURCE_BUILD_PACK`), which runs BM25 chunk search + outlines within the 2,000-token Layer 1 budget (`buildLayer1Pack`) and shows a local preview. |
| **Clicking "Save Capsule"** | If "Include resource summary" is checked and no summary was built yet, tries to build it automatically (5s timeout; never blocks saving if it fails). Saves `resourcePack` and `resourceQuery` only in local `chrome.storage.local` (and links hashes in Vault if "Keep original files" is checked). Only metadata (`resourcesDetected`, `includeSummary`, `linkFiles`, `resourceIds`) syncs to Supabase. |
| **Injecting into a new chat** | Drag-and-drop into the chat box (or `INJECT_CAPSULE` / menu) composes the capsule + `## RESOURCES` summary (when `includeSummary` is true) via `composeInjectionText`. If the capsule has `resourceIds` or `resourcesDetected`, displays a dismissible reminder banner checking local vault presence (`RESOURCE_HAS`). Copy buttons in HUD/popup/sidebar also include `## RESOURCES` via `formatCapsuleForClipboard`, without showing a page banner. |
| **Banner buttons: Try to attach / Download** | **Download** reconstructs the file from Vault chunks (`RESOURCE_GET_START` / `RESOURCE_GET_CHUNK`) and downloads it via an object URL. **Try to attach** builds a `DataTransfer` `File` and dispatches it to `input[type="file"]` (or `drop` on the composer) as a best-effort shortcut. |
| **Reopening an old chat later** | `RESOURCE_CAPTURED_FOR_TAB` checks `ciCapturedByUrl` (capped at 100 URLs, 30 files/URL) and verifies each hash still exists in the Vault, so previously auto-captured files remain "Ready (saved on this device)" in the Capture modal. |
| **Capturing a chat with no resources** | Capture modal shows "No resources in this chat"; `composeInjectionText` returns plain `capsule.content`; no resource reminder banner is shown on injection. |

## What leaves the device

- **Never leaves the device:** Raw files in IndexedDB (`CapsuleVault`), local `resourcePack` summaries, and `resourceQuery` search seeds.
- **Sent on AI capture (when signed in + consented):** Up to 40,000 balanced chars of the conversation transcript to the `/functions/v1/compress` Edge Function (`background.js`), which on Claude can still include up to **1,500 chars per file** (and **4,000 chars total**) from site-extracted text plus `[file truncated: N of M chars]` markers (`ClaudeAdapter` in `generic.js`).
- **Synced to Supabase (when signed in + consented):** Capsule summary text and only the four metadata fields (`resourcesDetected`, `includeSummary`, `linkFiles`, `resourceIds`).

## Known limits

- **No OCR yet:** Scanned PDFs, images, and non-UTF-8 binaries cannot be read locally unless the site itself exposes extracted text (images are skipped by auto-capture; scanned PDFs are marked scanned with no OCR).
- **Non-Latin PDFs needing CMaps:** Local PDF extraction does not bundle external CMap tables, so some CJK/non-Latin PDFs requiring CMaps may extract imperfectly or fail.
- **Layer 2 AI digest not built yet:** Summaries use the free, local Layer 1 pack (`buildLayer1Pack` with BM25 + outline within 2,000 tokens).
- **Re-attach is best effort:** Modern chat apps may ignore synthetic `input[type="file"]` or `drop` events; if a file does not appear in the chat, click **Download** and attach it manually.

## New-chat suggestion

- **What it does:** When you open a fresh, empty chat on ChatGPT (`/`), Claude (`/new` or `/`), Gemini (`/app`), or DeepSeek (`/`), a compact chip appears above the composer offering your newest capsule created within the last 6 hours (from a different chat) with one-click **Insert** and (when a local summary or vault file exists) **Insert + resources**.
- **What it reads:** Only after confirming the page is an empty new chat, it reads your local `capsules` list and `ciSuggestState` from `chrome.storage.local`, and checks `RESOURCE_HAS` in the local IndexedDB vault for linked file hashes.
- **Nothing leaves the device:** Suggestion matching, state tracking (`used`/`dismissed`, capped at 50 entries), and rendering happen strictly locally with zero network calls.
- **How to turn it off:** Toggle **Suggest my latest capsule when I open a new chat** off in Sidebar Settings (*Resources & suggestions*), or click **×** on the chip and click **Turn off suggestions**. When off, no observers attach and no capsule list is read.
- **Known limits:** Only runs on the four main AI sites; hides automatically if you start typing, navigate away, or after 90 seconds; never submits a chat message automatically.
