import express from "express";
import bodyParser from "body-parser";
import PQueue from "p-queue";
import puppeteer from "puppeteer";

const app = express();

// --- Config via env ---
const PORT = process.env.PORT || 3004;
const CONCURRENCY = Number(process.env.CONCURRENCY || 2); // parallel renderers
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS || 25000);
const MAX_BODY = process.env.MAX_BODY || "2mb";
const ALLOW_URL = (process.env.ALLOW_URL || "false").toLowerCase() === "true"; // allow url mode?

app.use(bodyParser.json({ limit: MAX_BODY }));
app.use(bodyParser.urlencoded({ extended: false, limit: MAX_BODY }));

// Simple queue to avoid overloading Chromium
const queue = new PQueue({ concurrency: CONCURRENCY });

let browserPromise = puppeteer.launch({
    args: ["--no-sandbox", "--disable-setuid-sandbox"], // OK inside container/VM isolation
    // headless is default in recent versions
});
async function withPage(fn) {
    const browser = await browserPromise;
    const page = await browser.newPage();
    try { return await fn(page); }
    finally { await page.close(); }
}

function pickPdfOptions(q) {
    const o = {};
    if (q.format) o.format = q.format;               // "A4", "Letter", etc.
    if (q.width) o.width = q.width;                   // "210mm"
    if (q.height) o.height = q.height;                // "297mm"
    if (q.margin) o.margin = q.margin;                // { top, right, bottom, left }
    if (q.landscape !== undefined) o.landscape = !!q.landscape;
    if (q.printBackground !== undefined) o.printBackground = !!q.printBackground;
    if (q.scale) o.scale = q.scale;                   // 0.1 - 2
    if (q.displayHeaderFooter) {
        o.displayHeaderFooter = true;
        if (q.headerTemplate) o.headerTemplate = q.headerTemplate;
        if (q.footerTemplate) o.footerTemplate = q.footerTemplate;
    }
    if (q.preferCSSPageSize !== undefined) o.preferCSSPageSize = !!q.preferCSSPageSize;
    return o;
}

app.get("/healthz", async (_req, res) => {
    try {
        const browser = await browserPromise;
        const version = await browser.version();
        res.json({ ok: true, browser: version, queue: { size: queue.size, pending: queue.pending } });
    } catch (e) {
        res.status(500).json({ ok: false, error: String(e) });
    }
});

app.post("/render", async (req, res) => {
    const job = async () => {
        const { html, url, waitUntil = "networkidle0", timeoutMs = TIMEOUT_MS } = req.body || {};

        if (!html && !url) {
            res.status(400).json({ error: "Provide `html` or `url`" });
            return;
        }
        if (url && !ALLOW_URL) {
            res.status(403).json({ error: "URL rendering disabled on this server" });
            return;
        }
        if (url && !/^https?:\/\//i.test(url)) {
            res.status(400).json({ error: "Only http/https URLs are allowed" });
            return;
        }

        try {
            const pdfBuf = await withPage(async (page) => {
                page.setDefaultNavigationTimeout(timeoutMs);
                page.setDefaultTimeout(timeoutMs);

                // Block file:// and dangerous requests
                await page.setRequestInterception(true);
                page.on("request", (req) => {
                    const u = req.url();
                    if (u.startsWith("file://")) return req.abort();
                    // You can add allowlists here if needed
                    req.continue();
                });

                if (url) {
                    await page.goto(url, { waitUntil });
                } else {
                    // Provide a base URL if your HTML has relative paths (set BASE_URL env or pass in body)
                    const baseURL = req.body?.baseURL || "http://localhost/";
                    await page.setContent(req.body.html, { waitUntil });
                    await page.evaluate((base) => {
                        const baseEl = document.createElement("base");
                        baseEl.href = base;
                        document.head.appendChild(baseEl);
                    }, baseURL);
                }

                return await page.pdf({
                    printBackground: req.body?.printBackground ?? true,
                    ...pickPdfOptions(req.body || {}),
                });
            });

            res.set({
                "Content-Type": "application/pdf",
                "Content-Disposition": `inline; filename="${req.body?.filename || "document"}.pdf"`,
                "Content-Length": pdfBuf.length,
            });
            res.send(pdfBuf);
        } catch (err) {
            console.error("render error:", err);
            res.status(500).json({ error: String(err?.message || err) });
        }
    };

    // Enqueue to respect concurrency limits
    queue.add(job);
});

app.listen(PORT, () => console.log(`qiu-pdf listening on ${PORT} (concurrency=${CONCURRENCY})`));
