<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="96" alt="Wilds Mod Manager icon" />

# Wilds Mod Manager

**A clean, fast mod manager for Monster Hunter Wilds, with a built-in Nexus Mods browser.**

Install mods with one click, keep outfits and their parts together, set the load order by dragging, and stop game updates from wrecking your setup.

[![Latest release](https://img.shields.io/github/v/release/risen9/mhwilds-mod-manager?label=download&color=f5c518)](https://github.com/risen9/mhwilds-mod-manager/releases/latest)
[![Build](https://img.shields.io/github/actions/workflow/status/risen9/mhwilds-mod-manager/build.yml?branch=main)](https://github.com/risen9/mhwilds-mod-manager/actions/workflows/build.yml)
![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0d0f14)

</div>

## Features

- **Built-in Mods Store.** Browse, search and preview Monster Hunter Wilds mods from **Nexus Mods** without leaving the app. Filter by category, date, endorsements, downloads, size, author and tag, and hide mods you already have. The Dashboard shows what's trending and what's new.
- **One-click installs, with a choice of parts.** Mods that ship several options (outfit pieces, colour variants, body types, add-ons) open a picker so you tick exactly what you want. Each part becomes its own entry, grouped under the mod, so you can switch a single piece off later without reinstalling.
- **Understands every Wilds mod format.** Pak mods, loose `natives\STM` files, REFramework Lua scripts and plugins, Fluffy-style `modinfo.ini` folders and nested archives (`.zip`, `.7z`, `.rar`) all install the same way. Readmes and preview images are kept out of the game folder.
- **Drag and drop.** Drop an archive or `.pak` anywhere on the window to install it. The archive then moves to the Recycle Bin, unless you turn that off in Settings.
- **Bundles and load order.** My Mods groups parts of the same mod together with their preview images, sorted by name or by what you installed last. Switch to **Load order** to drag mods up and down. Mods lower in the list win when two of them change the same file, and every pak is renumbered for you (`x0000`, `x0001`, …), so there are never gaps to fix.
- **Change armor on Mangie's outfits.** Got Mangie's Armor Replacement Editor from [their Patreon](https://www.patreon.com/mangiew)? Point the app at your copy, then use **Change armor…** in an outfit's menu. The app hands the outfit to the tool and installs the result next to the original. The tool itself isn't included.
- **Conflict badges.** Mods that replace each other's files are marked **Overrides** or **Overridden**, and the Health page lists every clashing file and which mod wins.
- **Stage, then Apply.** Switching mods on and off is instant and nothing touches the game folder until you press **Apply** or launch the game. Prefer the old way? Turn on **Apply changes right away** in Settings.
- **Never loses your files.** The app records every file it deploys. Game files it has to replace are backed up and put back when the mod is removed, and files it didn't put there are never deleted.
- **REFramework built in.** Install or update REFramework (nightly or stable) from praydog's GitHub releases in one click. The app turns on the loose file loader and the `pak_mods` folder for you, and shows the files REFramework failed to load.
- **Game update guard.** When Steam updates Wilds, the app notices, warns you before you launch into a crash, and walks you through updating REFramework and your mods.
- **Health page.** One place for everything that stops mods from loading: REFramework status and settings, broken files, conflicts, and stray files in `natives` or `pak_mods` that no mod in your library owns.
- **Move over from Fluffy in one step.** Point the app at your Fluffy Mod Manager folder. It imports every Wilds mod, keeps the ones you had on enabled in the same order, cleans Fluffy's copies out of the game folder and redeploys them properly. Fluffy's own Mods folder is left alone.
- **Profiles you can share.** Keep named sets of mods, such as "Hunting" or "Photo mode", and switch between them. Share a profile as a code, and a friend can import it to get the same mods from Nexus.
- **Launch Modded / Launch Vanilla.** Vanilla removes every mod from the game folder before it starts the game, and Modded puts your profile back. **Remove mods and verify game files** takes you all the way back to a clean install.
- **Mod updates.** See which installed mods have newer files on Nexus and update them with one click.
- **Pick components with previews.** The download button gets all of a mod's current files. When they're in, tick the parts and variants you want in one window that shows each one's preview image.
- **Downloads you can follow.** Progress for every download, a retry button when one fails, and free Nexus downloads stay listed while they wait for your click on the site.
- **Your look.** Pick an accent colour and collapse the sidebar to icons.
- **Auto-updates.** New versions install with one click, and each update is signature-checked.

## Getting started

1. Download the latest **`Wilds.Mod.Manager_x.y.z_x64-setup.exe`** from [Releases](https://github.com/risen9/mhwilds-mod-manager/releases/latest) and run it. No admin rights needed.
2. Open the app. It finds Monster Hunter Wilds through Steam on its own. If it doesn't, go to **Settings → Game → Browse…** and pick the `MonsterHunterWilds` folder.
3. Open **Health** and press **Install** next to REFramework. Almost every Wilds mod needs it.
4. Coming from Fluffy? Go to **Settings → Move over from Fluffy Mod Manager**, pick Fluffy's folder (the one with `modmanager.exe`), and press **Import**.
5. Browse the **Mods Store**, press the download button on a mod (or drop an archive on the window), and hit **Launch Modded**.

### Using Nexus Mods

Nexus requires a personal API key. Get yours at [nexusmods.com/settings/api-keys](https://www.nexusmods.com/settings/api-keys) and paste it in **Settings → Nexus Mods**.

- **Premium accounts** install with one click, right from the app.
- **Free accounts** turn on **"Handle Mod Manager Download links"** in Settings. **Install** then opens the mod's page, and after you click **Slow download**, the app does the rest. If the mod has several files, their pages open one after another.

## How it works

Monster Hunter Wilds loads mods through [REFramework](https://github.com/praydog/REFramework): loose files from `natives\STM`, extra paks from `pak_mods`, and scripts from `reframework\autorun`. Wilds Mod Manager:

| | |
| --- | --- |
| **Installed mods** | live in `MonsterHunterWilds\_WildsModManager\library`, one folder per mod. That's on the same drive as the game, so files are hard-linked into place instead of copied, which is instant and takes no extra space |
| **Enabled mods** | are deployed into the game folder when you press Apply or launch the game. Paks go to `pak_mods` as `x0000-<name>.pak` in load order, everything else keeps its path |
| **Replaced game files** | are moved to `_WildsModManager\backup` and restored when the mod is removed |
| **Your edits** | to a deployed file (a script's config, say) are copied back into the library before the file is removed, so they aren't lost |
| **Settings** | `%APPDATA%\app.wildsmodmanager.desktop\`. Your Nexus API key stays on your PC |

The app refuses to change the game folder while Monster Hunter Wilds is running, and leaves ReShade and anything else it didn't install alone.

## FAQ

**Can I get banned for using mods?**
Capcom doesn't support mods. Cosmetic and single-player mods are widely used, but anything that affects online play is at your own risk. Use **Launch Vanilla** when you want a clean game.

**The game updated and now crashes on start.**
That's almost always REFramework. Open **Health** and update it (nightly builds usually follow a patch within a day or two). If it still crashes, use **Launch Vanilla** until your mods catch up.

**Can I keep using Fluffy Mod Manager?**
Import once, then manage Wilds here only. Two managers deploying into the same game folder will overwrite each other. The import leaves Fluffy's Mods folder untouched, so you can go back if you want.

**Two mods change the same file. Which one shows?**
The one lower in the **Load order** view. Drag the one you want to the bottom of the pair. The Health page lists every clash.

**What do the parts of a bundle mean?**
Many Wilds mods ship options in one archive, like each armour piece or colour as its own folder. The app installs each ticked option as its own entry under the mod, so you can turn one off without touching the rest. You can rename an entry or move it into another bundle from its menu.

**How do I share my setup with a friend?**
In **My Mods**, pick the profile and press **Share** to copy its code. Your friend presses **Import** and pastes it. Mods installed from a file or imported from Fluffy can't be shared this way, because the app doesn't know which Nexus file they came from.

## Building from source

Requirements: [Node.js 22+](https://nodejs.org/), [pnpm](https://pnpm.io/), [Rust](https://rustup.rs/) and the [Tauri prerequisites for Windows](https://tauri.app/start/prerequisites/).

```sh
pnpm install
pnpm tauri dev           # run the app in development mode
cd src-tauri && cargo test
pnpm tauri build         # installer: src-tauri/target/release/bundle/nsis
```

### Project layout

```
src/                     React + TypeScript UI (Tailwind CSS, Zustand, TanStack Query)
  lib/sources/           Nexus Mods adapter for the store
  pages/                 Dashboard, Mods Store, My Mods, Health, Downloads, Settings
src-tauri/src/           Rust backend (Tauri 2)
  game.rs                game detection, Steam build id, REFramework config and status
  archive.rs             zip/7z/rar extraction, finding mod roots and options, modinfo.ini
  mods.rs                library, load order, deploy manifest, profiles (unit-tested)
  fluffy.rs              Fluffy Mod Manager import (unit-tested)
  armor.rs               hands outfits to the user's copy of Mangie's armor tool (unit-tested)
  reframework.rs         REFramework downloads from GitHub releases
  recycle.rs             moves installed archives to the Recycle Bin (unit-tested)
  nexus.rs               Nexus Mods API client
  lib.rs                 commands, downloads, nxm:// links
```

### Releasing

Bump `version` in `package.json` and push to `main`. GitHub Actions builds the installer, signs it with the `TAURI_SIGNING_PRIVATE_KEY` repository secret, and publishes a release with a `latest.json` that installed apps update from.

## Contributing

Bug reports and pull requests are welcome. Please open an [issue](https://github.com/risen9/mhwilds-mod-manager/issues) describing the problem: include your app version (Settings → About) and, for install problems, the mod's link.

## Credits

- Built on the same base as [Rivals Mod Manager](https://github.com/risen9/rivals-mod-manager-risen).
- Mod loading by [REFramework](https://github.com/praydog/REFramework) by praydog. The `modinfo.ini` format and the `pak_mods` naming follow [Fluffy Mod Manager](https://www.fluffyquack.com/) so existing mods work unchanged. No code was copied from it.
- Changing the armor an outfit replaces is done by Mangie's Modding Armor Replacement Editor, made by [Mangie](https://www.patreon.com/mangiew). It isn't bundled, and no code or data from it is in this repository.
- Mod data comes from the [Nexus Mods](https://www.nexusmods.com/games/monsterhunterwilds) API. Thanks to the mod authors who make everything here possible.

---

<sub>Wilds Mod Manager is a fan-made project and is not affiliated with or endorsed by Capcom, Nexus Mods, praydog or FluffyQuack. Monster Hunter Wilds is a trademark of Capcom.</sub>
