/**
 * npm modules of plugin overlay code. `fuse-plugin pack` bundles the modules of each plugin into one CommonJS file
 * in the plugin's `vendor/` folder. The stage runs that file with `new Function`, because the SFC loader puts every
 * `.js` and `.mjs` file through a babel transform, and for a large package that transform takes seconds.
 */

/** The npm modules of one plugin, as the runtime sends them in `overlay:vendors`. */
export interface VendorMap {
  bundle: string;
  modules: ReadonlySet<string>;
}

/** The type that getFile gives a vendor module, so that handleModule runs the bundle and the loader does not transform it. */
export const VENDOR_TYPE = ".fuse-vendor";
const MODULE_PARAM = "?module=";

const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

/** The plugin whose package holds the file at `url`, or null for a URL outside the plugin file routes. */
export function ownerPlugin(url: string): string | null {
  const m = /\/overlay-(?:asset|file)\/([^/?#]+)\//.exec(url);
  return m ? decodeURIComponent(m[1]!) : null;
}

/** The URL of one module in its plugin's bundle. It has no dev revision, because the bundle name changes with its text. */
export function vendorUrl(assetRoot: string, pluginId: string, vendor: VendorMap, specifier: string): string {
  return `${assetRoot}/${encodeURIComponent(pluginId)}/vendor/${vendor.bundle}${MODULE_PARAM}${encodeURIComponent(specifier)}`;
}

/**
 * esbuild takes `default` from a required module only when the module sets `__esModule`. The namespace that `import()`
 * gives does not set it, so the bundle gets a copy of each host module that does.
 */
function esModule(ns: unknown): unknown {
  return Object.defineProperty(Object.assign(Object.create(null), ns), "__esModule", { value: true });
}

async function fetchText(url: string): Promise<string> {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
  return resp.text();
}

/**
 * The run bundles, by URL. Each bundle runs once in the page, so the overlays of one plugin share one copy of each
 * module, as they would in a bundled app. A package that registers a global, such as a custom element, needs that.
 */
const bundles = new Map<string, Promise<Record<string, unknown>>>();

function runBundle(url: string, host: Record<string, unknown>, read: (url: string) => Promise<string>): Promise<Record<string, unknown>> {
  const cached = bundles.get(url);
  if (cached) return cached;
  // A new build of the plugin has a new bundle name. The views that loaded the old bundle keep their modules.
  const pluginPrefix = url.slice(0, url.lastIndexOf("/") + 1);
  for (const key of [...bundles.keys()]) if (key.startsWith(pluginPrefix)) bundles.delete(key);

  const run = (async () => {
    const source = await read(url);
    const shims = new Map<string, unknown>();
    const require = (id: string): unknown => {
      if (!hasOwn(host, id)) throw new Error(`${url} needs '${id}', which the stage does not give`);
      if (!shims.has(id)) shims.set(id, esModule(host[id]));
      return shims.get(id);
    };
    const module = { exports: {} as Record<string, unknown> };
    new Function("require", "module", "exports", `${source}\n//# sourceURL=${url}`)(require, module, module.exports);
    return module.exports;
  })();
  bundles.set(url, run);
  // A failed load can work on the next try, for example after the runtime restarts.
  run.catch(() => {
    if (bundles.get(url) === run) bundles.delete(url);
  });
  return run;
}

/** The namespace of the module that `url` names. The pack sets `__esModule` on it, so the loader takes `default` from it. */
export async function loadVendorModule(
  url: string,
  host: Record<string, unknown>,
  read: (url: string) => Promise<string> = fetchText,
): Promise<unknown> {
  const at = url.indexOf(MODULE_PARAM);
  if (at < 0) throw new Error(`${url} names no vendor module`);
  const bundleUrl = url.slice(0, at);
  const specifier = decodeURIComponent(url.slice(at + MODULE_PARAM.length));
  const exportsBySpecifier = await runBundle(bundleUrl, host, read);
  if (!hasOwn(exportsBySpecifier, specifier)) throw new Error(`${bundleUrl} has no module '${specifier}'`);
  return exportsBySpecifier[specifier];
}
