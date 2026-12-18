# doggo 演示文稿

[English](README.md) · 简体中文

这是一套介绍 doggo 的幻灯片，源文件用中文写成，另有英文翻译。每页用一个三维形体演示一个产品场景，例如把任务分给多个智能体，或把设备的使用权收回。浏览器用 Three.js 画点和线，用 HTML 显示标题、标注和对话。

工程版介绍协作、设备和权限设计。案例中的人物、对话和报价是演示内容。放映不需要连接 doggo 网关。

在线放映工程版：[英文](https://doggo-devs.github.io/doggo-deck/)、[中文](https://doggo-devs.github.io/doggo-deck/zh/)。每次推送 `main` 后，GitHub Actions 用 `pack.ts` 把两种语言分别打包成单文件 HTML 并重新发布。

本仓库按 Apache-2.0 授权，见 `LICENSE`。字体、Three.js 和图标保留各自的许可，见 `THIRD_PARTY_NOTICES.md`。

## 本地预览

用 Git 检出仓库，保留符号链接。`deck/fonts/` 下的链接指向仓库根目录的 `fonts/`。安装 [Bun](https://bun.sh/) 1.4.5，在仓库根目录运行：

```sh
bun install --frozen-lockfile
bun dev.ts
```

用支持 WebGL 2 的浏览器打开工程版：[中文](http://localhost:4750/)、[英文](http://localhost:4750/index.en.html)。端口占用时可运行 `bun dev.ts 5100`，并把网址中的端口改为 `5100`。

- 方向键翻页，空格前进，`f` 全屏。打开 `http://localhost:4750/#3` 直接看第 3 页。
- 修改 `deck/src/` 后预览会重新构建并刷新。预览里按 `E` 可直接编辑文案。离开输入框时，开发服务会**写回源文件**：中文页写回页面文件，英文页写回 `deck/src/lang/en.json` 里这一页的对应译文。再按 `E` 退出编辑。

## 语言

`deck/src/` 的页面用中文写，每页的代码和版式只有一份。译文放在 `deck/src/lang/<语言>.json`：按页名列出中文原句和译文；`"*"` 里是各页共用的原句，例如章节名。构建时按原句替换，长的先替换，译文版和中文版放在一起：`deck/eng.en.html` 在 `deck/eng.html` 旁边。某页的英文版式要单独调整时，在该页的 `<style>` 里写 `:lang(en)` 规则。

## 构建和检查

```sh
bun build.ts
bun slides/copy-check.ts
```

`deck/src/editions.json` 按页名排列各版。`NN-名字.html` 中的数字标识源文件，不决定放映顺序。预览构建会跳过还没有源文件的页，并报告页名；译文漏掉中文时也会报告。

文案检查器直接读取页面，每种语言按各自的规则检查。用 `DECK_EDITION=eng` 只查工程版，用 `DECK_LANG=en` 只查一种语言，也可以在命令后列出文件。加 `--ref <提交>` 可以和确认过的标题、副句比对。

`deck/index.html` 和 `deck/eng.html` 都是工程版，`deck/index.en.html` 和 `deck/eng.en.html` 是它的英文版。这些文件通过 HTTP 加载本地字体、图片和 Three.js。只复制 HTML 会缺少资源。

## 导出

以下命令使用 Bash。截图、PDF 和视频需要 [Playwright](https://playwright.dev/) 和 Chromium。导出前会自动构建当前工作树的页面。视频还需要把带 `libx264` 的 FFmpeg 加入 `PATH`。

```sh
bunx playwright install chromium
bun skill/scripts/deck.ts shot deck --slides 1,3 --out deck/export/frames
bun skill/scripts/deck.ts pdf deck
bun skill/scripts/deck.ts video deck --slides 1-3 --jobs 1 --out deck/export/sample.mp4
```

截图和 PDF 默认取每页 `data-still` 指定的时刻。`deck/export/deck.pdf` 是整版静帧。视频按 `data-hold` 指定的时长逐帧渲染，默认每秒 30 帧。去掉 `--slides 1-3` 可录整版。设置 `DECK_LANG=en` 导出英文版。
### 可离线打开的单文件 HTML

需要 Git、tar 和 [uv](https://docs.astral.sh/uv/)。首次打包时，uv 会下载 `fonts.py` 指定的 FontTools 和 Brotli。先提交要打包的修改，再运行：

```sh
bun pack.ts --ref HEAD --edition eng --lang zh --out deck/export/eng.html
```

`pack.ts` 从同一提交取出页面、资源、许可和构建工具，在临时目录里运行该提交的 `inline.ts`。只选可信的提交。默认使用 `HEAD`、第一版和中文；也可以设置 `DECK_EDITION`、`DECK_LANG`，或传 `--edition`、`--lang`。指定版本有缺页、重名、缺资源，或译文漏掉中文时打包失败。传 `--alt <网址>` 会在角落加一个链接，指向另一种语言的同一份演示。

生成的文件可以双击放映。按 `L` 查看第三方声明和许可全文，按 `Esc` 关闭。也可以在文件网址末尾加 `#licenses` 打开许可。
