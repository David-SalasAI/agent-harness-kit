---
name: youtube-transcript
description: Extract verbatim YouTube transcripts cleanly across harnesses using youtube_transcript_api or yt-dlp without leaving temp files in Git repos.
---

# YouTube Transcript Extraction

Use this workflow whenever a task needs the spoken contents of a YouTube video rather than guessing from a title or summary post.

## Primary method

Extract the video ID (for example `AnUH-wLTizU` from `https://www.youtube.com/watch?v=AnUH-wLTizU` or `https://youtu.be/AnUH-wLTizU`) and run:

```bash
youtube_transcript_api <video_id> --format text
```

Save longer transcripts to your harness scratch or OS temp directory (never inside a Git checkout), then read the saved file.

## Fallback method

If `youtube_transcript_api` fails or captions need track selection, pull subtitles with `yt-dlp` into a scratch folder and deduplicate the VTT cues:

```bash
yt-dlp --skip-download --write-auto-sub --write-sub --sub-lang en --sub-format vtt --output "<scratch>/%(id)s.%(ext)s" "<url>"
```

## Sandbox and anti-bot guardrails

- **Network sandboxes:** In harnesses that block network access by default, request network approval only for the fetch command and keep parsing/file inspection sandboxed.
- **No repo pollution:** Never write `.vtt`, `.srt`, or `.txt` transcripts into a repository working tree.
- **No anti-bot bypass:** If YouTube returns a CAPTCHA or sign-in gate, stop and report the exact error. Ask the user to provide browser context rather than attempting to defeat anti-bot controls.
