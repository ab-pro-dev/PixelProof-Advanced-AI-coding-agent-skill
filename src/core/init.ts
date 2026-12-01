import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { BUILTIN_DEFAULTS } from "./config.js";
import { discoverProject } from "./discover.js";
import { evaluateProjectFollowUps } from "./followups.js";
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

export interface SmartClassificationInput {
  source: string;
  targetName?: string;
  id?: string;
  route?: string;
  group?: string;
  confidence?: "high" | "medium" | "low";
  uncertain?: boolean;
  reason?: string;
}

export interface SmartInitOptions {
  dir?: string;
  sources?: string[];
  classifications?: SmartClassificationInput[];
  copyRootImages?: boolean;
  baseUrl?: string;
  overwrite?: boolean;
  dryRun?: boolean;
  pythonCommand?: string;
}

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const ASSET_NAME_RE =
  /^(?:favicon|apple-touch-icon|android-chrome|mstile|safari-pinned-tab|logo|icon|badge|og-image|twitter-image|sprite)(?:[-_.]|$)/i;
const GENERIC_SHOT_RE =
  /^(?:screenshot|screen[-_\s]?shot|img|image|capture|untitled|cleanshot|photo|snap)(?:[-_\s]|\d|$)/i;

export function sha256File(absPath: string): string {
  return crypto.createHash("sha256").update(fs.readFileSync(absPath)).digest("hex");
}

export function readImageHeader(
  absPath: string
): { format: "png" | "jpeg" | "webp"; width: number; height: number } | null {
  try {
    const buf = fs.readFileSync(absPath);
    if (buf.length < 24) return null;

    // PNG
    if (buf.subarray(0, 8).equals(PNG_SIG)) {
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      return width > 0 && height > 0 ? { format: "png", width, height } : null;
    }

    // JPEG (scan SOF0..SOF3 markers)
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) {
          i++;
          continue;
        }
        const marker = buf[i + 1];
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2 || marker === 0xc3) {
          const height = buf.readUInt16BE(i + 5);
          const width = buf.readUInt16BE(i + 7);
          return width > 0 && height > 0 ? { format: "jpeg", width, height } : null;
        }
        if (marker === 0xd9 || marker === 0xda) break;
        const segLen = buf.readUInt16BE(i + 2);
        if (segLen < 2) break;
        i += 2 + segLen;
      }
      return null;
    }

    // WebP (RIFF....WEBP)
    if (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP" &&
      buf.length >= 30
    ) {
      const chunk = buf.subarray(12, 16).toString("ascii");
      if (chunk === "VP8X") {
        const width = 1 + buf.readUIntLE(24, 3);
        const height = 1 + buf.readUIntLE(27, 3);
        return { format: "webp", width, height };
      }
      if (chunk === "VP8 " && buf.length >= 30) {
        const width = buf.readUInt16LE(26) & 0x3fff;
        const height = buf.readUInt16LE(28) & 0x3fff;
        return width > 0 && height > 0 ? { format: "webp", width, height } : null;
      }
      if (chunk === "VP8L" && buf.length >= 25) {
        const b = buf.readUInt32LE(21);
        const width = (b & 0x3fff) + 1;
        const height = ((b >> 14) & 0x3fff) + 1;
        return { format: "webp", width, height };
      }
    }
    return null;
  } catch {
    return null;
  }
}

function isLikelyProjectAsset(
  filename: string,
  dims: { width: number; height: number } | null
): string | null {
  if (ASSET_NAME_RE.test(filename)) {
    return "Matches common app asset or icon filename.";
  }
  if (dims && dims.width <= 128 && dims.height <= 128) {
    return `Small icon-sized image (${dims.width}x${dims.height}).`;
  }
  return null;
}

function sanitizeSlug(raw: string): string {
  return (
    raw
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/^[-_]+|[-_]+$/g, "")
      .toLowerCase() || "reference"
  );
}

