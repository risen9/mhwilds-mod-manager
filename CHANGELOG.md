# Patch notes

Every release needs a `## vX.Y.Z` section here before its version is bumped in
`package.json`. CI refuses to build a new version without one. That section
becomes the GitHub release notes.
Write for players, not developers: what changed for them, in plain words.

## v0.1.4

### New
- **Download first, choose later.** The download button now gets every current file of a mod without asking. Once they're all in, one window lets you tick the components you want across all of them, and only those are installed. Old versions can still be downloaded one at a time from the mod's page.
- **See what you're picking.** That window shows each component's preview image in the list, and a large version of the one you point at or tick. Components without their own image show the mod's Nexus picture instead, when there is one.
- **Not ready to decide?** Close the window and the download waits in Downloads until you press "Choose what to install" or close the app.
- **Free Nexus accounts:** the page for each file opens one after another. Click "Slow download" on one and the next opens by itself.
- **More components get a preview.** Images named after a component (like `Red.png` next to `Red.pak`) are now recognized, here and in My Mods for anything you install from now on.

### Fixed
- Installing two variants from separate files of the same mod no longer removes the first one.
- Leftover unpacked downloads are cleaned up when the app starts.
