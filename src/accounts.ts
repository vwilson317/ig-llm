/**
 * Account management — stores per-account session state (cookies/storage)
 * so each account can maintain its own login without re-authenticating.
 */

import fs from "fs";
import path from "path";

export interface Account {
  username: string;
  password: string;
  /** Path to the browser storage state file (saved cookies/localStorage) */
  sessionFile: string;
}

const ACCOUNTS_DIR = path.join(process.cwd(), "accounts");
const ACCOUNTS_CONFIG = path.join(ACCOUNTS_DIR, "accounts.json");

export function ensureAccountsDir(): void {
  if (!fs.existsSync(ACCOUNTS_DIR)) fs.mkdirSync(ACCOUNTS_DIR, { recursive: true });
}

export function loadAccounts(): Account[] {
  ensureAccountsDir();
  if (!fs.existsSync(ACCOUNTS_CONFIG)) return [];
  return JSON.parse(fs.readFileSync(ACCOUNTS_CONFIG, "utf-8")) as Account[];
}

export function saveAccounts(accounts: Account[]): void {
  ensureAccountsDir();
  fs.writeFileSync(ACCOUNTS_CONFIG, JSON.stringify(accounts, null, 2));
}

export function getAccount(username: string): Account | undefined {
  return loadAccounts().find((a) => a.username === username);
}

export function addAccount(username: string, password: string): Account {
  const accounts = loadAccounts();
  const existing = accounts.find((a) => a.username === username);
  if (existing) {
    existing.password = password;
    saveAccounts(accounts);
    return existing;
  }
  const account: Account = {
    username,
    password,
    sessionFile: path.join(ACCOUNTS_DIR, `${username}.session.json`),
  };
  accounts.push(account);
  saveAccounts(accounts);
  return account;
}

export function listAccounts(): string[] {
  return loadAccounts().map((a) => a.username);
}

export function hasSession(account: Account): boolean {
  return fs.existsSync(account.sessionFile);
}
