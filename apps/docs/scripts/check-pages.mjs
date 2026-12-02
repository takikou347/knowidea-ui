// docs のビルド物を Chromium で開いて確かめる。
//  1. 全ページを 390px ライトと 1280px ダークで開き、横にはみ出さない(scrollWidth <= 画面の幅)こと、コンソールの誤りが 0 なこと
//  1b. 390px で、見える押せる物(a、button、[role=tab]、input など)が 44x44 以上なこと
//  すべて dist を /a/b/ の下で配って確かめる(どの場所に置いても壊れないこと。404 はコンソールの誤りに出る)
//  2. 操作: ダイアログ(閉じ込め、Esc、中の Select)、シート(下へ引いて閉じる)、SegmentedControl、Calendar、DatePicker、TimePicker、Card の設定の形、確かめる操作、タブ、メニュー、アコーディオン、グラフ、ナビゲーションのドロワー(390px)、検索、テーマを試す所、アイコンの一覧
// 使い方: pnpm --filter @knowidea/docs build の後に pnpm --filter @knowidea/docs check:pages
// ONLY=メニュー のように名前の一部を渡すと、その操作だけ回す
// Chromium は /opt/pw-browsers の中を直に指す(playwright install はしない)。CHROMIUM_PATH で上書きできる。
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const dist = resolve(fileURLToPath(new URL("../dist/", import.meta.url)));
const failedRequests = [];
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2" };

function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const base = "/opt/pw-browsers";
  for (const d of readdirSync(base).sort().reverse()) {
    for (const rel of ["chrome-linux/chrome", "chrome-linux/headless_shell", "chrome-linux64/chrome"]) {
      const p = join(base, d, rel);
      if (existsSync(p)) return p;
    }
  }
  throw new Error("Chromium が /opt/pw-browsers に無い");
}

// 場所に依らないことを確かめるため、わざと深い場所の下で配る
const PREFIX = "/a/b/";
function pagesIn(dir, rel = "") {
  const out = [];
  for (const name of readdirSync(join(dir, rel))) {
    const r = join(rel, name);
    if (statSync(join(dir, r)).isDirectory()) { if (name !== "assets") out.push(...pagesIn(dir, r)); }
    else if (name.endsWith(".html")) out.push(PREFIX + r.split("\\").join("/"));
  }
  return out.sort();
}

// 見つからない URL には、GitHub Pages と同じく 404.html を 404 で返す。
// 404.html の <base href> は公開先のサブパス(site.config.mjs)なので、ここでは配っている場所(PREFIX)に差し替える
const notFound = (res) => {
  const html = readFileSync(join(dist, "404.html"), "utf8").replace(/<base href="[^"]*">/, `<base href="${PREFIX}">`);
  res.writeHead(404, { "content-type": types[".html"] });
  res.end(html);
};
const server = createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (!p.startsWith(PREFIX)) { res.writeHead(404); res.end("not found"); return; }
  p = p.slice(PREFIX.length - 1);
  if (p.endsWith("/")) p += "index.html";
  const f = join(dist, p);
  if (!f.startsWith(dist) || !existsSync(f) || statSync(f).isDirectory()) { if (p.endsWith(".html") || !extname(p)) notFound(res); else { res.writeHead(404); res.end("not found"); } return; }
  if (f === join(dist, "404.html")) { res.writeHead(200, { "content-type": types[".html"] }); res.end(readFileSync(f, "utf8").replace(/<base href="[^"]*">/, `<base href="${PREFIX}">`)); return; }
  res.writeHead(200, { "content-type": types[extname(f)] ?? "application/octet-stream" });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ executablePath: findChromium(), args: ["--no-sandbox"] });
const pages = pagesIn(dist);
let fail = 0;
const report = (ok, msg) => { if (!ok) fail++; console.log((ok ? "ok  " : "NG  ") + msg); };

async function open(ctx, path, errors) {
  const page = await ctx.newPage();
  // 読み込んだ文書そのものが 404 のときの行(わざと開く 404 のページ)は誤りに数えない
  page.on("console", (m) => { if (m.type() === "error" && !(m.location().url === origin + path && /status of 404/.test(m.text()))) errors.push(`console: ${m.text()}`); });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  // 外のホスト(Google Fonts)は空で返す。ここでは見た目の確かめだけ
  await page.route((u) => !u.href.startsWith(origin), (route) => route.fulfill({ status: 200, contentType: "text/css", body: "" }));
  await page.goto(origin + path, { waitUntil: "networkidle" });
  return page;
}

