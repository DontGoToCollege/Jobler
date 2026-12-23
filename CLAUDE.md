# Jobler

Finds jobs that fit you, and rewrites your real experience for each one, using your own Claude account.

## The owner's decisions
- **The resume piece matters most.** The best honest application someone can send, given their experience and goals, comes before search, pay, tracking or anything else.
- **Reframe creatively, never invent.** People will flex their current job or move into another field: find wording that makes real experience relevant. The method is `RULES`, `PATHS` and `VOICES` in `web/prompts.js`.
- **The model is the person's own Claude subscription**, through the artifact's `sample` capability. No downloaded models, no API key.
- **No interview features.** Scope ends at the application.
- **LinkedIn is never automated or scraped** (its rules ban it). Pasting a posting is fine, and so is the person's own profile saved as a PDF.
- **Applying is the `jobler` plugin** (`skills/apply`, this repo is its own marketplace). The person handles passwords, new accounts and CAPTCHAs, and approves each submit after seeing every answer. Never on Indeed (its terms, A.3, ban automating Indeed Apply) or LinkedIn. ZipRecruiter jobs with `direct` go through its own tools.

## What must not break
- Job titles, employers and dates come from the profile, never from Claude's draft (`shownRoles` in `web/files.js`, `putRole` in `web/layout.js`).
- The resume and the letter are written, redone and reviewed separately (`d.written` and `d.review`, `d.letter` and `d.letterReview`). Neither may touch the other's text or edits, and either can be missing.
- The owner's format: `web/layout.js` keeps their Word file in `lists/files/resume` and swaps new text into its own paragraphs. Claude only says which line is what (`mapLayout`), and `checkMap` drops anything that isn't really there. Sections their file lacks (theirs has no headline or summary) are left out. Their name and contact details sit in Word's page header.
- `guard()` in `web/check.js` flags numbers, credentials, ownership and lines the facts don't back. A question's text is never evidence, only the answer.
- Results are read in code (`web/boards.js`); Claude only picks numbers from the list, so it can't invent a job or miscopy a link.
- Seen live 2026-12-22: Indeed's results have no description, its `JOBSEARCH_n` ids only last for that session and links change every time, so open postings straight after searching and use one only if title and company match. Dice's ids look permanent and give full postings. ZipRecruiter has no way to get a full posting. The same job can be on several boards (`sameJob`).
- Suggested answers may hold `___` where a fact is missing; those can't be saved until filled in.
- Personal data stays in `data/users/<id>/` (private even from the artifact's owner). If loading fails, stop rather than save over it. No real person's details in this repo, test data included.
- **The owner's real resume and goals are in the live artifact (since 2026-12-22). Never write test data there, and never change or delete theirs.** Test locally with a stand-in `window.claude`. Every update reloads their open page.
- Typing saves after a short pause (`later` in `web/app.js`), field by field (`patch` in `web/store.js`), and open copies follow each other. Never go back to saving on blur or writing the whole goals or profile over what's there.
- What someone tells Jobler (`workIn`) only adds facts and fills blank goals. Changes to anything already there are suggestions they approve.
- Links are plain `<a href>`: Claude's frame blocks `target="_blank"`.
- Saved field names stay readable by newer versions.

## Publishing
- Artifact: slug `c4a9a609-c51c-4350-bf22-3c6649a65bed`. Raise `VERSION` in `web/app.js` and `version` in `.claude-plugin/plugin.json` together, run `publish.ps1`, then `publish_files` with every file in `web\`.
- Claude's browser tools can't click or type on claude.ai pages, so live tests need the owner to press the buttons. The last failure is saved as `lasterror` in their storage.
- Capabilities: `db`, `user`, `downloads`, `dictation`, `sample` with `webSearch`, and `mcp` for Indeed (`search_jobs`, `get_job_details`), Dice (the same two) and ZipRecruiter (`search_jobs`).
