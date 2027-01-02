// Run a Node program with a clock that stands still and fixed random values, so that Bloodify can record it:
//   node --import ./fixed.mjs app.mjs
// Both come from BLOODIFY_FIXED, a time in milliseconds since 1970. fixed.blood gives the port the same values.
// How to use it: README.md in the Bloodify repository, "Programs that use the time or random values".
import crypto from "node:crypto";
import { writeSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const text = process.env.BLOODIFY_FIXED ?? "";
const now = Number(text);
// Blood's clock ends in the year 2262.
if (!/^[0-9]{1,13}$/.test(text) || now > 9e12) {
  writeSync(2, "fixed.mjs: set BLOODIFY_FIXED to a time in milliseconds since 1970, and record with --env BLOODIFY_FIXED\n");
  process.exit(101); // `record` rejects this code, so the message cannot become a recorded output.
}

const RealDate = Date;
globalThis.Date = new Proxy(RealDate, {
  construct: (target, args, newTarget) => Reflect.construct(target, args.length > 0 ? args : [now], newTarget),
  apply: () => new RealDate(now).toString(),
});
RealDate.now = () => now;
RealDate.prototype.constructor = Date;
performance.now = () => 0;
process.hrtime = Object.assign(([s, ns] = [0, 0]) => [0 - s, 0 - ns], { bigint: () => 0n });

// SplitMix64, eight bytes a word, high byte first. Every draw takes the next bytes.
let used = 0;
function bytes(count) {
  const out = Buffer.alloc(count);
  for (let i = 0; i < count; i++, used++) {
    let z = BigInt.asUintN(64, BigInt(now) + BigInt(Math.floor(used / 8) + 1) * 0x9e3779b97f4a7c15n);
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
    z ^= z >> 31n;
    out[i] = Number((z >> BigInt(56 - 8 * (used % 8))) & 255n);
  }
  return out;
}

Math.random = () => Number(BigInt(`0x${bytes(7).toString("hex")}`) >> 3n) / 2 ** 53;
crypto.randomBytes = (size, callback) => {
  const out = bytes(size);
  if (callback === undefined) return out;
  setImmediate(callback, null, out);
};
crypto.randomUUID = crypto.webcrypto.randomUUID = () => {
  const id = bytes(16);
  id[6] = (id[6] & 0x0f) | 0x40;
  id[8] = (id[8] & 0x3f) | 0x80;
  return id.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
};
crypto.webcrypto.getRandomValues = (array) => {
  new Uint8Array(array.buffer, array.byteOffset, array.byteLength).set(bytes(array.byteLength));
  return array;
};
syncBuiltinESMExports();