// 1. 幅とコンソール。スマホ(360、390、430)、iPad(768、820 の縦、1024、1180 の横)、PC(1280 ダーク)。
//    横にはみ出さない、画面の外に出る物が無い、押せる物どうしが重ならない、コンソールの誤りが 0
const matrix = [
  ["360 ライト", { viewport: { width: 360, height: 740 }, colorScheme: "light", hasTouch: true }, true],
  ["390 ライト", { viewport: { width: 390, height: 844 }, colorScheme: "light", hasTouch: true }, true],
  ["430 ライト", { viewport: { width: 430, height: 932 }, colorScheme: "light", hasTouch: true }, true],
  ["768 iPad 縦", { viewport: { width: 768, height: 1024 }, colorScheme: "light", hasTouch: true }, true],
  ["820 iPad 縦", { viewport: { width: 820, height: 1180 }, colorScheme: "light", hasTouch: true }, true],
  ["1024 iPad 横", { viewport: { width: 1024, height: 768 }, colorScheme: "light", hasTouch: true }, true],
  ["1180 iPad 横", { viewport: { width: 1180, height: 820 }, colorScheme: "dark", hasTouch: true }, true],
  ["1280 ダーク", { viewport: { width: 1280, height: 800 }, colorScheme: "dark" }, false],
];
// ページの中の、見える押せる物の一覧。inert、hidden、sr-only は除く
const tappable = () => {
  const out = [];
  for (const el of document.querySelectorAll('a[href], button, [role="tab"], [role="button"], input, select, textarea, summary')) {
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || el.closest("[hidden], [aria-hidden='true'], [inert]")) continue;
    const closed = el.closest("details:not([open])"); // 閉じた details の中身は見えない(summary だけ見える)
    if (closed && !(el.tagName === "SUMMARY" && el.parentElement === closed)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || el.classList.contains("skip")) continue; // sr-only、スキップリンク
    // 横に流す枠や overflow: hidden の外に隠れた部分は、見えていないので除く
    let vis = { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const c = getComputedStyle(p);
      if (/(auto|scroll|hidden|clip)/.test(c.overflowX + c.overflowY)) {
        const q = p.getBoundingClientRect();
        vis = { left: Math.max(vis.left, q.left), right: Math.min(vis.right, q.right), top: Math.max(vis.top, q.top), bottom: Math.min(vis.bottom, q.bottom) };
      }
    }
    out.push({ el, r, v: vis });
  }
  return out;
};
const only = (list) => (process.env.PAGES ? list.filter((x) => new RegExp(process.env.PAGES).test(x)) : list);
const widthOk = (w) => !process.env.WIDTHS || process.env.WIDTHS.split(",").includes(String(w));
for (const [name, opts, touch] of process.env.ONLY ? [] : matrix.filter(([, o]) => widthOk(o.viewport.width))) {
  const ctx = await browser.newContext(opts);
  for (const path of only(pages)) {
    const errors = [];
    const page = await open(ctx, path, errors);
    const { sw, iw, broken, off, overlap } = await page.evaluate((fnSrc) => {
      const items = new Function("return (" + fnSrc + ")")()();
      const scrolls = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === "auto" || o === "scroll" || o === "hidden" || o === "clip") return true; } return false; };
      const off = items.filter(({ el, r }) => (r.right > innerWidth + 1 || r.left < -1) && !scrolls(el) && !el.closest("dialog:not([open])")).map(({ el, r }) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]} ${Math.round(r.left)}..${Math.round(r.right)}`);
      // 押せる物どうしの重なり(入れ子、::after で広げたリンクと同じカードの中の物は除く)
      const overlap = [];
      const box = items.filter(({ el }) => !el.closest(".ki-chart__col") && !el.closest("dialog:not([open])") && !(getComputedStyle(el, "::after").position === "absolute") && getComputedStyle(el).display !== "inline"); // 文中のリンクは、折り返すと外接の箱が重なって見える
      for (let i = 0; i < box.length && overlap.length < 3; i++) for (let j = i + 1; j < box.length; j++) {
        const a = box[i], b = box[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const w = Math.min(a.v.right, b.v.right) - Math.max(a.v.left, b.v.left), h = Math.min(a.v.bottom, b.v.bottom) - Math.max(a.v.top, b.v.top);
        if (w > 4 && h > 4) { overlap.push(`${a.el.tagName.toLowerCase()}「${(a.el.getAttribute("aria-label") || a.el.textContent).trim().slice(0, 10)}」と${b.el.tagName.toLowerCase()}「${(b.el.getAttribute("aria-label") || b.el.textContent).trim().slice(0, 10)}」`); break; }
      }
      return {
        sw: document.documentElement.scrollWidth, iw: window.innerWidth, off: off.slice(0, 3), overlap,
        broken: [...document.images].filter((i) => i.offsetParent !== null && !i.naturalWidth).map((i) => i.getAttribute("src")),
      };
    }, tappable.toString());
    if (broken.length) errors.push("読めない画像: " + broken.join(", "));
    if (off.length) errors.push("画面の外に出る: " + off.join(", "));
    if (overlap.length) errors.push("重なる: " + overlap.join(", "));
    report(sw <= iw && errors.length === 0, `${name} ${path} scrollWidth ${sw} / ${iw}${errors.length ? "  " + errors.slice(0, 3).join(" | ") : ""}`);
    await page.close();
  }
  await ctx.close();
}

// 1b. 押せる所の大きさ(指で触る幅: 360、390、768、1024)。除く: 文中の inline のリンク(行の高さで決まり、44px にできない)、sr-only の隠した物
if (!process.env.ONLY) {
  for (const w of [360, 390, 768, 1024].filter(widthOk)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: w >= 768 ? 1024 : 844 }, colorScheme: "light", hasTouch: true });
  for (const path of only(pages)) {
    const page = await open(ctx, path, []);
    const small = await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('a[href], button, [role="tab"], [role="button"], input, select, textarea, summary')) {
        const cs = getComputedStyle(el);
        if (cs.visibility === "hidden" || cs.display === "none" || el.closest("[hidden], [aria-hidden='true'], [inert]")) continue;
        if (el.tagName === "A" && cs.display === "inline" && el.parentElement && el.parentElement.textContent.trim() !== el.textContent.trim()) continue;
        if (el.closest(".ki-chart__col")) continue; // 30 本の棒は 44px に収まらない。前の日と次の日のボタンで同じ操作ができる
        let box = el;
        if (el.tagName === "INPUT" && ["checkbox", "radio"].includes(el.type)) box = el.closest("label") ?? document.querySelector(`label[for="${el.id}"]`) ?? el; // 選ぶ枠は label 全体で押せる
        if (getComputedStyle(el, "::after").position === "absolute") { // ::after で行全体に広げたリンクは、広げた先の箱で測る
          let p = el.parentElement;
          while (p && getComputedStyle(p).position === "static") p = p.parentElement;
          if (p) box = p;
        }
        const thumb = el.tagName === "INPUT" && el.type === "range" ? el.closest(".ki-slider__thumb") : null;
        if (thumb) { // Slider のつまみは、見えない input ではなく、つまみの ::before(押せる所)で測る
          const b = getComputedStyle(thumb, "::before");
          if (parseFloat(b.width) < 43.5 || parseFloat(b.height) < 43.5) out.push(`.ki-slider__thumb::before ${b.width}x${b.height}`);
          continue;
        }
        const r = box.getBoundingClientRect();
        if (r.right < 0 || r.bottom < 0 || r.left >= innerWidth) continue; // 画面の外(スキップリンクは focus で出る)
        if (r.width === 0 || r.height === 0) continue;
        if (r.width < 43.5 || r.height < 43.5) out.push(`${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : ""} ${Math.round(r.width)}x${Math.round(r.height)}${box !== el ? " in ." + String(box.className).split(" ")[0] : ""} 「${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 16)}」`);
      }
      return out;
    });
    report(small.length === 0, `${w} 押せる所 44px ${path}${small.length ? "  " + small.slice(0, 4).join(" | ") + (small.length > 4 ? ` ほか ${small.length - 4}` : "") : ""}`);
    await page.close();
  }
  await ctx.close();
  }
}

// 2. 操作
async function kb(name, path, fn, viewport = { width: 1280, height: 800 }, extra = {}) {
  if (process.env.ONLY && !name.includes(process.env.ONLY)) return;
  const ctx = await browser.newContext({ viewport, ...extra });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin }).catch(() => {});
  const errors = [];
  const page = await open(ctx, PREFIX + path, errors);
  try { await fn(page); report(errors.length === 0, `操作 ${name}`); if (errors.length) console.log("   ", errors.join(" | ")); }
  catch (e) { report(false, `操作 ${name}: ${e.message.split("\n").slice(0, process.env.ONLY ? 8 : 1).join(" / ")}`); }
  await ctx.close();
}
const inside = (page, sel) => page.evaluate((s) => !!document.activeElement?.closest(s), sel);
const assert = (c, m) => { if (!c) throw new Error(m); };
const press = async (page, key) => { await page.keyboard.press(key); await page.waitForTimeout(120); };

await kb("ダイアログ(閉じ込め、Esc、戻る)", "components/dialog.html", async (page) => {
  const trigger = page.getByRole("button", { name: "ダイアログを開く" }).first();
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dlg = page.getByRole("dialog").first();
  await dlg.waitFor({ state: "visible" });
  for (let i = 0; i < 8; i++) {
    await press(page, "Tab");
    assert(await inside(page, '[role="dialog"]'), `Tab ${i + 1} 回目で focus がダイアログの外に出た`);
  }
  for (let i = 0; i < 8; i++) {
    await press(page, "Shift+Tab");
    assert(await inside(page, '[role="dialog"]'), `Shift+Tab ${i + 1} 回目で focus が外に出た`);
  }
  await page.keyboard.press("Escape");
  await dlg.waitFor({ state: "hidden" });
  assert(await page.evaluate(() => document.activeElement?.textContent?.includes("ダイアログを開く")), "閉じた後に focus が開いたボタンへ戻らない");
});

await kb("ダイアログの中の Select(一覧が前に出る、キーボードとマウスで選ぶ)", "components/dialog.html", async (page) => {
  await page.getByRole("button", { name: "担当を選ぶ" }).first().click();
  const dlg = page.getByRole("dialog").first();
  await dlg.waitFor({ state: "visible" });
  const field = dlg.getByRole("combobox", { name: "担当" });
  // 一覧の項目の真ん中で一番上にある物が、その項目自身であること(ダイアログや背景に隠れていない)
  const onTop = (name) => page.getByRole("option", { name }).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[role="option"]')?.isSameNode(el);
  });
  await field.focus();
  await press(page, "ArrowDown");
  await page.getByRole("listbox").waitFor({ state: "visible" });
  assert(await onTop("開発"), "開いた一覧がダイアログの後ろに出る");
  await press(page, "ArrowDown");
  await press(page, "Enter");
  await page.getByRole("listbox").waitFor({ state: "hidden" });
  assert((await field.textContent()).includes("開発"), "キーボードで選べない");
  assert(await dlg.isVisible(), "選んだらダイアログが閉じた");
  await field.click();
  await page.getByRole("listbox").waitFor({ state: "visible" });
  assert(await onTop("レビュー"), "マウスで開いた一覧がダイアログの後ろに出る");
  await page.getByRole("option", { name: "レビュー" }).click();
  await page.getByRole("listbox").waitFor({ state: "hidden" });
  assert((await field.textContent()).includes("レビュー"), "マウスで選べない");
  assert(await dlg.isVisible(), "選んだらダイアログが閉じた");
});

await kb("確かめる操作(取り消し側が先 → 依頼中 → 止めた)", "components/dialog.html", async (page) => {
  await page.getByRole("button", { name: "停止する" }).first().click();
  const dlg = page.getByRole("alertdialog").first();
  await dlg.waitFor({ state: "visible" });
  assert(await page.evaluate(() => document.activeElement?.textContent?.includes("キャンセル")), "確認ダイアログの最初の focus がキャンセル側でない");
  await page.getByRole("button", { name: "停止をリクエスト" }).click();
  await page.getByText("リクエスト中").first().waitFor({ state: "visible" });
  await page.getByText("停止した", { exact: true }).first().waitFor({ state: "visible", timeout: 4000 });
});

await kb("シート(閉じ込め、Esc、戻る、下へ引いて閉じる)", "components/sheet.html", async (page) => {
  const trigger = page.getByRole("button", { name: "シートを開く" }).first();
  await trigger.focus();
  await page.keyboard.press("Enter");
  const sheet = page.locator(".ki-sheet__viewport .ki-sheet");
  await sheet.waitFor({ state: "visible" });
  for (let i = 0; i < 6; i++) {
    await press(page, "Tab");
    assert(await inside(page, ".ki-sheet"), `Tab ${i + 1} 回目で focus がシートの外に出た`);
  }
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  assert(await page.evaluate(() => document.activeElement?.textContent?.includes("シートを開く")), "閉じた後に focus が開いたボタンへ戻らない");
  await trigger.click();
  await sheet.waitFor({ state: "visible" });
  await page.waitForTimeout(400);
  const h = await page.locator(".ki-sheet__viewport .ki-sheet__handle").boundingBox();
  await page.mouse.move(h.x + h.width / 2, h.y + 2);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) { await page.mouse.move(h.x + h.width / 2, h.y + 2 + i * 20); await page.waitForTimeout(16); }
  await page.mouse.up();
  await sheet.waitFor({ state: "detached", timeout: 3000 });
}, { width: 390, height: 844 }, { hasTouch: true });

await kb("SegmentedControl(矢印で選び直す、印が滑る)", "components/segmented-control.html", async (page) => {
  const week = page.getByRole("radio", { name: "週" }).first();
  await week.focus();
  await press(page, "ArrowRight");
  assert((await page.getByRole("radio", { name: "月" }).first().getAttribute("aria-checked")) === "true", "矢印で次の項目が選ばれない");
  const idx = await page.evaluate(() => getComputedStyle(document.querySelector(".ki-segmented")).getPropertyValue("--ki-seg-index").trim());
  assert(idx === "2", `印の位置が 3 番目にならない(${idx})`);
  assert(await page.getByText("今の表示: 月").first().isVisible(), "選んだ値が渡らない");
});

await kb("Rating(矢印で選び直す、見るだけは 1 つの画像)", "components/rating.html", async (page) => {
  const group = page.getByRole("radiogroup", { name: "この回の評価" }).first();
  await group.getByRole("radio").nth(2).focus();
  await press(page, "ArrowRight");
  assert(await group.getByRole("radio", { name: "5 段階中 4" }).isChecked(), "矢印で次の星が選ばれない");
  const nf = await group.locator("[data-filled]").count();
  assert(nf === 4, `選んだ星までが塗られない(${nf})`);
  assert(await page.getByText("今の評価: 5 段階中 4").first().isVisible(), "選んだ値が渡らない");
  const ro = page.getByRole("img", { name: "読者の評価: 5 段階中 4" });
  assert((await ro.count()) === 1, "見るだけの星が 1 つの画像として読まれない");
  const box = await group.getByRole("radio").first().locator("xpath=..").boundingBox();
  assert(box.width >= 44 && box.height >= 44, "星の押せる所が 44px に届かない");
});

await kb("Calendar(矢印で日、PageDown で月、Enter で選ぶ)", "components/calendar.html", async (page) => {
  const demo = page.locator(".demo").first();
  const start = demo.locator(".ki-calendar__day[tabindex='0']");
  await start.focus();
  const from = await start.getAttribute("data-day");
  await press(page, "ArrowRight");
  await press(page, "PageDown");
  const to = await page.evaluate(() => document.activeElement?.getAttribute("data-day"));
  const [y, m, d] = from.split("-").map(Number);
  const want = new Date(y, m - 1, d + 1);
  const next = new Date(want.getFullYear(), want.getMonth() + 1, Math.min(want.getDate(), new Date(want.getFullYear(), want.getMonth() + 2, 0).getDate()));
  const key = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
  assert(to === key, `focus が ${key} でなく ${to}`);
  await press(page, "Enter");
  assert((await demo.locator("[data-selected]").getAttribute("data-day")) === key, "Enter で選ばれない");
});

await kb("DatePicker(開くと日へ focus、選ぶと閉じて欄に戻る、390px で収まる)", "components/date-picker.html", async (page) => {
  const trigger = page.getByRole("button", { name: /^締め切り、/ }).first();
  await trigger.click();
  const popup = page.locator(".ki-datepicker__popup");
  await popup.waitFor({ state: "visible" });
  await page.waitForTimeout(200);
  assert(await inside(page, ".ki-calendar"), "開いた時に focus がカレンダーへ移らない");
  const box = await popup.boundingBox();
  assert(box.x >= 0 && box.x + box.width <= 390, `開いた面が画面の外に出る(${Math.round(box.x)}..${Math.round(box.x + box.width)})`);
  const over = await popup.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  assert(!over, "開いた面の中で、カレンダーがはみ出す");
  await press(page, "ArrowRight");
  await press(page, "Enter");
  await popup.waitFor({ state: "hidden" });
  assert(!(await trigger.getAttribute("aria-label")).endsWith("未選択"), "選んだ値が欄に出ない");
  assert(await page.evaluate(() => document.activeElement?.classList.contains("ki-select")), "閉じた後に focus が欄へ戻らない");
}, { width: 390, height: 844 }, { hasTouch: true });

await kb("TimePicker(開くと選んだ時刻へ focus、矢印と Enter で選ぶ、Esc で戻る、44px、390px で収まる)", "components/time-picker.html", async (page) => {
  const trigger = page.getByRole("combobox", { name: "知らせる時刻" }).first();
  const tb = await trigger.boundingBox();
  assert(tb.height >= 44, `欄の高さが 44px に届かない(${tb.height})`);
  const desc = await trigger.evaluate((el) => (el.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" "));
  assert(desc.includes("毎日この時刻に知らせる"), `補足の文が欄に結ばれない(${desc})`);
  await trigger.click();
  const list = page.getByRole("listbox");
  await list.waitFor({ state: "visible" });
  await page.waitForTimeout(200);
  const focused = await page.evaluate(() => document.activeElement?.textContent?.trim());
  assert(focused === "09:00", `開いた時に選んだ時刻へ focus が移らない(${focused})`);
  const popup = page.locator(".ki-timepicker__popup");
  const box = await popup.boundingBox();
  assert(box.x >= 0 && box.x + box.width <= 390, `開いた一覧が画面の外に出る(${Math.round(box.x)}..${Math.round(box.x + box.width)})`);
  assert(box.height < 44 * 8, `一覧が長いまま出る(${Math.round(box.height)}px)`);
  assert(await popup.evaluate((el) => el.scrollHeight > el.clientHeight), "一覧を送れない");
  const small = await page.getByRole("option").evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 44).length);
  assert(small === 0, `44px に届かない行が ${small} 個`);
  const opt = page.getByRole("option", { name: "09:00" });
  const ob = await opt.boundingBox();
  assert(ob.y >= box.y - 1 && ob.y + ob.height <= box.y + box.height + 1, "選んだ時刻の行が見える所に無い");
  await press(page, "ArrowDown");
  await press(page, "Enter");
  await list.waitFor({ state: "hidden" });
  assert((await trigger.textContent()).includes("09:15"), "矢印と Enter で選べない");
  assert(await page.getByText("値: 09:15").first().isVisible(), "選んだ値が渡らない");
  assert(await trigger.evaluate((el) => document.activeElement === el), "閉じた後に focus が欄へ戻らない");
  await press(page, "ArrowDown");
  await list.waitFor({ state: "visible" });
  await press(page, "Escape");
  await list.waitFor({ state: "hidden" });
  assert((await trigger.textContent()).includes("09:15"), "Esc で値が変わった");
  assert(await trigger.evaluate((el) => document.activeElement === el), "Esc の後に focus が欄へ戻らない");
}, { width: 390, height: 844 }, { hasTouch: true });

await kb("TimePicker(min と max の間を 30 分ごと、刻みに無い値も残す)", "components/time-picker.html", async (page) => {
  await page.getByRole("combobox", { name: /^受け付けの時刻/ }).first().click();
  await page.getByRole("listbox").waitFor({ state: "visible" });
  const names = (await page.getByRole("option").allTextContents()).map((t) => t.trim());
  assert(names.length === 19 && names[0] === "09:00" && names.at(-1) === "18:00", `範囲が合わない(${names[0]}..${names.at(-1)}、${names.length} 個)`);
  await press(page, "Escape");
  await page.getByRole("combobox", { name: "開始" }).first().click();
  await page.getByRole("listbox").waitFor({ state: "visible" });
  const five = (await page.getByRole("option").allTextContents()).map((t) => t.trim());
  assert(five.length === 288 && five.includes("13:05"), `5 分ごとにならない(${five.length} 個)`);
});

await kb("Card(lg の見出しは 1 段大きく、end の操作は右下に寄る)", "components/card.html", async (page) => {
  const demo = page.locator(".demo").filter({ has: page.locator('.ki-card[data-title-size="lg"]') }).first();
  const cards = demo.locator(".ki-card");
  const md = await page.locator('.demo .ki-card:not([data-title-size]) .ki-card__title').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const lg = await cards.first().locator(".ki-card__title").evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  assert(lg > md, `lg の見出しが大きくならない(md ${md}px、lg ${lg}px)`);
  const pos = await cards.evaluateAll((els) => els.map((c) => {
    const a = c.querySelector(".ki-card__actions > :last-child").getBoundingClientRect();
    const r = c.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(c).paddingRight) + 1;
    return { right: r.right - a.right - pad, bottom: r.bottom - a.bottom - parseFloat(getComputedStyle(c).paddingBottom) - 1 };
  }));
  assert(pos.length === 2, "設定の見本のカードが 2 つでない");
  for (const p of pos) assert(Math.abs(p.right) <= 1 && Math.abs(p.bottom) <= 1, "操作が右下に寄らない: " + JSON.stringify(p));
});

await kb("Combobox(読みで探す、矢印と Enter で選ぶ、合う物が無い、390px で欄が Field に収まる)", "components/combobox.html", async (page) => {
  const input = page.getByRole("combobox", { name: "都道府県" }).first();
  const fits = await page.evaluate(() => [...document.querySelectorAll(".ki-field > .ki-combobox")].every((e) => e.getBoundingClientRect().right <= e.parentElement.getBoundingClientRect().right + 0.5));
  assert(fits, "欄が Field の幅からはみ出す");
  await input.click();
  await input.fill("トウキョウ");
  await page.waitForTimeout(200);
  const options = await page.getByRole("option").allTextContents();
  assert(options.length === 1 && options[0].includes("東京都"), `カタカナの読みで東京都だけが出ない(${options.join("、")})`);
  await press(page, "ArrowDown");
  await press(page, "Enter");
  assert((await input.inputValue()) === "東京都", "Enter で選んだ値が欄に入らない");
  await input.fill("ぞぞぞ");
  await page.waitForTimeout(200);
  assert((await page.locator(".ki-combobox__empty").first().textContent()).includes("合う物が無い"), "合う物が無い時の文が出ない");
  await press(page, "Escape");
  await page.locator(".ki-combobox__popup").first().waitFor({ state: "hidden", timeout: 3000 }).catch(() => { throw new Error("Esc で候補が閉じない"); });
}, { width: 390, height: 844 }, { hasTouch: true });

await kb("Popover(開くと中へ focus、Tab で中を移る、Esc で閉じて開いたボタンに戻る)", "components/popover.html", async (page) => {
  const trigger = page.getByRole("button", { name: "表示" }).first();
  await trigger.click();
  const popup = page.locator(".ki-popover:not([popover])").first();
  await popup.waitFor({ state: "visible" });
  await page.waitForTimeout(200);
  assert(await inside(page, ".ki-popover"), "開いた時に focus が面の中へ移らない");
  await press(page, "Tab");
  assert(await inside(page, ".ki-popover"), "Tab で面の中の操作へ移れない");
  await press(page, "Escape");
  await popup.waitFor({ state: "hidden" });
  assert(await page.evaluate(() => document.activeElement?.textContent?.trim() === "表示"), "閉じた後に focus が開いたボタンへ戻らない");
  const plain = page.locator("[popover].ki-popover");
  assert(!(await plain.first().isVisible()), "素の HTML の popover が閉じているのに出ている");
});

await kb("Slider(矢印で 1 ずつ、End で端、値と読み上げがそろう、範囲は下限と上限)", "components/slider.html", async (page) => {
  const thumb = page.getByRole("slider", { name: "読み上げの音量" }).first();
  await thumb.focus();
  await press(page, "ArrowRight");
  assert((await thumb.getAttribute("aria-valuetext")) === "61%", `矢印で 61% にならない(${await thumb.getAttribute("aria-valuetext")})`);
  assert((await page.locator(".ki-slider__value").first().textContent()) === "61%", "上の値が読み上げとそろわない");
  await press(page, "End");
  assert((await thumb.getAttribute("aria-valuenow")) === "100", "End で端へ動かない");
  assert(await page.getByRole("slider", { name: "下限" }).count() === 1 && await page.getByRole("slider", { name: "上限" }).count() === 1, "範囲のつまみに下限と上限の名前が無い");
});

await kb("Stepper(+ で増える、端で押せない、打って入れる、390px で 44px)", "components/stepper.html", async (page) => {
  const input = page.getByRole("textbox", { name: "人数" }).first();
  const group = page.locator(".ki-stepper", { has: input });
  const plus = group.getByRole("button", { name: "増やす" });
  await plus.click();
  assert((await input.inputValue()) === "3", `+ で 3 にならない(${await input.inputValue()})`);
  await input.fill("10");
  await input.press("Enter");
  await page.waitForTimeout(120);
  assert(await plus.isDisabled(), "max で + が押せるまま");
  await input.focus();
  await press(page, "ArrowDown");
  assert((await input.inputValue()) === "9", "下の矢印で 1 減らない");
  const box = await plus.boundingBox();
  assert(box.width >= 44 && box.height >= 44, `+ が 44px より小さい(${box.width}x${box.height})`);
}, { width: 390, height: 844 }, { hasTouch: true });

await kb("FileUpload(選ぶと一覧に並ぶ、上限を超えた物は加えず知らせる、外すと置き場へ戻る、390px)", "components/file-upload.html", async (page) => {
  const input = page.locator(".ki-file-upload__input").first();
  const zone = page.locator(".ki-file-upload__zone").first();
  const box = await zone.boundingBox();
  assert(box.x >= 0 && box.x + box.width <= 390, "置き場が画面からはみ出す");
  await input.setInputFiles([
    { name: "見積もり.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(2048) },
    { name: "大きい写真.png", mimeType: "image/png", buffer: Buffer.alloc(6 * 1024 * 1024) },
  ]);
  await page.waitForTimeout(150);
  const items = page.locator(".ki-file-upload").first().locator(".ki-file-upload__item");
  assert(await items.count() === 1, `上限の内の 1 つだけが並ばない(${await items.count()})`);
  const err = await page.locator(".ki-file-upload__error").first().textContent();
  assert(err.includes("大きい写真.png"), "上限を超えた物の名前が出ない");
  await page.getByRole("button", { name: "見積もり.pdf を外す" }).click();
  await page.waitForTimeout(150);
  assert(await items.count() === 0, "外しても一覧に残る");
  assert(await page.evaluate(() => document.activeElement?.classList.contains("ki-file-upload__input")), "最後の 1 つを外した後に置き場へ focus が戻らない");
  await input.setInputFiles([{ name: "メモ.txt", mimeType: "text/plain", buffer: Buffer.from("x") }]);
  await page.waitForTimeout(150);
  assert(await items.count() === 0, "accept に合わない物が加わる");
  assert((await page.locator(".ki-file-upload__error").first().textContent()).includes("形式が合わない"), "形式が合わない理由が出ない");
  assert(await input.evaluate((el) => el.files.length === 0), "加えなかった物がフォームで送られる(input に残る)");
}, { width: 390, height: 844 }, { hasTouch: true });

await kb("Kbd(記号は読み上げで名前、+ は読まない)", "components/kbd.html", async (page) => {
  const k = page.locator(".ki-kbd").filter({ hasText: "⌘" }).first();
  assert((await k.locator(".ki-sr-only").textContent()) === "Command", "⌘ の読み上げの名前が無い");
  assert((await k.locator(".ki-kbd__plus").getAttribute("aria-hidden")) === "true", "+ が読み上げられる");
});

await kb("Drawer の引き出し(開くと focus が中へ、Esc で戻る、左へ払って閉じる)", "components/drawer.html", async (page) => {
  const trigger = page.getByRole("button", { name: "メニューを開く" }).first();
  await trigger.click();
  const drawer = page.locator(".ki-drawer__viewport .ki-drawer");
  await drawer.waitFor({ state: "visible" });
  await page.waitForTimeout(400);
  assert(await inside(page, ".ki-drawer"), "開いても focus が引き出しに入らない");
  await page.keyboard.press("Escape");
  await drawer.waitFor({ state: "detached" });
  assert(await page.evaluate(() => document.activeElement?.textContent?.includes("メニューを開く")), "閉じた後に focus が開いたボタンへ戻らない");
  await trigger.click();
  await drawer.waitFor({ state: "visible" });
  await page.waitForTimeout(400);
  const b = await drawer.boundingBox();
  const y = b.y + b.height - 40;
  await page.mouse.move(b.x + b.width - 20, y);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) { await page.mouse.move(b.x + b.width - 20 - i * 16, y); await page.waitForTimeout(16); }
  await page.mouse.up();
  await drawer.waitFor({ state: "detached", timeout: 3000 });
}, { width: 390, height: 844 }, { hasTouch: true });

await kb("Toast(重ねて積む、前の 1 枚だけ中身を見せる、乗せると並ぶ)", "components/toast.html", async (page) => {
  for (const l of ["情報", "成功", "警告"]) { await page.getByRole("button", { name: `${l}のトーストを表示` }).first().click(); await page.waitForTimeout(80); }
  await page.waitForTimeout(400);
  const toasts = page.locator(".ki-toast-viewport[data-stack] > .ki-toast");
  assert(await toasts.count() === 3, `3 枚が積まれない(${await toasts.count()})`);
  const behind = await page.locator(".ki-toast__body[data-behind]").count();
  assert(behind === 2, `後ろの 2 枚の中身が隠れない(${behind})`);
  const front = await toasts.last().boundingBox();
  await page.mouse.move(front.x + front.width / 2, front.y + front.height / 2);
  await page.waitForTimeout(400);
  const tops = await toasts.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  assert(new Set(tops).size === 3 && Math.max(...tops) - Math.min(...tops) > 60, `乗せても縦に並ばない(${tops.join(", ")})`);
});

await kb("List の動き(足すと滑って出る、初めは動かない)", "components/list.html", async (page) => {
  const list = page.getByRole("list", { name: "動きの見本" });
  assert(await list.evaluate((ul) => ul.getAnimations({ subtree: true }).length === 0), "初めて出た時に動く");
  await page.getByRole("button", { name: "上に足す" }).click();
  assert(await list.evaluate((ul) => ul.getAnimations({ subtree: true }).length > 0), "足しても行が動かない");
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "逆に並べる" }).click();
  assert(await list.evaluate((ul) => ul.getAnimations({ subtree: true }).length >= 2), "並べ替えても行が滑らない");
});

await kb("Chip の動き(初めから選んである物は動かない、選ぶとチェックが開く)", "components/chip.html", async (page) => {
  assert(await page.locator(".ki-chip[data-pop]").count() === 0, "初めから選んであるチップが動く");
  const off = page.locator(".ki-chip:not([data-selected]) .ki-chip__main").first();
  const chip = await off.evaluateHandle((el) => el.closest(".ki-chip"));
  await off.click();
  assert(await chip.evaluate((el) => el.hasAttribute("data-pop") && el.getAnimations({ subtree: true }).length > 0), "選んでもチェックが動かない");
});

await kb("Jacket(角丸 0、題字は見出しの書体で読めて、面からはみ出さない、390px)", "components/jacket.html", async (page) => {
  await page.evaluate(() => document.fonts.ready);
  const jackets = page.locator(".demo .ki-jacket");
  assert(await jackets.count() >= 8, "見本のジャケットが足りない");
  for (const el of await jackets.all()) {
    const r = await el.evaluate((j) => {
      const t = j.querySelector(".ki-jacket__title"); const jb = j.getBoundingClientRect(); const tb = t.getBoundingClientRect();
      return { radius: getComputedStyle(j).borderTopLeftRadius, family: getComputedStyle(t).fontFamily, inside: tb.left >= jb.left - 0.5 && tb.right <= jb.right + 0.5 && tb.top >= jb.top - 0.5 && tb.bottom <= jb.bottom + 0.5, text: t.textContent };
    });
    assert(r.radius === "0px", `ジャケットに角丸がある(${r.radius})`);
    assert(/KI Murecho/.test(r.family), `題字が見出しの書体でない(${r.family})`);
    assert(r.inside, `題字が面からはみ出す(${r.text})`);
  }
  assert(await page.evaluate(() => document.fonts.check('800 16px "KI Murecho"', "夜更けの台所ラジオ")), "見出しの書体が読めていない");
}, { width: 390, height: 844 });

await kb("FeaturedList(820px は 2 列で左が大きな 1 つ、display は大きな 1 つの題だけ、行は 44px 以上で題のリンクが行全体を押せる、横にはみ出さない)", "components/featured-list.html", async (page) => {
  await page.evaluate(() => document.fonts.ready);
  const list = page.locator(".demo .ki-featured__list").first();
  const lead = list.locator("> li[data-lead]");
  const rows = list.locator("> li:not([data-lead])");
  assert((await rows.count()) === 3, "行が 3 つでない");
  const a = await lead.boundingBox(); const b = await rows.first().boundingBox();
  assert(b.x > a.x + a.width - 1 && b.y <= a.y + 4, "720px 以上で、右に行が並ばない");
  assert(a.width > b.width, "大きな 1 つが行より広くない");
  const fam = (sel) => list.locator(sel).first().evaluate((el) => getComputedStyle(el).fontFamily);
  assert(/KI Murecho/.test(await fam("> li[data-lead] .ki-featured__title")), "大きな 1 つの題が見出しの書体でない");
  assert(!/KI Murecho/.test(await fam("> li:not([data-lead]) .ki-featured__title")), "行の題が見出しの書体になっている");
  const hits = await list.locator("> li").evaluateAll((els) => els.map((li) => { const a = li.querySelector(".ki-featured__title a"); const l = li.getBoundingClientRect(); const r = a.getBoundingClientRect(); const af = getComputedStyle(a, "::after"); return { h: l.height, w: l.width, ph: parseFloat(af.height), pw: parseFloat(af.width), a: r.height }; }));
  assert(hits.length === 4 && hits.every((x) => x.h >= 44), `行の高さが 44px に届かない(${hits.map((x) => Math.round(x.h))})`);
  assert(hits.every((x) => Math.abs(x.ph - x.h) < 2 && Math.abs(x.pw - x.w) < 2), "題のリンクが行全体を押せる所にしていない");
  const narrow = page.locator(".demo .ki-featured__list").nth(1);
  const na = await narrow.locator("> li[data-lead]").boundingBox(); const nb = await narrow.locator("> li:not([data-lead])").first().boundingBox();
  assert((await narrow.boundingBox()).width <= 401, "狭い入れ物の幅が 400 でない");
  assert((await page.locator(".demo .ki-featured").nth(1).boundingBox()).width <= 401, "style が外側の .ki-featured に渡っていない(幅が 400 以下でない)");
  assert(Math.abs(na.x - nb.x) < 2 && nb.y >= na.y + na.height - 1, "820px の画面でも、幅 400 の入れ物の中は縦に積まれない");
  const gap = await list.locator("> li:not([data-lead])").first().evaluate((li) => { const t = li.querySelector(".ki-featured__title a").getBoundingClientRect(); const m = li.querySelector(".ki-featured__meta").getBoundingClientRect(); return m.top - t.bottom; });
  assert(gap < 12, `題と日付が離れている(${Math.round(gap)}px)`);
  const bg = await list.locator("> li").evaluateAll((els) => els.map((el) => { const c = getComputedStyle(el); return c.boxShadow + c.backgroundColor + c.borderTopLeftRadius; }));
  assert(bg.every((x) => x === bg[0]), "項目に枠、影、面の色が付いている");
  const single = page.locator(".demo .ki-featured__list").nth(2);
  assert((await single.locator("> li").count()) === 1, "1 つだけの見本が 1 つでない");
  const sb = await single.locator("> li").boundingBox(); const sw = await single.boundingBox();
  assert(sb.width > sw.width - 2, "1 つの時に空の右の列ができる");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "横にはみ出す");
  const hitAt = () => list.evaluate((ul) => { const q = (s) => ul.querySelector(s); const mid = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }; const ma = q("li[data-lead] .ki-featured__meta a"); const t = q("li[data-lead] .ki-featured__meta time"); ma.scrollIntoView({ block: "center" }); const [ax, ay] = mid(ma); const [tx, ty] = mid(t); return { a: document.elementFromPoint(ax, ay) === ma, time: document.elementFromPoint(tx, ty) === q("li[data-lead] .ki-featured__title a") }; });
  const inside = () => list.evaluate((ul) => [...ul.querySelectorAll(":scope > li")].flatMap((li) => [...li.querySelectorAll(".ki-featured__meta a, .ki-featured__meta button")].map((m) => { const l = li.getBoundingClientRect(); const r = m.getBoundingClientRect(); const t = li.querySelector(".ki-featured__title a").getBoundingClientRect(); return { top: r.top - l.top, bottom: l.bottom - r.bottom, overlap: r.top < t.bottom - 0.5 && r.bottom > t.top + 0.5 && r.left < t.right - 0.5 && r.right > t.left + 0.5, h: r.height }; })));
  const boxes = async (w) => { const v = await inside(); assert(v.length >= 2, `${w}px で meta の a が 2 つ未満(大きな 1 つと行に置く)`); for (const b of v) { assert(b.top >= -0.5 && b.bottom >= -0.5, `${w}px で meta の a の箱が自分の li からはみ出す(上 ${b.top}、下 ${b.bottom})`); assert(!b.overlap, `${w}px で meta の a の箱が題の a の箱と重なる`); assert(b.h >= 43.5, `${w}px で meta の a が 44px 未満(${b.h})`); } };
  await boxes(820);
  const h820 = await hitAt();
  assert(h820.a, "820px で meta の a の真ん中を押しても、その a が返らない");
  assert(h820.time, "820px で time の真ん中で、題のリンクが返らない");
  await page.setViewportSize({ width: 390, height: 844 });
  await boxes(390);
  const h390 = await hitAt();
  assert(h390.a, "390px で meta の a の真ん中を押しても、その a が返らない");
  assert(h390.time, "390px で time の真ん中で、題のリンクが返らない");
  const a2 = await lead.boundingBox(); const b2 = await rows.first().boundingBox();
  assert(Math.abs(a2.x - b2.x) < 2 && b2.y >= a2.y + a2.height - 1, "390px で縦に積まれない");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "390px で横にはみ出す");
}, { width: 820, height: 1180 });

await kb("長い文字(区切りの無い URL を知らせ、警告、ダイアログ、シート、空の文に入れても、箱の中で折り返す)", "components/alert.html", async (page) => {
  const long = `https://example.com/${"a1b2c3d4e5".repeat(12)}`;
  const over = await page.evaluate((text) => {
    const box = document.createElement("div");
    box.style.width = "320px";
    document.body.append(box);
    const classes = ["ki-toast__title", "ki-toast__description", "ki-alert__body", "ki-dialog__title", "ki-dialog__description", "ki-sheet__title", "ki-sheet__description", "ki-empty__title", "ki-empty__text"];
    const out = classes.filter((c) => { const el = document.createElement("p"); el.className = c; el.textContent = text; box.append(el); return el.scrollWidth > el.clientWidth + 1; });
    box.remove();
    return out;
  }, long);
  assert(over.length === 0, `折り返さずにはみ出す: ${over.join(", ")}`);
}, { width: 390, height: 844 });

