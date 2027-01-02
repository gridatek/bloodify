import { readdirSync, readFileSync } from "node:fs";

/** What a file seems to do, and the words that show it. `import x` stands for any way to import the module `x`. */
export interface Sign {
  what: string;
  js: string[];
  py: string[];
}

/** What speaks against a port. `blood/analyze.blood` has the same lists, so change them together. */
export const AGAINST: Sign[] = [
  {
    what: "network",
    js: [
      "import http", "import https", "import http2", "import net", "import tls", "import dgram", "import dns", "import express", "import fastify",
      "import koa", "import hono", "import axios", "import got", "import node-fetch", "import undici", "import ws", "import socket.io",
      "fetch(", "new WebSocket(", "new EventSource(", "new XMLHttpRequest(", ".listen(",
    ],
    py: [
      "import socket", "import socketserver", "import http.client", "import http.server", "import urllib.request", "import urllib3", "import requests",
      "import httpx", "import aiohttp", "import websockets", "import flask", "import django", "import fastapi", "import smtplib", "import ftplib",
      "urllib.request.",
    ],
  },
  {
    what: "database",
    js: [
      "import sqlite", "import sqlite3", "import better-sqlite3", "import pg", "import mysql", "import mysql2", "import mongodb", "import mongoose",
      "import redis", "import ioredis", "import knex", "import sequelize", "import typeorm", "import @prisma/client", "import drizzle-orm",
    ],
    py: ["import sqlite3", "import psycopg", "import psycopg2", "import pymysql", "import sqlalchemy", "import redis", "import pymongo"],
  },
  {
    what: "other programs",
    js: ["import child_process", "import cluster", "import worker_threads", "import execa"],
    py: ["import subprocess", "import multiprocessing", "os.system(", "os.popen("],
  },
  {
    what: "web page",
    js: [
      "import react", "import react-dom", "import vue", "import svelte", "import @angular/core", "import jquery",
      "window.", "document.getElementById(", "document.querySelector(", "document.createElement(", "localStorage.",
    ],
    py: ["import tkinter"],
  },
  {
    what: "time",
    js: ["Date.now(", "new Date()", "performance.now(", "process.hrtime", "Temporal.Now", "setTimeout(", "setInterval("],
    py: ["import time", "datetime.now(", "datetime.utcnow(", "datetime.today(", "date.today("],
  },
  {
    what: "random values",
    js: ["Math.random(", "randomUUID(", "randomBytes(", "randomInt(", "getRandomValues(", "import uuid", "import nanoid"],
    py: ["import random", "import secrets", "import uuid", "import numpy.random", "np.random.", "numpy.random.", "os.urandom("],
  },
  {
    what: "files",
    js: [
      "import fs/promises", "import fs-extra", "import glob", "import chokidar",
      "readFile(", "readFileSync(", "writeFile(", "writeFileSync(", "appendFile(", "appendFileSync(", "createReadStream(", "createWriteStream(",
      "openSync(", "readdir(", "readdirSync(", "existsSync(", "statSync(", "lstatSync(", "mkdir(", "mkdirSync(", "mkdtempSync(",
      "unlink(", "unlinkSync(", "rmSync(", "renameSync(", "copyFile(", "copyFileSync(", "cpSync(",
    ],
    py: [
      "import pathlib", "import shutil", "import tempfile", "import glob", "open(", "os.listdir(", "os.scandir(", "os.walk(", "os.remove(", "os.unlink(",
      "os.rename(", "os.replace(", "os.mkdir(", "os.makedirs(", "os.path.exists(", "os.path.isfile(", "os.path.isdir(",
    ],
  },
];

export const INPUT: Sign = {
  what: "stdin or arguments",
  js: ["process.stdin", "process.argv", "parseArgs(", "import commander", "import yargs", "import minimist"],
  py: ["sys.stdin", "sys.argv", "input(", "import fileinput", "import argparse", "import click", "import typer"],
};

export const CODE: Sign = { what: "code to port", js: ["function", "=>", "class"], py: ["def", "lambda"] };

/** Fine in a program. But `record` refuses a function that returns a promise. */
export const ASYNC: Sign = { what: "async code", js: ["async", "await", "new Promise(", "Promise."], py: ["async", "await"] };

