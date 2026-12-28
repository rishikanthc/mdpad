# Local app packaging

`cli/mdpad.mjs` serves the production `dist/` directory on loopback only. The
runtime uses Node built-ins: installing the package does not run npm or Zig.
The canonical URL is `http://127.0.0.1:5273`, kept stable for browser storage
and service-worker updates. No notes are stored in the installation directory.

## Test unpublished changes with Homebrew

Build using the Node and Zig versions described in the README, then:

```sh
npm run build
node tests/local-server.mjs
npm run package:local -- --local
brew tap-new --no-git rishikanthc/mdpad-local
cp release/Formula/mdpad.rb "$(brew --repository rishikanthc/mdpad-local)/Formula/mdpad.rb"
brew install rishikanthc/mdpad-local/mdpad
brew test rishikanthc/mdpad-local/mdpad
mdpad open
```

The `--local` formula uses a `file://` URL to this machine's archive; keep that
archive for reinstalling. It is a testing route, not a formula to publish or
copy to another computer. Rebuild and use `brew reinstall` to refresh a local
package with the same version. Do not install both the local and public
formula at once; both provide `mdpad`.

## Publish

1. Choose a new version in package.json and package-lock.json and commit the
   app, server, packaging scripts and workflow.
2. Push a matching `v<version>` tag. The release workflow builds and checks the
   app, then uploads `mdpad-<version>.tar.gz`, its checksum and `mdpad.rb` to
   that GitHub release. A manual run only uploads a workflow artifact.
3. Install the tap updater once (see below). It discovers the published release,
   checks the archive checksum, generates the formula, installs and tests it,
   then commits it to `rishikanthc/homebrew-tap`. It runs every six hours or on
   manual dispatch for an immediate update.
4. Users can then run `brew install rishikanthc/tap/mdpad` and `mdpad`.

The archive is architecture-independent (JavaScript, WebAssembly and static
assets). It includes license notices and corresponding application source with
dependency pins. The generated formula verifies the archive's SHA-256 and
installs Node as its only runtime dependency. It includes a localhost smoke
test and a service definition for `brew services`.

The public installation command does not work until both the release artifact
and the tap formula are published. Packaging does not publish either one.

## Tap automation setup (one time)

Copy these files into the `rishikanthc/homebrew-tap` repository and commit them:

| From mdpad | Destination in the tap |
| --- | --- |
| `packaging/tap/update-mdpad.yml` | `.github/workflows/update-mdpad.yml` |
| `packaging/tap/update-mdpad.py` | `.github/scripts/update-mdpad.py` |
| `packaging/tap/mdpad.rb.in` | `.github/scripts/mdpad.rb.in` |

This matches the tap's existing pull-based zmd updater and needs no cross-repo
secret. The tap's own `GITHUB_TOKEN` must be allowed to push to its default
branch. Protected branches that prohibit bot pushes need a PR-based variation.
The updater rejects drafts, prereleases, unexpected URLs, checksum mismatches,
and downgrades. It does nothing when the formula is already current.

## Release gates

A manual workflow run builds and tests without publishing. Tagged runs also
require matching package/lockfile/tag versions. Both routes test CLI argument
handling and shutdown, browser opening through a fake OS launcher, existing
servers and foreign occupied ports, HTTP behavior, the extracted archive,
and editing/persistence in Chromium with external requests blocked. A macOS
job then installs that same archive through Homebrew and runs `brew test`.
Only after both jobs and the app deployment regression workflow for the same
commit pass does a tag run publish the release. Push the commit to main before
pushing its tag. Uploads use a
draft first; reruns may repair a draft but cannot replace a published release.

`mdpad open` opens an existing mdpad service when one owns the requested port;
it starts a foreground server otherwise. The old `--open` spelling remains an
alias. Failure to launch a browser prints the URL for manual opening.