function moveFilePreservingBytes(src: string, dest: string): void {
  try {
    fs.renameSync(src, dest);
  } catch (err: any) {
    if (err?.code !== "EXDEV") throw err;
    const expectedHash = sha256File(src);
    fs.copyFileSync(src, dest);
    if (sha256File(dest) !== expectedHash) {
      try {
        fs.unlinkSync(dest);
      } catch {
        // ignore cleanup error
      }
      throw new Error(`Checksum mismatch while moving ${src} to ${dest}`);
    }
    fs.unlinkSync(src);
  }
}

export function discoverRootScreenshots(directory = "."): {
  candidates: Array<{
    source: string;
    name: string;
    sha256: string;
    dims: { format: string; width: number; height: number } | null;
    isGenericName: boolean;
  }>;
  skippedAssets: Array<{ source: string; name: string; reason: string }>;
} {
  const dir = path.resolve(directory);
  const candidates: Array<{
    source: string;
    name: string;
    sha256: string;
    dims: { format: string; width: number; height: number } | null;
    isGenericName: boolean;
  }> = [];
  const skippedAssets: Array<{ source: string; name: string; reason: string }> = [];

  if (!fs.existsSync(dir)) return { candidates, skippedAssets };

  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith(".") || entry.isSymbolicLink() || !entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!IMAGE_EXTENSIONS.has(ext)) continue;

    const absPath = path.join(dir, entry.name);
    const dims = readImageHeader(absPath);
    const assetReason = isLikelyProjectAsset(entry.name, dims);
    if (assetReason) {
      skippedAssets.push({ source: absPath, name: entry.name, reason: assetReason });
      continue;
    }

    const stem = path.basename(entry.name, ext);
    candidates.push({
      source: absPath,
      name: entry.name,
      sha256: sha256File(absPath),
      dims,
      isGenericName: GENERIC_SHOT_RE.test(stem) || /^[\d_-]{6,}$/.test(stem),
    });
  }

  return { candidates, skippedAssets };
}

function attachInitFollowUps(
  dir: string,
  res: { exitCode: number; result: Record<string, any> }
): { exitCode: number; result: Record<string, any> } {
  const payload = res.result;
  if (payload?.status !== "created" && payload?.status !== "planned") {
    return res;
  }
  const movedCount = Array.isArray(payload.movedFiles) ? payload.movedFiles.length : 0;
  const copiedCount = Array.isArray(payload.copiedFiles) ? payload.copiedFiles.length : 0;
  const importedCount = movedCount + copiedCount;
  const evalRes = evaluateProjectFollowUps(dir, {
    initializationStatus: payload.mode ?? payload.status,
    importedCount,
    discoveredCount:
      typeof payload.referenceCount === "number"
        ? payload.referenceCount
        : Array.isArray(payload.plan?.imports)
          ? payload.plan.imports.length
          : undefined,
    uncertainClassifications:
      payload.uncertainClassifications ?? payload.plan?.uncertainClassifications ?? [],
    skippedAssets: payload.skippedAssets ?? payload.plan?.skippedAssets ?? [],
    duplicatesSkipped: payload.duplicatesSkipped ?? payload.plan?.duplicatesSkipped ?? [],
    manifest: payload.manifest ?? payload.plan?.manifest,
  });
  return {
    exitCode: res.exitCode,
    result: {
      ...payload,
      initSummary: evalRes.summary,
      followUps: evalRes.followUps,
    },
  };
}

export async function smartInitProject(
  options: SmartInitOptions = {}
): Promise<{ exitCode: number; result: Record<string, any> }> {
  const targetDir = path.resolve(options.dir ?? ".");
  const inner = await runSmartInitProjectInner(options);
  return attachInitFollowUps(targetDir, inner);
}

