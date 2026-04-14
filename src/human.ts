/**
 * Human-like behavior utilities to avoid bot detection.
 * Instagram's bot detection monitors timing patterns, mouse movement,
 * and interaction cadence. These utilities add realistic variance.
 */

import { Page } from "playwright";

/** Sleep for a random duration between min and max milliseconds */
export function randomDelay(min: number, max: number): Promise<void> {
  const ms = Math.floor(Math.random() * (max - min + 1)) + min;
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Short pause — like a human glancing at the screen */
export const pause = {
  micro: () => randomDelay(80, 250),      // quick flick
  short: () => randomDelay(500, 1500),    // reading a name
  medium: () => randomDelay(1500, 3500),  // deciding what to do
  long: () => randomDelay(4000, 9000),    // distracted / scrolling
  break: () => randomDelay(15000, 45000), // taking a break
};

/** Move mouse to element with slight random offset, then click */
export async function humanClick(page: Page, selector: string): Promise<void> {
  const element = await page.waitForSelector(selector, { timeout: 10000 });
  if (!element) throw new Error(`Element not found: ${selector}`);

  const box = await element.boundingBox();
  if (!box) throw new Error(`No bounding box for: ${selector}`);

  // Offset slightly within the element to avoid perfect center clicks
  const x = box.x + box.width * (0.3 + Math.random() * 0.4);
  const y = box.y + box.height * (0.3 + Math.random() * 0.4);

  // Move to element with a brief hover before clicking
  await page.mouse.move(x, y, { steps: Math.floor(Math.random() * 8) + 3 });
  await pause.micro();
  await page.mouse.click(x, y);
}

/** Type text with random per-character delays, like a human typing */
export async function humanType(
  page: Page,
  selector: string,
  text: string
): Promise<void> {
  await page.click(selector);
  await pause.micro();
  for (const char of text) {
    await page.type(selector, char, {
      delay: Math.floor(Math.random() * 120) + 40,
    });
    // Occasional longer pause mid-word
    if (Math.random() < 0.05) await pause.micro();
  }
}

/** Scroll down by a random amount, simulating natural reading */
export async function humanScroll(
  page: Page,
  direction: "down" | "up" = "down"
): Promise<void> {
  const amount = (direction === "down" ? 1 : -1) * (Math.floor(Math.random() * 300) + 150);
  await page.mouse.wheel(0, amount);
  await pause.short();
}

/**
 * After N unfollows, take a longer break — Instagram flags consistent
 * rapid-fire actions. Returns true when a break was taken.
 */
export async function maybeTakeBreak(count: number): Promise<boolean> {
  // Short break every 8-15 unfollows
  if (count > 0 && count % (Math.floor(Math.random() * 8) + 8) === 0) {
    console.error(`[human] Taking a short break after ${count} unfollows...`);
    await pause.long();
    return true;
  }
  // Longer break every 40-60 unfollows
  if (count > 0 && count % (Math.floor(Math.random() * 20) + 40) === 0) {
    console.error(`[human] Taking a long break after ${count} unfollows...`);
    await pause.break();
    return true;
  }
  return false;
}