/** Ways to read stdin that look like reading a file. */
const STDIN_JS = ["readFileSync(0", 'readFileSync("/dev/stdin"', "readFileSync('/dev/stdin'", "readFileSync(process.stdin.fd"];
const STDIN_PY = ["open(0", 'open("/dev/stdin"', "open('/dev/stdin'"];

const JS = [".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx"];
const SKIPPED_FOLDERS = [
  "node_modules", "bower_components", "vendor", "venv", "site-packages", "__pycache__", "dist", "build", "out", "target", "coverage",
  "test", "tests", "__tests__",
];

export interface Found {
  what: string;
  /** Where it is first. */
  line: number;
}

export interface Scan {
  lines: number;
  /** Whether it reads stdin or arguments. */
  input: boolean;
  /** Whether it has functions or classes. */
  code: boolean;
  async: boolean;
  against: Found[];
}

export interface Analysis {
  ranked: { path: string; scan: Scan }[];
  /** Files with no function, no input and nothing against them, such as settings. */
  empty: number;
  /** Tests, minified files and type declarations. */
  skippedFiles: number;
  /** Names, each one once. */
  skippedFolders: string[];
  links: number;
  /** Files and folders whose name is not valid UTF-8. */
  badNames: number;
  unreadable: string[];
}

export function scan(text: string, python: boolean): Scan {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const out: Scan = { lines: lines.length, input: false, code: false, async: false, against: [] };
  const firstLine = AGAINST.map(() => 0);
  const words = (sign: Sign) => (python ? sign.py : sign.js);
  lines.forEach((full, i) => {
    let line = full.replace(/^[ \t\r]+/, "");
    if ((python ? ["#"] : ["//", "/*", "*"]).some((mark) => line.startsWith(mark))) return;
    for (const read of python ? STDIN_PY : STDIN_JS) line = line.replaceAll(read, python ? "sys.stdin" : "process.stdin");
    const modules = python ? pythonModules(line) : jsModules(line);
    const shows = (sign: Sign) => words(sign).some((word) => (word.startsWith("import ") ? imports(modules, word.slice(7)) : hasWord(line, word)));
    out.input ||= shows(INPUT);
    out.code ||= shows(CODE);
    out.async ||= shows(ASYNC);
    AGAINST.forEach((sign, s) => {
      if (firstLine[s] === 0 && shows(sign)) firstLine[s] = i + 1;
    });
  });
  AGAINST.forEach(({ what }, s) => {
    if (firstLine[s] !== 0) out.against.push({ what, line: firstLine[s]! });
  });
  return out;
}

const isNamePart = (c: string | undefined) => c !== undefined && /[\w$\u0080-\uffff]/.test(c);

/** Whether `word` is in `line`, and not as a part of a longer name. */
function hasWord(line: string, word: string): boolean {
  for (let at = line.indexOf(word); at >= 0; at = line.indexOf(word, at + 1)) {
    const end = at + word.length;
    if (!(isNamePart(word[0]) && isNamePart(line[at - 1])) && !(isNamePart(word.at(-1)) && isNamePart(line[end]))) return true;
  }
  return false;
}

/** Whether `name` or a part of it, such as `name/part` or `name.part`, is imported. */
const imports = (modules: string[], name: string) => modules.some((m) => m === name || m.startsWith(name + "/") || m.startsWith(name + "."));

function jsModules(line: string): string[] {
  const out: string[] = [];
  for (const before of ["from ", "import ", "import(", "require("]) {
    for (const quote of ['"', "'"]) {
      for (const rest of line.split(before + quote).slice(1)) {
        const name = rest.split(quote)[0]!;
        out.push(name.startsWith("node:") ? name.slice(5) : name);
      }
    }
  }
  return out;
}

