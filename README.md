# Tab Harbor

**English** · [Português](README.pt-BR.md)

A Chrome and Edge extension that finds any tab, session or action from one search box. It also keeps workspaces, archives forgotten tabs, controls video and blocks ads. Everything stays in your browser: no account, no server, no telemetry.

<p>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/en/all-dark.png"><img src="docs/en/all-light.png" width="32%" alt="One list with the open tabs, the other spaces and suggested actions, under a search box"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/en/spaces-dark.png"><img src="docs/en/spaces-light.png" width="32%" alt="Spaces: the one in this window and two others waiting"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/en/video-dark.png"><img src="docs/en/video-light.png" width="32%" alt="Video controls: position, speed, section repeat, picture-in-picture and volume boost"></picture>
</p>

## Install

You need Chrome or Edge 123 or newer, on Windows or Mac.

1. On this page, click **Code**, then **Download ZIP**.
2. Extract the file into a folder you will not move or delete, such as `Documents/tab-harbor`. The browser reads the extension from that folder every time it starts.
3. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge, and turn on **Developer mode**.
4. Click **Load unpacked** and choose the folder that contains `manifest.json`.
5. Click the puzzle icon in the browser toolbar and pin Tab Harbor.

Chrome may warn that it cannot verify where the extension comes from. That is because it does not come from the store.

## Update

1. In **Settings → Data**, click **Export everything**. This is your backup.
2. Download the new ZIP and replace the files **in the same folder** as before.
3. On the extensions page, click the reload button on Tab Harbor. Without this, the old code may keep running.

The browser identifies the extension by its folder path. If you load a different folder, it starts empty; import your backup in **Settings → Data**. Removing the extension deletes everything it saved.

Sessions and preferences from versions 1.x and 2.0 are kept when you update in the same folder.

## What it does

**One search.** Type part of a title and press Enter to go to that tab. The same box finds sessions, spaces, archived pages and actions: try `duplicate`, `save` or `video 1.5`. Start with `>` to see only actions. For tabs, `site:example.com` limits the search to one site and `-word` leaves a word out.

**Address bar.** Type `th`, press Space and search from there, without opening the extension.

**Tabs**
- Drag tabs to reorder them or to move them between groups and windows, or use the keyboard.
- Rename, recolor, collapse and close the browser's own tab groups, or save one as a session.
- Close duplicates, suspend tabs to free memory, mute, pin, and sort by title, site or recent use.
- Select several tabs and act on all of them at once.
- Reopen what you closed, picking from a list.

**Spaces.** A space holds the tabs of one subject, with a name and a color. When you switch, the current tabs move to a minimized window and the others take their place. Nothing is closed or reloaded, so what you typed is still there.

**Sessions**
- Save one window or all of them, with pinned tabs and groups.
- Add or remove tabs, merge two sessions, or refresh one with the tabs you have open now.
- Search inside sessions and open a whole one or a single page.
- Automatic copies are made every 10 minutes when something changed. The last 10 are kept.

**Archive.** Off until you turn it on. It closes tabs you have not used for 3, 7, 14 or 30 days and keeps their pages in a list you can search. Tabs that are pinned, playing sound, in a group or in another space are left alone.

**Video**
- Change the speed with buttons, a slider or presets you choose, and remember it for each site.
- Skip 10 seconds, repeat a section, use picture-in-picture and raise the volume up to 400%.
- It asks before speeding up something that looks like a live stream.

**Blocking.** Blocks about 3,900 ad and tracking domains from the AdAway list. You can add your own, allow exceptions and pause it on a site.

**Side panel.** Open the menu at the bottom left and choose **Open in the side panel** to keep Tab Harbor visible while you change tabs.

The extension follows your browser's language, in English or Portuguese, and has light, dark and automatic themes.

## Shortcuts

| Action | Windows | Mac |
|---|---|---|
| Open Tab Harbor | Alt + Shift + A | Option + Shift + A |
| Faster video | Alt + Shift + ↑ | Option + Shift + ↑ |
| Slower video | Alt + Shift + ↓ | Option + Shift + ↓ |
| Normal video speed | Alt + Shift + 0 | Option + Shift + 0 |

With Tab Harbor open:

| Action | Windows | Mac |
|---|---|---|
| Do what the footer says | Enter | Return |
| See the actions for the highlighted row | Ctrl + K | ⌘ + K |
| Switch lists | Ctrl + 1 to 5 | ⌘ + 1 to 5 |
| Video and Blocking | Ctrl + 6 and 7 | ⌘ + 6 and 7 |
| Move the tab up or down | Alt + ↑ or ↓ | Option + ↑ or ↓ |
| See every shortcut | ? | ? |

Other actions, such as saving the window or closing duplicates, can have a shortcut too. Set them in **Settings → Shortcuts**.

## Permissions

| Permission | What for |
|---|---|
| `tabs`, `tabGroups` | list, move and group tabs |
| `sessions` | reopen closed tabs |
| `storage` | keep your data in this browser |
| `alarms` | make automatic copies and check for forgotten tabs |
| `favicon` | show each site's icon |
| `activeTab`, `scripting` | control the video in the tab where you opened the extension |
| `declarativeNetRequest` | block the listed domains |
| `sidePanel` | open in the side panel |
| Site access (optional) | remember a site's speed, or apply the default speed everywhere |

The extension gets no access to any site when you install it. When you turn on **Remember on this site**, the browser asks for access to that site only. Access to all sites is requested only if you turn on **Apply the default speed on all sites**.

## Limits

- **Protected pages.** Browsers do not let extensions act on `chrome://`, `edge://` or the extension stores.
- **Video embedded from another site.** A player from site B inside a page from site A may be out of reach. Open the video on its own site.
- **Volume boost.** It works only when the site lets the browser read the audio. Otherwise the control is off and says why.
- **Live streams.** Detection is an estimate and can be wrong either way.
- **Sites that insist on their own speed.** The extension reapplies yours a few times, then stops so the player does not freeze.
- **Blocking.** It is basic and does not replace a full ad blocker. The list changes only when you update the extension.
- **Sessions and archive.** Only `http` and `https` pages reopen, and what you typed in forms does not come back. The same goes for a space after the browser closes.

## Development

Plain JavaScript, with no packages to install and no build step. The tests need Node 22.4 or newer.

```sh
node tests/specs-node.mjs                   # unit tests
node tests/e2e-cdp.mjs                      # real Chrome and Edge, at the same time
node tests/e2e-cdp.mjs --browser=chrome     # only one of them
node tests/bench.mjs                        # speed measurements
node tools/package.mjs                      # builds dist/tab-harbor-<version>.zip
node tools/screenshots.mjs                  # remakes the images in docs/
node tools/update-filters.mjs               # downloads the AdAway list again
```

The browser tests use a temporary profile and local pages: they do not touch your profile or the internet. If your browser is not in the default place, set `CHROME_PATH` or `EDGE_PATH`. Code comments are in Portuguese.

| Folder | Contents |
|---|---|
| `ui/`, `styles/` | popup and side panel screens |
| `lib/` | rules and services, without screens |
| `content/` | video control inside the page |
| `rules/` | blocking list |
| `_locales/` | texts in each language |

## License

[MIT](LICENSE). The font and the blocking list come from other projects: see [THIRD_PARTY.md](THIRD_PARTY.md).
