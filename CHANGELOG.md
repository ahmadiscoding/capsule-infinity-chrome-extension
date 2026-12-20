# Changelog

Notable user-facing updates to Capsule Infinity.

## [1.1.1] - 2026-12-19
### Fixed
* Improved compatibility with the Gemini chat box, clearer insert messages, and a more visible What's new notice.

## [1.1.0] - 2026-12-15
### Added
* Local-only file storage supporting text, markdown, code, and locally parsed PDF files (scanned PDFs without text are not supported yet).
* Capture modal **Resources** section with manual file adding, keyword summary builder (`Context only` vs `Context + resources`), and local file linking.
* Opt-in local file saving and a **Saved files on this device** manager in Sidebar Settings with per-file and bulk deletion.
* One-click **Use in chat** from the popup and sidebar, a new-chat suggestion chip for recent capsules, and an optional Attach/Download offer when inserting with resources.
* One-time **What's new** notice across AI chat pages, popup, and sidebar, plus an on-demand **What's new** option in Settings.

### Changed
* Popup and sidebar now open immediately from local cache and sync in the background.
* **Clear All Data** and **Sign out and clear local data** now also remove locally saved files.
* Slimmed down the packaged extension by removing unused assets.

### Fixed
* Improved **Use in chat** tab targeting and clearer fallback messages when a chat tab needs a refresh.
* Cleaned up detected attachment lists and counts.

## [1.0.3.3] - 2026-12-06
### Changed
* Improved reliability and data safety for sync and large attachments.

## [1.0.3.2] - 2026-12-05
### Changed
* AI summarization now requires an active signed-in session; signed-out captures use the free local compressor.
* Added a once-per-day dismissible sign-in prompt when capturing while signed out or with an expired session.
* Updated the in-product data notice and consent text to reflect signed-in-only AI summarization.

## [1.0.3.1] - 2026-10-29
### Fixed
* Better long-conversation coverage preserving initial goals and latest decisions.
* More reliable change detection so updated chats generate fresh summaries.
* Editing or saving in the capture modal no longer truncates the underlying raw conversation saved locally.
* Improved attachment detection across ChatGPT, Claude, and Gemini.
* Improved structured capsule summary sections.

## [1.0.3] - 2026-10-04
### Changed
* New logo and icons across the toolbar, popup, sidebar, and in-page buttons.

## [1.0.2] - 2026-10-03
### Fixed
* Improved ChatGPT conversation extraction reliability and fallback behavior.

## [2.0.0] - 2026-07-07
### Added
* Cloud sync and Google sign-in support.
* Footers with version and privacy links in popup and sidebar.

## [1.0.0] - 2026-06-15
### Added
* Initial release of Capsule Infinity with conversation capture for Claude, ChatGPT, and Gemini.
