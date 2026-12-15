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
| **Injecting into a new chat ("Use in chat", chip, drag-drop)** | Targets the active supported AI tab (or copies to clipboard with an honest reason if no supported tab is connected), inserts via a 4-stage verified composer routine (`execCommand` -> `paste` -> `beforeinput` -> clipboard fallback), and follows the chosen mode (`Context only` vs `Context + resources`). |
| **Saved on this device offer: Attach / Download** | Shown for 15 seconds **only** after a verified `Context + resources` insertion when at least one real, readable linked file is present in the local vault. **Download** reconstructs the file from Vault chunks (`RESOURCE_GET_START` / `RESOURCE_GET_CHUNK`). **Attach** runs the user-clicked 3-method verified attach sequence. |
| **Reopening an old chat later** | `RESOURCE_CAPTURED_FOR_TAB` checks `ciCapturedByUrl` (capped at 100 URLs, 30 files/URL) and verifies each hash still exists in the Vault, so previously auto-captured files remain "Ready (saved on this device)" in the Capture modal. |
| **Capturing a chat with no resources** | Capture modal shows "No resources in this chat"; `composeInjectionText` returns plain `capsule.content`; no resource reminder banner is shown on injection. |

## Simple mode & offer rules

| Choice / Surface | What happens |
|---|---|
| **Context only** | Inserts or copies the capsule text **only**. Nothing else is inserted, attempted, or shown (no `## RESOURCES` block, no attach attempt, no banner or offer). |
| **Context + resources** | Appends the `## RESOURCES` summary via `composeInjectionText`. After a verified in-chat insertion, checks `RESOURCE_HAS` and opens the slim **Saved on this device:** offer if at least one real linked file is in the local vault. |
| **The Attach offer** | Auto-hiding (15 s), dismissible banner titled **Saved on this device:** listing only real, readable files present in the local vault (`cleanAttachmentList` + `RESOURCE_HAS`), each with **[Attach]** and **[Download]**. Missing, unreadable, or internal asset-pointer entries are never shown. |
| **What never happens automatically** | Never submits or sends a chat prompt; never triggers a file attach attempt automatically on **Use in chat**, the new-chat chip, drag-and-drop, or `INJECT_CAPSULE`; never claims insertion or attachment succeeded without DOM verification. |

## Three-method attach sequence & honest limits