await kb("Display(見出しの書体、390px で 40px 以上、ページの題は display-2)", "components/display.html", async (page) => {
  await page.evaluate(() => document.fonts.ready);
  const d = await page.locator(".demo .ki-display").first().evaluate((el) => ({ size: parseFloat(getComputedStyle(el).fontSize), family: getComputedStyle(el).fontFamily, weight: getComputedStyle(el).fontWeight }));
  assert(d.size >= 40 && d.size <= 56, `size 1 が 40〜56px でない(${d.size})`);
  assert(/KI Murecho/.test(d.family) && d.weight === "800", `見出しの書体と太さでない(${d.family} ${d.weight})`);
  const h1 = await page.locator(".docs-main h1").first().evaluate((el) => ({ size: parseFloat(getComputedStyle(el).fontSize), family: getComputedStyle(el).fontFamily }));
  assert(h1.size >= 32 && h1.size <= 44 && /KI Murecho/.test(h1.family), `ページの題が display-2 でない(${h1.size} ${h1.family})`);
}, { width: 390, height: 844 });

await kb("タブ(矢印、Tab で中身へ)", "components/tabs.html", async (page) => {
  const tabs = page.getByRole("tab");
  await tabs.first().focus();
  assert((await tabs.first().getAttribute("aria-selected")) === "true", "初めのタブが選ばれていない");
  await press(page, "ArrowRight");
  assert(await tabs.nth(1).evaluate((el) => el === document.activeElement), "ArrowRight で focus が次のタブに移らない");
  await press(page, "Enter");
  assert((await tabs.nth(1).getAttribute("aria-selected")) === "true", "Enter で選べない");
  await press(page, "Tab");
  assert(await page.evaluate(() => document.activeElement?.getAttribute("role") === "tabpanel"), "Tab で選んだタブの中身へ入らない");
});

