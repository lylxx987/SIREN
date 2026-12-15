// dev server 模型静态伺服：缺失文件 404（不落 SPA fallback）、HEAD/ETag/304、
// Content-Length 与单段字节 Range（206/416）。临时目录合成资源，不依赖真实模型。
import { createServer, request as httpRequest } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { suite } from "../helpers/suite.mjs";
import { parseByteRange, serveModels } from "../../dev/models.js";

const { eq, check, section, finish } = suite("dev models");

section("parseByteRange");
{
  eq("无 Range 返回 null", parseByteRange(undefined, 100), null);
  eq("语法不识返回 null（整文件 200）", parseByteRange("bytes=0-1,5-6", 100), null);
  eq("闭区间", parseByteRange("bytes=0-9", 100), { start: 0, end: 9 });
  eq("开放结尾", parseByteRange("bytes=90-", 100), { start: 90, end: 99 });
  eq("后缀区间", parseByteRange("bytes=-10", 100), { start: 90, end: 99 });
  eq(
    "终点越界收敛到文件尾",
    parseByteRange("bytes=90-999", 100),
    { start: 90, end: 99 },
  );
  eq(
    "起点越界返回不可满足",
    parseByteRange("bytes=100-", 100),
    { unsatisfiable: true },
  );
  eq(
    "倒置区间返回不可满足",
    parseByteRange("bytes=20-10", 100),
    { unsatisfiable: true },
  );
}

const dir = mkdtempSync(join(tmpdir(), "serve-models-"));
const buf = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
writeFileSync(join(dir, "sample.wav"), buf);
let middleware = null;
serveModels(dir).configureServer({
  middlewares: {
    use(prefix, handler) {
      eq("中间件挂载前缀", prefix, "/models");
      middleware = handler;
    },
  },
});
const server = createServer((req, res) => {
  req.url = req.url.replace(/^\/models/, "") || "/";
  middleware(req, res, () => {
    res.statusCode = 599;
    res.end("next");
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

function request(path, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: "127.0.0.1", port, path, method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

section("serveModels 静态响应");
{
  const full = await request("/models/sample.wav");
  eq("整文件 200", full.status, 200);
  eq("WAV MIME", full.headers["content-type"], "audio/wav");
  eq("带 Content-Length", full.headers["content-length"], "256");
  eq("声明 Accept-Ranges", full.headers["accept-ranges"], "bytes");
  check("整文件内容一致", full.body.equals(buf));

  const head = await request("/models/sample.wav", { method: "HEAD" });
  eq("HEAD 200", head.status, 200);
  eq("HEAD 仍带 Content-Length", head.headers["content-length"], "256");
  eq("HEAD 无响应体", head.body.length, 0);

  const partial = await request("/models/sample.wav", {
    headers: { Range: "bytes=0-9" },
  });
  eq("Range 206", partial.status, 206);
  eq("Range Content-Range", partial.headers["content-range"], "bytes 0-9/256");
  eq("Range Content-Length", partial.headers["content-length"], "10");
  check("Range 切片正确", partial.body.equals(buf.subarray(0, 10)));

  const open = await request("/models/sample.wav", {
    headers: { Range: "bytes=100-" },
  });
  eq("开放 Range 206", open.status, 206);
  eq("开放 Range Content-Range", open.headers["content-range"], "bytes 100-255/256");
  check("开放 Range 内容正确", open.body.equals(buf.subarray(100)));

  const suffix = await request("/models/sample.wav", {
    headers: { Range: "bytes=-10" },
  });
  eq("后缀 Range 206", suffix.status, 206);
  eq("后缀 Range Content-Range", suffix.headers["content-range"], "bytes 246-255/256");
  check("后缀 Range 内容正确", suffix.body.equals(buf.subarray(246)));

  const bad = await request("/models/sample.wav", {
    headers: { Range: "bytes=999-" },
  });
  eq("越界 Range 416", bad.status, 416);
  eq("416 声明总长度", bad.headers["content-range"], "bytes */256");
  eq("416 无响应体", bad.body.length, 0);

  const missing = await request("/models/missing.wav");
  eq("缺失文件 404（不走 fallback）", missing.status, 404);
  check("404 非 HTML", !String(missing.headers["content-type"]).includes("html"));

  const etag = full.headers.etag;
  const cached = await request("/models/sample.wav", {
    headers: { "If-None-Match": etag },
  });
  eq("ETag 命中 304", cached.status, 304);
  eq("304 无响应体", cached.body.length, 0);

  const escape = await request("/models/..%2Fpackage.json");
  eq("越级路径 404", escape.status, 404);
}

await new Promise((resolve) => server.close(resolve));
rmSync(dir, { recursive: true, force: true });
finish();