1. **Click-only trigger & pre-check:** Runs only when you click **[Attach]**. First checks whether the file name is already visible in the composer's `<form>` (or 6 ancestors up, outside the prompt editor text) via visible text, `title`, or `aria-label`.
2. **Three methods in order (up to 3 s verification after each, stopping at the first verified hit):**
   - **Method 1 (`input[type="file"]`):** Scores all non-disabled page file inputs (preferring empty/`*/*`/matching `accept`, then `multiple`, then inside the composer's form), assigns `DataTransfer.files`, and dispatches bubbling `input` and `change`.
   - **Method 2 (`paste`):** Dispatches a bubbling, cancelable `ClipboardEvent('paste')` with the file in `clipboardData` on the composer.
   - **Method 3 (`drop`):** Dispatches `dragenter` -> `dragover` -> `drop` `DragEvent`s carrying the `DataTransfer` on the composer and its nearest form/ancestor.
3. **Echo guard:** `resource-capture.js` ignores untrusted synthetic events (`event.isTrusted === false`), so clicking **[Attach]** never re-saves or toasts `"Saved <name> on this device"`.
4. **Honest limits:** Re-attachment is **best effort and verified**, and **the AI sites decide** whether to accept synthetic file events. Capsule shows `"Attached <name>."` only if the file name appears in the composer area within 3 seconds; otherwise it shows `"Could not attach automatically. Use Download and attach it yourself."` and keeps **[Download]** ready.

## What leaves the device

- **Never leaves the device:** Raw files in IndexedDB (`CapsuleVault`), local `resourcePack` summaries, and `resourceQuery` search seeds. Deleting a capsule keeps its saved files; delete files in **Settings → Saved files on this device** (or via **Clear All Data**).
- **Sent on AI capture (when signed in + consented):** Up to 40,000 balanced chars of the conversation transcript to the `/functions/v1/compress` Edge Function (`background.js`), which on Claude can still include up to **1,500 chars per file** (and **4,000 chars total**) from site-extracted text plus `[file truncated: N of M chars]` markers (`ClaudeAdapter` in `generic.js`).
- **Synced to Supabase (when signed in + consented):** Capsule summary text and only the four metadata fields (`resourcesDetected`, `includeSummary`, `linkFiles`, `resourceIds`).

## Known limits

- **No OCR yet:** Scanned PDFs, images, and non-UTF-8 binaries cannot be read locally unless the site itself exposes extracted text (images are skipped by auto-capture; scanned PDFs are marked scanned with no OCR).
- **Non-Latin PDFs needing CMaps:** Local PDF extraction does not bundle external CMap tables, so some CJK/non-Latin PDFs requiring CMaps may extract imperfectly or fail.
- **Layer 2 AI digest not built yet:** Summaries use the free, local Layer 1 pack (`buildLayer1Pack` with BM25 + outline within 2,000 tokens).
- **Re-attach is best effort:** Modern chat apps decide whether to accept synthetic `input[type="file"]`, `paste`, or `drop` events; when none is verified in the composer UI, use **Download** in the offer and attach the file manually.

## New-chat suggestion

- **What it does:** When you open a fresh, empty chat on ChatGPT (`/`), Claude (`/new` or `/`), Gemini (`/app`), or DeepSeek (`/`), a compact chip appears above the composer offering your newest capsule created within the last 6 hours (from a different chat) with one-click **Insert** and (when a local summary or vault file exists) **Insert + resources**.
- **What it reads:** Only after confirming the page is an empty new chat, it reads your local `capsules` list and `ciSuggestState` from `chrome.storage.local`, and checks `RESOURCE_HAS` in the local IndexedDB vault for linked file hashes.
- **Nothing leaves the device:** Suggestion matching, state tracking (`used`/`dismissed`, capped at 50 entries), and rendering happen strictly locally with zero network calls.
- **How to turn it off:** Toggle **Suggest my latest capsule when I open a new chat** off in Sidebar Settings (*Resources & suggestions*), or click **×** on the chip and click **Turn off suggestions**. When off, no observers attach and no capsule list is read.
- **Known limits:** Only runs on the four main AI sites; hides automatically if you start typing, navigate away, or after 90 seconds; never submits a chat message automatically.

## What's new announcement

- After an extension update (when `chrome.storage.local.lastSeenWhatsNewId` differs from `CapsuleUtils.WHATS_NEW_ID`), Capsule shows a one-time summary card on supported AI sites (bottom-right after 2.5 s when the composer is empty) and a compact banner in the popup and sidebar. Fresh installs set `lastSeenWhatsNewId` silently in `onInstalled` so new users are not interrupted. Dismissing any surface syncs across all surfaces via `chrome.storage.onChanged`, and the same highlights can be reopened any time from **Settings → Resources & suggestions → What's new**.

## Images

- **What is saved (local only):** User-added or opt-in auto-captured images are stored as raw bytes in your browser's extension-origin IndexedDB (`capsule_vault`), deduped by SHA-256 hash (so two pasted screenshots both named `image.png` with different contents are kept as separate entries). Image bytes and notes stay strictly on this device and are never synced to Supabase.
- **Supported types & size limit:** `PNG`, `JPEG`, `GIF`, and `WebP` only, verified by both extension/MIME and magic-byte sniffing. `SVG` files and non-image files renamed to an image extension are rejected. Maximum size is `10 MB` (`MAX_IMAGE_BYTES`) for both manual add and opt-in auto-capture; larger images are skipped without reading.
- **Optional user note:** In the Capture modal, each saved image row has an optional **"Describe it (optional)"** field (max 500 characters) saved locally on the vault record.
- **What the next AI can and cannot know:** When you inject a capsule with linked images (in **Context + resources** or **Context only**), the `## Images` section lists only the image file name, your optional note if any, and `(image file, not readable as text; attach it to share it)`. There is **no OCR** and **no AI image description**—the next AI cannot see the picture unless you attach the file.
- **Attach & Download limits:** Clicking **[Attach]** in the **Saved on this device:** offer checks the page `input[type="file"]` `accept` attribute first; if the site's input excludes that image type or the site blocks synthetic attachment, Capsule shows `"Could not attach automatically. Use Download and attach it yourself."` and keeps **[Download]** ready to save the original bytes with the original file name and MIME type.
