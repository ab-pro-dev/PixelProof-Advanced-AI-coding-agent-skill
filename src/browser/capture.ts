/**
 * PixelProof browser screenshot capture utility using Playwright.
 *
 * Notes on architecture, readiness, and conventions:
 * - Statuses ("captured", "failed"), error codes ("url_not_allowed", "navigation_failed",
 *   "timeout", "write_failed", "output_exists", "readiness_timeout", "invalid_option"),
 *   option names (waitUntil, readySelector, waitForFonts, disableAnimations, allowExternal,
 *   locale, timezoneId, colorScheme, reducedMotion), and their default values are AGENT PROPOSALS
 *   pending open question Q5.
 * - networkidle is NOT used as the default readiness strategy per spec §12, because
 *   modern web applications frequently keep connections open (SSE, WebSocket, analytics),
 *   causing networkidle to stall or timeout. The default wait strategy is "load".
 *   networkidle must be chosen explicitly, never as default.
 * - Readiness strategies: Supports waiting for document fonts (`waitForFonts: true`) and
 *   explicit readiness selector visibility (`readySelector?: string`).
 * - Deterministic rendering (§13): Disables animations and hides caret by default using Playwright's
 *   built-in screenshot options (`animations: "disabled"`, `caret: "hide"`). Applies fixed context
 *   defaults for locale ("en-US"), timezone ("UTC"), color scheme ("light"), and reduced motion ("reduce").
 * - Connect-only: PixelProof does not start or manage application servers.
 * - Capture type: viewport only (captureType "viewport" per spec §5.1, pending Q4).
 * - Security (§13): Restricts navigation by default to local hosts (localhost, 127.0.0.1, ::1).
 *   External navigation requires explicit allowExternal: true. Non-http(s) schemes are rejected.
 *   Secrets, cookies, and tokens are never logged.
 * - Browser sandbox remains enabled; sandbox is never disabled.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { chromium, type Browser } from "playwright";
import { makeError } from "../core/hints.js";

export type WaitUntilStrategy = "load" | "domcontentloaded" | "networkidle";
export type CaptureType = "viewport" | "fullPage" | "selector" | "section";
export type ColorScheme = "light" | "dark" | "no-preference";
export type ColorSchemeOption = ColorScheme | "auto";
export type ReducedMotion = "reduce" | "no-preference";

export interface ThemeAttributeConfig {
  target?: "html" | "body";
  attribute: string;
  value: string;
}

export interface CaptureReadinessInfo {
  status: "ready" | "partial";
  fontsReady: boolean;
  imagesTotal: number;
  imagesLoaded: number;
  brokenImages: string[];
  readyAfterMs: number;
  waitUntil: WaitUntilStrategy;
}

export type BrowserLauncher = (options?: Parameters<typeof chromium.launch>[0]) => Promise<Browser>;

// AGENT PROPOSAL: Browser launcher injection for tests without changing production behavior.
// Must NOT be exposed through captureFromManifest options or any future CLI flag.
let defaultBrowserLauncher: BrowserLauncher = (launchOptions) => chromium.launch(launchOptions);

/**
 * Set the default browser launcher (used for test isolation).
 * AGENT PROPOSAL: Test hook only. Must NOT be exposed through captureFromManifest options or CLI flags.
 * Guarded to work ONLY when process.env.NODE_ENV === "test".
 */
export function setDefaultBrowserLauncher(launcher: BrowserLauncher): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error(
      "setDefaultBrowserLauncher is restricted to test environments (NODE_ENV must be 'test')."
    );
  }
  defaultBrowserLauncher = launcher;
}

/**
 * Reset the default browser launcher to Playwright's chromium.launch.
 * AGENT PROPOSAL: Test hook only.
 */
export function resetDefaultBrowserLauncher(): void {
  defaultBrowserLauncher = (launchOptions) => chromium.launch(launchOptions);
}

