import * as fs from "node:fs";
import * as path from "node:path";
import { BUILTIN_DEFAULTS } from "./config.js";
import { makeError } from "./hints.js";

function pathEscape(message: string) {
  return { status: "failed" as const, error: {
    ...makeError("path_escape", message),
    hint: "Remove symbolic links from output paths and keep generated files inside DIR.",
  } };
}

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

export function importReferenceImages(
  directory: string,
  sourcePaths: string[],
  overwrite = false
): { status: "imported"; importedFiles: string[] } | { status: "failed"; error: any } {
  const dir = path.resolve(directory);
  const refsDir = path.resolve(dir, "references");
  if (!refsDir.startsWith(dir + path.sep) && dir !== path.parse(dir).root) {
    return pathEscape("References directory escapes target directory.");
  }

  try {
    try {
      const refStat = fs.lstatSync(refsDir);
      if (refStat.isSymbolicLink() || !refStat.isDirectory()) {
        return refStat.isSymbolicLink()
          ? pathEscape(`Refusing symbolic link: ${refsDir}`)
          : { status: "failed", error: makeError("output_exists", `Output already exists: ${refsDir}`) };
      }
    } catch (err: any) {
      if (err.code !== "ENOENT") throw err;
    }

    const planned: Array<{ src: string; dest: string; rel: string }> = [];
    const seenDest = new Set<string>();

    for (const rawSource of sourcePaths) {
      const src = path.resolve(rawSource);
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(src);
      } catch (err: any) {
        if (err.code === "ENOENT") {
          return { status: "failed", error: makeError("missing_file", `Screenshot file not found: ${rawSource}`) };
        }
        throw err;
      }
      if (stat.isSymbolicLink() || !stat.isFile()) {
        return {
          status: "failed",
          error: makeError("image_unreadable", `Expected a regular image file, got: ${rawSource}`),
        };
      }
      const ext = path.extname(src).toLowerCase();
      if (!IMAGE_EXTENSIONS.has(ext)) {
        return {
          status: "failed",
          error: makeError("image_unreadable", `Unsupported image extension '${ext}': ${rawSource}`),
        };
      }

      const rawStem = path.basename(src, ext);
      const cleanStem = rawStem.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^[-_]+|[-_]+$/g, "").toLowerCase() || "reference";
      let candidateName = `${cleanStem}${ext}`;
      let counter = 2;
      while (seenDest.has(candidateName)) {
        candidateName = `${cleanStem}-${counter}${ext}`;
        counter++;
      }
      seenDest.add(candidateName);

      const dest = path.resolve(refsDir, candidateName);
      if (!dest.startsWith(refsDir + path.sep)) {
        return pathEscape("Destination image path escapes references directory.");
      }
      try {
        const destStat = fs.lstatSync(dest);
        if (destStat.isSymbolicLink()) {
          return pathEscape(`Refusing symbolic link destination: ${dest}`);
        }
        if (!overwrite) {
          return { status: "failed", error: makeError("output_exists", `Output already exists: ${dest}`) };
        }
      } catch (err: any) {
        if (err.code !== "ENOENT") throw err;
      }
      planned.push({ src, dest, rel: `references/${candidateName}` });
    }

    fs.mkdirSync(refsDir, { recursive: true });
    for (const item of planned) {
      if (overwrite && fs.existsSync(item.dest)) {
        fs.unlinkSync(item.dest);
      }
      fs.copyFileSync(item.src, item.dest);
    }

    return { status: "imported", importedFiles: planned.map((p) => p.rel) };
  } catch (err: any) {
    return { status: "failed", error: makeError("write_failed", err.message) };
  }
}

export function listReferenceImages(directory = "."): string[] {
  const dir = path.resolve(directory);
  const refsDir = path.join(dir, "references");
  const found: string[] = [];
  try {
    const stat = fs.lstatSync(refsDir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      return [];
    }
    const queue = [refsDir];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          queue.push(full);
        } else if (entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
          found.push(path.relative(dir, full).split(path.sep).join("/"));
        }
      }
    }
  } catch {
    return [];
  }
  return found.sort();
}

