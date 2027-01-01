// A web server that adds to a Vary header: /?have=Accept&add=Origin answers with "Vary: Accept, Origin".
// Several `add` become a list. Without `add`, or with a bad name, the answer is the error, with status 400.
import { createServer } from "node:http";
import { append } from "./append.mjs";

const server = createServer((request, response) => {
  const query = new URL(request.url, "http://localhost").searchParams;
  const add = query.getAll("add");
  try {
    response.setHeader("Vary", append(query.get("have") ?? "", add.length > 1 ? add : (add[0] ?? null)));
    response.end();
  } catch (error) {
    response.statusCode = 400;
    response.end(`${error.name}: ${error.message}\n`);
  }
});
server.listen(process.env.PORT ?? 3000, () => console.log(`listening on ${server.address().port}`));
