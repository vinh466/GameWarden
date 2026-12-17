# Release notes

One file per Core release, named after its tag: `deploy/release-notes/vX.Y.Z.md` (or `vX.Y.Z-rc.N.md` for a release
candidate). The tag must point at a commit on `main` that contains the file. The
[`core-release.yml`](../../.github/workflows/core-release.yml) workflow checks it before building and uses it as the
GitHub Release body.

## Format

The first line is the data contract, exactly one of:

- `Update in place`
- `Needs a step`
- `Clean start`

After a blank line come the notes themselves: what changed, and for `Needs a step` what to do before or after the
update; for `Clean start`, what is lost and how to keep worlds. The three words and what they mean are defined in
[versioning and release](../../docs/guides/versioning-and-release.md#release-notes-are-the-data-contract). Game saves
live on their own volumes, so a clean start of Core never touches a world unless the notes say so.

A minimal file:

```text
Update in place

What changed ...
```

[v0.1.0.md](v0.1.0.md) is the first example: a clean start.