async function runSmartInitProjectInner(
  options: SmartInitOptions = {}
): Promise<{ exitCode: number; result: Record<string, any> }> {
  const dir = path.resolve(options.dir ?? ".");
  const refsDir = path.resolve(dir, "references");
  const overwrite = Boolean(options.overwrite);
  const dryRun = Boolean(options.dryRun);
  const sources = options.sources ?? [];

  if (!refsDir.startsWith(dir + path.sep) && dir !== path.parse(dir).root) {
    return { exitCode: 1, result: pathEscape("References directory escapes target directory.") };
  }

  try {
    const refStat = fs.lstatSync(refsDir);
    if (refStat.isSymbolicLink() || !refStat.isDirectory()) {
      return {
        exitCode: 1,
        result: refStat.isSymbolicLink()
          ? pathEscape(`Refusing symbolic link: ${refsDir}`)
          : { status: "failed", error: makeError("output_exists", `Output already exists: ${refsDir}`) },
      };
    }
  } catch (err: any) {
    if (err.code !== "ENOENT") {
      return { exitCode: 1, result: { status: "failed", error: makeError("write_failed", err.message) } };
    }
  }

  // Index existing images in references/ by SHA-256 and filename for deduplication & idempotency
  const existingRelPaths = listReferenceImages(dir);
  const existingByHash = new Map<string, string>();
  const existingNames = new Set<string>();
  for (const rel of existingRelPaths) {
    const abs = path.join(dir, rel);
    existingNames.add(path.basename(rel));
    try {
      existingByHash.set(sha256File(abs), rel);
    } catch {
      // ignore unreadable existing file during indexing
    }
  }

  // Build classification lookup map
  const clsLookup = new Map<string, SmartClassificationInput>();
  for (const c of options.classifications ?? []) {
    if (!c?.source) continue;
    clsLookup.set(path.resolve(dir, c.source), c);
    clsLookup.set(path.resolve(c.source), c);
    clsLookup.set(c.source, c);
    clsLookup.set(path.basename(c.source), c);
  }

  const rootScan = sources.length === 0 ? discoverRootScreenshots(dir) : { candidates: [], skippedAssets: [] };
  const usingExplicitSources = sources.length > 0;
  const transferMode: "copy" | "move" = usingExplicitSources || options.copyRootImages ? "copy" : "move";

  const rawIncoming = usingExplicitSources
    ? sources.map((s) => path.resolve(s))
    : rootScan.candidates.map((c) => c.source);

  // If no incoming files anywhere: handle existing references/ (idempotent) or starter init
  if (rawIncoming.length === 0) {
    if (existingRelPaths.length > 0) {
      const manifestPath = path.join(dir, "references.json");
      const configPath = path.join(dir, "pixelproof.config.json");
      if (!overwrite && !dryRun && fs.existsSync(manifestPath) && fs.existsSync(configPath)) {
        try {
          const currentManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
          const manifestImages = new Set(
            (currentManifest?.references ?? []).map((r: any) => String(r?.image ?? ""))
          );
          const allCovered = existingRelPaths.every((rel) => manifestImages.has(rel));
          if (allCovered && manifestImages.size === existingRelPaths.length) {
            return {
              exitCode: 0,
              result: {
                status: "created",
                mode: "already_initialized",
                idempotent: true,
                directory: dir,
                createdFiles: [],
                movedFiles: [],
                copiedFiles: [],
                duplicatesSkipped: [],
                skippedAssets: rootScan.skippedAssets,
                referenceCount: existingRelPaths.length,
                manifest: currentManifest,
              },
            };
          }
        } catch {
          // fall through to re-discover
        }
      }

      if (dryRun) {
        const preview = await discoverProject({
          dir,
          baseUrl: options.baseUrl,
          dryRun: true,
          pythonCommand: options.pythonCommand,
        });
        return {
          exitCode: preview.exitCode,
          result: {
            status: preview.result.status === "discovered" ? "planned" : "failed",
            mode: "auto_discovered",
            directory: dir,
            plan: {
              imports: [],
              existingReferences: existingRelPaths,
              duplicatesSkipped: [],
              skippedAssets: rootScan.skippedAssets,
              uncertainClassifications: preview.result.uncertainClassifications ?? [],
              manifest: preview.result.manifest,
            },
            ...(preview.result.error ? { error: preview.result.error } : {}),
          },
        };
      }

      const configRes = ensureConfigFile(dir, overwrite);
      if (configRes.status === "failed") {
        return { exitCode: 1, result: configRes };
      }
      const { exitCode, result } = await discoverProject({
        dir,
        baseUrl: options.baseUrl,
        overwrite: overwrite || fs.existsSync(manifestPath),
        pythonCommand: options.pythonCommand,
      });
      if (result.status === "discovered") {
        const createdFiles = ["references.json"];
        if (configRes.status === "created") createdFiles.push("pixelproof.config.json");
        return {
          exitCode: 0,
          result: {
            status: "created",
            mode: "auto_discovered",
            directory: dir,
            createdFiles,
            movedFiles: [],
            copiedFiles: [],
            duplicatesSkipped: [],
            skippedAssets: rootScan.skippedAssets,
            uncertainClassifications: result.uncertainClassifications ?? [],
            referenceCount: result.referenceCount,
            baseUrlSource: result.baseUrlSource,
            manifest: result.manifest,
            ...(result.slices ? { slices: result.slices } : {}),
          },
        };
      }
      return { exitCode: exitCode || 1, result };
    }

    if (dryRun) {
      return {
        exitCode: 0,
        result: {
          status: "planned",
          mode: "empty_starter",
          directory: dir,
          plan: {
            imports: [],
            duplicatesSkipped: [],
            skippedAssets: rootScan.skippedAssets,
            uncertainClassifications: [],
          },
        },
      };
    }

    const starter = initProject(dir, overwrite);
    return { exitCode: starter.status === "created" ? 0 : 1, result: starter };
  }

  // Preflight all incoming files BEFORE mutating disk
  const plannedImports: Array<{
    src: string;
    dest: string;
    rel: string;
    sha256: string;
    dims: { format: string; width: number; height: number };
    classification?: SmartClassificationInput;
  }> = [];
  const duplicatesSkipped: Array<{ source: string; duplicateOf: string; sha256: string }> = [];
  const uncertainPlan: Array<{ source: string; target: string; reason: string }> = [];
  const batchByHash = new Map<string, string>();
  const usedTargetNames = new Set<string>(overwrite ? [] : existingNames);

  for (const src of rawIncoming) {
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(src);
    } catch (err: any) {
      if (err.code === "ENOENT") {
        return {
          exitCode: 1,
          result: { status: "failed", error: makeError("missing_file", `Screenshot file not found: ${src}`) },
        };
      }
      return {
        exitCode: 1,
        result: { status: "failed", error: makeError("image_unreadable", err.message) },
      };
    }

    if (stat.isSymbolicLink() || !stat.isFile()) {
      return {
        exitCode: 1,
        result: {
          status: "failed",
          error: makeError("image_unreadable", `Expected a regular image file, got: ${src}`),
        },
      };
    }

    const ext = path.extname(src).toLowerCase();
    if (!IMAGE_EXTENSIONS.has(ext)) {
      return {
        exitCode: 1,
        result: {
          status: "failed",
          error: makeError("image_unreadable", `Unsupported image extension '${ext}': ${src}`),
        },
      };
    }

    const dims = readImageHeader(src);
    if (!dims) {
      return {
        exitCode: 1,
        result: {
          status: "failed",
          error: makeError("image_unreadable", `Corrupt or unreadable image file: ${src}`),
        },
      };
    }

    const sha256 = sha256File(src);
    const existingDup = existingByHash.get(sha256) ?? batchByHash.get(sha256);
    if (existingDup) {
      duplicatesSkipped.push({ source: src, duplicateOf: existingDup, sha256 });
      continue;
    }

    const cls = clsLookup.get(src) ?? clsLookup.get(path.basename(src));
    const rawStem = cls?.targetName
      ? path.basename(cls.targetName, path.extname(cls.targetName) || ext)
      : path.basename(src, ext);
    const cleanStem = sanitizeSlug(rawStem);
    let candidateName = `${cleanStem}${ext}`;
    let suffix = 2;
    while (usedTargetNames.has(candidateName)) {
      candidateName = `${cleanStem}-${suffix}${ext}`;
      suffix++;
    }
    usedTargetNames.add(candidateName);

    const dest = path.resolve(refsDir, candidateName);
    if (!dest.startsWith(refsDir + path.sep)) {
      return { exitCode: 1, result: pathEscape("Destination image path escapes references directory.") };
    }
    try {
      const destStat = fs.lstatSync(dest);
      if (destStat.isSymbolicLink()) {
        return { exitCode: 1, result: pathEscape(`Refusing symbolic link destination: ${dest}`) };
      }
    } catch (err: any) {
      if (err.code !== "ENOENT") throw err;
    }

    const rel = `references/${candidateName}`;
    batchByHash.set(sha256, rel);
    plannedImports.push({ src, dest, rel, sha256, dims, classification: cls });

    const isGeneric = GENERIC_SHOT_RE.test(path.basename(src, ext)) || /^[\d_-]{6,}$/.test(path.basename(src, ext));
    if (cls?.uncertain || cls?.confidence === "low" || (!cls?.route && !cls?.targetName && isGeneric)) {
      uncertainPlan.push({
        source: src,
        target: rel,
        reason: cls?.reason ?? "Generic screenshot filename; inspect visually to confirm page type and route.",
      });
    }
  }

  // Group summary from classifications if provided
  const groupsMap = new Map<string, string[]>();
  for (const item of plannedImports) {
    const g = item.classification?.group;
    if (g) {
      const list = groupsMap.get(g) ?? [];
      list.push(item.rel);
      groupsMap.set(g, list);
    }
  }
  const groups = Array.from(groupsMap.entries()).map(([name, files]) => ({ name, files }));

  if (dryRun) {
    return {
      exitCode: 0,
      result: {
        status: "planned",
        mode: transferMode === "move" ? "root_auto_discover" : "explicit_import",
        directory: dir,
        plan: {
          transferMode,
          imports: plannedImports.map((p) => ({
            source: p.src,
            target: p.rel,
            sha256: p.sha256,
            width: p.dims.width,
            height: p.dims.height,
            ...(p.classification?.route ? { route: p.classification.route } : {}),
            ...(p.classification?.group ? { group: p.classification.group } : {}),
          })),
          duplicatesSkipped,
          skippedAssets: rootScan.skippedAssets,
          uncertainClassifications: uncertainPlan,
          groups,
        },
      },
    };
  }

  // Execute transactionally with full rollback on failure
  const createdDirs: string[] = [];
  const createdFiles: string[] = [];
  const movedRecords: Array<{ src: string; dest: string }> = [];
  const copiedRecords: Array<{ src: string; dest: string }> = [];
  const overwrittenBackups: Array<{ filePath: string; content: Buffer }> = [];

  const rollback = () => {
    for (const moved of movedRecords.reverse()) {
      try {
        if (fs.existsSync(moved.dest) && !fs.existsSync(moved.src)) {
          moveFilePreservingBytes(moved.dest, moved.src);
        }
      } catch {
        // best-effort rollback
      }
    }
    for (const f of [...copiedRecords.map((c) => c.dest), ...createdFiles].reverse()) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // best-effort rollback
      }
    }
    for (const b of overwrittenBackups.reverse()) {
      try {
        fs.writeFileSync(b.filePath, b.content);
      } catch {
        // best-effort rollback
      }
    }
    for (const d of createdDirs.reverse()) {
      try {
        if (fs.existsSync(d) && fs.readdirSync(d).length === 0) {
          fs.rmdirSync(d);
        }
      } catch {
        // best-effort rollback
      }
    }
  };

  try {
    if (!fs.existsSync(refsDir)) {
      fs.mkdirSync(refsDir, { recursive: true });
      createdDirs.push(refsDir);
    }

    for (const item of plannedImports) {
      if (overwrite && fs.existsSync(item.dest)) {
        overwrittenBackups.push({ filePath: item.dest, content: fs.readFileSync(item.dest) });
        fs.unlinkSync(item.dest);
      }
      if (transferMode === "move") {
        moveFilePreservingBytes(item.src, item.dest);
        movedRecords.push({ src: item.src, dest: item.dest });
      } else {
        fs.copyFileSync(item.src, item.dest);
        copiedRecords.push({ src: item.src, dest: item.dest });
      }
    }

    // If every root candidate was a duplicate of an existing reference image, handle idempotently
    const configPath = path.join(dir, "pixelproof.config.json");
    const manifestPath = path.join(dir, "references.json");
    const hadManifestBefore = fs.existsSync(manifestPath);
    if (hadManifestBefore && overwrite) {
      overwrittenBackups.push({ filePath: manifestPath, content: fs.readFileSync(manifestPath) });
    }

    const configRes = ensureConfigFile(dir, overwrite);
    if (configRes.status === "failed") {
      rollback();
      return { exitCode: 1, result: { ...configRes, rolledBack: true } };
    }
    if (configRes.status === "created") {
      createdFiles.push(configPath);
    }

    // Build classifications map for discover.py
    const pyCls: Record<string, any> = {};
    for (const item of plannedImports) {
      if (item.classification) {
        pyCls[item.rel] = {
          id: item.classification.id ?? path.basename(item.rel, path.extname(item.rel)),
          route: item.classification.route,
          confidence: item.classification.confidence,
          uncertain: item.classification.uncertain,
          reason: item.classification.reason,
        };
      }
    }

    const { exitCode, result } = await discoverProject({
      dir,
      baseUrl: options.baseUrl,
      overwrite: overwrite || hadManifestBefore,
      classifications: pyCls,
      pythonCommand: options.pythonCommand,
    });

    if (result.status !== "discovered") {
      rollback();
      return { exitCode: exitCode || 1, result: { ...result, rolledBack: true } };
    }

    if (!hadManifestBefore) {
      createdFiles.push(manifestPath);
    }

    const importedRelFiles = plannedImports.map((p) => p.rel);
    const outCreatedFiles = [...importedRelFiles, "references.json"];
    if (configRes.status === "created") outCreatedFiles.push("pixelproof.config.json");

    return {
      exitCode: 0,
      result: {
        status: "created",
        mode:
          plannedImports.length === 0 && duplicatesSkipped.length > 0
            ? "already_initialized"
            : transferMode === "move"
              ? "root_imported_and_discovered"
              : "imported_and_discovered",
        idempotent: plannedImports.length === 0 && duplicatesSkipped.length > 0,
        directory: dir,
        createdFiles: outCreatedFiles,
        movedFiles: movedRecords.map((m) => ({
          from: path.relative(dir, m.src),
          to: path.relative(dir, m.dest).split(path.sep).join("/"),
        })),
        copiedFiles: copiedRecords.map((c) => path.relative(dir, c.dest).split(path.sep).join("/")),
        duplicatesSkipped,
        skippedAssets: rootScan.skippedAssets,
        uncertainClassifications: result.uncertainClassifications ?? uncertainPlan,
        groups,
        referenceCount: result.referenceCount,
        baseUrlSource: result.baseUrlSource,
        manifest: result.manifest,
        ...(result.slices ? { slices: result.slices } : {}),
      },
    };
  } catch (err: any) {
    rollback();
    return {
      exitCode: 1,
      result: {
        status: "failed",
        rolledBack: true,
        error: makeError("write_failed", err?.message ?? String(err)),
      },
    };
  }
}