await kb("メニュー(矢印、Esc)", "components/menu.html", async (page) => {
  const trigger = page.getByRole("button", { name: "操作", exact: true }).first();
  await trigger.focus();
  await page.keyboard.press("Enter");
  const menu = page.locator('[role="menu"][data-open]').first();
  await menu.waitFor({ state: "visible" });
  await press(page, "ArrowDown");
  assert(await page.evaluate(() => document.activeElement?.getAttribute("role") === "menuitem"), "矢印で項目に focus が入らない");
  const first = await page.evaluate(() => document.activeElement?.textContent);
  await press(page, "ArrowDown");
  assert(first !== (await page.evaluate(() => document.activeElement?.textContent)), "ArrowDown で次の項目に移らない");
  await press(page, "Escape");
  await menu.waitFor({ state: "detached" });
  // Base UI は popup を外した後の次のフレームで focus を戻す。detached の直後は body にいる瞬間があるので、戻るまで待つ
  const back = await page
    .waitForFunction(() => document.activeElement?.textContent?.includes("操作"), null, { timeout: 2000 })
    .then(() => true, () => false);
  assert(back, "閉じた後に focus が開いたボタンへ戻らない");
});

await kb("アコーディオン(Enter で開く、閉じる)", "components/accordion.html", async (page) => {
  const trig = page.locator('button[aria-expanded]').filter({ hasText: /./ }).first();
  await trig.focus();
  const before = await trig.getAttribute("aria-expanded");
  await press(page, "Enter");
  assert((await trig.getAttribute("aria-expanded")) !== before, "Enter で開閉しない");
  await press(page, "Enter");
  assert((await trig.getAttribute("aria-expanded")) === before, "もう一度 Enter で戻らない");
});

await kb("グラフ(矢印で選ぶ、押すと値)", "components/chart.html", async (page) => {
  const readout = page.locator(".ki-chart__readout-main").first();
  const before = await readout.textContent();
  const cols = page.locator(".ki-chart").first().locator('.ki-chart__col[role="button"]');
  await cols.last().focus();
  await press(page, "ArrowLeft");
  assert((await readout.textContent()) !== before, "ArrowLeft で選んだ日が変わらない");
  assert((await cols.nth(28).getAttribute("aria-pressed")) === "true", "ArrowLeft で 1 つ前の列が選ばれない");
  await press(page, "Home");
  assert((await readout.textContent()).includes("9 月 14 日"), "Home で先頭の日に移らない");
  await cols.nth(16).click();
  assert((await readout.textContent()).includes("記録なし"), "数の無い日(9/30)が「記録なし」にならない");
});

await kb("ナビゲーションのドロワー(390px で開く、Esc、押して移る)", "components/button.html", async (page) => {
  const nav = page.locator("#docs-drawer");
  assert(!(await nav.isVisible()), "初めからナビゲーションが開いている");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await nav.waitFor({ state: "visible" });
  assert(await inside(page, "#docs-drawer"), "開いても focus がナビゲーションに入らない");
  await page.keyboard.press("Escape");
  await nav.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await nav.waitFor({ state: "visible" });
  await nav.locator("summary", { hasText: /^Surfaces$/ }).click(); // サイドメニューの分類は閉じている
  await nav.getByRole("link", { name: "Card", exact: true }).first().click();
  await page.waitForURL(/components\/card\.html/);
}, { width: 390, height: 844 });

await kb("検索(/ で開く、日本語と英語、矢印、Enter で移る、Esc で閉じて戻る)", "index.html", async (page) => {
  const dlg = page.locator("#docs-sd");
  assert(!(await dlg.isVisible()), "初めから検索が開いている");
  await page.keyboard.press("/");
  await dlg.waitFor({ state: "visible" });
  assert(await page.evaluate(() => document.activeElement?.id === "docs-q"), "開いても入力欄に focus が入らない");
  const q = page.getByRole("combobox", { name: "Search" });
  await q.fill("tarball");
  const opts = page.getByRole("option");
  await opts.first().waitFor({ state: "visible" });
  assert((await opts.count()) >= 2, "tarball で 2 件以上出ない");
  await q.fill("チップ");
  await q.fill("chip");
  await opts.first().waitFor({ state: "visible" });
  assert((await opts.first().textContent()).includes("Chip"), "chip の 1 件目が Chip でない");
  await q.fill("zzzzqqqq");
  await page.getByText("No results", { exact: true }).first().waitFor({ state: "visible" });
  await page.keyboard.press("Escape");
  await dlg.waitFor({ state: "hidden" });
  // 隠れた後、focus が戻るのは次の描画の後になることがあるので、少し待つ
  assert(await page.waitForFunction(() => !document.activeElement?.closest("#docs-sd"), null, { timeout: 2000 }).then(() => true, () => false), "閉じた後も focus が検索の中にある");
  await page.getByRole("button", { name: "Search" }).focus();
  await press(page, "Enter");
  await dlg.waitFor({ state: "visible" });
  await press(page, "Escape");
  await dlg.waitFor({ state: "hidden" });
  assert(await page.evaluate(() => document.activeElement?.hasAttribute("data-docs-search-open")), "ボタンから開いて閉じた後に focus がボタンへ戻らない");
  await page.keyboard.press("Control+k");
  await dlg.waitFor({ state: "visible" });
  await q.fill("chip");
  await opts.first().waitFor({ state: "visible" });
  await press(page, "ArrowDown");
  await press(page, "Enter");
  await page.waitForURL(/components\/chip\.html/);
});

await kb("検索(日本語の語、節への移動、深い場所でも索引を読む)", "components/button.html", async (page) => {
  await page.getByRole("button", { name: "Search" }).click();
  await page.locator("#docs-sd").waitFor({ state: "visible" });
  await page.getByRole("combobox", { name: "Search" }).fill("ダーク");
  await page.getByRole("option").first().waitFor({ state: "visible" });
  await page.getByRole("combobox", { name: "Search" }).fill("changelog");
  const first = page.getByRole("option").first();
  await first.waitFor({ state: "visible" });
  await first.locator("a").click();
  await page.waitForURL(/changelog\.html/);
  const idx = await page.evaluate(async () => (await fetch(new URL("search-index.json", document.baseURI))).status);
  assert(idx === 200, "索引が読めない");
});

await kb("前後の移動(Previous / Next)", "components/button.html", async (page) => {
  const nav = page.getByRole("navigation", { name: "Previous and next pages" });
  const prev = nav.getByRole("link", { name: /Previous/ });
  const next = nav.getByRole("link", { name: /Next/ });
  assert((await prev.count()) === 1 && (await next.count()) === 1, "前後のリンクが無い");
  await next.focus();
  await press(page, "Enter");
  await page.waitForURL((u) => /components\/[a-z-]+\.html/.test(u.pathname) && !u.pathname.endsWith("/button.html"));
  await page.getByRole("navigation", { name: "Previous and next pages" }).getByRole("link", { name: /Previous/ }).click();
  await page.waitForURL((u) => u.pathname.endsWith("/components/button.html"));
});

await kb("前後の移動(先頭は Next だけ、末尾は Previous だけ)", "getting-started/install.html", async (page) => {
  const nav = page.getByRole("navigation", { name: "Previous and next pages" });
  assert((await nav.getByRole("link", { name: /Previous/ }).count()) === 0, "先頭に Previous がある");
  assert((await nav.getByRole("link", { name: /Next/ }).count()) === 1, "先頭に Next が無い");
  await page.goto(page.url().replace("getting-started/install.html", "changelog.html"));
  const n2 = page.getByRole("navigation", { name: "Previous and next pages" });
  assert((await n2.getByRole("link", { name: /Next/ }).count()) === 0, "末尾に Next がある");
});

await kb("Edit this page と版、メタ(OGP、ファビコン)", "components/button.html", async (page) => {
  const edit = await page.getByRole("link", { name: "Edit this page" }).getAttribute("href");
  assert(/^https:\/\/github\.com\/[^/]+\/[^/]+\/edit\/[^/]+\/apps\/docs\/src\/data\/components\/input\.mjs$/.test(edit), "編集のリンクの形が違う: " + edit);
  assert((await page.locator("footer.docs-foot").textContent()).match(/v\d+\.\d+\.\d+/), "版の番号が無い");
  const meta = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('meta[property^="og:"]')].map((m) => [m.getAttribute("property"), m.content])));
  assert(meta["og:title"] && meta["og:description"] && /^https?:\/\/.+\/og\.png$/.test(meta["og:image"]), "OGP が足りない: " + JSON.stringify(meta));
  assert(meta["og:image:width"] === "1200" && meta["og:image:height"] === "630", "OGP の画像の大きさの指定が違う");
  const icons = await page.evaluate(() => [...document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]')].map((l) => l.href));
  assert(icons.length === 3, "ファビコンの link が 3 つ無い");
  for (const u of icons) { const st = await page.evaluate(async (x) => (await fetch(x)).status, u); assert(st === 200, "ファビコンが読めない: " + u); }
  const og = await page.evaluate(() => document.querySelector('meta[property="og:image"]').content);
  const png = readFileSync(join(dist, "og.png"));
  assert(png.readUInt32BE(16) === 1200 && png.readUInt32BE(20) === 630, "og.png が 1200x630 でない");
  assert(og.endsWith("/og.png"), "og:image の道");
});