export interface Viewport {
  width: number;
  height: number;
}

export interface CaptureOptions {
  url: string;
  outputPath: string;
  viewport: Viewport;
  captureType?: CaptureType; // default "viewport"
  captureSelector?: string; // CSS selector when captureType === "selector" or "section"
  scrollY?: number; // vertical scroll offset in CSS px for section/scroll capture
  anchor?: string; // CSS selector or #anchor to scroll into view before capture
  deviceScaleFactor?: number; // default 1
  timeoutMs?: number; // default 30000
  allowExternal?: boolean; // default false (AGENT PROPOSAL)
  overwrite?: boolean; // default false
  waitUntil?: WaitUntilStrategy; // default "load" (AGENT PROPOSAL)
  readySelector?: string; // wait for element to be visible after navigation
  waitForFonts?: boolean; // default true (AGENT PROPOSAL)
  disableAnimations?: boolean; // default true (AGENT PROPOSAL)
  locale?: string; // default "en-US" (AGENT PROPOSAL)
  timezoneId?: string; // default "UTC" (AGENT PROPOSAL)
  colorScheme?: ColorSchemeOption; // default "auto" (resolves from hint or "no-preference")
  referenceThemeHint?: "light" | "dark" | "ambiguous";
  themeStorage?: Record<string, string>; // localStorage keys for app-managed themes
  themeAttribute?: ThemeAttributeConfig; // DOM attribute for app-managed themes
  zoom?: number; // browser zoom factor (default 1)
  waitForImages?: boolean; // default true
  stabilizationMs?: number; // optional bounded post-readiness delay (max 5000ms)
  reducedMotion?: ReducedMotion; // default "reduce" (AGENT PROPOSAL)
  route?: string; // optional route label for metadata
  metadataPath?: string; // optional path to persist structured capture metadata JSON
  /**
   * Optional internal launcher hook for testing (default: Playwright's chromium.launch).
   * AGENT PROPOSAL: Internal test injection only. Must NOT be exposed through
   * captureFromManifest options or any future CLI flag.
   */
  launcher?: BrowserLauncher;
}

export interface CaptureSuccess {
  status: "captured";
  url: string;
  route?: string;
  captureType: CaptureType;
  outputPath: string;
  viewport: Viewport;
  outputDimensions: Viewport;
  deviceScaleFactor: number;
  colorScheme: ColorScheme;
  colorSchemeSource: "explicit" | "inferred_reference" | "default_no_preference";
  zoom: number;
  locale: string;
  timezoneId: string;
  scrollPosition: { scrollY: number; anchor?: string };
  timestamp: string; // ISO 8601 string
  consoleErrors: string[];
  browserVersion: string;
  platform: string;
  readyAfterMs: number;
  waitUntil: WaitUntilStrategy;
  readiness: CaptureReadinessInfo;
  assumptions: string[];
  warnings: string[];
  metadataPath?: string;
}

export interface CaptureFailure {
  status: "failed";
  error: {
    code:
      | "url_not_allowed"
      | "navigation_failed"
      | "timeout"
      | "write_failed"
      | "output_exists"
      | "readiness_timeout"
      | "selector_not_found"
      | "invalid_option";
    message: string;
    hint?: string;
  };
  url: string;
}

export type CaptureResult = CaptureSuccess | CaptureFailure;

const ALLOWED_LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const VALID_WAIT_UNTIL = new Set(["load", "domcontentloaded", "networkidle"]);

function isLocalHostname(hostname: string): boolean {
  return ALLOWED_LOCAL_HOSTNAMES.has(hostname.toLowerCase());
}

/**
 * Capture a deterministic screenshot of a web page at a specific viewport dimension using Playwright.
 *
 * @param options Capture options including URL, destination path, viewport, and readiness settings.
 * @returns A JSON-serializable CaptureResult object indicating success or failure.
 */
