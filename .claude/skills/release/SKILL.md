---
name: release
description: Release Ensemble. Picks the next version (patch by default, minor only for a clear new feature such as a new page), commits the pending work, brings the branch or worktree into master with a linear history, tags, and pushes master and the tag to GitHub, which starts the release build. Use only when the user asks to release, ship, publish or cut a version.
---

# Release Ensemble

Pushing a `vX.Y.Z` tag to the `github` remote publishes a release that installed
apps update to (`.github/workflows/release.yml`, `docs/releasing.md`). Being asked
to release is permission to commit, tag and push; don't ask again for each step.
If the user named a version or a bump, use it. For a dry run, stop after step 2
and report what you would do.

**Always**

- Keep history linear: rebase, never create a merge commit, never plain `git pull`.
- Never force-push, and never move or reuse a tag that is on GitHub.
- Push only to `github`. The `eisen` remote is out of date; leave it alone.
- Never stash, reset, discard or commit changes in *another* worktree.
- Do not launch the app (see `AGENTS.md`).

**Stop and ask** when: you are torn between minor and patch; a rebase or merge is
already in progress; a rebase conflict has no obvious right answer; pending files
look unrelated, unfinished or secret; checks fail for a reason you can't fix safely;
or the change breaks existing projects (a major version is the user's decision).

## 1. Look at what is going out

```bash
git fetch github --tags
git status
git worktree list
git tag --sort=-v:refname | head -1          # last release
git log --oneline <last-tag>..HEAD
git log --oneline github/master..master      # unpushed work on master, also released
git diff HEAD                                # plus untracked files
```

Read the changes themselves; commit subjects can understate them. If nothing
changed since the last tag, say so and stop.

## 2. Decide the version

Judge everything since the last tag, from the user's side of the app. The highest
level wins.

| Bump | When |
|---|---|
| **patch** (`2.0.1` → `2.0.2`) | The default. Bug fix, performance, visual polish, refactor, tests, docs, and anything that makes an existing task more convenient |
| **minor** (`2.0.1` → `2.1.0`) | A clear new feature: a new page, or a new button or setting for something the app could not do before |

The test is whether the user can do something they could not do before, not how big
the diff is or whether a commit says `feat:`. Example of a patch: Lifelines stays
open when switching books, remembers its zoom and grouping, and gets book shortcuts
on its overview. There are new controls, but they only make the same thing quicker.

Lean towards patch. If you are really torn, ask, with patch as the suggested answer.
Give the reason in the final report.

Count from the last tag, and check that `package.json` on `github/master` is not
already higher.

## 3. Commit the pending work

Skip this if the tree is clean. Stage files by name after checking them. Make one
commit, or a few if the work is clearly separate. Subjects follow the history:
`feat: …`, `fix: …`, `perf: …`, `refactor: …`, saying what changes for the user.

## 4. Rebase

First bring local `master` up to date if it is behind or has diverged. If you are on
`master`, run `git rebase github/master`. If `master` is checked out in another
worktree and has diverged, stop and ask; if it is only behind, step 7 handles it.

On a branch, linked worktree or detached HEAD, rebase onto whichever is further
ahead, `github/master` or `master` (they are the same or one contains the other):

```bash
git rebase <base>
git rev-list --merges github/master..HEAD    # must print nothing
```

Rebasing also flattens merge commits in the branch. If any are still listed, run
`git rebase --force-rebase github/master`.

## 5. Set the version

```bash
npm version <X.Y.Z> --no-git-tag-version     # package.json and package-lock.json
git add package.json package-lock.json
```

- If the last commit was made in step 3, fold the bump into it and end its subject
  with the version, as in `feat: … (vX.Y.Z)`. Use `git commit --amend -F <file>` with
  the whole message: `-m` alone would drop its body and trailers.
- Otherwise make a new commit: `chore: release vX.Y.Z`.

## 6. Check

These are the checks the release build runs, and it does not publish if one fails.
Run them on the final commit, in parallel:

```bash
npx tsc --noEmit -p tsconfig.app.json
npm run test:main
CHROME_BIN=$(command -v chromium || command -v google-chrome) npx ng test --watch=false --browsers=ChromeHeadless
npm run build -- --configuration production
```

Run `npm ci` first if this worktree has no `node_modules` or the lock file gained
dependencies. If you fix something, commit it (or amend the unpushed commit) and run
the checks again. `git status` must be clean at the end.

## 7. Bring it into master

Skip this if you are on `master`. Otherwise fast-forward it:

```bash
sha=$(git rev-parse HEAD)
git -C <worktree that has master> merge --ff-only "$sha"
git fetch . "$sha:master"      # instead, when no worktree has master checked out
```

If git refuses because that worktree has changes to the same files, stop and tell
the user. Nothing has been published yet.

## 8. Tag and push

```bash
git tag -a vX.Y.Z -m vX.Y.Z master
git push --atomic --no-follow-tags github master refs/tags/vX.Y.Z
```

`--atomic` sends both or neither. `--no-follow-tags` matters: this repo pushes
reachable tags by default, and every stray tag would start its own release.

If the push is rejected because `github/master` moved, delete the local tag you just
made (`git tag -d vX.Y.Z`), fetch, and go back to step 4. The version may have been
taken meanwhile, so decide it again. If `master` is in another worktree and has now
diverged, stop and ask.

## 9. Confirm and report

```bash
git ls-remote github refs/heads/master 'refs/tags/vX.Y.Z^{}'    # same commit twice
gh run list --workflow release.yml --branch vX.Y.Z --limit 1
```

Report the version and why it is minor or patch, what went out (including commits
that were already waiting on `master`), the checks, and the link to the release
build. Say that the build is still running: the release is public only once it
passes. Don't wait for it unless asked.

Leave the branch and its worktree in place. If the branch was also on GitHub, say
that its copy there is now out of date.

If the build fails later, fix the cause and release the next patch version.