await kb("404(深い場所の見つからない URL。道が壊れない、リンクで戻れる)", "components/nope/deeper/missing.html", async (page) => {
  assert((await page.locator("h1").textContent()) === "Page not found", "404 の見出しが出ない");
  const css = await page.evaluate(() => getComputedStyle(document.body).fontSize);
  assert(css === "16px" || parseFloat(css) > 0, "CSS が読めていない");
  assert((await page.locator(".docs-nav a").count()) > 20, "サイドメニューが出ない");
  await page.getByRole("link", { name: "Components", exact: true }).last().click();
  await page.waitForURL(/\/a\/b\/components\.html/);
});

await kb("404(検索が深い場所でも開く)", "components/nope/deeper/missing.html", async (page) => {
  await page.keyboard.press("Control+k");
  await page.locator("#docs-sd").waitFor({ state: "visible" });
  await page.getByRole("combobox", { name: "Search" }).fill("Dialog");
  await page.getByRole("option").first().waitFor({ state: "visible" });
});

await kb("トップ(サイドメニューが無い、上のバーの 6 つのリンク、トップのレイアウト)", "index.html", async (page) => {
  assert((await page.locator(".docs-nav").count()) === 0, "トップにサイドメニューが出ている");
  const bar = page.getByRole("navigation", { name: "Main" });
  for (const n of ["Docs", "Components", "Icons", "Templates", "Changelog"]) assert((await bar.getByRole("link", { name: n, exact: true }).count()) === 1, "上のバーに " + n + " が無い");
  assert((await page.locator(".docs-top .docs-gh").count()) === 1, "上のバーに GitHub が無い");
  assert((await page.getByRole("link", { name: "Get started" }).count()) === 1 && (await page.getByRole("link", { name: "Browse components" }).count()) >= 1, "Get started と Browse components が無い");
  assert((await page.locator("h1").textContent()).length > 10, "h1 が無い");
  assert((await page.locator(".cp").count()) >= 6, "動く部品の格子が少ない");
  assert((await page.locator(".features-list li").count()) === 4, "特長が 4 つでない");
  await bar.getByRole("link", { name: "Docs", exact: true }).click();
  await page.waitForURL(/getting-started\/install\.html/);
  assert((await page.locator('.docs-topnav a[aria-current]').textContent()) === "Docs", "今いる所の印が Docs に付かない");
});

await kb("トップの動く見本(主の色、角丸、密度、ダーク、範囲、タブ、並べ替え、部品の格子)", "index.html", async (page) => {
  const btn = page.getByRole("button", { name: "Export", exact: true });
  const props = () => btn.evaluate((el) => { const cs = getComputedStyle(el); return { bg: cs.backgroundColor, r: cs.borderTopLeftRadius, h: el.getBoundingClientRect().height }; });
  const before = await props();
  assert(before.r === "8px", "既定の Button の角丸が 8px でない: " + before.r);
  await page.getByRole("button", { name: "Blue" }).click();
  await page.waitForTimeout(400); // 色の変わり目の動きが終わるまで
  const blue = await props();
  assert(blue.bg !== before.bg, "主の色を変えても Button の色が変わらない");
  await page.getByRole("button", { name: "Large" }).click();
  assert((await props()).r === "12px", "角丸を Large にしても Button が 12px にならない");
  await page.getByRole("button", { name: "None" }).click();
  assert((await props()).r === "0px", "角丸を None にしても Button が 0px にならない");
  const cardR = await page.locator(".hl-stage .ki-stat").first().evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
  assert(cardR === "0px", "角丸 None で Stat が角丸のまま: " + cardR);
  await page.getByRole("button", { name: "Medium" }).click();
  const tall = (await page.locator(".hl-stage").boundingBox()).height;
  await page.getByRole("button", { name: "Comfortable" }).click();
  assert((await page.locator(".hl-stage").boundingBox()).height > tall, "密度を変えても画面が広がらない");
  const total = () => page.locator(".hl-stage .ki-stat").first().textContent();
  const t0 = await total();
  await page.getByRole("combobox", { name: "Range" }).click();
  await page.getByRole("option", { name: "Last 7 days" }).click();
  assert((await total()) !== t0, "範囲を変えても合計が変わらない");
  await page.getByRole("tab", { name: "Recent" }).click();
  const names = () => page.locator(".hl-stage tbody tr td:nth-child(1)").allTextContents();
  const n0 = await names();
  await page.getByRole("button", { name: /Name/ }).click();
  assert(JSON.stringify(await names()) !== JSON.stringify(n0), "並べ替えても行の順が変わらない");
  await page.getByRole("switch", { name: "Dark" }).click();
  assert((await page.evaluate(() => document.documentElement.dataset.theme)) === "dark", "Dark で表示がダークにならない");
  await page.locator(".cp").filter({ hasText: "Checkbox" }).getByRole("checkbox").first().click();
  await page.locator(".cp").filter({ hasText: "Tabs" }).getByRole("tab").nth(1).click();
});

await kb("部品の一覧(カテゴリごとの触れる見本、Code でコードを開いてコピー)", "components.html", async (page) => {
  assert((await page.locator(".cp").count()) === 64, "カードが 64 枚でない");
  assert((await page.locator("main section h2").count()) === 7, "カテゴリが 7 つでない");
  assert((await page.locator(".cp-fit").count()) === 64, "見本が 64 個でない");
  // 見本は触れる: Switch を押すと切り替わる
  const sw = page.locator(".cp").filter({ has: page.locator(".cp-link", { hasText: /^Switch$/ }) }).locator('[role="switch"]').first();
  await sw.scrollIntoViewIfNeeded();
  const before = await sw.getAttribute("aria-checked");
  await sw.click();
  assert((await sw.getAttribute("aria-checked")) !== before, "見本の Switch が切り替わらない");
  const card = page.locator(".cp").filter({ has: page.locator(".cp-link", { hasText: /^Button$/ }) });
  await card.getByRole("button", { name: "Code for Button" }).click();
  const dlg = page.locator("#cp-dialog");
  await dlg.waitFor({ state: "visible" });
  assert((await page.locator("#cp-code").textContent()).includes("<Button"), "React のコードが出ない");
  await dlg.getByRole("tab", { name: "HTML" }).click();
  assert((await page.locator("#cp-code").textContent()).includes("ki-button"), "HTML のコードが出ない");
  await dlg.getByRole("button", { name: "Copy" }).click();
  assert((await page.evaluate(() => navigator.clipboard.readText())).includes("ki-button"), "コードがコピーされない");
  await page.keyboard.press("Escape");
  await dlg.waitFor({ state: "hidden" });
  assert(await page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Code for Button"), "閉じた後に focus が Code のボタンへ戻らない");
  await page.locator(".cp-link", { hasText: /^Card$/ }).click();
  await page.waitForURL(/components\/card\.html/);
});

// 表の行の並べ替え(マウス、指、キーボード)。デモ Reorderable の 4 行(項目 A から D)を使う
const reorderDemo = (page) => page.locator(".demo").filter({ has: page.getByRole("region", { name: "並べ替えできる項目の一覧" }) });
const rowNames = (page) => reorderDemo(page).locator("tbody tr td:nth-child(2)").allTextContents();
const handleOf = (page, name) => reorderDemo(page).getByRole("button", { name: new RegExp(name + " を並べ替える") });
const center = async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };

await kb("表の行の並べ替え(マウス、キーボード、Esc、aria-live)", "components/table.html", async (page) => {
  const demo = reorderDemo(page);
  await demo.scrollIntoViewIfNeeded();
  assert(JSON.stringify(await rowNames(page)) === JSON.stringify(["項目 A", "項目 B", "項目 C", "項目 D"]), "最初の順が違う: " + (await rowNames(page)));
  const h = await handleOf(page, "項目 A").boundingBox();
  assert(h.width >= 44 && h.height >= 44, "掴む所が 44px 未満: " + h.width + "x" + h.height);
  assert((await handleOf(page, "項目 A").evaluate((el) => getComputedStyle(el).touchAction)) === "none", "掴む所の touch-action が none でない");
  assert((await demo.locator("tbody tr:nth-child(1) td:nth-child(2)").evaluate((el) => getComputedStyle(el).touchAction)) !== "none", "表のほかの所まで touch-action: none");
  // マウス: 項目 A を、項目 C の下へ
  const from = await center(handleOf(page, "項目 A"));
  const c = await demo.locator("tbody tr:nth-child(3)").boundingBox();
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 20, { steps: 3 });
  await page.mouse.move(from.x, c.y + c.height - 4, { steps: 6 });
  assert((await demo.locator("tr[data-dragging]").count()) === 1, "掴んでいる行に印が付かない");
  assert((await demo.locator("tr[data-shift]").count()) === 2, "間の行がずれない(項目 B と C がずれるはず)");
  const gapTop = await demo.locator("tbody tr:nth-child(1)").boundingBox();
  const shifted = await demo.locator("tr[data-shift]").first().boundingBox();
  assert(shifted.y < gapTop.y + gapTop.height + 1, "ずれた行が最初の行の下に来ない(空きが落とす所へ動いていない)");
  assert((await demo.locator("tr[data-dragging]").evaluate((el) => getComputedStyle(el).filter)) !== "none", "持ち上げた行に影が無い");
  await page.mouse.up();
  assert(JSON.stringify(await rowNames(page)) === JSON.stringify(["項目 B", "項目 C", "項目 A", "項目 D"]), "マウスで動かした後の順が違う: " + (await rowNames(page)));
  assert((await demo.locator("tr[data-dragging], tr[data-shift]").count()) === 0, "終わっても印が残る");
  assert((await demo.getByRole("status").filter({ hasText: "移した" }).textContent()).includes("1 行目から 3 行目へ移した"), "aria-live の文が違う");
  // Esc でやめる(マウス)
  const f2 = await center(handleOf(page, "項目 D"));
  await page.mouse.move(f2.x, f2.y); await page.mouse.down(); await page.mouse.move(f2.x, f2.y - 100, { steps: 5 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert(JSON.stringify(await rowNames(page)) === JSON.stringify(["項目 B", "項目 C", "項目 A", "項目 D"]), "Esc でやめても順が変わった");
  // キーボード: 項目 D を Space で持ち上げ、上へ 3 つ、Space で置く
  await handleOf(page, "項目 D").focus();
  await page.keyboard.press("Space");
  assert((await handleOf(page, "項目 D").getAttribute("aria-pressed")) === "true", "持ち上げても aria-pressed にならない");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowUp");
  assert(((await handleOf(page, "項目 D").getAttribute("aria-label")) ?? "").includes("1 行目"), "動かしても掴む所の名前の行番号が変わらない");
  assert(JSON.stringify(await rowNames(page)) === JSON.stringify(["項目 D", "項目 B", "項目 C", "項目 A"]), "矢印で動かしている間の見た目の順が違う: " + (await rowNames(page)));
  assert(await handleOf(page, "項目 D").evaluate((el) => document.activeElement === el), "動かしても focus が掴む所から外れる");
  await page.keyboard.press("Space");
  await page.waitForTimeout(50);
  assert(JSON.stringify(await rowNames(page)) === JSON.stringify(["項目 D", "項目 B", "項目 C", "項目 A"]), "置いた後の順が違う");
  assert(await handleOf(page, "項目 D").evaluate((el) => document.activeElement === el), "置いた後に focus が掴む所へ戻らない");
  assert((await demo.getByRole("status").filter({ hasText: "移した" }).textContent()).includes("4 行目から 1 行目へ移した"), "キーボードの aria-live の文が違う: " + (await demo.getByRole("status").allTextContents()));
  // Enter で置く、Esc で戻す
  await page.keyboard.press("Space"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
  assert(JSON.stringify(await rowNames(page)) === JSON.stringify(["項目 B", "項目 D", "項目 C", "項目 A"]), "Enter で置けない: " + (await rowNames(page)));
  await page.keyboard.press("Space"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Escape");
  assert(JSON.stringify(await rowNames(page)) === JSON.stringify(["項目 B", "項目 D", "項目 C", "項目 A"]), "Esc で戻らない: " + (await rowNames(page)));
  assert((await demo.getByRole("status").filter({ hasText: "戻した" }).count()) === 1, "戻したことが伝わらない");
});

await kb("表の行の並べ替え(390px、指。掴む所だけで動き、ほかはスクロールできる)", "components/table.html", async (page) => {
  const demo = reorderDemo(page);
  await demo.scrollIntoViewIfNeeded();
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, p) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [{ x: p.x, y: p.y, id: 1 }] : [] });
  const from = await center(handleOf(page, "項目 A"));
  const b = await demo.locator("tbody tr:nth-child(2)").boundingBox();
  const sy = await page.evaluate(() => scrollY);
  await touch("touchStart", from);
  for (let i = 1; i <= 8; i++) await touch("touchMove", { x: from.x, y: from.y + ((b.y + b.height - 4 - from.y) * i) / 8 });
  assert((await page.evaluate(() => scrollY)) === sy, "掴む所を動かしている間に、画面がスクロールした");
  await touch("touchEnd");
  assert(JSON.stringify(await rowNames(page)) === JSON.stringify(["項目 B", "項目 A", "項目 C", "項目 D"]), "指で動かした後の順が違う: " + (await rowNames(page)));
  // 表の本体をなぞると、画面がスクロールする(掴む所と取り合わない)
  const cell = await center(demo.locator("tbody tr:nth-child(3) td:nth-child(2)"));
  await touch("touchStart", cell);
  for (let i = 1; i <= 8; i++) await touch("touchMove", { x: cell.x, y: cell.y - i * 25 });
  await touch("touchEnd");
  await page.waitForTimeout(100);
  assert((await page.evaluate(() => scrollY)) > sy, "表の本体をなぞっても画面がスクロールしない");
  assert(JSON.stringify(await rowNames(page)) === JSON.stringify(["項目 B", "項目 A", "項目 C", "項目 D"]), "本体をなぞって行が動いた");
}, { width: 390, height: 844 }, { hasTouch: true, isMobile: true });

