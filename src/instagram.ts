/**
 * Instagram automation — unfollow logic.
 *
 * Strategy:
 * 1. Navigate to the account's following list
 * 2. Scrape visible following entries
 * 3. Click "Following" → "Unfollow" on each one
 * 4. Add human-like delays and random breaks
 * 5. Scroll to load more, repeat until done or limit reached
 */

import { Page } from "playwright";
import { Account } from "./accounts.js";
import { ensureLoggedIn, getInstagramPage, saveSession } from "./browser.js";
import { humanClick, humanScroll, maybeTakeBreak, pause } from "./human.js";

export interface UnfollowProgress {
  unfollowed: number;
  failed: number;
  skipped: number;
  total_seen: number;
  running: boolean;
  last_username?: string;
  error?: string;
}

/** Global progress tracker — allows MCP tools to report status */
let _progress: UnfollowProgress = {
  unfollowed: 0,
  failed: 0,
  skipped: 0,
  total_seen: 0,
  running: false,
};

export function getProgress(): UnfollowProgress {
  return { ..._progress };
}

export function resetProgress(): void {
  _progress = { unfollowed: 0, failed: 0, skipped: 0, total_seen: 0, running: false };
}

/**
 * Main unfollow loop.
 * @param account  The account to use
 * @param limit    Max number of accounts to unfollow (0 = unlimited)
 * @param whitelist Usernames to skip
 */
export async function unfollowAll(
  account: Account,
  limit = 0,
  whitelist: string[] = []
): Promise<UnfollowProgress> {
  if (_progress.running) throw new Error("An unfollow session is already running.");

  resetProgress();
  _progress.running = true;

  try {
    const page = await getInstagramPage(account);
    await ensureLoggedIn(account);

    // Navigate to the profile
    await page.goto(`https://www.instagram.com/${account.username}/`, {
      waitUntil: "domcontentloaded",
    });
    await pause.medium();

    // Open the "following" modal
    await openFollowingModal(page, account.username);
    await pause.medium();

    // Unfollow loop
    let noNewItemsCount = 0;
    while (_progress.running) {
      if (limit > 0 && _progress.unfollowed >= limit) {
        console.error(`[instagram] Reached unfollow limit of ${limit}`);
        break;
      }

      const processed = await unfollowNextBatch(page, whitelist);

      if (processed === 0) {
        noNewItemsCount++;
        if (noNewItemsCount >= 3) {
          console.error("[instagram] No more accounts to unfollow, done.");
          break;
        }
        // Scroll to try to load more
        await humanScroll(page, "down");
        await pause.medium();
      } else {
        noNewItemsCount = 0;
      }

      await maybeTakeBreak(_progress.unfollowed);
    }

    await saveSession(account);
  } catch (err) {
    _progress.error = String(err);
    console.error("[instagram] Error:", err);
  } finally {
    _progress.running = false;
  }

  return getProgress();
}

/** Open the following modal from a profile page */
async function openFollowingModal(page: Page, username: string): Promise<void> {
  // Click the "following" count link
  const followingLink = await page.waitForSelector(
    `a[href="/${username}/following/"], a:has-text("following")`,
    { timeout: 10000 }
  );
  if (!followingLink) throw new Error("Could not find the following count link");

  await followingLink.click();
  await page.waitForSelector('div[role="dialog"]', { timeout: 10000 });
  console.error("[instagram] Following modal opened");
  await pause.short();
}

/**
 * Process visible "Following" buttons in the dialog.
 * Returns the number of accounts processed in this batch.
 */
async function unfollowNextBatch(page: Page, whitelist: string[]): Promise<number> {
  const dialog = await page.$('div[role="dialog"]');
  if (!dialog) throw new Error("Following dialog disappeared");

  // Find all rows — each row contains a username and a "Following" button
  const rows = await dialog.$$('li, div[style*="flex"]');

  let processed = 0;

  for (const row of rows) {
    // Extract username from the row
    const usernameEl = await row.$('a[href^="/"]');
    if (!usernameEl) continue;

    const href = await usernameEl.getAttribute("href");
    const rowUsername = href?.replace(/\//g, "") ?? "";
    if (!rowUsername) continue;

    // Skip whitelisted accounts
    if (whitelist.includes(rowUsername)) {
      console.error(`[instagram] Skipping whitelisted: ${rowUsername}`);
      _progress.skipped++;
      _progress.total_seen++;
      continue;
    }

    // Find the "Following" button in this row
    const buttons = await row.$$("button");
    let followingBtn: typeof buttons[0] | null = null;
    for (const btn of buttons) {
      const text = await btn.textContent();
      if (text?.trim().toLowerCase() === "following") {
        followingBtn = btn;
        break;
      }
    }

    if (!followingBtn) continue; // already unfollowed or different state

    _progress.total_seen++;
    _progress.last_username = rowUsername;

    // Click "Following" to open confirmation
    try {
      await followingBtn.click();
      await pause.short();

      // Confirm in the "Unfollow" confirmation dialog
      const confirmed = await confirmUnfollow(page);
      if (confirmed) {
        _progress.unfollowed++;
        console.error(`[instagram] Unfollowed ${rowUsername} (${_progress.unfollowed} total)`);
        processed++;
      } else {
        _progress.failed++;
      }

      // Human-like delay between unfollows
      await pause.medium();
    } catch (err) {
      console.error(`[instagram] Error unfollowing ${rowUsername}:`, err);
      _progress.failed++;
    }
  }

  // Scroll the dialog to load more items
  if (processed > 0) {
    await scrollDialog(page);
  }

  return processed;
}

/** Click the "Unfollow" button in the confirmation popover */
async function confirmUnfollow(page: Page): Promise<boolean> {
  try {
    // Instagram shows a sheet/popover with an "Unfollow" confirm button
    const unfollowConfirm = await page.waitForSelector(
      'button:has-text("Unfollow")',
      { timeout: 5000 }
    );
    if (!unfollowConfirm) return false;
    await unfollowConfirm.click();
    await pause.short();
    return true;
  } catch {
    // Maybe Instagram changed the flow — dismiss and continue
    await page.keyboard.press("Escape");
    return false;
  }
}

/** Scroll the following dialog to load more entries */
async function scrollDialog(page: Page): Promise<void> {
  const dialog = await page.$('div[role="dialog"]');
  if (!dialog) return;
  await dialog.evaluate((el) => {
    el.scrollTop += 400 + Math.floor(Math.random() * 200);
  });
  await pause.short();
}

/** Stop a running unfollow session */
export function stopUnfollowSession(): void {
  _progress.running = false;
}
