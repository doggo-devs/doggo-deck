# doggo deck

English · [简体中文](README.zh-CN.md)

A slide deck that introduces doggo. Each page plays one product scene on a 3D figure, such as a task that several agents share, or a device grant taken back. The browser draws the points and lines with Three.js, and the titles, labels and conversations in HTML.

The engineering edition covers collaboration, devices and permissions. The people, conversations and prices in its cases are made up for the demo. The deck plays without a doggo gateway.

Watch the engineering edition online in [English](https://doggo-devs.github.io/doggo-deck/) or [Chinese](https://doggo-devs.github.io/doggo-deck/zh/). On each push to `main`, GitHub Actions packs both languages into single-file HTML with `pack.ts` and publishes them again.

The deck is licensed under Apache-2.0, see `LICENSE`. The fonts, Three.js and the icons keep their own licenses, see `THIRD_PARTY_NOTICES.md`.

## Preview locally

Check out the repository with Git and keep its symbolic links: the links in `deck/fonts/` point to `fonts/` at the repository root. Install [Bun](https://bun.sh/) 1.4.5 and run at the repository root:

```sh
bun install --frozen-lockfile
bun dev.ts
```

Open the engineering edition in a browser with WebGL 2: [Chinese](http://localhost:4750/) or [English](http://localhost:4750/index.en.html). If the port is taken, run `bun dev.ts 5100` and use port `5100` in the address.

- The arrow keys turn the page, space goes on, `f` goes full screen. `http://localhost:4750/#3` opens page 3.
- A change in `deck/src/` rebuilds and reloads the preview. In the preview, `E` lets you edit the copy in place. When the cursor leaves a text, the dev server **writes it back to the source**: the page file on a Chinese page, the page's phrase in `deck/src/lang/en.json` on an English page. `E` again ends the editing.

## Languages

The pages in `deck/src/` are written in Chinese, and each page keeps one copy of its code and layout. A translation, `deck/src/lang/<lang>.json`, maps each page name to its Chinese phrases and their translations; `"*"` holds the phrases of every page, such as the chapter names. The build replaces each phrase in the page, the longest first, and writes the translation beside the Chinese file: `deck/eng.en.html` next to `deck/eng.html`. A page can adjust its English layout with `:lang(en)` rules in its own `<style>`.

## Build and check

```sh
bun build.ts
bun slides/copy-check.ts
```

`deck/src/editions.json` lists the pages of each edition by name. The number in `NN-name.html` identifies the source file and does not set the order. A preview build skips the pages that have no source file yet and reports their names. A translation that leaves Chinese on a page is reported too.

The copy checker reads the pages directly, in every language with its own rules. `DECK_EDITION=eng` checks one edition and `DECK_LANG=en` one language; files listed after the command are checked alone. `--ref <commit>` compares the titles and subs with a confirmed commit.

`deck/index.html` and `deck/eng.html` are both the engineering edition, `deck/index.en.html` and `deck/eng.en.html` its English translation. These files load fonts, images and Three.js from the folder over HTTP: an HTML file copied alone misses them.

## Export

The commands below use Bash. Screenshots, PDF and video need [Playwright](https://playwright.dev/) and Chromium. Each export builds the pages of the working tree first. Video also needs FFmpeg with `libx264` on `PATH`.

```sh
bunx playwright install chromium
bun skill/scripts/deck.ts shot deck --slides 1,3 --out deck/export/frames
bun skill/scripts/deck.ts pdf deck
bun skill/scripts/deck.ts video deck --slides 1-3 --jobs 1 --out deck/export/sample.mp4
```

Screenshots and PDF show each page at the moment its `data-still` sets. `deck/export/deck.pdf` holds the stills of the whole edition. Video renders frame by frame for each page's `data-hold`, 30 frames a second by default. Without `--slides 1-3` it records the whole edition. `DECK_LANG=en` exports the English translation.

### Single-file HTML for offline use

This needs Git, tar and [uv](https://docs.astral.sh/uv/). On the first pack, uv downloads the FontTools and Brotli versions that `fonts.py` names. Commit the changes to pack first, then run:

```sh
bun pack.ts --ref HEAD --edition eng --lang en --out deck/export/eng.en.html
```

`pack.ts` takes the pages, assets, licenses and build tools from one commit and runs that commit's `inline.ts` in a temporary folder. Pack trusted commits only. By default it packs `HEAD`, the first edition and Chinese; `DECK_EDITION` and `DECK_LANG`, or `--edition` and `--lang`, choose others. A missing page, a duplicate name, a missing asset or Chinese left in a translation fails the pack. `--alt <URL>` adds a corner link to the same deck in the other language.

The packed file plays on a double click. `L` shows the third-party notices and full license texts, and `Esc` closes them. `#licenses` at the end of the file's address opens them too.