await kb("文書の規則が見本に漏れない(入れ子の表に data-label を付けない、見本の題の余白と線)", "components/table.html", async (page) => {
  assert((await page.locator(".states-table .ki-table td[data-label], .states-table .ki-table tr[data-stack]").count()) === 0, "見本の中の表に data-label が付いた");
  const disp = await page.locator(".states-table .ki-table tbody td").first().evaluate((el) => getComputedStyle(el).display);
  assert(disp === "table-cell", "見本の中の表のセルが塊に組み替えられた: " + disp);
  const heads = await page.locator(".states-table .ki-table thead th").first().evaluate((el) => getComputedStyle(el).verticalAlign);
  assert(heads !== "top", "文書の表の vertical-align: top が見本の表に効いている");
}, { width: 390, height: 844 });
for (const [path, sel, what] of [["components/app-bar.html", ".demo .ki-appbar__title", "AppBar"], ["components/card.html", ".demo .ki-card__title", "Card"], ["templates/dashboard.html", ".tpl .ki-appbar__title, .tpl .ki-card__title", "ダッシュボード"]]) {
  await kb(`見本の題に文書の見出しの規則が効かない(${what})`, path, async (page) => {
    const n = await page.locator(sel).count();
    assert(n > 0, "題が見つからない: " + sel);
    const bad = await page.locator(sel).evaluateAll((els) => els.map((el) => { const s = getComputedStyle(el); return { mt: s.marginTop, bt: s.borderTopWidth, pt: s.paddingTop }; }).filter((x) => x.mt !== "0px" || x.bt !== "0px" || x.pt !== "0px"));
    assert(bad.length === 0, "題の上の余白か線が 0 でない: " + JSON.stringify(bad[0]));
  });
}
for (const w of [360, 390]) {
  await kb(`ダッシュボードの AppBar が ${w}px で 1 段(Stat は崩れない)`, "templates/dashboard.html", async (page) => {
    const h = (await page.locator(".tpl .ki-appbar").boundingBox()).height;
    assert(h < 70, "AppBar が折れている: " + h + "px");
    const w2 = await page.locator(".tpl .ki-stat").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
    assert(w2.length === 4, "Stat が 4 つでない");
  }, { width: w, height: 800 });
}
await kb("ダッシュボードの Stat が iPad 縦で 3+1 にならない", "templates/dashboard.html", async (page) => {
  const tops = await page.locator(".tpl .ki-stat").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  const rows = new Set(tops).size;
  assert(rows === 2 || rows === 1, "Stat が 3+1 などに分かれた: " + tops);
}, { width: 820, height: 1180 });

await kb("Table の Error と Empty が 360px で重ならない", "components/table.html", async (page) => {
  const st = page.locator(".ki-table__state");
  const n = await st.count();
  assert(n >= 2, "状態のセルが無い");
  for (let i = 0; i < n; i++) {
    const cell = st.nth(i);
    await cell.scrollIntoViewIfNeeded();
    const ws = await cell.evaluate((el) => getComputedStyle(el).whiteSpace);
    assert(ws === "normal", "状態のセルが折り返さない: " + ws);
    const btn = cell.getByRole("button");
    if (await btn.count()) {
      const text = cell.locator(".ki-alert__body, [class*='ki-alert'] > :not(button)").first();
      const bb = await btn.first().boundingBox();
      const tb = await cell.locator("p, span, div").filter({ hasText: /読み込めなかった|行がない|項目がない/ }).last().boundingBox();
      assert(!tb || tb.x + tb.width <= bb.x + 1 || tb.y + tb.height <= bb.y + 1 || bb.y + bb.height <= tb.y + 1, `文が「再試行」の下に潜る: 文の右端 ${Math.round(tb.x + tb.width)}、ボタンの左端 ${Math.round(bb.x)}`);
    }
  }
}, { width: 360, height: 740 });

await kb("グラデーションの見た目(選んだ所だけ、flat の既定は変わらない、Theme で切り替え)", "components/button.html", async (page) => {
  const bg = (loc) => loc.evaluate((el) => getComputedStyle(el).backgroundImage);
  const look = page.locator('[data-ki-look="gradient"]').first();
  await look.waitFor({ state: "attached" });
  const g = await bg(look.locator(".ki-button[data-variant=primary]").first());
  assert(g.includes("linear-gradient"), `gradient の主のボタンにグラデーションが無い: ${g}`);
  const s = await bg(look.locator(".ki-button[data-variant=secondary]").first());
  assert(s === "none", `gradient でもセカンダリは平らのはず: ${s}`);
  const sw = await bg(look.locator(".ki-switch").first());
  assert(sw.includes("linear-gradient"), `入れた Switch にグラデーションが無い: ${sw}`);
  const bar = await bg(look.locator(".ki-progress__bar").first());
  assert(bar.includes("linear-gradient"), `Progress の線にグラデーションが無い: ${bar}`);
  const flat = await page.locator(".ki-button[data-variant=primary]:not([data-ki-look] *)").first().evaluate((el) => getComputedStyle(el).backgroundImage);
  assert(flat === "none", `既定(flat)の主のボタンにグラデーションが掛かっている: ${flat}`);
  // ダークでも掛かり、終わりの色が主の色と違う
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  const d = await bg(look.locator(".ki-button[data-variant=primary]").first());
  assert(d.includes("linear-gradient") && d !== g, `ダークでグラデーションが変わらない: ${d}`);
  await page.goto(page.url().replace(/components\/button\.html.*$/, "customization/theme.html"));
  await page.getByRole("button", { name: "gradient" }).click();
  const pane = page.locator('.tc-pane[data-ki-look="gradient"]').first();
  await pane.waitFor({ state: "attached" });
  const pb = await bg(pane.locator(".ki-button[data-variant=primary]").first());
  assert(pb.includes("linear-gradient"), `Theme の見本の主のボタンにグラデーションが無い: ${pb}`);
  assert(await page.getByText("グラデーションの終わりの色の上の文字").count() === 2, "コントラストの表に、グラデーションの行がライトとダークの 2 つ無い");
});

await kb("角丸の段(小 4px、ボタンと入力 8px、面 12px、Chip は丸)", "components/chip.html", async (page) => {
  const v = await page.evaluate(() => { const s = getComputedStyle(document.documentElement); return [1, 2, 3].map((n) => s.getPropertyValue("--radius-" + n).trim()).concat(s.getPropertyValue("--radius-pill").trim()); });
  assert(v.slice(0, 3).join() === "4px,8px,12px" && v[3] === "999px", "角丸のトークンが違う: " + v);
  const chip = await page.locator(".ki-chip").first().evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
  assert(chip === "999px", "Chip が丸くない: " + chip);
});

await kb("ダークとライトの切り替え", "index.html", async (page) => {
  const t = page.locator("#theme-toggle");
  const seen = new Set();
  for (let i = 0; i < 3; i++) { await t.click(); seen.add(await page.evaluate(() => document.documentElement.dataset.theme ?? "auto")); }
  assert(seen.has("dark") && seen.has("light"), "ライトとダークの両方に切り替わらない: " + [...seen].join(","));
});

await kb("テーマを試す所(色を変えると比が変わる、警告、書き出し)", "customization/theme.html", async (page) => {
  const table = page.locator('[data-testid="contrast"]');
  const first = await table.textContent();
  assert(first.includes("5.77:1") || /\d\.\d\d:1/.test(first), "初めの比が出ない");
  assert(!(await table.textContent()).includes("未満"), "ブランドの色で警告が出ている");
  await page.getByRole("button", { name: "Yellow" }).click();
  assert((await table.textContent()).includes("未満"), "薄い黄で警告が出ない");
  assert((await page.getByText("4.5:1 未満", { exact: false }).count()) > 0, "警告の文が出ない");
  const code = await page.locator("#tc-code ~ .ki-code").first().textContent().catch(() => "");
  const all = await page.locator(".tc").textContent();
  assert(all.includes("--color-primary: oklch("), "書き出しの CSS に主の色が入らない");
  await page.getByLabel("Color value").fill("#2358B0");
  assert(!(await table.textContent()).includes("未満"), "青で警告が残る");
  await page.getByRole("button", { name: "Brand", exact: true }).click();
  await page.locator("#tc-radius").fill("8");
  assert((await page.locator(".tc").textContent()).includes("--radius-2: 8px"), "角丸が書き出しに出ない");
});

await kb("アイコン(探す、太さ、写す)", "icons.html", async (page) => {
  const count = async () => page.locator(".ib-tile").count();
  const all = await count();
  assert(all > 100, "アイコンが出ない");
  await page.getByLabel("Search by name", { exact: true }).fill("calendar");
  const n = await count();
  assert(n >= 1 && n < all, "探しても絞られない");
  await page.getByRole("button", { name: "bold" }).click();
  await page.locator(".ib-tile").first().click();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert(clip.startsWith("import {") && clip.includes("knowidea-icons/react"), "import の行が写っていない: " + clip);
  await page.getByRole("button", { name: "Copy SVG" }).click();
  const svg = await page.evaluate(() => navigator.clipboard.readText());
  assert(svg.startsWith("<svg"), "SVG が写っていない");
  await page.getByLabel("Search by name", { exact: true }).fill("zzzz");
  assert((await count()) === 0, "合わない語で 0 件にならない");
});

await kb("「コードを見る」と写す(部品のページ)", "components/button.html", async (page) => {
  const d = page.locator("details.demo-code").first();
  await d.locator("summary").focus();
  await press(page, "Enter");
  assert(await d.evaluate((el) => el.open), "コードを見るが開かない");
  await d.getByRole("button", { name: /写す|コピー/ }).first().click();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  const shown = await d.locator("pre").first().textContent();
  const norm = (t) => t.replace(/[\s\u200b]/g, "");
  assert(norm(clip) === norm(shown) && clip.includes("Button"), "コピーした文字が表示と違う");
});

await kb("見本の画面(ダッシュボード: 表で選んでアーカイブ、元に戻す)", "templates/dashboard.html", async (page) => {
  const bar = page.getByRole("button", { name: "アーカイブする" });
  assert(await bar.isDisabled(), "選ぶ前にアーカイブできる");
  await page.getByRole("checkbox", { name: "項目 A を選択" }).click();
  assert(!(await bar.isDisabled()), "選んでもアーカイブできない");
  await bar.click();
  assert((await page.getByRole("checkbox", { name: "項目 A を選択" }).count()) === 0, "アーカイブしても行が消えない");
  await page.getByRole("button", { name: "元に戻す" }).click();
  assert((await page.getByRole("checkbox", { name: "項目 A を選択" }).count()) === 1, "元に戻しても行が戻らない");
});

// DiffView。デモ Basic(auto)、Comment(auto で一言)、Collapsed
const diffLayout = (page) => page.locator("#demo-basic ~ astro-island .demo .ki-diff").first().getAttribute("data-layout");
await kb("DiffView(PC の幅は左右、行の中の印、ファイルを閉じる)", "components/diff-view.html", async (page) => {
  assert((await diffLayout(page)) === "split", "1280px で左右に並ばない");
  const basic = page.locator("#demo-basic ~ astro-island .demo .ki-diff").first();
  const pair = basic.locator(".ki-diff__pair").nth(1);
  const l = await pair.locator('[data-side="left"]').boundingBox();
  const r = await pair.locator('[data-side="right"]').boundingBox();
  assert(l && r && r.x >= l.x + l.width - 1 && Math.abs(l.y - r.y) < 1, "前と後が左右に並んでいない");
  assert((await pair.locator('[data-side="left"] .ki-diff__sign').textContent()) === "−", "消した行に − の印が無い");
  assert((await pair.locator('[data-side="right"] .ki-diff__word').textContent()) === "n", "行の中で変わった所の印が違う");
  // 左右の形でも、対になった消した行に一言を付けられる
  const comment = page.locator("#demo-comment ~ astro-island .demo").first();
  assert((await comment.locator(".ki-diff").getAttribute("data-layout")) === "split", "一言のデモが 1280px で左右に並ばない");
  // 折り返した行でも、番号は中身の 1 行目にそろう
  const gap = await comment.getByRole("button", { name: "src/total.ts の消した 3 行目に一言を付ける" }).evaluate((el) => {
    const top = (node) => { const r = document.createRange(); r.selectNodeContents(node); return r.getClientRects()[0].top; };
    return Math.abs(top(el) - top(el.parentElement.querySelector(".ki-diff__code")));
  });
  assert(gap <= 2, `左右の形で、番号が中身の 1 行目から ${gap}px ずれている`);
  await comment.getByRole("button", { name: "src/total.ts の消した 3 行目に一言を付ける" }).click();
  assert((await comment.locator(".ki-diff__after textarea").count()) === 1, "左右の形で、消した行に一言を付けられない");
  await comment.getByRole("button", { name: "やめる" }).click();
  const file = basic.locator("details").first();
  await file.locator("summary").focus();
  await press(page, "Enter");
  assert(!(await file.evaluate((el) => el.open)), "Enter でファイルが閉じない");
  await page.setViewportSize({ width: 800, height: 800 });
  await page.waitForTimeout(150);
  assert((await diffLayout(page)) === "unified", "800px で 1 列にならない");
});
await kb("DiffView(390px は 1 列、はみ出さない、一言を付ける)", "components/diff-view.html", async (page) => {
  assert((await diffLayout(page)) === "unified", "390px で 1 列にならない");
  const demo = page.locator("#demo-comment ~ astro-island .demo").first();
  const btn = demo.getByRole("button", { name: "src/total.ts の 5 行目に一言を付ける" });
  const box = await btn.boundingBox();
  assert(box && box.height >= 44, `一言を付けるボタンの高さが ${box?.height}px`);
  const names = await demo.locator(".ki-diff__comment").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  assert(new Set(names).size === names.length, "一言を付けるボタンの名前が重なっている");
  assert((await demo.locator(".ki-diff__comment").evaluateAll((els) => els.filter((el) => !el.textContent.trim()).length)) === 0, "番号の無いボタンがある");
  // 指で触る端末でも、行の中身は 1 つの流れのまま(印の所で列に割れない)
  const marked = demo.locator(".ki-diff__line:has(.ki-diff__word) .ki-diff__code").first();
  assert((await marked.evaluate((el) => getComputedStyle(el).display)) !== "flex", "指で触る端末で、行の中身が横並びの箱に割れる");
  assert(await page.evaluate(() => matchMedia("(pointer: coarse)").matches), "指で触る端末として開けていない");
  await btn.click();
  await demo.locator("textarea").fill("負の数は入らない。");
  await demo.getByRole("button", { name: "付ける", exact: true }).click();
  assert((await demo.locator(".ki-diff__after").filter({ hasText: "負の数は入らない。" }).count()) === 1, "付けた一言が行の下に出ない");
  assert((await demo.locator("textarea").count()) === 0, "付けた後も書く欄が残る");
}, { width: 390, height: 844 }, { hasTouch: true });

