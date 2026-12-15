# Consent Text Suggestions (Proposed — NOT Applied)

These are proposed wording updates for a future pass. Per Pass B8 rules, **no changes have been applied** to `popup.js`, `sidebar.js`, or `CONSENT_NOTICE.md`.

---

## 1. Proposed In-Product Consent Modal Additions (`popup.js` & `sidebar.js`)

Add the following bullets to the existing consent modal notice:

- **Attached file metadata (when signed in):** When you sync a capsule to your cloud account, only file names, types, sizes, content hashes, and your include/link settings are synced — never the file contents or local resource summaries.
- **File text in AI summarization (when signed in):** If an AI chat site includes extracted text from an attached file inside the conversation (such as on Claude), up to 1,500 characters per file (4,000 characters total) may be included in the conversation excerpt sent for AI summarization.
- **Local file storage (on this device only):** Files you add to a capsule — or save automatically if you turn on *"Save files I attach to AI chats on this device"* in Settings — are stored only in your browser's local extension storage (`capsule_vault`) and are never uploaded. You can view or delete saved files anytime in **Settings → Saved files on this device** or via **Clear All Data**.

---

## 2. Proposed `CONSENT_NOTICE.md` Additions

- Add a section documenting the local IndexedDB `capsule_vault` (text, markdown, code, and locally parsed PDF text via bundled `pdf.js`), noting that raw files and `resourcePack` summaries stay on device and can be deleted in **Settings → Saved files on this device** or **Clear All Data**.
- Clarify that cloud sync stores only resource metadata (`resourcesDetected`, `resourceIds`, `includeSummary`, `linkFiles`) and never file bytes or `resourcePack`.
- Clarify that AI summarization runs only when signed in and consented, and note the Claude inline cap (1,500 chars/file, 4,000 chars total).

---

## 3. Should `consent.version` Be Bumped? (Analysis Only — Not Changed)

- **Current value:** `consent: { accepted: true, version: 1, at: ... }` (`popup.js:194`, `sidebar.js:177`).
- **Recommendation:** **Do NOT bump `consent.version` for v1.1.0** unless you also enable a new default-on cloud transmission. In v1.1.0, local file saving is **opt-in (default OFF)**, raw files and resource summaries never leave the device, and Claude's inline file text was actually *reduced* (from 6,000/15,000 chars down to 1,500/4,000 chars).
- **What bumping `consent.version` (to `2`) would do to existing users:** Every existing user who already accepted v1 would be treated as unconsented on upgrade — disabling capture, AI summarization, and cloud sync until they open the popup or sidebar and click **I Agree** again. Only bump `consent.version` if legal review requires re-consent for syncing file names/types/sizes/hashes (`resourcesDetected` / `resourceIds`).
