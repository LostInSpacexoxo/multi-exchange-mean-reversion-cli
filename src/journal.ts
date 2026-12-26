import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Exchange, market } from "./market.js";

export const caps = Object.freeze({ orderUsd: 100, sessionUsd: 200, dayUsd: 500, openOrders: 3 });

interface RecordBase {
  exchange: Exchange;
  symbol: string;
  owner: string;
}
interface Reservation extends RecordBase {
  created: number;
  cents: number;
  orderId?: string;
  state: "pending" | "open" | "cancelled";
}

function load(file: string): Reservation[] {
  if (!existsSync(file)) return [];
  const rows: Reservation[] = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(rows)) throw Error("Invalid journal");
  for (const r of rows) {
    market(r.exchange, r.symbol);
    if (
      !Number.isSafeInteger(r.cents) ||
      r.cents <= 0 ||
      !Number.isSafeInteger(r.created) ||
      !/^[a-f0-9]{64}$/.test(r.owner) ||
      !["pending", "open", "cancelled"].includes(r.state) ||
      (r.state !== "pending" && (!r.orderId || !/^[a-zA-Z0-9_-]{1,128}$/.test(r.orderId)))
    )
      throw Error("Invalid journal");
  }
  return rows;
}

// Hold one exclusive lock through the SDK call. Crashes fail closed.
function journal() {
  const dir = join(homedir(), ".mean-reversion");
  const file = join(dir, "orders.json");
  const lock = join(dir, "lock");
  function save(rows: Reservation[]) {
    const tmp = join(dir, randomUUID());
    writeFileSync(tmp, JSON.stringify(rows), { flag: "wx", mode: 0o600, flush: true });
    renameSync(tmp, file);
  }
  async function update<T>(fn: (rows: Reservation[]) => Promise<T>) {
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      mkdirSync(lock, { mode: 0o700 });
    } catch {
      throw Error("Journal locked or unavailable");
    }
    try {
      const rows = load(file);
      const result = await fn(rows);
      save(rows);
      return result;
    } finally {
      rmdirSync(lock);
    }
  }
  return { save, update, read: () => load(file) };
}

export function reserve(base: RecordBase, cents: number, send: () => Promise<string>) {
  const db = journal();
  return db.update(async (rows) => {
    const created = Date.now();
    const total = (hours: number) =>
      rows.reduce((sum, r) => sum + (created - r.created < hours * 3600000 ? r.cents : 0), cents);
    if (!Number.isSafeInteger(cents) || cents <= 0 || cents > caps.orderUsd * 100)
      throw Error("Order cap exceeded");
    if (total(1) > caps.sessionUsd * 100) throw Error("Rolling hour session cap exceeded");
    if (total(24) > caps.dayUsd * 100) throw Error("Rolling daily cap exceeded");
    if (rows.filter((r) => r.state !== "cancelled").length >= caps.openOrders)
      throw Error("Open order cap exceeded");
    const reservation: Reservation = { ...base, cents, created, state: "pending" };
    rows.push(reservation);
    db.save(rows);
    try {
      reservation.orderId = await send();
    } catch {
      throw Error("Submission unconfirmed. Reconcile pending journal entry before retrying");
    }
    reservation.state = "open";
    return reservation.orderId;
  });
}

export function ownedOrder(
  ex: Exchange,
  symbol: string,
  id: string,
  live?: { owner: string; send: () => Promise<boolean> },
) {
  const find = (rows: Reservation[]) => {
    const row = rows.find(
      (r) =>
        r.state === "open" &&
        r.exchange === ex &&
        r.symbol === symbol &&
        r.orderId === id &&
        (!live || r.owner === live.owner),
    );
    if (!row) throw Error("No matching owned open order");
    return row;
  };
  const db = journal();
  if (!live) {
    find(db.read());
    return { exchange: ex, symbol, orderId: id, dryRun: true };
  }
  return db.update(async (rows) => {
    const row = find(rows);
    try {
      if (!(await live.send())) throw Error();
    } catch {
      throw Error("Cancellation unconfirmed. Order retained");
    }
    row.state = "cancelled";
    return { exchange: ex, symbol, orderId: id, dryRun: false };
  });
}
