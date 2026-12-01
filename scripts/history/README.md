# History rewrite and scan

Two tools for publishing Kainow from a new repository whose history holds no trace of an
organisation's domain or its short form. The release steps are in
`docs/release/v0.1-runbook.md`; this page says what the tools do.

## The terms are never stored

Both tools ask for the terms on standard input: hidden prompts on a terminal (one term per
prompt, an empty line to finish), or one term per line from a pipe (an empty line ends them).
They then show how many terms were read and ask `Continue with N term(s)? [y/N]`; anything
but `y` stops with nothing done, so a short list is caught before it is used.
A term is never accepted as a command-line argument, never printed (hits are shown as
`<commit> <path>`, `<commit> message`, `<commit> author`; a term inside a path or ref name is
shown as `[term]`), and never logged. `rewrite.mjs` writes the terms only into its
`--replace-text` and `--mailmap` files, in a fresh temp folder that is deleted when it ends,
also on an error and on Ctrl+C.

The Product Owner types the terms at the hidden prompts in their own terminal: never in chat,
never piped (a pipe puts them in the command's text and the shell history). Pipes are for the
tests only.

## Install git filter-repo

`rewrite.mjs` needs [git filter-repo](https://github.com/newren/git-filter-repo):

```
pip install git-filter-repo
```

It is used as `git filter-repo` when that works, otherwise as `python -m git_filter_repo`.
`scan.mjs` needs only git; it reads PDFs with `pdftotext` (from poppler) when installed
(`PDFTOTEXT` may name the program), and otherwise lists every PDF as
"could not read: check by eye".

## rewrite.mjs

```
node scripts/history/rewrite.mjs <fresh clone dir> --noreply <id>+<user>@users.noreply.github.com
```

Run it on a fresh clone with its `origin` removed. It refuses, before asking for anything
and without changing anything: a clone with any remote whose fetch or push URL points at
`NgohCH/kainow` (after `insteadOf` aliases are expanded) or is a local path or `file://` URL
of the repository the script lives in; the repository the script lives in; a checkout with other worktrees (or a `.claude/worktrees`
folder); a clone with uncommitted changes or no `main` branch.

Then it:

1. deletes every branch and tag except `main` and release tags (`v` followed by a digit, so `v0.1.0` stays and `vendor-x` goes);
2. runs git filter-repo once, replacing every term (case-insensitive) in file text, file
   paths, the text inside `.docx`, `.xlsx`, `.pptx`, `.odt` and other zip-based files, and
   commit and tag messages: a domain-shaped term (one with a dot) becomes `example.org`,
   any other term `ORG`;
3. changes every author, committer and tagger email that holds a term to the `--noreply`
   address (names stay as they are, except that a term inside a name becomes its
   placeholder);
4. expires the reflog and prunes, so no old object is left in the clone.

A short form matches only where it is not inside a longer word: `EXC` matches `EXC`,
`exc-team` and `EXC2`, but not `Exception` or `excluded`. Type every other form you want gone
(for example the bare organisation name without its domain ending) as a term of its own.

It does not change PDFs, images or other binary files, and cannot fix a term split across
formatting runs inside a Word document. The scan finds or lists those; remove such a file
from the history by hand (for example `git filter-repo --invert-paths --path <file>`) or
replace it, and scan again.

## scan.mjs

```
node scripts/history/scan.mjs <clone dir>
```

Read-only. Looks at every version of every file in every commit reachable from any ref
(text, SVG as text, PDF through `pdftotext`, `.docx` and other zip-based files by unzipping),
every file path, every commit and tag message, author, committer and tagger, and every ref
name. Images, and any file it cannot read as text, are listed as "check by eye": open each
and look for the organisation's name or logo before publishing.

Exit 0: no hits (still check the listed files by eye). Exit 1: hits, or a failure. Exit 2:
usage.

## Tests

```
node --test scripts/history/history.test.mjs
```

Throwaway repositories in the temp folder, with the fake terms `examplecorp.test` and `EXC`.
The rewrite tests are skipped with a message when git filter-repo is not installed.
