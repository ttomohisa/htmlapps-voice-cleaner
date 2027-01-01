# Voice Cleaner — Application Specification

## Phone footer and final Help metadata

- Hide only the informational footer at 820px and below; preserve functional tabs/actions and header controls.
- Move existing lower build disclosure intact to the final scrollable Help content. Keep metadata available on phone and desktop; preserve keyboard activation and existing modal scroll behavior.
- Existing equivalent local-processing badges remain `Fully local processing`; privacy text, runtime, versions and dependencies stay unchanged.

Version 1.0.6. Voice Cleaner reduces background noise in speech with local GTCRN WebAssembly, plays the original and cleaned audio for comparison, and exports WAV.

## Workflow and state
- Empty: choose/drop audio/video or record; output unavailable.
- Loading: decode via native browser audio decoder, show metadata/waveform. On failure explain unsupported format.
- Ready: choose playback position; try 10 seconds or process all.
- Loading engine: load embedded pinned GTCRN JS/WASM model without network.
- A classic Worker runs the embedded GTCRN CommonJS bundle and the audio handler as one script, avoiding cross-origin module imports from local files. It processes 256-sample frames at 16 kHz with streaming state, progress and cancellation.
- Result: original / cleaned synchronized A/B playback, interactive waveform seek bar with linked original/cleaned playheads, editable filename and WAV save.
- Error: provide a localized error, preserve the current source and last successful results, and allow retry.

## Phone workflow
- Once audio has been decoded successfully, hide the complete hero section (heading and explanatory copy) at phone widths of 600px or less. Keep it visible before the first successful load and on desktop. Invalid or canceled replacements must not reset the loaded-source state.
## Phone header behavior

- At viewport widths of 600px or less, the header is a normal element at the top of the document, not fixed or sticky. It scrolls out with the page and does not reappear until the user returns to the top.
- On desktop (over 600px), the header remains sticky as before. The fixed mobile bottom actions are unaffected.


- The primary phone footer action runs a 10-second preview until there is a result, then offers whole-file processing; full processing is also directly available in the main panel without a prerequisite.
- A fixed phone progress/cancel surface replaces the three footer actions during runtime initialization or processing. It must stay operable without scrolling and clear on cancel, error, or completion.
- Preserve the source/result and last full WAV when canceling or retrying. Labels and progress must work in both Japanese and English.

## Audio and export

- A conservative loudness compensation may run after GTCRN. Compare original/cleaned levels in louder, dynamically varying regions; skip silence and steady noise. Cap at 1.35x (approximately +2.6 dB) and peak at 0.98 to prevent clipping. Apply identically to preview/full playback and WAV export; never modify the original.
- This is a heuristic rather than speech recognition. Residual noise may be amplified, so quality checks must compare real recordings before accepting future changes.
- File types depend on `decodeAudioData` availability.
- Processing converts input to 16 kHz mono.
- Frame process has 256-sample delay, compensated by flush/trim before preview/export.
- Output is 16-bit PCM WAV, 16 kHz, mono.
- Derive the suggested name by removing the input extension once and adding `-cleaned`. Keep internal dots and revision numbers when saving. Normalize a typed WAV suffix, replace unsafe characters and use `voice-cleaner.wav` for an empty stem.
- Do not claim arbitrary user-facing model strength: one GTCRN processing mode.
- Preview is 10 seconds from the source waveform/playback seek position; full processing is separate.
- Each waveform shows the full playhead knob from start to finish. Click, tap, or drag across the full width to seek. Native range controls support arrow keys, Home and End.
- The original and cleaned result waveforms share a playback clock. Seeking either moves both. Keep their position while the other track loads, even if the browser temporarily reports zero.
- Each new preview or full result starts with Original selected. Exactly one comparison button is visually active and exposes `aria-pressed="true"`. The other reports `false`. Changing language preserves the selection.
- Source replacement validates and decodes the candidate before confirmation. Failed decoding or canceling leaves the current audio, WAV result, and filename intact. Confirming replacement revokes old Blob URLs and resets results.
- Long inputs consume memory; no guarantee of unlimited file length.
- A completed full-length WAV remains available after later 10-second previews and failed/canceled runs for the same audio. The save UI identifies the full-length target, never exports a preview in its place.
- Canceling runtime preparation or processing invalidates its run identity; delayed Worker callbacks must never write into a later run. Progress must measure the saved sample count, not a transferred/detached input array.
- Microphone permission requests and active recordings block file selection and noise-reduction runs. The record-stop button remains usable while recording.
- After loading audio, keep a separate visible record-again control. It shares microphone state and recording behavior with the initial record button; stopping it offers replacement confirmation without discarding the previous source on cancel.
- The close icon in replacement confirmation must behave as Cancel. When playback is at its end, preview the final up-to-10 seconds rather than silently doing nothing.
- In back/forward cache transitions, preserve source and result Blob URLs so restored tabs can still play audio. On permanent navigation clean up Blob URLs.
- Localize audio channel names and accessible labels in Japanese and English.
- Every `hidden` section must stay invisible despite author `display` CSS rules; waveform downsampling must include the last sample.

## Privacy / compatibility
- No server API, analytics, telemetry, CDN or network model fetch.
- JS and WASM distributed inside single HTML, CSP blocks connect-src.
- Mic recording requires permission, and may be unavailable in file:// browser contexts.
- Japanese and English UI. Keyboard access, narrow mobile layout, native help dialog scrolling.
- Canonical favicon is assets/favicon.svg and used in app brand image and self-extract loader.

## Acceptance checks
- Empty state; valid/invalid file; supported audio/video decode; microphone permission and recording; 10-second preview; full processing; cancel during first engine startup and during Worker execution; stale callbacks; replacement accept/cancel/decode failure; A/B aligned playback; preserved full WAV after a preview; WAV name and header; language switching.
- Desktop and smartphone, no horizontal overflow, help scroll to bottom, bottom nav doesn't cover content.
- Waveform seeking with mouse/touch/keyboard, playhead tracking during playback, original/cleaned seek synchronization, and cursor reset when loading a replacement file.
- Check all three playhead knobs at the start, middle and end on desktop and at 320px without horizontal scrolling. Check the active and pressed states after switching tracks, changing language and processing again.
- Both HTML variants and the repository-root copy use the pinned dependencies and require no external connections.
- Open each HTML variant via `file://` in a fresh offline browser context. Preview audio and save a full WAV matching the HTTP build for the same input.

## Offline application information

- Keep the app title, language switch and Help in the header. Use the desktop footer for the version, the app license and the configured GitHub link. At 820 CSS pixels or less hide the informational footer, preserving controls and operational notices.
- Finish Help with a collapsed **アプリ情報 / About this app** section. Show the same release version, a UTC build timestamp and the original license. Keep the source address readable offline. A repository link opens only at the user's request.
- Copy only the public app name, version, build time, variant and source revision when available. If clipboard access fails, offer the same text for manual copying. Never read the clipboard or include file paths or user input in this operation.
- Test both languages with a keyboard, a narrow viewport and a clean offline browser. Verify the last line of the license is reachable, Escape closes Help and keyboard focus returns to the trigger.
- Keep `src/app-info.json` aligned with `LICENSE`, the repository configuration and the actual distributed components. The builder reads these files locally through `scripts/expand-app-info.ps1`. Review the original attribution, license, notice, applicable source and distribution terms before changing a component or its recorded digest. Bundled text hashes use UTF-8 without BOM, trimmed and with LF line endings.

## v1.0.4 — Interaction requirements

Show audio load status in the header so the recording button stays reachable after rotation.

## v1.0.5 — Interaction requirements

The app name stays available as the main heading while you work.
