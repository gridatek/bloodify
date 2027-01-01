// Call a Blood program that was built for WebAssembly, in this process and without waiting for a promise.
import { readFileSync } from "node:fs";

/** Load a program built with `--target wasm32-wasip1`. The function it returns runs the program once per call. */
export function load(file) {
  const module = new WebAssembly.Module(readFileSync(file));

  return (input) => {
    const stdin = Buffer.from(JSON.stringify(input));
    const streams = { 1: [], 2: [] };
    let read = 0;
    let memory;

    // Calls `use` on each buffer of a WASI list, and stores the total that it returns.
    const each = (list, count, total, use) => {
      const view = new DataView(memory.buffer);
      let sum = 0;
      for (let i = 0; i < count; i++) {
        const at = view.getUint32(list + 8 * i, true);
        sum += use(new Uint8Array(memory.buffer, at, view.getUint32(list + 8 * i + 4, true)));
      }
      view.setUint32(total, sum, true);
      return 0;
    };

    // All that the program can reach. One that needs more, such as files, does not load.
    const wasi = {
      fd_read: (_fd, list, count, total) =>
        each(list, count, total, (to) => {
          const part = stdin.subarray(read, read + to.length);
          to.set(part);
          read += part.length;
          return part.length;
        }),
      fd_write: (fd, list, count, total) =>
        each(list, count, total, (from) => streams[fd].push(Buffer.from(from)) && from.length),
      proc_exit: (code) => {
        throw { exit: code };
      },
    };

    // A new instance each time, because one that trapped cannot be used again.
    const { exports } = new WebAssembly.Instance(module, { wasi_snapshot_preview1: wasi });
    memory = exports.memory;
    let exit = 0;
    try {
      exports._start();
    } catch (error) {
      if (error.exit === undefined) throw error; // such as a RangeError when the stack is full
      exit = error.exit;
    }
    if (exit !== 0) {
      const message = Buffer.concat(streams[2]).toString().trim();
      throw Object.assign(new Error(message || `the Blood program exited with ${exit}`), { exit });
    }
    return JSON.parse(Buffer.concat(streams[1]).toString());
  };
}
