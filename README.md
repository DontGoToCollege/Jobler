# Jobler

Finds jobs that fit you, and rewrites your real experience for each one, using your own Claude account.

## What it does

- **Remembers what you've really done.** It reads your resume into separate facts, then asks questions that bring out what you forgot to write down.
- **Works towards your goals.** Same kind of work, a step up, or a different field: each one changes which side of your experience a resume shows.
- **Finds and scores jobs.** It searches Indeed, ZipRecruiter and Dice through your own Claude connections, or you paste any posting. The score is how well a job fits you, not the odds of being hired.
- **Writes a resume and cover letter for each job.** It shows its plan first, then rewords your experience in that employer's language. It never makes any up: each line shows the fact behind it, and anything that doesn't add up is marked.
- **Gives a second opinion** as a sceptical hiring manager, with fixes you can take or leave.
- **Keeps track** of what you've applied for.

It doesn't fill in application forms for you yet.

## Download

Jobler is a Claude artifact: it runs inside Claude, so there's nothing to install. You need a Claude account, and using it counts towards your own Claude usage. The page's files are on the [Releases page](https://github.com/DontGoToCollege/Jobler/releases) if you want your own copy: ask Claude to publish the `web` folder as an artifact, with the capabilities listed in `CLAUDE.md`.

## How to use it

1. **You:** add your resume, then press **Ask me questions**. Under **Extra context**, type or dictate anything else about yourself, or add a file such as your LinkedIn profile saved as a PDF. This matters most, because every resume is built from it.
2. **Goals:** say where you want to go.
3. **Jobs:** press **Find jobs**, or paste a posting. To search, first add Indeed, ZipRecruiter or Dice in Claude under Settings, Connectors.
4. **Tailor:** check the plan, answer what you can, then write, edit and download as Word files.

Your resume and jobs are saved in your own private storage in Claude, not in this repo.

## License

MIT: free for anyone to use, change and share. See [LICENSE](LICENSE).
