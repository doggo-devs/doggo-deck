/**
 * Check each page's copy directly in deck/src.
 * usage: [DECK_EDITION=x] bun slides/copy-check.ts [--ref <commit>] [deck/src/NN-x.html ...]  (no files: every page of the edition, unset all editions; --ref: titles and subs must match that confirmed commit)
 */
import { readFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { editions } from "../build.ts";

// A title is one or two lines; a sub is at most 3 lines, each of which fits the page's column at 36px a character
// (.sub max-width: 840, right 676, mid 1200, or the page's own); at most 10 labels, a <small> note not counted.
// ceiling: widths are estimates (a full-width character 1, ASCII 0.55), so a line may run half a character over; measure the rendered .ln to be exact.
const TITLE = 2, SUB = 3, EM = 36, COLUMN = { left: 840, right: 676, mid: 1200 }, LABELS = 10;
const banned = ["成员", "你", "企业", "占位", "示例", "助手", "机主", "借", "撤销", "QQ", "严守", "赋能", "统一交付", "一站式", "全方位", "颠覆", "革命性", "极致", "打造", "助力", "闭环", "抓手", "生态", "不仅", "成为可能", "的时代", "重新定义",
  "目前", "实测", "部分场景", "后续版本", "即将", "还没", "干活", "派活", "开工", "原班人马", "点着用", "一键", "一句话", "小程序", "管家", "聊天记录"];
// stock four-character phrases: two or more in one title or sub reads as filler
const stock = ["各司其职", "即插即用", "可查可撤", "零越权", "硬隔离", "清晰可查", "实时可见", "分头落地", "独立把关", "整体交接", "及时拍板", "整批交回",
  "全程留痕", "严格保密", "即刻终止", "立即失效", "按需挂载", "按需借入", "按需接入", "自由扩展", "灵活编配", "统一接入", "繁琐配置", "投入运行", "精确回退",
  "随时还原", "常驻待命", "受控连通", "统一调度", "自动遮盖", "完整保留", "实时复核", "先行比对", "即时上报", "并行推进", "持续跟进"];

const allowed = ["企业微信"];
// exceptions by page name, one page a line
const leave: Record<string, { labels?: number; words?: string[] }> = {
};
const unallow = (s: string) => allowed.reduce((t, w) => t.replaceAll(w, ""), s);
const units = (s: string) => [...s].reduce((n, c) => n + (/[\x20-\x7e]/.test(c) ? 0.55 : 1), 0);
const u = (s: string) => units(s).toFixed(1);
let err = 0;
const fail = (m: string) => { console.log(`ERR ${m}`); err++; };
const warn = (m: string) => console.log(`WARN ${m}`);
const die = (m: string): never => (fail(m), process.exit(1));

function title(where: string, t: string) {
  const lines = t.split("/");
  if (lines.length > TITLE) fail(`${where}: ${lines.length} lines, at most ${TITLE}`);
  words(where, t);
}
function sub(where: string, s: string, px: number) {
  const ls = s.split("/");
  if (ls.length > SUB) fail(`${where}: ${ls.length} sub lines, at most ${SUB}`);
  if (ls.some(l => l.trim().endsWith("。"))) fail(`${where}: a sub line ends with 。`);
  if (ls.some(l => units(l) * EM > px + EM / 2)) fail(`${where}: sub lines ${ls.map(u).join("+")} do not fit ${px}px (${(px / EM).toFixed(1)} a line)`);
  words(where, s);
}
// typesetting: full-width punctuation, a space between Chinese and Latin
function typeset(where: string, s: string) {
  if (/[\u4e00-\u9fff][,.;:?!()]|[,.;:?!(][\u4e00-\u9fff]/.test(s)) fail(`${where}: half-width punctuation: ${s}`);
  if (/[\u4e00-\u9fff][A-Za-z0-9]|[A-Za-z0-9][\u4e00-\u9fff]/.test(s)) fail(`${where}: no space between Chinese and Latin: ${s}`);
}
// words run across a line break ("/"); typesetting stays within a line
function words(where: string, s: string) {
  const joined = s.replaceAll("/", "");
  for (const w of banned) if (unallow(joined).includes(w)) fail(`${where}: banned "${w}"`);
  const hit = stock.filter(w => joined.includes(w));
  if (hit.length > 1) warn(`${where}: stock phrases ${hit.join(" ")}`);
  for (const l of s.split("/")) typeset(where, l);
}

const root = join(import.meta.dir, ".."), deck = join(root, "deck");
const args = process.argv.slice(2), at = args.indexOf("--ref"), ref = at < 0 ? undefined : args.splice(at, 2)[1];
if (at >= 0 && !ref) die("--ref needs a commit");
const name = (f: string) => basename(f).replace(/^\d+-|\.html$/g, "");
let files = args;
if (!files.length) {
  const all = editions(deck), pick = process.env.DECK_EDITION;
  if (pick && !Object.hasOwn(all, pick)) die(`DECK_EDITION=${pick}: no such edition (${Object.keys(all).join(", ")})`);
  const chosen = Object.entries(all).filter(([e]) => !pick || e === pick);
  for (const [e, ed] of chosen) if (ed.missing.length) warn(`${e}: not drawn yet ${ed.missing.join(", ")}`);
  files = [...new Set(chosen.flatMap(([, ed]) => ed.pages.map(p => relative(".", resolve(deck, "src", p.file)))))];
}

// --ref: the page files at the confirmed commit, by page name
const git = (...a: string[]) => {
  const r = Bun.spawnSync(["git", "-C", root, ...a]);
  if (r.exitCode) die(`git ${a.join(" ")}: ${r.stderr.toString().trim()}`);
  return r.stdout.toString();
};
const signed = new Map(ref ? git("ls-tree", "--name-only", `${ref}:deck/src`).split("\n").filter(f => /^\d+-.+\.html$/.test(f)).map(f => [name(f), f]) : []);

// a footnote mark (<sup>1</sup>) is not part of the copy
const text = (s: string) => s.replace(/<sup>[^<]*<\/sup>/g, "").replace(/\s*<br>\s*/g, "/").replace(/<[^>]+>/g, "").trim();
const section = (src: string) => src.match(/<section[\s\S]*?<\/section>/)?.[0] ?? "";
const divs = (sec: string, cls: string) => [...sec.matchAll(new RegExp(`<div class="${cls}"[^>]*>([\\s\\S]*?)</div>`, "g"))].map(m => m[1]);
const heads = (sec: string) => divs(sec, "h").map(text);
const subsOf = (sec: string) => [...sec.matchAll(/<div class="sub"([^>]*)>([\s\S]*?)<\/div>/g)];

// the source less each product interface, <div class="app …"> or a product's row standing as a label (.lab.row), matched to its own closing tag
function withoutApp(src: string): string {
  const at = src.search(/<div class="(app|lab row)[ "]/);
  if (at < 0) return src;
  const tags = /<div\b|<\/div>/g;
  tags.lastIndex = at;
  for (let depth = 0, m; (m = tags.exec(src)); ) if ((depth += m[0] === "</div>" ? -1 : 1) === 0) return src.slice(0, at) + withoutApp(src.slice(tags.lastIndex));
  return src.slice(0, at);
}

// page sources: each .h and .sub, its labels, and its visible text for banned words
for (const f of files) {
  if (!/^\d+-/.test(basename(f))) continue; // shell.html and other non-page sources
  const page = name(f), lv = leave[page] ?? {}, most = lv.labels ?? LABELS;
  const sec = section(readFileSync(f, "utf8"));
  const right = /class="head right"/.test(sec), column = right ? COLUMN.right : /class="head mid"/.test(sec) ? COLUMN.mid : COLUMN.left;
  const hs = heads(sec), subs = subsOf(sec);
  if (!hs.length || hs.some(h => !h)) fail(`${f}: missing title`);
  for (const h of hs) title(`${f} .h`, h);
  for (const [, attrs, s] of subs) sub(`${f} .sub`, text(s), Number(attrs.match(/max-width: (\d+)px/)?.[1] ?? column));
  // a sub's lines light top to bottom
  for (const [, attrs] of subs) {
    const on = (attrs.match(/--steps:([^;"]*)/)?.[1] ?? "").trim().split(/\s+/).filter(Boolean).map(parseFloat);
    if (on.some((t, k) => k && t < on[k - 1])) fail(`${f} .sub: --steps ${on.join(" ")} light a line before the one above it`);
  }
  if (ref) {
    const was = signed.get(page);
    if (!was) warn(`${f}: no page ${page} at ${ref}`);
    else {
      const old = section(git("show", `${ref}:deck/src/${was}`));
      const same = (what: string, got: string, want: string) => got !== want && fail(`${f}: ${what} "${got}" != ${ref} "${want}"`);
      same(".h", hs.join(" | "), heads(old).join(" | "));
      same(".sub", subs.map(m => text(m[2])).join(" | ").replaceAll("/", ""), subsOf(old).map(m => text(m[2])).join(" | ").replaceAll("/", ""));
    }
  }
  // a label that changes state is written once per state: the copies count once
  const labs = divs(sec, "lab(?! row)[^\"]*"), named = [...new Set(labs.filter(l => !/^\s*<small>[\s\S]*<\/small>\s*$/.test(l)).map(text).filter(Boolean))];
  if (named.length > most) fail(`${f}: ${named.length} labels > ${most} (${named.join("、")})`);
  for (const l of labs) typeset(`${f} .lab`, text(l));
  // footnotes number 1..n: one <sup>k</sup> mark in the copy to each .note (shell.html draws the 1, a page draws n2 and on)
  const notes = divs(sec, "note(?: n\\d)?"), marks = [...sec.matchAll(/<sup>([^<]*)<\/sup>/g)].map(m => m[1]);
  if (marks.length !== notes.length || marks.some((m, i) => m !== String(i + 1))) fail(`${f}: footnote marks ${marks.join(",") || "none"} and ${notes.length} notes; one <sup>k</sup> to each .note, in order`);
  for (const n of notes) typeset(`${f} .note`, text(n));
  // the rest of the visible text; .h and .sub were checked above, and a product interface (.app, .lab.row) says what the product says
  const all = withoutApp(sec).replace(/<div class="(h|sub)"[^>]*>[\s\S]*?<\/div>/g, "").replace(/<[^>]+>/g, " ") + " " + [...sec.matchAll(/data-chapter="([^"]*)"/g)].map(m => m[1]).join(" ");
  for (const w of banned) if (!lv.words?.includes(w) && unallow(all).includes(w)) fail(`${f}: banned "${w}"`);
}
console.log(`${files.length} files${ref ? ` against ${ref}` : ""}. Errors: ${err}`);
process.exit(err ? 1 : 0);