// CodeEditor。打つ、色分け、書き間違い、候補、外へ出る、読むだけ
const editor = (page, fn) => page.locator(`#demo-${fn} ~ astro-island .demo`).first();
await kb("CodeEditor(打つ、色分け、書き間違いの下線、候補、Esc の後の Tab、読むだけ)", "components/code-editor.html", async (page) => {
  const basic = editor(page, "basic");
  await basic.locator(".cm-content").waitFor();
  const content = basic.getByRole("textbox", { name: "src/total.ts" });
  assert((await basic.locator(".ki-editor__fallback").count()) === 0, "動き出した後も、仮の中身が残る");
  const before = await basic.locator(".ki-editor-demo__count").textContent();
  await content.click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("// memo");
  assert((await basic.locator(".ki-editor-demo__count").textContent()) !== before, "打っても onChange が呼ばれない");
  const colors = await basic.locator(".cm-content").evaluate((el) => {
    const c = (sel) => { const n = el.querySelector(sel); return n ? getComputedStyle(n).color : null; };
    return { text: getComputedStyle(el).color, keyword: c(".tok-keyword"), comment: c(".tok-comment") };
  });
  assert(colors.keyword && colors.keyword !== colors.text, "予約語に色が付かない");
  assert(colors.comment && colors.comment !== colors.text, "打ったコメントに色が付かない");
  // Tab は字下げ。Esc の後の Tab で外へ出る
  await page.keyboard.press("Tab");
  assert(await inside(page, "#demo-basic ~ astro-island .ki-editor"), "Tab で外へ出てしまう(字下げにならない)");
  await press(page, "Escape");
  await press(page, "Tab");
  assert(!(await inside(page, "#demo-basic ~ astro-island .ki-editor")), "Esc の後の Tab で外へ出られない");

  const diag = editor(page, "diagnostics");
  assert((await diag.locator(".cm-lintRange-error").count()) === 2, "書き間違いの下線が 2 つ出ない");
  const line = await diag.locator(".cm-lintRange-error").first().evaluate((el) => getComputedStyle(el).textDecorationLine);
  assert(line.includes("underline"), "書き間違いが下線で示されない");
  await diag.getByRole("textbox", { name: "src/count.ts" }).click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("const count = 3;");
  await page.waitForTimeout(200);
  assert((await diag.locator(".cm-lintRange-error").count()) === 0, "直しても下線が消えない");
  assert((await diag.locator("p[role=status]").textContent()) === "書き間違いは無い", "直した後の知らせが違う");

  const comp = editor(page, "completion");
  await comp.getByRole("textbox", { name: "src/App.tsx" }).click();
  await page.keyboard.press("Control+Home");
  for (let i = 0; i < 9; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.type("Ba");
  await comp.locator(".cm-tooltip-autocomplete").waitFor();
  assert((await comp.locator(".cm-tooltip-autocomplete li").first().textContent()).startsWith("Badge"), "候補の頭が Badge でない");
  await press(page, "Enter");
  assert((await comp.locator(".cm-line").first().textContent()) === 'import { Badge } from "knowidea-ui";', "候補を選んでも入らない");

  // キーで、カーソルの所の説明を出す。Esc で消える
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Control+Shift+Space");
  await comp.locator(".ki-editor__hover").waitFor();
  assert((await comp.locator(".ki-editor__hover").textContent()) === "Badge: 短い印", "キーで出した説明が違う");
  assert((await comp.locator('.ki-editor > [role="status"]').textContent()) === "Badge: 短い印", "キーで出した説明が読み上げに伝わらない");
  await press(page, "Escape");
  assert((await comp.locator(".ki-editor__hover").count()) === 0, "Esc で説明が消えない");

  // 外からファイルを替える。書き換えた事にならず、元に戻しても前のファイルの中身にならない
  const fl = editor(page, "files");
  await fl.getByRole("textbox", { name: "src/total.ts" }).waitFor();
  await fl.getByRole("button", { name: "README.md" }).click();
  const md = fl.getByRole("textbox", { name: "README.md" });
  await md.waitFor();
  assert((await fl.getByRole("textbox").count()) === 1, "ファイルを替えた後、欄の名前が前のまま残る");
  assert((await fl.locator("p[role=status]").textContent()) === "書き換えていない", "ファイルを替えただけで onChange が呼ばれる");
  await md.click();
  await page.keyboard.press("Control+z");
  assert((await fl.locator(".cm-line").first().textContent()) === "# total", "元に戻すと、前のファイルの中身になる");
  assert((await fl.locator(".cm-content .tok-heading").count()) > 0, "ファイルを替えた後、言語が当たらない");
  await page.keyboard.type("x");
  assert((await fl.locator("p[role=status]").textContent()) === "書き換えた", "替えた後に打っても onChange が呼ばれない");

  const ro = editor(page, "readonly");
  const roBox = ro.getByRole("textbox", { name: "src/total.ts(読むだけ)" });
  assert((await roBox.getAttribute("aria-readonly")) === "true", "読むだけの欄に aria-readonly が無い");
  const roText = await ro.locator(".cm-content").textContent();
  await roBox.click();
  await page.keyboard.type("x");
  assert((await ro.locator(".cm-content").textContent()) === roText, "読むだけなのに打てる");
  const h = await ro.locator(".cm-editor").boundingBox();
  assert(h && Math.abs(h.height - 128) < 2, `height を渡しても高さが ${h?.height}px`);
});
await kb("CodeEditor(390px は折り返す、はみ出さない、字は 16px)", "components/code-editor.html", async (page) => {
  const basic = editor(page, "basic");
  await basic.locator(".cm-content").waitFor();
  assert((await basic.locator(".cm-content.cm-lineWrapping").count()) === 1, "390px で折り返さない");
  assert(!(await basic.locator(".cm-foldGutter").isVisible()), "指で触る端末で、44px に届かない折り畳みの印が出ている");
  assert((await basic.locator(".cm-editor").evaluate((el) => getComputedStyle(el).fontSize)) === "16px", "指で触る端末で字が 16px でない");
  const over = await basic.locator(".cm-scroller").evaluate((el) => el.scrollWidth - el.clientWidth);
  assert(over <= 1, `エディタの中が横に ${over}px はみ出す`);
  assert((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, "ページが横にはみ出す");
}, { width: 390, height: 844 }, { hasTouch: true });

// ListDetail。390px は 1 列で片方、1280px は 2 列
await kb("ListDetail(390px は一覧 → 詳細 → 一覧へ戻る)", "components/list-detail.html", async (page) => {
  const demo = page.locator("#demo-basic ~ astro-island .demo").first();
  const list = demo.locator(".ki-listdetail__list");
  const detail = demo.locator(".ki-listdetail__detail");
  assert((await list.isVisible()) && !(await detail.isVisible()), "始めに一覧だけが出ていない");
  await demo.getByRole("link", { name: "色の検査" }).click();
  assert(!(await list.isVisible()) && (await detail.isVisible()), "行を押しても詳細に移らない");
  assert((await detail.getByRole("heading", { name: "色の検査" }).count()) === 1, "詳細の中身が違う");
  await detail.getByRole("button", { name: "一覧へ戻る" }).click();
  assert((await list.isVisible()) && !(await detail.isVisible()), "一覧へ戻らない");
}, { width: 390, height: 844 }, { hasTouch: true });
await kb("ListDetail(1280px は 2 列、戻るボタンは出ない)", "components/list-detail.html", async (page) => {
  const demo = page.locator("#demo-basic ~ astro-island .demo").first();
  const l = await demo.locator(".ki-listdetail__list").boundingBox();
  const d = await demo.locator(".ki-listdetail__detail").boundingBox();
  assert(l && d && d.x >= l.x + l.width, "一覧と詳細が左右に並んでいない");
  await demo.getByRole("link", { name: "アイコンの整理" }).click();
  assert((await demo.locator(".ki-listdetail__detail").getByRole("heading", { name: "アイコンの整理" }).count()) === 1, "行を押しても詳細が替わらない");
  assert(!(await demo.getByRole("button", { name: "一覧へ戻る" }).isVisible()), "2 列で戻るボタンが出ている");
  const empty = page.locator("#demo-unselected ~ astro-island .demo").first();
  assert(await empty.locator(".ki-listdetail__detail").getByText("仕事を選ぶ").isVisible(), "何も選んでいない時の面が出ない");
});

// AppShell。切り替えは幅で片方だけ
await kb("AppShell(1280px は左、800px は下)", "components/app-shell.html", async (page) => {
  const demo = page.locator("#demo-basic ~ astro-island .demo").first();
  const side = demo.locator(".ki-shell__side");
  const bottom = demo.locator(".ki-shell__bottom");
  assert((await side.isVisible()) && !(await bottom.isVisible()), "1280px で左の切り替えだけが出ていない");
  assert((await demo.getByRole("navigation", { name: "画面の切り替え" }).count()) === 1, "読み上げに切り替えが 2 つ出る");
  assert((await demo.locator('[aria-current="page"]:visible').count()) === 1, "今いる所の印が 1 つでない");
  await page.setViewportSize({ width: 800, height: 800 });
  await page.waitForTimeout(150);
  assert(!(await side.isVisible()) && (await bottom.isVisible()), "800px で下の切り替えだけが出ていない");
  assert((await demo.getByRole("main").count()) === 1, "中身が main に入っていない");
  // bottomItems を渡さない時は、下にも items と同じ物が出る
  assert((await bottom.getByRole("link").count()) === 4, "bottomItems が無い時に下が items と同じでない");
  assert((await bottom.locator('[aria-current="page"]').getByText("ホーム").count()) === 1, "下で今いる所が「ホーム」でない");
});

// AppShell。cspNonce を渡すと、中の部品 (ポータルに出る一覧も) が差し込む <style> に nonce が付く。CSP の style-src を nonce で許す画面で断られない
await kb("AppShell(cspNonce を渡すと、Select を開いて差し込まれる <style> に nonce が付く)", "components/app-shell.html", async (page) => {
  const demo = page.locator("#demo-nonce ~ astro-island .demo").first();
  await demo.getByRole("combobox", { name: "通知の間隔" }).click();
  await page.getByRole("option", { name: "毎週" }).waitFor();
  const styles = await page.evaluate(() => [...document.querySelectorAll('style[data-href="base-ui-disable-scrollbar"]')].map((e) => e.nonce || e.getAttribute("nonce") || ""));
  assert(styles.length > 0, "Select を開いても Base UI の <style> が無い");
  assert(styles.every((n) => n === "ki-demo-nonce"), `nonce の無い <style> がある: ${JSON.stringify(styles)}`);
});

const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

// AppShell。brand の href と logo で左上は印付きの名前のリンク。collapsible で左の切り替えをアイコンだけの細い列に閉じ、もう一度押すと開く
await kb("AppShell(collapsible で左を閉じて開く。キーで押せ、aria-expanded と Tooltip で名前が出る。左上の名前はリンク)", "components/app-shell.html", async (page) => {
  const demo = page.locator("#demo-collapsible ~ astro-island .demo").first();
  await demo.scrollIntoViewIfNeeded();
  const side = demo.locator(".ki-shell__side");
  const toggle = side.getByRole("button", { name: "サイドメニュー" });
  const width = async () => (await side.boundingBox()).width;
  const open = await width();
  assert((await toggle.getAttribute("aria-expanded")) === "true", "開いている時に aria-expanded が true でない");
  const brand = side.getByRole("link", { name: "見本のアプリ" });
  assert((await brand.getAttribute("href")) === "#home", "左上の名前が brand の href へのリンクでない");
  assert((await brand.boundingBox()).height >= 43.5, "左上の名前のリンクが 44px 未満");
  assert((await brand.locator(".ki-drawer__logo").count()) === 1, "左上の名前に印が無い");
  // キーで閉じる。focus はボタンに残る
  await toggle.focus();
  await press(page, "Enter");
  await page.waitForTimeout(250);
  assert((await toggle.getAttribute("aria-expanded")) === "false", "Enter で閉じても aria-expanded が false にならない");
  assert(await inside(page, ".ki-drawer__toggle"), "閉じた後に focus が開け閉めのボタンから外れた");
  const shut = await width();
  assert(shut < 80 && shut < open, `閉じても左が細くならない(${open} → ${shut})`);
  assert((await side.locator("[data-collapsed]").count()) + (await side.evaluate((el) => (el.hasAttribute("data-collapsed") ? 1 : 0))) === 1, "閉じた印 data-collapsed が無い");
  // 名前は見せず、aria-label と Tooltip で出す。押せる所は 44px 四方
  const list = side.getByRole("link", { name: "一覧、3 件" });
  assert((await list.count()) === 1, "閉じた項目の名前が aria-label に無い");
  assert(!(await side.getByText("ホーム", { exact: true }).isVisible()), "閉じても項目の名前が見えている");
  for (const box of await side.locator(".ki-drawer__item").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.width, r.height]; }))) {
    assert(box[0] >= 43.5 && box[1] >= 43.5, `閉じた項目が 44px 四方より小さい(${box})`);
  }
  assert((await side.getByRole("link", { name: "見本のアプリ" }).count()) === 1, "閉じた時に左上の印のリンクに名前が無い");
  await press(page, "Tab");
  assert(await inside(page, ".ki-drawer__item"), "閉じた後に Tab で項目へ移れない");
  await page.getByRole("tooltip").or(page.locator(".ki-tooltip")).filter({ hasText: "ホーム" }).first().waitFor({ state: "visible", timeout: 2000 });
  await list.hover();
  await page.locator(".ki-tooltip").filter({ hasText: "一覧" }).first().waitFor({ state: "visible", timeout: 2000 });
  await page.addScriptTag({ content: axeSource });
  const found = await demo.evaluate(async (el) => {
    const r = await window.axe.run(el, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    return r.violations.filter((v) => v.impact === "critical" || v.impact === "serious").map((v) => `${v.id}(${v.nodes.length})`);
  });
  assert(found.length === 0, `閉じた時に axe: ${found.join(", ")}`);
  // Space でもう一度押すと開く
  await toggle.focus();
  await press(page, "Space");
  await page.waitForTimeout(250);
  assert((await toggle.getAttribute("aria-expanded")) === "true", "Space で開いても aria-expanded が true にならない");
  assert(Math.abs((await width()) - open) < 1, "開き直しても元の幅に戻らない");
  assert(await side.getByText("ホーム", { exact: true }).isVisible(), "開き直しても項目の名前が出ない");
  // 左上の名前を押すと href へ移る
  await side.getByRole("link", { name: "見本のアプリ" }).click();
  assert(new URL(page.url()).hash === "#home", "左上の名前を押しても href へ移らない");
  // 既定 (collapsible なし) の見本には開け閉めのボタンが無い
  assert((await page.locator("#demo-basic ~ astro-island .demo").first().getByRole("button", { name: "サイドメニュー" }).count()) === 0, "collapsible を渡さない見本に開け閉めのボタンがある");
});

