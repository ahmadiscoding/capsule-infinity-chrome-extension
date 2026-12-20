# Privacy Policy for Capsule Infinity

**Effective Date:** December 15, 2026  
**Last Updated:** December 15, 2026

Capsule Infinity ("we", "us", or "our") provides a browser extension that helps you capture, summarize, organize, and reuse conversational artificial intelligence (AI) sessions as structured context units ("Capsules").

This Privacy Policy explains what data Capsule Infinity handles, how it is used, what stays on your device, what is sent to third-party services, how it is protected, and how you can delete your data.

---

## 1. Who We Are

Capsule Infinity is developed and maintained by **Muhammad Ahmad**.

* **Contact Email:** capsuleinfinity.support@gmail.com
* **Public Documentation Repository:** [https://github.com/ahmadiscoding/capsule-infinity-chrome-extension](https://github.com/ahmadiscoding/capsule-infinity-chrome-extension)

If you have questions about this policy or your data, please contact us at the email address above.

---

## 2. What Data Stays On Your Device Only

All extension code is bundled inside the extension package (no remotely hosted code is downloaded or executed). The following data is stored **strictly on your device** and is never uploaded to our servers or third-party AI providers:

* **Local Resource Vault (`IndexedDB: capsule_vault`, extension origin):** Files you manually add to a capsule or save via the opt-in file-saving setting, along with locally extracted text (including PDF page text parsed locally with bundled `pdf.js`), search chunks, local digests, and capsule-to-file links. This database lives in the extension's own `chrome-extension://` origin and is never stored in any website's storage.
* **Local Resource Summaries & Queries (`chrome.storage.local`):** Locally built Layer 1 resource summaries (`resourcePack`) and search queries (`resourceQuery`) attached to capsules.
* **Raw Conversation Transcripts (`chrome.storage.local`):** Full raw transcripts kept alongside local capsules for offline viewing.
* **Per-Chat Saved File Index (`chrome.storage.local` / `chrome.storage.session`):** A list of saved file names, types, sizes, and content hashes keyed by normalized chat URL (origin + pathname only, no query string or hash) in `ciCapturedByUrl` (capped at 100 URLs / 30 files per URL) and per-tab session keys (`ciCaptured:<tabId>`).
* **Preferences, Suggestion State & Flags (`chrome.storage.local`):** Your settings (floating button, drag-and-drop, auto-sync, opt-in file saving, copy mode, new-chat suggestions), consent record, new-chat suggestion state (`ciSuggestState`, capped at 50 entries), "What's new" dismissal state (`lastSeenWhatsNewId`), and local debug flags.
* **Opt-In Local File Saving:** When you explicitly turn on *"Save files I attach to AI chats on this device (never uploaded)"* in Settings (off by default), the extension copies supported files you attach on supported AI chat sites into your local `capsule_vault` IndexedDB. Nothing is uploaded by the extension.
* **New-Chat Suggestion Chip:** When enabled, reads your local `capsules` list and `ciSuggestState` on your device only and sends nothing over the network.

All on-device data stays until you delete it (via **Settings → Saved files on this device**, **Settings → Clear All Data**, or **Sign out and clear local data**) or uninstall the extension.

---

## 3. Data Sent Only When You Are Signed In and Have Consented

Capsule Infinity requires your explicit acceptance of the in-product data notice before enabling capture, AI summarization, or cloud sign-in. When you are **signed in** and have **consented**, the following data is transmitted:

1. **AI Summarization (User-Triggered Capture):** When you click Capture on a chat, a balanced head-and-tail excerpt of the conversation transcript (up to ~40,000 characters) is sent to our Supabase Edge Function (`/functions/v1/compress`), which relays it to **Google Gemini** or **Groq** to generate the structured capsule summary. Where an AI site exposes extracted text from an attached file inside the conversation payload (currently Claude), up to **1,500 characters per file** (and **4,000 characters total**) may appear inside that conversation transcript. If you are not signed in, AI summarization does not run and the extension uses its free local rule-based compressor instead.
2. **Cloud Capsule Sync (Supabase):** When signed in, your capsules sync to Supabase PostgreSQL with: `title`, structured summary `content`, `metadata`, `platform`, `sourceUrl`, `tags`, `folderId`, token/savings counts, and resource metadata only — specifically file names, types, sizes (`resourcesDetected`), content hashes (`resourceIds`), and the `includeSummary` / `linkFiles` flags. Raw transcripts, local resource summaries (`resourcePack`), search queries (`resourceQuery`), and file bytes are **never** synced.
3. **Google Sign-In (Supabase Auth & Google Identity Services):** If you sign in with Google (using OAuth implicit flow via `chrome.identity.launchWebAuthFlow`), we receive your email address, display name, and avatar URL from Google to authenticate your account via Supabase Auth.
4. **Optional Feedback Submissions:** If you voluntarily submit feedback through the in-extension feedback form, we send `rating` (1–5), optional `reason` text, optional `follow_up` flag, and your `user_id` (if signed in) to Supabase (`user_feedback`).

---

## 4. User-Triggered Page Interaction

* **Conversation Capture:** On supported AI sites (ChatGPT, Claude, Gemini, DeepSeek, Copilot, Perplexity, Poe, Phind, You.com, Kagi), the extension reads conversation data from the active page (and, on ChatGPT/Claude/Gemini, the site's own conversation endpoints using your existing browser session) in temporary memory so it is ready when you click Capture. Nothing is saved or transmitted until you trigger Capture.
* **Inserting, Copying & Attaching:** Clicking **Use in chat**, **Copy**, the new-chat suggestion chip, or **Attach** inserts text into the chat box/clipboard or simulates attaching a locally saved file. Once pasted or attached into an AI chat site, that content is handled by that AI service under its own terms and privacy policy.

---

## 5. How We Use Your Data & Commercial Restrictions

We use collected information solely to provide Capsule Infinity's core features: generating context capsules, syncing your library across devices when signed in, enforcing monthly fair-use quotas, and responding to voluntary support/feedback submissions.

* **No Analytics, Ads, or Tracking:** Capsule Infinity contains no third-party analytics SDKs, advertising trackers, or telemetry beacons.
* **No Sale or Secondary Use:** We do **not** sell, rent, or trade your data; we do **not** use your data for advertising, personalization, or credit/lending decisions.
* **Google API Limited Use Disclosure:** The use of information received from Google APIs adheres to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/), including the Limited Use requirements.

---

## 6. Third-Party Services & Bundled Libraries

* **Supabase** (authentication, PostgreSQL database with Row Level Security, and serverless Edge Functions): [Supabase Privacy Policy](https://supabase.com/privacy).
* **Google** (Google Sign-In and Gemini API): [Google Privacy Policy](https://policies.google.com/privacy) and [Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms). We currently use the free tier of the Gemini API; please review Google's current Gemini API terms for how free-tier data is handled and retained.
* **Groq** (GroqCloud API for AI summarization failover): [Groq Privacy Policy](https://groq.com/privacy-policy/). We currently use the Free plan on GroqCloud; please review Groq's current privacy policy and data terms for retention and usage details.
* **Bundled Open-Source Libraries:** `pdf.js` (local PDF text extraction) and `@supabase/supabase-js` are bundled inside the extension package and do not load remote scripts.
* **Legal Requirements:** We may disclose information if required by law, subpoena, or valid legal process.

---

## 7. Security & Retention

* **Security:** All network traffic uses HTTPS/TLS. Cloud database tables enforce PostgreSQL Row Level Security (RLS) so authenticated users can only access their own rows. Local files are isolated in the extension's own IndexedDB origin.
* **Retention:** Local data remains on your device until you delete it or uninstall the extension. Cloud-synced capsules, usage counters, and feedback records remain in Supabase while your account is active or until you request deletion. We do not currently delete inactive accounts or feedback rows automatically; you can request deletion at any time.

---

## 8. Your Choices and Deletion

* **Delete Individual Capsules:** Delete any capsule from the popup or side panel (removes it locally and from Supabase if signed in). Deleting a capsule keeps any locally saved files; delete saved files separately in Settings.
* **Delete Saved Files on This Device:** Open **Sidebar → Settings → Resources & suggestions → Saved files on this device** to delete individual files or click **Delete all saved files** (wipes `capsule_vault` and captured-file URL indexes).
* **Clear All Data / Sign Out and Clear Local Data:** **Settings → Clear All Data** wipes local capsules, folders, and the local file vault. **Account → Sign out and clear local data** wipes the local file vault, clears `chrome.storage.local`, and signs you out on this device.
* **Cloud Account & Cloud Data Deletion:** The extension does not currently include an automated in-app cloud account deletion button. To request permanent deletion of your Supabase account, cloud-synced capsules, and feedback entries, email `capsuleinfinity.support@gmail.com` from your account email. We aim to process manual deletion requests within 30 days.
* **Uninstall:** Uninstalling Capsule Infinity from `chrome://extensions` immediately removes all local extension storage and IndexedDB data from your device.

---

## 9. Children

Capsule Infinity is not directed to children under 13 years of age, and we do not knowingly collect personal information from children under 13. If you believe a child under 13 has provided personal information, contact `capsuleinfinity.support@gmail.com` and we will promptly delete it.

---

## 10. Changes to This Policy

We may update this Privacy Policy to reflect changes in our features or legal requirements. Updates will be posted in this repository with a revised "Last Updated" date.

---

## 11. Contact

* **Developer:** Muhammad Ahmad
* **Email:** capsuleinfinity.support@gmail.com
* **Public Documentation Repository:** [https://github.com/ahmadiscoding/capsule-infinity-chrome-extension](https://github.com/ahmadiscoding/capsule-infinity-chrome-extension)
