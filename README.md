# Capsule Infinity

![Hero Banner](images/hero_banner.jpg)

<div align="center">
  <h3>Enhance Your Browser. Extend Your World.</h3>
  <p>Capture full, complex AI chat conversations as portable, reusable context units (Capsules) and sync them across devices via Supabase Cloud.</p>

  [![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Capsule_Infinity-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/capsule-infinity/ilbjnlkgdmkmeodhjhgpniiomfcpklai)

  <br/>

  [![License: Proprietary](https://img.shields.io/badge/License-Proprietary-red.svg)](LICENSE)
  [![Privacy Policy](https://img.shields.io/badge/Privacy-Policy-blue.svg)](PRIVACY_POLICY.md)
  [![Security](https://img.shields.io/badge/Security-Policy-green.svg)](SECURITY.md)
  [![Users](https://img.shields.io/badge/Users-100%2B-blue.svg)](https://chromewebstore.google.com/detail/capsule-infinity/ilbjnlkgdmkmeodhjhgpniiomfcpklai)
</div>

---

## 📥 Installation

### 🚀 Chrome Web Store (Recommended)
Install the official release directly from the Google Chrome Web Store to get automatic background updates:

👉 [**Add Capsule Infinity to Chrome (Chrome Web Store)**](https://chromewebstore.google.com/detail/capsule-infinity/ilbjnlkgdmkmeodhjhgpniiomfcpklai)

---

## 🌟 Introduction

### What is Capsule Infinity?
Capsule Infinity is a browser extension that captures conversations across multiple generative AI platform pages (ChatGPT, Claude, Gemini, DeepSeek), formats them with custom systemic prompt contexts, and serializes them into portable context structures called **Capsules**.

### Why was it built?
Brainstorming or debugging code across different model engines (e.g. migrating a debugging thread from Claude to ChatGPT) forces you to start from scratch. You lose history, debugging steps, and custom specifications. Capsule Infinity allows you to bridge this context gap.

### The Problem it Solves
* **Context Fragmentation**: Model sessions are isolated.
* **Token Bloat**: Raw chat transcripts contain massive conversational filler that wastes prompt tokens.
* **Scraping Connection Dropouts**: Browsers drop extension message channels when text data exceeds thresholds.
* **Transient Browser Caches**: Local caches are unstable and cannot sync across devices.

---

## 🛠 Features Matrix

![Feature Cards](images/feature_banner.svg)

* **AI Compression Backend**: Server-side LLM engine (when signed in and consented) supporting smart routing with timeout failovers, without exposing provider API keys to client extensions. Local rule-based compression is used when signed out.
* **Narrative Capsule Format**: Structured output with clear sections (`User Intent`, `Key decisions made`, `Constraints or requirements identified`, and `Technicalities/Details`) saving 80–90% of tokens while preserving 100% of technical fidelity.
* **Smart Deduplication Caching**: Conversation fingerprinting returns previously generated capsules instantly without consuming monthly AI quota when chats are unchanged.
* **Auto-Scroll Complete Scraper**: Smoothly scrolls dynamic containers to the top before capturing to guarantee 100% chat history coverage from message 1.
* **Asynchronous Chunking Pipeline**: Splits large payloads into 50KB segments to safely navigate browser messaging thresholds.
* **Contextual Floating Banners**: Signal-driven, animated injected banners for long conversation notifications, rotating capture statuses, and saved context quick-pickers.
* **Gmail Web Compose Everywhere**: Direct Gmail web compose integration for Pro access requests and support inquiries.
* **Persistent Feedback & Support**: In-app 1–5 star ratings and persistent support entry point in the popup and sidebar.
* **Supabase Cloud Sync & Local Fallback**: Seamless cloud replication via Google OAuth sign-in, with zero service interruption local fallback to `chrome.storage.local` and local-only file storage in `IndexedDB`.
* **Branded Watermark Footers**: Muted copyright footer branding placed inside popup and sidebar views.

---

## ⚡ How It Works

![Workflow Diagram](images/workflow.svg)

1. **Capture**: Captures the conversation from the supported AI chat page.
2. **AI Compression & Deduplication**: Checks conversation fingerprint cache, then sends to the AI compression backend to extract intent, decisions, constraints, and facts.
3. **Assemble & Chunk**: Renders the human-readable `**ACTIVE CAPSULE CONTEXT**` format and chunks data into 50KB segments.
4. **Cache & Replicate**: Pushes serialized capsule records to the cloud database (with local fallback).

---

## 📸 Interface Guide

### Quick Actions Popup

![Popup Layout Breakdown](images/popup_explanation.svg)

* **Stats Cards**: Instantly displays saved count metrics.
* **Quick Actions**: Triggers injected overlays on the active tab page.
* **Recent List**: Displays the last 6 saved capsules ready to copy.
* **Circular Support Button**: Floating 💬 action opening direct Gmail compose.

### 📸 Extension Screenshots Gallery

Here are screenshots of Capsule Infinity in action showing its light and dark modes, context capture overlays, and advanced options:

<div align="center">
  <table border="0">
    <tr>
      <td><img src="images/Screenshot%202026-07-08%20172724.png" width="380" alt="Capsule Infinity Screenshot 1"></td>
      <td><img src="images/Screenshot%202026-07-08%20172813.png" width="380" alt="Capsule Infinity Screenshot 2"></td>
    </tr>
    <tr>
      <td><img src="images/Screenshot%202026-07-08%20172930.png" width="380" alt="Capsule Infinity Screenshot 3"></td>
      <td><img src="images/Screenshot%202026-07-08%20172943.png" width="380" alt="Capsule Infinity Screenshot 4"></td>
    </tr>
    <tr>
      <td colspan="2" align="center"><img src="images/Screenshot%202026-07-08%20172954.png" width="380" alt="Capsule Infinity Screenshot 5"></td>
    </tr>
  </table>
</div>

---

## 🗺 Roadmap

![Roadmap Timeline](images/roadmap.svg)

* **Milestone 1: Core Performance (Completed)**: Scraper engine, chunked save queue, timeout guards.
* **Milestone 2: Cloud Sync (Completed)**: Supabase sync integration, Google OAuth sign-in, local cache fallback.
* **Milestone 3: AI Compression Backend (Completed)**: Server-side AI summarization, structured narrative schemas, deduplication caching, and usage limits.
* **Milestone 4: Workspace Collaboration (Planned / Upcoming)**: Multi-user organization team workspaces list, automated team workspace onboarding, and secure invite flows.
* **Milestone 5: Mobile Expansion (Planned / Future)**: Dedicated iOS and Android mobile apps alongside mobile browser extensions support to seamlessly carry capsules across devices.
* **Milestone 6: LLM Ecosystem & Chatbot Expansion**: Support for the "Big 4" generative AI interfaces (ChatGPT, Claude, Gemini, DeepSeek) with ongoing expansion to additional open-source and enterprise chatbot platforms.

---

## ❓ FAQ & Support

#### How to request Pro Access or contact support?
For questions, support, or Pro plan activation ($2), contact us at: **`capsuleinfinity.support@gmail.com`**.

#### Does it support Brave Browser?
Yes! If Brave blocks the login popup, click the Brave Shield icon and set cookies to "Allow all cookies" or turn off shields for the auth page temporarily.

#### Where can I read the Privacy Policy, Changelog, and Security Policy?
* [PRIVACY_POLICY.md](PRIVACY_POLICY.md)
* [CHANGELOG.md](CHANGELOG.md)
* [SECURITY.md](SECURITY.md)

---

## 📄 License

Capsule Infinity is proprietary software. The source code is not publicly available. See the **[LICENSE](LICENSE)** file for details.