export async function captureUrl(options: CaptureOptions): Promise<CaptureResult> {
  // 1. Validate options before launching browser
  const waitUntil: WaitUntilStrategy = options.waitUntil ?? "load";
  if (!VALID_WAIT_UNTIL.has(waitUntil)) {
    return {
      status: "failed",
      error: makeError(
        "invalid_option",
        `Invalid waitUntil option: '${options.waitUntil}'. Allowed values: load, domcontentloaded, networkidle.`
      ),
      url: options.url,
    };
  }

  // 2. Validate URL syntax and protocol
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(options.url);
  } catch {
    return {
      status: "failed",
      error: makeError("url_not_allowed", `Invalid URL: ${options.url}`),
      url: options.url,
    };
  }

  // Reject non-http(s) schemes always, even if allowExternal is true
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    return {
      status: "failed",
      error: makeError(
        "url_not_allowed",
        `Scheme '${parsedUrl.protocol}' is not allowed. Only http: and https: are permitted.`
      ),
      url: options.url,
    };
  }

  // Enforce local-only by default (§13 security requirement)
  const isExternalAllowed = options.allowExternal === true;
  if (!isExternalAllowed && !isLocalHostname(parsedUrl.hostname)) {
    return {
      status: "failed",
      error: makeError(
        "url_not_allowed",
        `Host '${parsedUrl.hostname}' is not allowed by default. Only local hosts (localhost, 127.0.0.1, ::1) are permitted unless allowExternal: true is explicitly specified.`
      ),
      url: options.url,
    };
  }

  // 3. Validate output path and overwrite policy
  const resolvedOutPath = path.resolve(options.outputPath);
  if (!options.overwrite && fs.existsSync(resolvedOutPath)) {
    return {
      status: "failed",
      error: makeError(
        "output_exists",
        `Output file already exists at ${resolvedOutPath}. Use overwrite: true to replace.`
      ),
      url: options.url,
    };
  }

  try {
    fs.mkdirSync(path.dirname(resolvedOutPath), { recursive: true });
  } catch (err: any) {
    return {
      status: "failed",
      error: makeError(
        "write_failed",
        `Failed to create output directory: ${err?.message ?? String(err)}`
      ),
      url: options.url,
    };
  }

