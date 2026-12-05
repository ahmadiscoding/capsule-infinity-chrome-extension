# Changelog

All notable changes to this project will be documented in this file.

## [1.0.3.3] - 2026-12-06
### Changed
* Improved reliability and data safety for sync and large attachments.

## [1.0.3.2] - 2026-12-05
### Changed
* AI compression now requires an active signed-in session; signed-out captures fall back to the local compressor.
* Added a once-per-day dismissible sign-in prompt when capturing while signed out or with an expired session.
* Updated the in-product data notice and consent text to reflect signed-in-only AI compression.

## [1.0.3.1] - 2026-10-29
### Fixed
* Balanced Head + Tail slicing helper (`getBalancedTranscript`) up to 40,000 characters preserving initial prompt objectives and latest code/decision state.
* Conversation fingerprinting now computes a composite hash of `total message count + last message length + tail content hash` to eliminate serving stale cached compression results during continuous chatting.
* Fixed Save Modal preview overwrite: separated UI view preview buffer from full underlying raw transcript so editing or saving in the modal never truncates the stored raw conversation.
* Platform attachment extraction: updated ChatGPT, Claude, and Gemini adapters to parse file metadata (`name`, `type`, `size`), safely mapping Claude's `extracted_content` document text directly into the transcript.
* Upgraded capsule output schema: enhanced Supabase Edge Function instructions and local rule-based fallback compressor to generate `status`, `next_steps`, `decisions` (`[{ text, state }]`), and `verbatim_artifacts`.

## [1.0.3] - 2026-10-04
### Changed
* New logo and icons across toolbar, popup, sidebar, injected buttons, and animations.

## [1.0.2] - 2026-10-03
### Fixed
* ChatGPT extraction: Added support for URL and Request objects in network interceptor.
* ChatGPT extraction: Added session token authorization to active `/backend-api/conversation/` fetches.
* ChatGPT extraction: Added accessible DOM fallback strategies for `[aria-label="Conversation"]` and `"You said:"` / `"ChatGPT said:"` speaker headings.
* ChatGPT extraction: Added `#mobile-composer-prompt` and observed input selectors to dialogue detection.
* ChatGPT extraction: Added error logging and status reporting across API and DOM extraction tiers.


## [2.0.0] - 2026-07-07
### Added
* Supabase Client SDK integration for seamless cloud database sync.
* Google OAuth 2.0 PKCE redirection and session exchange flow.
* Auto-Correction engine to auto-detect and correct project URL subdomain typos.
* Permanent copyright footers in popup and sidebar windows.

## [1.0.0] - 2026-06-15
### Added
* Initial release of Capsule Infinity unpacked extension.
* Message scraping engine for Claude, ChatGPT, and Gemini.
* Asynchronous chunking buffers to prevent browser connection port drops.