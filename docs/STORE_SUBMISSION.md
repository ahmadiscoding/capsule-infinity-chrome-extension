# Chrome Web Store Submission Pack (v1.1.0)

## 1. Single-Purpose Statement

Capsule Infinity captures AI chat conversations into compact, reusable context capsules (with optional local-only file excerpts) so users can continue their work across AI chat sessions and platforms in one click.

---

## 2. Permission & Host Justification Table

| Permission / Host Group | Why It Is Needed | Code Reference |
|---|---|---|
| `storage` | Store local capsules, folders, user preferences, consent state, new-chat suggestion state, and per-tab/per-URL captured file metadata. | `source/background.js:26, 54, 156, 218`, `source/lib/storage.js` |
| `sidePanel` | Open the Capsule Infinity library, settings, and capsule detail viewer in Chrome's side panel. | `source/background.js:32`, `source/popup/popup.js:843, 849, 856` |
| `activeTab` | Identify the active tab when the user clicks **Use in chat**, **Capture Page**, or opens the side panel. | `source/popup/popup.js:747, 842`, `source/lib/utils.js:244` |
| `contextMenus` | Provide the right-click **"Capture as Capsule"** menu item on supported AI chat sites. | `source/background.js:43, 85` |
| `unlimitedStorage` | Allow local `chrome.storage.local` capsules/transcripts and extension-origin IndexedDB (`capsule_vault`) to store user-added/opt-in files (up to 10 MB text/code or 25 MB PDF) without hitting the default 5 MB quota. | `source/lib/vault.js:18`, `source/lib/resource-tools.js` |
| `identity` | Run optional Google OAuth sign-in via `chrome.identity.launchWebAuthFlow` and `getRedirectURL`. | `source/background.js:388, 421` |
| `scripting` | Execute the user-triggered **"Capture Page"** fallback script from the popup when capturing text on a page without an active AI adapter. | `source/popup/popup.js:747` |
| `offscreen` | Create a temporary offscreen document (`offscreen/pdf-parse.html`, reason `WORKERS`) to parse local PDF files with bundled `pdf.js` inside a Web Worker; auto-closed when idle. | `source/background.js:110-147`, `source/offscreen/pdf-parse.js` |
| AI-site hosts (`chatgpt.com`, `claude.ai`, `gemini.google.com`, `chat.deepseek.com`, `copilot.microsoft.com`, `perplexity.ai`, `poe.com`, `www.phind.com`, `you.com`, `kagi.com`, `mail.google.com`) | Inject content scripts to extract conversations on user-triggered capture, insert capsules into the chat composer, and render the optional new-chat suggestion chip. *(Note: `mail.google.com` is listed in `host_permissions` and `background.js:44` context menu; flag for removal in a future release if Gmail capture is not promoted.)* | `source/manifest.json:58-106`, `source/content-scripts/generic.js`, `source/content-scripts/new-chat-suggest.js` |
| `https://www.googleapis.com/*` | Fetch the signed-in user's Google profile (`userinfo`) during optional Google Sign-In. | `source/background.js:480` |
| `https://*.supabase.co/*` | Authenticate via Supabase Auth, sync capsule metadata/summaries when signed in, submit optional feedback, and call `/functions/v1/compress` for AI summarization when signed in + consented. | `source/background.js:565, 658`, `source/lib/supabase-client.js`, `source/lib/storage.js` |

---

## 3. Privacy Practices Tab — Draft Answer Sheet

- **Are you using remote code?** **No.** All scripts and libraries (`pdf.js`, `@supabase/supabase-js`) are bundled inside the extension package.
- **Data types handled** *(<!-- REVIEW: owner — confirm each checkbox selection in the Chrome Web Store Developer Dashboard -->)*:
  - **Personally identifiable information:** **Yes** — optional Google Sign-In collects display name and email address via Supabase Auth.
  - **Authentication information:** **Yes** — OAuth/Supabase session tokens are stored locally to maintain sign-in.
  - **Website content:** **Yes** — user-triggered capture reads conversation text (and site-exposed file excerpts on Claude) on supported AI chat sites; optional local-only file vault stores attached files on device.
  - **Personal communications:** **No** *(<!-- REVIEW: owner — select Yes only if you treat AI chat conversations or Gmail capture as personal communications -->)*.
  - **User activity / Web history:** **Yes** *(<!-- REVIEW: owner — confirm -->)* — saved capsules store `sourceUrl` (normalized chat URL) and `ciCapturedByUrl` stores local normalized URLs for captured files.
- **Three Certification Statements:**
  1. I do not sell or transfer user data to third parties, outside of the approved use cases. (**Checked**)
  2. I do not use or transfer user data for purposes that are unrelated to my item's single purpose. (**Checked**)
  3. I do not use or transfer user data to determine creditworthiness or for lending purposes. (**Checked**)

---

## 4. Reviewer Notes (Copy-Paste for CWS Dashboard)

> Sign-in is completely optional. Without signing in, reviewers can accept the in-product data notice, open https://chatgpt.com, https://claude.ai, or https://gemini.google.com, click the floating Capsule button to capture a conversation using the local compressor, and click "Use in chat" in the popup or side panel to insert the capsule into a new chat.
>
> File/PDF features are 100% local and opt-in: "Save files I attach to AI chats on this device (never uploaded)" is OFF by default in Sidebar → Settings → Resources & suggestions. When enabled (or when a user manually clicks "Add file" in the Capture modal), files and extracted PDF text stay in the extension's local IndexedDB (`capsule_vault`) and can be viewed or deleted anytime in Settings → Saved files on this device.

---

## 5. Pre-Submission Checklist

- [ ] Merge the updated `PRIVACY_POLICY.md` to the `main` branch **before** submitting (the store reviewer reads the GitHub `main` URL).
- [ ] Confirm all `<!-- REVIEW: owner -->` items in `PRIVACY_POLICY.md` are resolved and removed.
- [ ] Verify the Chrome Web Store listing description matches v1.1.0 behavior (no claims of unsupported features like OCR or Teams).
- [ ] Update store screenshots if UI changed (popup, sidebar, Capture modal, new-chat chip).
- [ ] Run `scripts/build-store-zip.ps1` and `scripts/verify-store-zip.ps1 dist\capsule-infinity-1.1.0.zip` and confirm `VERIFY PASSED`.
- [ ] Test the **built zip** unpacked in a clean Chrome profile (fresh install: verify What's new does NOT appear; capture + PDF + Use in chat work).
- [ ] Run an **upgrade test** from v1.0.3.3 to v1.1.0 (verify existing capsules survive and What's new appears once).
- [ ] Test permission-warning behavior for the v1.0.3.3 → v1.1.0 update (`offscreen` permission added) using Chrome's Extension Update Testing Tool.
- [ ] Choose **Deferred publishing** in the Developer Dashboard if available so you can control rollout after approval.