export function hasReferenceImages(directory = "."): boolean {
  return listReferenceImages(directory).length > 0;
}

export function ensureConfigFile(directory = ".", overwrite = false) {
  const dir = path.resolve(directory);
  const target = path.resolve(dir, "pixelproof.config.json");
  if (!target.startsWith(dir + path.sep) && dir !== path.parse(dir).root) {
    return pathEscape("Output path escapes target directory.");
  }
  try {
    let exists = false;
    try {
      const stat = fs.lstatSync(target);
      if (stat.isSymbolicLink()) {
        return pathEscape("Refusing symbolic link: " + target);
      }
      if (!stat.isFile()) {
        return { status: "failed", error: makeError("output_exists", "Output already exists: " + target) };
      }
      exists = true;
    } catch (err: any) {
      if (err.code !== "ENOENT") throw err;
    }
    if (exists && !overwrite) {
      return { status: "skipped", path: "pixelproof.config.json" };
    }
    if (exists && overwrite) {
      fs.unlinkSync(target);
    }
    fs.writeFileSync(target, JSON.stringify(BUILTIN_DEFAULTS, null, 2) + "\n", { flag: "wx" });
    return { status: "created", path: "pixelproof.config.json" };
  } catch (err: any) {
    return { status: "failed", error: makeError("write_failed", err.message) };
  }
}

export function initProject(directory = ".", overwrite = false) {
  const dir = path.resolve(directory);
  const files = ["references.json", "references/.gitkeep", "pixelproof.config.json"];
  const manifest = {
    version: 1,
    project: { baseUrl: "http://127.0.0.1:3000" },
    references: [{
      id: "home-desktop", route: "/", viewport: { width: 1280, height: 720 },
      captureType: "viewport", image: "references/home-desktop.png",
    }],
  };
  const contents = [JSON.stringify(manifest, null, 2) + "\n", "", JSON.stringify(BUILTIN_DEFAULTS, null, 2) + "\n"];
  try {
    // Reject symlinks even with --overwrite, including dangling links. Preflight
    // every output before writing anything; never follow an output outside DIR.
    for (const relative of ["references", ...files]) {
      const target = path.resolve(dir, relative);
      if (!target.startsWith(dir + path.sep) && dir !== path.parse(dir).root) {
        return pathEscape("Output path escapes target directory.");
      }
      let stat: fs.Stats;
      try { stat = fs.lstatSync(target); } catch (err: any) {
        if (err.code === "ENOENT") continue;
        throw err;
      }
      if (stat.isSymbolicLink()) {
        return pathEscape("Refusing symbolic link: " + target);
      }
      if (relative === "references" && stat.isDirectory()) continue;
      if (!overwrite || !stat.isFile() || relative === "references") {
        return { status: "failed", error: makeError("output_exists", "Output already exists: " + target) };
      }
    }
    fs.mkdirSync(path.join(dir, "references"), { recursive: true });
    for (let i = 0; i < files.length; i++) {
      const target = path.join(dir, files[i]);
      // Unlink instead of truncating so overwriting a hard link cannot mutate
      // another file outside DIR. Exclusive creation rejects new symlinks.
      if (overwrite) {
        try { fs.unlinkSync(target); } catch (err: any) {
          if (err.code !== "ENOENT") throw err;
        }
      }
      fs.writeFileSync(target, contents[i], { flag: "wx" });
    }
    return {
      status: "created", directory: dir, createdFiles: files,
      hint: "Add your reference PNG at references/home-desktop.png. Until then, validate is expected to fail with image_missing. Use --config pixelproof.config.json to load the generated configuration.",
    };
  } catch (err: any) {
    return { status: "failed", error: makeError(err.code === "EEXIST" ? "output_exists" : "write_failed", err.message) };
  }
}
