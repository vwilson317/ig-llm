#!/usr/bin/env node
/**
 * Instagram Unfollow MCP Server
 *
 * Exposes the following tools to Claude:
 *   - ig_add_account       — register a username + password
 *   - ig_list_accounts     — list saved accounts
 *   - ig_login             — open browser and log in
 *   - ig_start_unfollow    — begin unfollowing (non-blocking, tracks progress)
 *   - ig_unfollow_status   — get current progress
 *   - ig_stop_unfollow     — stop the running session
 *   - ig_close_browser     — close the browser
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { addAccount, getAccount, listAccounts } from "./accounts.js";
import { closeBrowser, ensureLoggedIn, getInstagramPage } from "./browser.js";
import {
  getProgress,
  resetProgress,
  stopUnfollowSession,
  unfollowAll,
} from "./instagram.js";

const server = new McpServer({
  name: "instagram-unfollow",
  version: "1.0.0",
});

// ─── Tool: ig_add_account ────────────────────────────────────────────────────
server.tool(
  "ig_add_account",
  "Register an Instagram account (username + password) so the MCP can manage it.",
  {
    username: z.string().describe("Instagram username"),
    password: z.string().describe("Instagram password"),
  },
  async ({ username, password }) => {
    const account = addAccount(username, password);
    return {
      content: [
        {
          type: "text",
          text: `Account '${account.username}' saved. Session file: ${account.sessionFile}`,
        },
      ],
    };
  }
);

// ─── Tool: ig_list_accounts ──────────────────────────────────────────────────
server.tool(
  "ig_list_accounts",
  "List all registered Instagram accounts.",
  {},
  async () => {
    const accounts = listAccounts();
    return {
      content: [
        {
          type: "text",
          text:
            accounts.length === 0
              ? "No accounts registered yet. Use ig_add_account first."
              : `Registered accounts:\n${accounts.map((a) => `  • ${a}`).join("\n")}`,
        },
      ],
    };
  }
);

// ─── Tool: ig_login ──────────────────────────────────────────────────────────
server.tool(
  "ig_login",
  "Open the browser and log in to Instagram for the given account. Reuses existing session if available.",
  {
    username: z.string().describe("Instagram username to log in as"),
  },
  async ({ username }) => {
    const account = getAccount(username);
    if (!account) {
      return {
        content: [{ type: "text", text: `Account '${username}' not found. Add it with ig_add_account first.` }],
        isError: true,
      };
    }

    try {
      await ensureLoggedIn(account);
      const page = await getInstagramPage(account);
      return {
        content: [
          {
            type: "text",
            text: `Logged in as '${username}'. Browser is open at: ${page.url()}`,
          },
        ],
      };
    } catch (err) {
      return {
        content: [{ type: "text", text: `Login failed: ${err}` }],
        isError: true,
      };
    }
  }
);

// ─── Tool: ig_start_unfollow ─────────────────────────────────────────────────
server.tool(
  "ig_start_unfollow",
  "Start unfollowing everyone on Instagram for the given account. Runs in the background with human-like pacing.",
  {
    username: z.string().describe("Instagram username"),
    limit: z
      .number()
      .optional()
      .default(0)
      .describe("Max accounts to unfollow (0 = unlimited)"),
    whitelist: z
      .array(z.string())
      .optional()
      .default([])
      .describe("Usernames to skip (keep following)"),
  },
  async ({ username, limit, whitelist }) => {
    const account = getAccount(username);
    if (!account) {
      return {
        content: [{ type: "text", text: `Account '${username}' not found. Add it with ig_add_account first.` }],
        isError: true,
      };
    }

    const progress = getProgress();
    if (progress.running) {
      return {
        content: [{ type: "text", text: "An unfollow session is already running. Use ig_unfollow_status to check progress or ig_stop_unfollow to cancel." }],
        isError: true,
      };
    }

    // Fire and forget — runs in background, progress tracked separately
    unfollowAll(account, limit, whitelist).catch((err) =>
      console.error("[mcp] Unfollow error:", err)
    );

    return {
      content: [
        {
          type: "text",
          text: [
            `Started unfollow session for '${username}'.`,
            limit > 0 ? `Limit: ${limit} accounts.` : "No limit — will unfollow all.",
            whitelist.length > 0 ? `Skipping: ${whitelist.join(", ")}` : "",
            "",
            "Use ig_unfollow_status to check progress.",
            "Use ig_stop_unfollow to stop early.",
          ]
            .filter(Boolean)
            .join("\n"),
        },
      ],
    };
  }
);

// ─── Tool: ig_unfollow_status ────────────────────────────────────────────────
server.tool(
  "ig_unfollow_status",
  "Get the current status of the running unfollow session.",
  {},
  async () => {
    const p = getProgress();
    const lines = [
      `Status: ${p.running ? "RUNNING" : "STOPPED"}`,
      `Unfollowed: ${p.unfollowed}`,
      `Skipped (whitelist): ${p.skipped}`,
      `Failed: ${p.failed}`,
      `Total seen: ${p.total_seen}`,
      p.last_username ? `Last processed: @${p.last_username}` : "",
      p.error ? `Error: ${p.error}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    return { content: [{ type: "text", text: lines }] };
  }
);

// ─── Tool: ig_stop_unfollow ──────────────────────────────────────────────────
server.tool(
  "ig_stop_unfollow",
  "Stop the currently running unfollow session.",
  {},
  async () => {
    stopUnfollowSession();
    return {
      content: [
        {
          type: "text",
          text: "Stop signal sent. The session will halt after the current action completes.",
        },
      ],
    };
  }
);

// ─── Tool: ig_close_browser ──────────────────────────────────────────────────
server.tool(
  "ig_close_browser",
  "Close the browser and all open Instagram tabs.",
  {},
  async () => {
    await closeBrowser();
    resetProgress();
    return { content: [{ type: "text", text: "Browser closed." }] };
  }
);

// ─── Start server ────────────────────────────────────────────────────────────
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[mcp] Instagram Unfollow MCP server running on stdio");
}

main().catch((err) => {
  console.error("[mcp] Fatal error:", err);
  process.exit(1);
});