function pythonModules(line: string): string[] {
  const firstWord = (text: string) => text.replace(/^[ \t\r]+/, "").split(/[ \t\r;#]/)[0]!;
  if (line.startsWith("from ")) return [firstWord(line.slice(5))];
  return line.startsWith("import ") ? line.slice(7).split(",").map(firstWord) : [];
}

/** Scans every JavaScript, TypeScript and Python file in `dir`, and ranks them. */
export function analyze(dir: string): Analysis {
  const out: Analysis = { ranked: [], empty: 0, skippedFiles: 0, skippedFolders: [], links: 0, badNames: 0, unreadable: [] };
  const skipped = new Set<string>();
  const folders = [""];
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    const where = folder === "" ? dir : join(dir, folder);
    const entries = attempt(out, folder === "", () => readdirSync(where, { withFileTypes: true }));
    for (const entry of entries ?? []) {
      const { name } = entry;
      if (name.includes("\ufffd")) {
        out.badNames++;
        continue;
      }
      const path = folder === "" ? name : `${folder}/${name}`;
      if (entry.isDirectory()) {
        if (name.startsWith(".") || SKIPPED_FOLDERS.includes(name)) skipped.add(name);
        else folders.push(path);
        continue;
      }
      const python = name.endsWith(".py");
      if (entry.isSymbolicLink()) out.links++;
      if (!entry.isFile() || (!python && !JS.some((end) => name.endsWith(end)))) continue;
      if (isSkipped(name)) {
        out.skippedFiles++;
        continue;
      }
      const text = attempt(out, false, () => readFileSync(join(dir, path), "utf8"));
      if (text === undefined) continue;
      const found = scan(text, python);
      if (found.code || found.input || found.against.length > 0) out.ranked.push({ path, scan: found });
      else out.empty++;
    }
  }
  const order = ({ scan }: { scan: Scan }) => [group(scan), scan.against.length, scan.input ? 0 : 1, scan.async ? 1 : 0];
  out.ranked.sort((a, b) => {
    const [first, second] = [order(a), order(b)];
    const at = first.findIndex((n, i) => n !== second[i]);
    return at < 0 ? byBytes(a.path, b.path) : first[at]! - second[at]!;
  });
  out.skippedFolders = [...skipped].sort(byBytes);
  out.unreadable.sort(byBytes);
  return out;
}

/** What `read` returns. When it fails, either note that and go on, or give up. */
function attempt<T>(out: Analysis, giveUp: boolean, read: () => T): T | undefined {
  try {
    return read();
  } catch (err) {
    if (giveUp || !(err instanceof Error && "code" in err)) throw err;
    out.unreadable.push(err.message);
    return undefined;
  }
}

const join = (folder: string, name: string) => (folder.endsWith("/") ? folder + name : `${folder}/${name}`);
const byBytes = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));

function isSkipped(name: string): boolean {
  return (
    [".test.", ".spec.", ".min.", ".d."].some((part) => name.includes(part)) ||
    (name.endsWith(".py") && (name.startsWith("test_") || name.endsWith("_test.py") || name === "conftest.py"))
  );
}

const GROUPS = [
  "nothing found that speaks against a port:",
  "seems to use files, which a port may do only with --allow Fs:",
  "seems to do something that a port may not do, or that changes from run to run:",
];

function group({ against }: Scan): number {
  if (against.length === 0) return 0;
  return against.every(({ what }) => what === "files") ? 1 : 2;
}

export function formatAnalysis({ ranked, empty, skippedFiles, skippedFolders, links, badNames, unreadable }: Analysis): string {
  const out = [
    "A rough guide, from a text search in each file alone. It misses things, such as what an imported file does,",
    "and can be wrong. Read a file before you port it.",
  ];
  let last = -1;
  ranked.forEach(({ path, scan }, i) => {
    if (group(scan) !== last) {
      last = group(scan);
      out.push("", GROUPS[last]!);
    }
    const notes = [`${scan.lines} lines`];
    if (scan.input) notes.push("reads stdin or arguments");
    if (scan.async) notes.push("async code");
    for (const { what, line } of scan.against) notes.push(`${what} (line ${line})`);
    out.push(`${i + 1}. ${path}: ${notes.join(", ")}`);
  });
  out.push("", `${ranked.length} JavaScript, TypeScript and Python files ranked`);
  if (empty > 0) out.push(`left out: ${empty} files without functions or input`);
  if (skippedFiles > 0) out.push(`not read: ${skippedFiles} tests, minified files or type declarations`);
  if (skippedFolders.length > 0) out.push(`not read: folders named ${skippedFolders.join(", ")}`);
  if (links > 0) out.push(`not read: ${links} links`);
  if (badNames > 0) out.push(`not read: ${badNames} names that are not valid UTF-8`);
  for (const why of unreadable) out.push(`could not read: ${why}`);
  return out.join("\n");
}
