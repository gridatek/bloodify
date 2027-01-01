# vary

One function of a web server, ported to Blood while the rest stays JavaScript. `append(header, field)` adds a field to a `Vary` header. [`server.mjs`](server.mjs) is the app, and [`port`](port) is the Blood port. The steps are explained in [Port one function of a Node app](../../docs/porting-a-function.md).

The original is [vary 1.1.2](https://github.com/jshttp/vary/tree/v1.1.2) by Douglas Christopher Wilson, which Express uses. `original/index.js` is an unchanged copy, under its own [MIT license](original/LICENSE).

## Try it

With `bloodify` and `blood` on the `PATH`, in this folder:

```sh
BLOODIFY_RECORD=trace.jsonl PORT=3000 node server.mjs &
curl -i 'localhost:3000/?have=Accept&add=Origin'
curl -i 'localhost:3000/?have=Accept&add=accept,+Cookie'
curl -i 'localhost:3000/?have=Accept&add=Origin&add=Cookie'
curl -i 'localhost:3000/?have=Accept&add=*'
curl -i 'localhost:3000/?add=not:valid'
kill %1

bloodify check trace.jsonl --port port
(cd port && blood build vary.main --target wasm32-wasip1 -o ../append.wasm)
bloodify replay trace.jsonl -- node ../../templates/function/bloodify.mjs port append.wasm
```

There is no held-out file here. To run `gate`, bring your own.

To run the server on the port, replace `append.mjs` with:

```js
import { load } from "../../templates/function/bloodify.mjs";

export const append = load(new URL("append.wasm", import.meta.url));
```

The server then gives the same answers.
