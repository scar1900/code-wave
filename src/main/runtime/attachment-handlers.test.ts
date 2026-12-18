import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { classifyEntry, parsePastedFileUrls, readPastedFilePaths, statAttachments } from "./attachment-handlers";

describe("classifyEntry", () => {
  it("returns folder for directory", () => {
    expect(classifyEntry({ isDirectory: true, size: 0, ext: "" })).toEqual({
      category: "folder",
    });
  });

  it("returns image-inline for png under 5MB", () => {
    expect(
      classifyEntry({ isDirectory: false, size: 1024, ext: ".png" }),
    ).toEqual({ category: "image-inline", mime: "image/png" });
  });

  it("returns image-ref for png over 5MB", () => {
    expect(
      classifyEntry({
        isDirectory: false,
        size: 5 * 1024 * 1024 + 1,
        ext: ".png",
      }),
    ).toEqual({ category: "image-ref", mime: "image/png" });
  });

  it("returns image-inline for jpg at exactly 5MB (boundary)", () => {
    expect(
      classifyEntry({
        isDirectory: false,
        size: 5 * 1024 * 1024,
        ext: ".jpg",
      }),
    ).toEqual({ category: "image-inline", mime: "image/jpeg" });
  });

  it("returns image-ref for non-whitelist image extension (bmp)", () => {
    expect(
      classifyEntry({ isDirectory: false, size: 1024, ext: ".bmp" }),
    ).toEqual({ category: "image-ref" });
  });

  it("returns image-ref for non-whitelist image extension (svg)", () => {
    expect(
      classifyEntry({ isDirectory: false, size: 1024, ext: ".svg" }),
    ).toEqual({ category: "image-ref" });
  });

  it("returns image-ref for non-whitelist image extension (tiff)", () => {
    expect(
      classifyEntry({ isDirectory: false, size: 1024, ext: ".tiff" }),
    ).toEqual({ category: "image-ref" });
  });

  it("returns file for unknown extension", () => {
    expect(
      classifyEntry({ isDirectory: false, size: 1024, ext: ".ts" }),
    ).toEqual({ category: "file" });
  });

  it("normalizes extension to lowercase before lookup", () => {
    expect(
      classifyEntry({ isDirectory: false, size: 1024, ext: ".PNG" }),
    ).toEqual({ category: "image-inline", mime: "image/png" });
  });
});

describe("pasted Finder selections", () => {
  it("decodes local files and folders without accepting arbitrary links or paths", () => {
    const urls = ["file:///tmp/a%20b", "file:///tmp/%E7%9B%AE%E5%BD%95/", "https://example.org", "/tmp/plain", "file://remote/tmp/b", "file:///bad%xx"];
    expect(parsePastedFileUrls(urls.join("\r\n"))).toEqual(["/tmp/a b", "/tmp/目录"]);
  });

  it("keeps valid files and folders when one path disappears", async () => {
    const file = fileURLToPath(import.meta.url);
    const folder = dirname(file);
    const missing = file + ".missing";
    expect(await statAttachments({ paths: [file, missing, folder, file] })).toMatchObject({
      ok: true, failedPaths: [missing],
      stats: [{ path: file, category: "file" }, { path: folder, category: "folder" }],
    });
  });
});

describe("readPastedFilePaths", () => {
  it("keeps valid Finder items and ignores unrelated text", async () => {
    const raw = [
      "file:///tmp/a%20b",
      "https://example.com/not-local",
      "file:///tmp/folder/",
      "file:///tmp/a%20b",
    ].join("\n");
    const paths = await readPastedFilePaths({ readBuffer: () => Buffer.from(raw, "utf8") });
    expect(paths).toEqual(["/tmp/a b", "/tmp/folder"]);
  });

  it("returns nothing when the native file-url format is missing", async () => {
    const paths = await readPastedFilePaths({
      readBuffer: () => { throw new Error("no such format"); },
    });
    expect(paths).toEqual([]);
  });
});
