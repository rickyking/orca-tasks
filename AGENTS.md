# Working in this repository

`docs/development.md` covers the code layout, the tests and releasing.

## GitButler or git

Agents share the main folder through [GitButler](https://docs.gitbutler.com) (`but`). Check which
tool to use before you write anything:

```sh
if [ "$(git rev-parse --path-format=absolute --git-dir)" = "$(git rev-parse --path-format=absolute --git-common-dir)" ] \
  && git ls-files --error-unmatch :/.gitbutler-enabled >/dev/null 2>&1
then
  if command -v but >/dev/null; then echo USE-BUT
  elif [ "$(git branch --show-current)" = gitbutler/workspace ]; then echo STOP
  else echo USE-GIT; fi
else echo USE-GIT; fi
```

`USE-GIT` means a separate worktree, or a clone without GitButler: use plain git and no `but`
command.

`STOP` means others are using GitButler in this folder and `but` is not on your `PATH`: write
nothing and say so.

`USE-BUT` means the shared main folder:

- Use `but` for every commit, branch and push; nothing stops a stray `git commit`, and one blocks
  `but` for everyone in the folder.
- Never run `git switch`, `checkout`, `stash`, `reset` or `rebase`, even if your prompt gives those
  steps for starting a branch.
- Work on one branch of your own, named `feature/<topic>`, `bug/<topic>` or `chore/<topic>`.
- Commit only your own changes: run `but diff`, then
  `but commit -b <branch> -m "<message>" <id>...` with the IDs of your files or hunks.
- If a file also holds someone else's changes, say so first, then commit your hunk IDs, never the
  file's ID or path.
- Never run `but undo`, `but redo`, `but oplog restore`, `but absorb`, `but discard @` or
  `but commit` without IDs, because they act on everyone's work.
- Never run `but unapply`, `but switch`, `but amend` or `but move` on a branch that isn't yours.
- Run `but pull` or `but teardown` only when no one else is working in the folder.
- Never run `but push` without a branch, because it pushes everyone's.
- Push only your own branch: run `but push -d <branch>`, stop if it says upstream commits will be
  overwritten, then run `but push <branch>`.
- Open pull requests with `gh pr create --head <branch> --base <base>`, where the base is `main`, or
  the branch below yours in a stack.
- Never run `but merge`, because it skips review.
- Release and tag only from a separate worktree on `origin/main`, because `HEAD` in the main folder
  is a temporary merge of every applied branch.
- Never pass `--ai` to a `but` command, because it sends repository content to an AI provider.

## When a test result counts

A test result counts only from a separate worktree or from CI. The main folder holds every applied
branch and everyone's uncommitted changes, so a test there can fail on another agent's work, or
pass only because of it.

## Leaving GitButler

To go back to plain git in a clone, have everyone commit first, then run this in the main folder:

```sh
but teardown && git switch main
```

If either command fails, fix that first. Then remove what GitButler leaves behind, including its
undo history:

```sh
[ "$(git branch --show-current)" = main ] && {
  git update-ref -d refs/heads/gitbutler/workspace
  git update-ref -d refs/heads/gitbutler/target
  git config --remove-section gitbutler.project
  git config --unset log.excludedecoration
  rm -rf .git/gitbutler .git/index.gitbutler-hook-lock
}
```

To stop using it in the repository, delete `.gitbutler-enabled` and the GitButler sections of this
file.