function readPngDimensions(filePath: string, fallback: Viewport): Viewport {
  try {
    const fd = fs.openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(24);
      const bytesRead = fs.readSync(fd, buf, 0, 24, 0);
      if (
        bytesRead >= 24 &&
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47
      ) {
        const width = buf.readUInt32BE(16);
        const height = buf.readUInt32BE(20);
        if (width > 0 && height > 0) {
          return { width, height };
        }
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // Fallback to viewport-scaled dimensions when file isn't a PNG or test mock wrote dummy bytes
  }
  return fallback;
}

function resolveColorScheme(
  requested: ColorSchemeOption | undefined,
  hint: "light" | "dark" | "ambiguous" | undefined,
  assumptions: string[],
  warnings: string[]
): {
  colorScheme: ColorScheme;
  source: "explicit" | "inferred_reference" | "default_no_preference";
} {
  if (requested === "light" || requested === "dark" || requested === "no-preference") {
    return { colorScheme: requested, source: "explicit" };
  }
  if (hint === "dark" || hint === "light") {
    assumptions.push(
      `Inferred colorScheme '${hint}' from reference appearance (supporting evidence); set explicit colorScheme if application manages theme via state.`
    );
    return { colorScheme: hint, source: "inferred_reference" };
  }
  if (hint === "ambiguous") {
    warnings.push(
      "Uncertain theme assumption: reference appearance is ambiguous between light and dark; using browser 'no-preference'."
    );
  } else {
    assumptions.push(
      "No explicit colorScheme configured; using browser 'no-preference' instead of assuming light mode."
    );
  }
  return { colorScheme: "no-preference", source: "default_no_preference" };
}

  // 4. Launch browser and set up context with configurable defaults
  const launchBrowser = options.launcher ?? defaultBrowserLauncher;
  const deviceScaleFactor = options.deviceScaleFactor ?? 1;
  const timeoutMs = options.timeoutMs ?? 30000;
  const waitForFonts = options.waitForFonts !== false; // default true
  const waitForImages = options.waitForImages !== false; // default true
  const disableAnimations = options.disableAnimations !== false; // default true
  const stabilizationMs = Math.min(5000, Math.max(0, options.stabilizationMs ?? 0));
  const zoom = typeof options.zoom === "number" && Number.isFinite(options.zoom) && options.zoom > 0 ? options.zoom : 1;
  const locale = options.locale ?? "en-US";
  const timezoneId = options.timezoneId ?? "UTC";
  const reducedMotion = options.reducedMotion ?? "reduce";
  const assumptions: string[] = [];
  const warnings: string[] = [];

  if (!options.locale) assumptions.push("locale defaulted to 'en-US'");
  if (!options.timezoneId) assumptions.push("timezoneId defaulted to 'UTC'");
  if (options.deviceScaleFactor === undefined) assumptions.push("deviceScaleFactor defaulted to 1");
  if (zoom !== 1) assumptions.push(`browser CSS zoom applied: ${zoom}`);

  const resolvedTheme = resolveColorScheme(
    options.colorScheme,
    options.referenceThemeHint,
    assumptions,
    warnings
  );
  const colorScheme = resolvedTheme.colorScheme;

  let browser: Browser | null = null;

  try {
    browser = await launchBrowser({
      headless: true,
    });

    const browserVersion = browser.version();
    const platform = process.platform;

    const context = await browser.newContext({
      viewport: {
        width: options.viewport.width,
        height: options.viewport.height,
      },
      deviceScaleFactor,
      locale,
      timezoneId,
      colorScheme,
      reducedMotion,
    });

    if (options.themeStorage && Object.keys(options.themeStorage).length > 0) {
      const storageEntries = Object.entries(options.themeStorage);
      await context.addInitScript((entries: Array<[string, string]>) => {
        try {
          for (const [k, v] of entries) {
            window.localStorage.setItem(k, v);
          }
        } catch {
          // Ignore storage access errors on opaque origins
        }
      }, storageEntries);
    }

    const page = await context.newPage();
    const consoleErrors: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });

    page.on("pageerror", (err) => {
      consoleErrors.push(err.message);
    });

    // 5. Navigate to target URL with configured waitUntil
    const startTime = performance.now();
    try {
      await page.goto(options.url, {
        waitUntil,
        timeout: timeoutMs,
      });
    } catch (navErr: any) {
      const isTimeout =
        navErr?.name === "TimeoutError" ||
        (typeof navErr?.message === "string" && navErr.message.includes("Timeout"));
      return {
        status: "failed",
        error: makeError(
          isTimeout ? "timeout" : "navigation_failed",
          navErr?.message ?? String(navErr)
        ),
        url: options.url,
      };
    }
    const navEndTime = performance.now();

    // Apply app-level DOM theme attribute and zoom if configured
    if (options.themeAttribute || zoom !== 1) {
      try {
        await page.evaluate(
          ({ attr, zoomVal }: { attr?: ThemeAttributeConfig; zoomVal: number }) => {
            if (attr) {
              const el = attr.target === "body" ? document.body : document.documentElement;
              el?.setAttribute(attr.attribute, attr.value);
            }
            if (zoomVal !== 1 && document.documentElement) {
              (document.documentElement.style as any).zoom = String(zoomVal);
            }
          },
          { attr: options.themeAttribute, zoomVal: zoom }
        );
      } catch {
        warnings.push("Failed to apply themeAttribute or zoom on target document.");
      }
    }

    // 6. Readiness handling: fonts, images, and readySelector
    let fontsReady = true;
    if (waitForFonts) {
      try {
        await page.evaluate(async () => {
          if ("fonts" in document) {
            await (document as any).fonts.ready;
          }
        });
      } catch {
        fontsReady = false;
        warnings.push("Document font readiness check did not complete cleanly.");
      }
    }

    let imagesTotal = 0;
    let imagesLoaded = 0;
    let brokenImages: string[] = [];
    if (waitForImages) {
      const remainingForImages = Math.max(250, Math.min(5000, timeoutMs - (performance.now() - startTime)));
      try {
        const imgStats = await page.evaluate(async (maxWaitMs: number) => {
          const imgs = Array.from(document.images);
          if (imgs.length === 0) {
            return { total: 0, loaded: 0, broken: [] as string[] };
          }
          await Promise.race([
            Promise.all(
              imgs.map((img) =>
                img.complete
                  ? Promise.resolve()
                  : new Promise<void>((resolve) => {
                      img.addEventListener("load", () => resolve(), { once: true });
                      img.addEventListener("error", () => resolve(), { once: true });
                    })
              )
            ),
            new Promise<void>((resolve) => setTimeout(resolve, maxWaitMs)),
          ]);
          const broken: string[] = [];
          let loaded = 0;
          for (const img of imgs) {
            if (img.complete && img.naturalWidth > 0) {
              loaded++;
            } else {
              broken.push(img.currentSrc || img.src || "<inline-img>");
            }
          }
          return { total: imgs.length, loaded, broken };
        }, remainingForImages);
        imagesTotal = imgStats.total;
        imagesLoaded = imgStats.loaded;
        brokenImages = imgStats.broken;
        if (brokenImages.length > 0) {
          warnings.push(`${brokenImages.length} image(s) failed to load or remained incomplete.`);
        }
      } catch {
        warnings.push("Image readiness check did not complete cleanly.");
      }
    }

    if (options.readySelector) {
      const elapsedSoFar = performance.now() - startTime;
      const selectorRemainingMs = Math.max(1, timeoutMs - elapsedSoFar);
      try {
        await page.locator(options.readySelector).waitFor({
          state: "visible",
          timeout: selectorRemainingMs,
        });
      } catch (selErr: any) {
        const isTimeout =
          selErr?.name === "TimeoutError" ||
          (typeof selErr?.message === "string" && selErr.message.includes("Timeout"));
        return {
          status: "failed",
          error: makeError(
            isTimeout ? "readiness_timeout" : "navigation_failed",
            selErr?.message ?? String(selErr)
          ),
          url: options.url,
        };
      }
    }
    const readyEndTime = performance.now();
    const readyAfterMs = Math.round(readyEndTime - navEndTime);

    if (stabilizationMs > 0) {
      await page.waitForTimeout(stabilizationMs);
    }

    // 7. Capture screenshot (viewport, fullPage, selector, or section) with deterministic options
    const elapsedBeforeShot = performance.now() - startTime;
    const shotRemainingMs = Math.max(1, timeoutMs - elapsedBeforeShot);
    const captureType: CaptureType = options.captureType ?? "viewport";
    const targetSel = options.captureSelector?.trim();
    let finalScrollY = typeof options.scrollY === "number" ? options.scrollY : 0;

    try {
      if (captureType === "selector" || (captureType === "section" && targetSel)) {
        if (!targetSel) {
          return {
            status: "failed",
            error: makeError("invalid_option", "captureSelector is required when captureType is 'selector'."),
            url: options.url,
          };
        }
        const locator = page.locator(targetSel).first();
        try {
          await locator.waitFor({ state: "visible", timeout: shotRemainingMs });
        } catch (selErr: any) {
          return {
            status: "failed",
            error: makeError(
              "selector_not_found",
              `Selector '${targetSel}' did not become visible: ${selErr?.message ?? String(selErr)}`
            ),
            url: options.url,
          };
        }
        await locator.screenshot({
          path: resolvedOutPath,
          timeout: shotRemainingMs,
          animations: disableAnimations ? "disabled" : "allow",
          caret: disableAnimations ? "hide" : "initial",
        });
      } else {
        const anchorSel = options.anchor?.trim();
        if (typeof options.scrollY === "number" && options.scrollY > 0) {
          await page.evaluate(async (y: number) => {
            window.scrollTo({ top: y, left: 0, behavior: "instant" as ScrollBehavior });
            await new Promise((r) => requestAnimationFrame(() => r(null)));
          }, options.scrollY);
        } else if (anchorSel) {
          const anchorLocator = page.locator(anchorSel).first();
          try {
            await anchorLocator.waitFor({ state: "visible", timeout: shotRemainingMs });
            await anchorLocator.scrollIntoViewIfNeeded({ timeout: shotRemainingMs });
            await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
          } catch (anchorErr: any) {
            return {
              status: "failed",
              error: makeError(
                "selector_not_found",
                `Anchor '${anchorSel}' did not become visible: ${anchorErr?.message ?? String(anchorErr)}`
              ),
              url: options.url,
            };
          }
        }
        await page.screenshot({
          path: resolvedOutPath,
          fullPage: captureType === "fullPage",
          timeout: shotRemainingMs,
          animations: disableAnimations ? "disabled" : "allow",
          caret: disableAnimations ? "hide" : "initial",
        });
      }
    } catch (shotErr: any) {
      const isTimeout =
        shotErr?.name === "TimeoutError" ||
        (typeof shotErr?.message === "string" && shotErr.message.includes("Timeout"));
      return {
        status: "failed",
        error: makeError(
          isTimeout ? "timeout" : "write_failed",
          shotErr?.message ?? String(shotErr)
        ),
        url: options.url,
      };
    }

    const outputDimensions = readPngDimensions(resolvedOutPath, {
      width: Math.round(options.viewport.width * deviceScaleFactor),
      height: Math.round(options.viewport.height * deviceScaleFactor),
    });

    const readiness: CaptureReadinessInfo = {
      status: fontsReady && brokenImages.length === 0 ? "ready" : "partial",
      fontsReady,
      imagesTotal,
      imagesLoaded,
      brokenImages,
      readyAfterMs,
      waitUntil,
    };

    const successResult: CaptureSuccess = {
      status: "captured",
      url: options.url,
      ...(options.route ? { route: options.route } : {}),
      captureType,
      outputPath: options.outputPath,
      viewport: {
        width: options.viewport.width,
        height: options.viewport.height,
      },
      outputDimensions,
      deviceScaleFactor,
      colorScheme,
      colorSchemeSource: resolvedTheme.source,
      zoom,
      locale,
      timezoneId,
      scrollPosition: {
        scrollY: finalScrollY,
        ...(options.anchor ? { anchor: options.anchor } : {}),
      },
      timestamp: new Date().toISOString(),
      consoleErrors,
      browserVersion,
      platform,
      readyAfterMs,
      waitUntil,
      readiness,
      assumptions,
      warnings,
      ...(options.metadataPath ? { metadataPath: options.metadataPath } : {}),
    };

    if (options.metadataPath) {
      try {
        const resolvedMetaPath = path.resolve(options.metadataPath);
        fs.mkdirSync(path.dirname(resolvedMetaPath), { recursive: true });
        fs.writeFileSync(resolvedMetaPath, JSON.stringify(successResult, null, 2) + "\n", "utf8");
      } catch {
        warnings.push(`Failed to persist capture metadata to ${options.metadataPath}`);
      }
    }

    return successResult;
  } catch (err: any) {
    const isTimeout =
      err?.name === "TimeoutError" ||
      (typeof err?.message === "string" && err.message.includes("Timeout"));
    return {
      status: "failed",
      error: makeError(
        isTimeout ? "timeout" : "navigation_failed",
        err?.message ?? String(err)
      ),
      url: options.url,
    };
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}
