/**
 * Browser management — one persistent browser instance with per-account
 * contexts. Each account gets its own isolated context (cookies, storage)
 * so multiple accounts can be active without interfering.
 */

import { chromium, Browser, BrowserContext, Page } from "playwright";
import { Account, hasSession } from "./accounts.js";
import { humanType, pause } from "./human.js";
import fs from "fs";

let browser: Browser | null = null;
const contexts: Map<string, BrowserContext> = new Map();

/** Launch the shared browser (or reuse existing) */
export async function getBrowser(): Promise<Browser> {
  if (browser && browser.isConnected()) return browser;
  browser = await chromium.launch({
    headless: false,
    args: [
      "--disable-blink-features=AutomationControlled",
      "--no-sandbox",
      "--disable-setuid-sandbox",
    ],
  });
  return browser;
}

/** Get or create a browser context for the given account */
export async function getContext(account: Account): Promise<BrowserContext> {
  const existing = contexts.get(account.username);
  if (existing) return existing;

  const b = await getBrowser();
  const ctx = await b.newContext({
    viewport: { width: 1280, height: 800 },
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    locale: "en-US",
    timezoneId: "America/New_York",
    // Load saved session if available
    storageState: hasSession(account) ? account.sessionFile : undefined,
  });

  // Mask automation signals
  await ctx.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", { get: () => undefined });
    // @ts-ignore
    delete window.__playwright;
  });

  contexts.set(account.username, ctx);
  return ctx;
}

/**
 * Get the Instagram page for the account — finds an existing tab open to
 * instagram.com or opens a new one.
 */
export async function getInstagramPage(account: Account): Promise<Page> {
  const ctx = await getContext(account);
  const pages = ctx.pages();

  // Reuse an existing Instagram tab if available
  for (const p of pages) {
    if (p.url().includes("instagram.com")) return p;
  }

  // Open a new tab
  const page = await ctx.newPage();
  await page.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded" });
  return page;
}

/** Log in to Instagram if not already logged in. Returns true if login succeeded. */
export async function ensureLoggedIn(account: Account): Promise<boolean> {
  const page = await getInstagramPage(account);

  // Check if already logged in
  await page.waitForLoadState("domcontentloaded");
  const url = page.url();
  if (!url.includes("/accounts/login") && !url.includes("/accounts/emailsignup")) {
    // Might already be logged in — look for a sign-in indicator
    const avatar = await page.$('img[alt*="profile picture"]');
    if (avatar) {
      console.error(`[browser] Already logged in as ${account.username}`);
      return true;
    }
  }

  console.error(`[browser] Logging in as ${account.username}...`);

  // Navigate to login if needed
  if (!page.url().includes("/accounts/login")) {
    await page.goto("https://www.instagram.com/accounts/login/", {
      waitUntil: "domcontentloaded",
    });
    await pause.medium();
  }

  // Dismiss cookie banner if present
  try {
    const cookieBtn = await page.$('button:has-text("Allow all cookies")');
    if (cookieBtn) {
      await cookieBtn.click();
      await pause.short();
    }
  } catch { /* ignore */ }

  // Fill credentials
  await humanType(page, 'input[name="username"]', account.username);
  await pause.short();
  await humanType(page, 'input[name="password"]', account.password);
  await pause.short();

  await page.click('button[type="submit"]');
  await page.waitForLoadState("networkidle").catch(() => {});
  await pause.medium();

  // Check for successful login
  const loginError = await page.$('p[role="alert"]');
  if (loginError) {
    const msg = await loginError.textContent();
    throw new Error(`Login failed: ${msg}`);
  }

  // Handle "Save login info?" dialog
  try {
    const saveBtn = await page.waitForSelector('button:has-text("Save info")', { timeout: 5000 });
    if (saveBtn) { await saveBtn.click(); await pause.short(); }
  } catch { /* no dialog */ }

  // Handle "Turn on Notifications?" dialog
  try {
    const notNow = await page.waitForSelector('button:has-text("Not Now")', { timeout: 5000 });
    if (notNow) { await notNow.click(); await pause.short(); }
  } catch { /* no dialog */ }

  // Save session for future use
  await getContext(account).then((ctx) =>
    ctx.storageState({ path: account.sessionFile })
  );
  console.error(`[browser] Logged in as ${account.username}, session saved.`);
  return true;
}

/** Save the current session to disk */
export async function saveSession(account: Account): Promise<void> {
  const ctx = contexts.get(account.username);
  if (ctx) {
    await ctx.storageState({ path: account.sessionFile });
    console.error(`[browser] Session saved for ${account.username}`);
  }
}

/** Close browser and all contexts */
export async function closeBrowser(): Promise<void> {
  for (const ctx of contexts.values()) {
    await ctx.close().catch(() => {});
  }
  contexts.clear();
  if (browser) {
    await browser.close().catch(() => {});
    browser = null;
  }
}

export { Page };
