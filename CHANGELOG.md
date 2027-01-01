# Changelog

## 1.0.6 - 2027-01-01

- Keep the entire playhead visible at both ends of the source and comparison waveforms.
- Prevent both playheads from briefly jumping to the start when switching between tracks.
- Expose the selected Original or Cleaned track to screen readers, including after a language change.
- Refresh the Japanese, English and mobile README screenshots with a recording loaded.

## 1.0.5 - 2026-12-27

- The app name stays available as the main heading while you work.

## 1.0.4 - 2026-12-26

- Show audio load status in the header so the recording button stays reachable after rotation.

## 1.0.3 — WAV filenames and offline app information

- Preserve the full stem of names such as `interview.take.02.wav` when suggesting and editing the WAV filename.
- Verify the suggested name, edited name and WAV contents in both offline HTML builds.
- Place the version and app license in the desktop footer. Make version details, source and the license available offline in Help on phones and desktops.
- Add a version-only copy action with a manual fallback when clipboard access is denied.

## 1.0.2 — Offline audio processing

- Fix noise reduction when opening a saved HTML file directly. The audio worker includes the GTCRN code in the same script, so local files can process audio without importing another module.
- Allow embedded WebAssembly to run after the self-extracting HTML expands.
- Test preview and full WAV export offline for both HTML variants and compare the output with the HTTP build.

## 1.0.1 — Audio and mobile reliability

- Simplify Japanese and English intro copy, remove redundant feature cards, and hide the local-processing badge and informational footer on phone widths.
- Improve phone workflow: retain direct whole-file cleanup as the primary visible action, with an optional 10-second preview, comparison, and fixed-bar progress/cancel controls.
- Show the mobile header only at the top of the document rather than keeping it sticky or revealing it while scrolling; preserve sticky desktop behavior.
- Hide the hero title and explanatory text on phones after an audio or video file (including a completed recording) is successfully loaded; keep desktop and empty-state copy visible.
- Fix clipping of loaded audio cards and native players on narrow screens, including long filenames.
- Keep audio and WAV results intact when replacing an invalid file or canceling replacement. Make the dialog close icon functional.
- Make the 10-second preview work after playback reaches the end; retain the last full WAV even after subsequent previews.
- Guard engine initialization, canceled Workers and late results against stale callbacks; fix progress after transferable buffers and rapid Before/After switching.
- Restore speech level conservatively (maximum approximately +2.6 dB) when noise reduction lowers it, with safeguards against clipping and boosting steady noise.
- Keep microphone recording exclusive and allow recording again after a file or recording has already been loaded; retain the same recording format.
- Preserve audio Blob URLs across back/forward cache restoration and localize loaded audio metadata and accessibility labels.
- Improve waveform navigation, keyboard accessibility, hidden sections, and Help build metadata, with real-voice and synthetic browser regression tests.
- Automatically create new version tags and GitHub Releases after a successful main build, with ZIP and checksum packaging validated on pull requests.

## 1.0.0 — Initial implementation

- GTCRN WebAssembly background noise suppression.
- File import, microphone recording, preview/full processing, cancellation and waveform comparison.
- A/B playback and 16 kHz mono WAV export.
- Japanese and English responsive interface and help dialog.
- Migrated to the current single-HTML template build contract, canonical SVG icon, SHA-256 dependency lock, and Cloudflare PR Preview.
