# Jobler

Finds jobs that fit you, and rewrites your real experience for each one, using your own Claude account.

## The owner's decisions
- **The resume piece matters most.** The best honest application someone can send, given their experience and goals, comes before search, pay, tracking or anything else.
- **Reframe creatively, never invent.** People will flex their current job or move into another field: find wording that makes real experience relevant. The method is `RULES`, `PATHS` and `VOICES` in `web/prompts.js`.
- **The model is the person's own Claude subscription**, through the artifact's `sample` capability. No downloaded models, no API key.
- **No interview features.** Scope ends at the application.
- **LinkedIn is never automated or scraped** (its rules ban it). Pasting a posting is fine, and so is the person's own profile saved as a PDF.
- Next stage: a Claude plugin that fills in application forms in the browser. The person handles passwords, new accounts and CAPTCHAs, and approves each submit.

## What must not break
- Job titles, employers and dates come from the profile, never from Claude's draft (`shownRoles` in `web/files.js`).
- `guard()` in `web/check.js` flags numbers, credentials, ownership and lines the facts don't back. A question's text is never evidence, only the answer.
- Searches keep only jobs and links that appear in the boards' raw results.
- Indeed (seen live, 2026-12-22): search results have no description, `JOBSEARCH_n` ids only last for that session, and a job's link changes every time. So open postings straight after searching, use one only if title and company match (`isFor`), and never spot duplicates by link alone. ZipRecruiter's and Dice's results haven't been seen yet.
- Personal data stays in `data/users/<id>/` (private even from the artifact's owner). If loading fails, stop rather than save over it. No real person's details in this repo, test data included.
- **The owner's real resume and goals are in the live artifact (since 2026-12-22). Never write test data there, and never change or delete theirs.** Test locally with a stand-in `window.claude`. Every update reloads their open page.
- Typing saves after a short pause (`later` in `web/app.js`), field by field (`patch` in `web/store.js`), and open copies follow each other. Never go back to saving on blur or writing the whole goals or profile over what's there.
- What someone tells Jobler (`workIn`) only adds facts and fills blank goals. Changes to anything already there are suggestions they approve.
- Links are plain `<a href>`: Claude's frame blocks `target="_blank"`.
- Saved field names stay readable by newer versions.

## Publishing
- Artifact: slug `c4a9a609-c51c-4350-bf22-3c6649a65bed`. Raise `VERSION` in `web/app.js`, run `publish.ps1`, then `publish_files` with every file in `web\`.
- Claude's browser tools can't click or type on claude.ai pages, so live tests need the owner to press the buttons. The last failure is saved as `lasterror` in their storage.
- Capabilities: `db`, `user`, `downloads`, `dictation`, `sample` with `webSearch`, and `mcp` for Indeed (`search_jobs`, `get_job_details`), ZipRecruiter and Dice (`search_jobs`).
