import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";

const root = await realpath(process.cwd());
const host = process.env.HOST || "127.0.0.1";
const portValue = process.env.PORT || "4173";
const port = Number(portValue);

if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  console.error(`Invalid PORT: ${portValue}`);
  process.exit(1);
}

const mimeTypes = new Map([
  [".avif", "image/avif"],
  [".css", "text/css; charset=utf-8"],
  [".gif", "image/gif"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".mp3", "audio/mpeg"],
  [".mp4", "video/mp4"],
  [".png", "image/png"],
  [".svg", "image/svg+xml; charset=utf-8"],
  [".ttf", "font/ttf"],
  [".txt", "text/plain; charset=utf-8"],
  [".wav", "audio/wav"],
  [".webm", "video/webm"],
  [".webp", "image/webp"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
]);

function isInsideRoot(filePath) {
  return filePath === root || filePath.startsWith(`${root}${sep}`);
}

async function existingFile(filePath) {
  try {
    const canonicalPath = await realpath(filePath);

    if (!isInsideRoot(canonicalPath)) {
      return null;
    }

    const fileStat = await stat(canonicalPath);

    if (fileStat.isFile()) {
      return { path: canonicalPath, stat: fileStat };
    }

    if (fileStat.isDirectory()) {
      return existingFile(resolve(canonicalPath, "index.html"));
    }
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") {
      throw error;
    }
  }

  return null;
}

function sendText(response, method, statusCode, message, extraHeaders = {}) {
  const body = Buffer.from(message);

  response.writeHead(statusCode, {
    "Cache-Control": "no-cache",
    "Content-Length": body.byteLength,
    "Content-Type": "text/plain; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });

  response.end(method === "HEAD" ? undefined : body);
}

function sendFile(response, method, file) {
  const contentType = mimeTypes.get(extname(file.path).toLowerCase()) || "application/octet-stream";

  response.writeHead(200, {
    "Cache-Control": "no-cache",
    "Content-Length": file.stat.size,
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
  });

  if (method === "HEAD") {
    response.end();
    return;
  }

  const stream = createReadStream(file.path);
  stream.on("error", () => response.destroy());
  stream.pipe(response);
}

const server = createServer(async (request, response) => {
  const method = request.method || "GET";

  if (method !== "GET" && method !== "HEAD") {
    sendText(response, method, 405, "Method Not Allowed\n", { Allow: "GET, HEAD" });
    return;
  }

  let pathname;

  try {
    pathname = decodeURIComponent(new URL(request.url || "/", `http://${host}`).pathname);
  } catch {
    sendText(response, method, 400, "Bad Request\n");
    return;
  }

  if (pathname.includes("\0") || pathname.includes("\\")) {
    sendText(response, method, 400, "Bad Request\n");
    return;
  }

  const requestedPath = resolve(root, `.${pathname}`);

  if (!isInsideRoot(requestedPath)) {
    sendText(response, method, 403, "Forbidden\n");
    return;
  }

  try {
    let file = await existingFile(requestedPath);

    if (!file && extname(pathname) === "") {
      file = await existingFile(resolve(root, "index.html"));
    }

    if (!file) {
      sendText(response, method, 404, "Not Found\n");
      return;
    }

    sendFile(response, method, file);
  } catch (error) {
    console.error(error);

    if (!response.headersSent) {
      sendText(response, method, 500, "Internal Server Error\n");
    } else {
      response.destroy();
    }
  }
});

server.on("error", (error) => {
  console.error(error);
  process.exitCode = 1;
});

server.listen(port, host, () => {
  console.log(`RallyCut is running at http://${host}:${port}`);
});