// AppShell。項目が多い時は、下には主な物と「その他」だけ
await kb("AppShell(8 項目。1280px は左に 8 つ、800px は下に 5 つ)", "components/app-shell.html", async (page) => {
  const demo = page.locator("#demo-many ~ astro-island .demo").first();
  const side = demo.locator(".ki-shell__side");
  const bottom = demo.locator(".ki-shell__bottom");
  assert((await side.getByRole("link").count()) === 8, "左の切り替えに 8 つ出ていない");
  assert((await side.locator('[aria-current="page"]').getByText("記録").count()) === 1, "左で今いる所が「記録」でない");
  await page.setViewportSize({ width: 800, height: 800 });
  await page.waitForTimeout(150);
  assert((await bottom.getByRole("link").count()) === 5, "下の切り替えに 5 つ出ていない");
  assert((await bottom.locator('[aria-current="page"]').getByText("その他").count()) === 1, "下で今いる所が「その他」でない");
  const w = await bottom.evaluate((el) => el.scrollWidth - el.clientWidth);
  assert(w <= 0, "下の切り替えが横にはみ出す");
  // bottomCurrent を省いても、今いる画面が下にあればその項目に印が付く
  const guard = page.locator(".ki-shell__bottom:visible").filter({ has: page.locator('[aria-current="page"]', { hasText: "守り" }) });
  assert((await guard.count()) === 1, "bottomCurrent を省いた時に、下の「守り」に印が付かない");
});

// AppShell。狭い幅で中身が長い時、Tab で移った所が上の AppBar と下の切り替えに隠れない(WCAG 2.2 の 2.4.11)
// 見本の枠 .demo は overflow: hidden で sticky を閉じ込める。使う側の画面と同じく、ページに対して貼り付くように clip に替えて確かめる。見本の中の枠 (demos/app-shell.tsx の frame) も、見た目は hidden と同じ clip にしてある
const shellAt = async (page, id) => {
  const demo = page.locator(`#demo-${id} ~ astro-island .demo`).first();
  await demo.evaluate((el) => { el.style.overflow = "clip"; });
  return demo;
};
await kb("AppShell(360px、長い中身で Tab と Shift+Tab の止まる所が帯に隠れない)", "components/app-shell.html", async (page) => {
  const demo = await shellAt(page, "long");
  await demo.scrollIntoViewIfNeeded();
  const buttons = demo.locator(".ki-shell__main button");
  const n = await buttons.count();
  assert(n >= 12, `見本のボタンが少ない(${n})`);
  // 中心にある物がそのボタンか。違う時は上に重なった物の class を返す
  const hidden = () => page.evaluate(() => {
    const el = document.activeElement;
    if (!(el instanceof HTMLButtonElement)) return null;
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit && (hit === el || el.contains(hit)) ? null : `「${el.textContent}」が ${hit ? hit.closest("[class]")?.className : "画面の外"} に隠れる`;
  });
  await buttons.first().focus();
  for (let i = 1; i < n; i++) {
    await press(page, "Tab");
    assert(await buttons.nth(i).evaluate((el) => el === document.activeElement), `Tab で ${i + 1} 番目のボタンへ移らない`);
    const h = await hidden();
    assert(!h, `Tab: ${h}`);
  }
  for (let i = n - 2; i >= 0; i--) {
    await press(page, "Shift+Tab");
    assert(await buttons.nth(i).evaluate((el) => el === document.activeElement), `Shift+Tab で ${i + 1} 番目のボタンへ戻らない`);
    const h = await hidden();
    assert(!h, `Shift+Tab: ${h}`);
  }
}, { width: 360, height: 780 });

// AppShell。狭い幅の長い中身に、axe の critical と serious が無い(下の切り替えが中身に重ならない、送れる所に Tab で入れる)
await kb("AppShell(360px、長い中身に axe の critical と serious が無い)", "components/app-shell.html", async (page) => {
  await page.addScriptTag({ content: axeSource });
  const bad = [];
  for (const id of ["long", "longtext"]) {
    const demo = await shellAt(page, id);
    await demo.scrollIntoViewIfNeeded();
    const found = await demo.evaluate(async (el) => {
      const r = await window.axe.run(el, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
      return r.violations.filter((v) => v.impact === "critical" || v.impact === "serious").map((v) => `${v.id}(${v.nodes.length})`);
    });
    if (found.length) bad.push(`${id}: ${found.join(", ")}`);
  }
  assert(bad.length === 0, bad.join(" / "));
}, { width: 360, height: 780 });

// AppShell。押せる物の無い長い中身も、<main> に Tab で入って PageDown で送れる
await kb("AppShell(360px、長い文は <main> に Tab で入り PageDown で送れる)", "components/app-shell.html", async (page) => {
  const demo = await shellAt(page, "longtext");
  await demo.scrollIntoViewIfNeeded();
  const main = demo.locator(".ki-shell__main");
  // AppBar の題を押して、Tab の始まりを見本の頭に置く
  await demo.locator(".ki-appbar__title").click();
  let reached = false;
  for (let i = 0; i < 3 && !reached; i++) {
    await press(page, "Tab");
    reached = await main.evaluate((el) => el === document.activeElement);
  }
  assert(reached, "Tab で <main> に入れない");
  const ring = await main.evaluate((el) => getComputedStyle(el).outlineStyle !== "none" && parseFloat(getComputedStyle(el).outlineWidth) >= 2);
  assert(ring, "<main> に focus の輪が無い");
  const before = await main.evaluate((el) => el.scrollTop);
  const pageBefore = await page.evaluate(() => scrollY);
  await press(page, "PageDown");
  await page.waitForTimeout(400);
  const after = await main.evaluate((el) => el.scrollTop);
  assert(after > before, `PageDown で <main> が送られない(scrollTop ${before} → ${after}、ページは ${pageBefore} → ${await page.evaluate(() => scrollY)})`);
}, { width: 360, height: 780 });

// AppShell。中身の下の footer は、出ても中身の上の端を動かさず、中身と切り替えに重ならない。無い時は段を作らない。高くても中身の段は送れる
for (const size of [{ width: 360, height: 780 }, { width: 1280, height: 800 }]) {
  await kb(`AppShell(${size.width}px、footer が出ても中身の上の端が動かず、重ならない)`, "components/app-shell.html", async (page) => {
    const basic = page.locator("#demo-basic ~ astro-island .demo").first();
    assert((await basic.locator(".ki-shell__footer").count()) === 0, "footer を渡さない時に段がある");
    // 見本は知らせを出す前に footer へ null を渡している
    assert((await page.locator("#demo-withfooter ~ astro-island .demo").first().locator(".ki-shell__footer").count()) === 0, "footer に null を渡した時に段がある");
    const demo = await shellAt(page, "withfooter");
    await demo.scrollIntoViewIfNeeded();
    const main = demo.locator(".ki-shell__main");
    const heading = demo.getByRole("heading", { name: "一覧" });
    const top = async () => ({ main: (await main.boundingBox()).y, heading: (await heading.boundingBox()).y });
    const before = await top();
    await demo.getByRole("button", { name: "知らせを出す", exact: true }).click();
    const footer = demo.locator(".ki-shell__footer");
    await footer.getByText("後から届いた知らせ").waitFor();
    const after = await top();
    assert(Math.abs(before.main - after.main) < 1 && Math.abs(before.heading - after.heading) < 1, `footer が出て中身の上の端が動いた(${JSON.stringify(before)} → ${JSON.stringify(after)})`);
    const m = await main.boundingBox();
    const f = await footer.boundingBox();
    assert(f.y >= m.y + m.height - 1, "footer が中身に重なる");
    const bottom = demo.locator(".ki-shell__bottom");
    if (await bottom.isVisible()) {
      const b = await bottom.boundingBox();
      assert(f.y + f.height <= b.y + 1, "footer が下の切り替えに重なる");
    }
    // 中身の段は残り、自分で送れる
    assert(m.height > 0 && (await main.evaluate((el) => el.scrollHeight > el.clientHeight)), "footer が出た後に中身の段が送れない");
    await page.addScriptTag({ content: axeSource });
    const found = await demo.evaluate(async (el) => {
      const r = await window.axe.run(el, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
      return r.violations.filter((v) => v.impact === "critical" || v.impact === "serious").map((v) => `${v.id}(${v.nodes.length})`);
    });
    assert(found.length === 0, found.join(", "));
    await footer.getByRole("button", { name: "読んだ" }).click();
    await page.waitForTimeout(100);
    const gone = await top();
    assert(Math.abs(before.main - gone.main) < 1 && Math.abs(before.heading - gone.heading) < 1, "footer が消えて中身の上の端が動いた");
    // 長い footer は枠の 4 割で止まり、中が送れ、中身の段が残る
    await demo.getByRole("button", { name: "長い知らせを出す" }).click();
    await footer.getByText("後から届いた知らせ").waitFor();
    const shell = await demo.locator(".ki-shell__body").boundingBox();
    const lf = await footer.boundingBox();
    const lm = await main.boundingBox();
    assert(lf.height <= shell.height * 0.4 + 1, `長い footer が枠の 4 割を超える(${lf.height} / ${shell.height})`);
    assert(await footer.evaluate((el) => el.scrollHeight > el.clientHeight), "長い footer の中が送れない");
    assert(lm.height > 0 && (await main.evaluate((el) => el.scrollHeight > el.clientHeight)), "長い footer で中身の段が送れない");
    const top2 = await top();
    assert(Math.abs(before.main - top2.main) < 1, "長い footer で中身の上の端が動いた");
  }, size);
}

// Conversation。自分は右、相手は左
await kb("Conversation(自分は右、相手は左、続きは名前を省く)", "components/conversation.html", async (page) => {
  const demo = page.locator("#demo-basic ~ astro-island .demo").first();
  assert((await demo.getByRole("log", { name: "会話" }).count()) === 1, "role=log が無い");
  const stage = await demo.locator(".ki-convo").boundingBox();
  const self = await demo.locator('.ki-convo__msg[data-from="self"] .ki-convo__bubble').first().boundingBox();
  const other = await demo.locator('.ki-convo__msg[data-from="other"] .ki-convo__bubble').first().boundingBox();
  assert(stage && self && other, "吹き出しが無い");
  assert(Math.abs(self.x + self.width - (stage.x + stage.width)) < 2, "自分の話が右に寄っていない");
  assert(other.x - stage.x < 60, "相手の話が左に寄っていない");
  assert((await demo.locator(".ki-convo__author:visible").filter({ hasText: "作る役" }).count()) === 1, "続けて話した時に名前が 2 度出る");
  const st = page.locator("#demo-status ~ astro-island .demo").first();
  assert(await st.getByText("送れなかった").isVisible(), "送れなかった事が文字で出ない");
});

await browser.close();
server.close();
console.log(fail ? `\n${fail} 件が通らない` : "\n全部通った");
process.exit(fail ? 1 : 0);
