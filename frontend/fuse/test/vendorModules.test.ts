import { test } from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "vue3-sfc-loader/dist/vue3-sfc-loader-node.mjs";
import { loadVendorModule, ownerPlugin, VENDOR_TYPE, vendorUrl, type VendorMap } from "../src/overlay/vendorModules.ts";

const ROOT = "http://127.0.0.1:9/overlay-asset";

// esbuild output of `fuse-plugin pack` for an ESM package that imports vue and has a subpath, and a CommonJS package.
const BUNDLE = `var j=Object.create;var n=Object.defineProperty;var O=Object.getOwnPropertyDescriptor;var d=Object.getOwnPropertyNames;var k=Object.getPrototypeOf,w=Object.prototype.hasOwnProperty;var g=(t,e)=>()=>{try{return e||t((e={exports:{}}).exports,e),e.exports}catch(r){throw e=0,r}},c=(t,e)=>{for(var r in e)n(t,r,{get:e[r],enumerable:!0})},u=(t,e,r,f)=>{if(e&&typeof e=="object"||typeof e=="function")for(let s of d(e))!w.call(t,s)&&s!==r&&n(t,s,{get:()=>e[s],enumerable:!(f=O(e,s))||f.enumerable});return t};var h=(t,e,r)=>(r=t!=null?j(k(t)):{},u(e||!t||!t.__esModule?n(r,"default",{value:t,enumerable:!0}):r,t)),P=t=>u(n({},"__esModule",{value:!0}),t);var l=g((z,i)=>{i.exports=function(t){return"["+t+"]"};i.exports.twice=t=>t+t});var T={};c(T,{"cjs-lib":()=>y,"fake-lib":()=>D,"fake-lib/extra":()=>M});module.exports=P(T);var v=h(l());var a={};c(a,{Thing:()=>o,default:()=>b});var x=require("vue"),o=class{constructor(){this.r=(0,x.ref)(1)}};function b(){return new o}var m={};c(m,{isThing:()=>_});var _=t=>t instanceof o;var p=t=>Object.defineProperties(Object.create(null),{...Object.getOwnPropertyDescriptors(t),__esModule:{value:!0}}),y=p(v),D=p(a),M=p(m);`;

const host = { vue: { ref: (v: unknown) => ({ value: v }) } };

function reader(files: Record<string, string>) {
  const reads: string[] = [];
  const read = async (url: string): Promise<string> => {
    reads.push(url);
    if (!(url in files)) throw new Error(`HTTP 404 for ${url}`);
    return files[url]!;
  };
  return { reads, read };
}

const vendor = (bundle: string): VendorMap => ({ bundle, modules: new Set(["cjs-lib", "fake-lib", "fake-lib/extra"]) });

test("a module URL names the plugin that holds the importing file", () => {
  assert.equal(ownerPlugin(`${ROOT}/hud_x/ui/View.vue?v=3`), "hud_x");
  assert.equal(ownerPlugin("http://127.0.0.1:9/overlay-file/my%20id/a.vue"), "my id");
  assert.equal(ownerPlugin("http://127.0.0.1:9/other/hud_x/ui/View.vue"), null);
  assert.equal(vendorUrl(ROOT, "p", vendor("m1.cjs"), "@scope/pkg/sub"), `${ROOT}/p/vendor/m1.cjs?module=%40scope%2Fpkg%2Fsub`);
});

test("the modules of one bundle share one run and one copy of each package", async () => {
  const url = `${ROOT}/share/vendor/m1.cjs`;
  const { reads, read } = reader({ [url]: BUNDLE });
  const lib = (await loadVendorModule(vendorUrl(ROOT, "share", vendor("m1.cjs"), "fake-lib"), host, read)) as {
    default: () => unknown;
    __esModule: boolean;
  };
  const extra = (await loadVendorModule(vendorUrl(ROOT, "share", vendor("m1.cjs"), "fake-lib/extra"), host, read)) as {
    isThing: (x: unknown) => boolean;
  };
  const pad = (await loadVendorModule(vendorUrl(ROOT, "share", vendor("m1.cjs"), "cjs-lib"), host, read)) as {
    default: (s: string) => string;
    __esModule: boolean;
  };
  assert.equal(reads.length, 1);
  assert.equal(lib.__esModule, true);
  assert.equal(extra.isThing(lib.default()), true);
  assert.equal(pad.__esModule, true);
  assert.equal(pad.default("a"), "[a]");
  await assert.rejects(loadVendorModule(vendorUrl(ROOT, "share", vendor("m1.cjs"), "nope"), host, read), /has no module 'nope'/);
});

test("a new bundle of a plugin replaces the old one, and a failed load runs again on the next try", async () => {
  const m1 = `${ROOT}/swap/vendor/m1.cjs`;
  const m2 = `${ROOT}/swap/vendor/m2.cjs`;
  const files: Record<string, string> = { [m1]: BUNDLE };
  const { reads, read } = reader(files);
  await loadVendorModule(vendorUrl(ROOT, "swap", vendor("m1.cjs"), "cjs-lib"), host, read);
  await assert.rejects(loadVendorModule(vendorUrl(ROOT, "swap", vendor("m2.cjs"), "cjs-lib"), host, read), /HTTP 404/);
  files[m2] = BUNDLE;
  await loadVendorModule(vendorUrl(ROOT, "swap", vendor("m2.cjs"), "cjs-lib"), host, read);
  await loadVendorModule(vendorUrl(ROOT, "swap", vendor("m1.cjs"), "cjs-lib"), host, read);
  assert.deepEqual(reads, [m1, m2, m2, m1]);
});

test("a bundle that requires a module the stage does not give fails with its name", async () => {
  const url = `${ROOT}/needs/vendor/m1.cjs`;
  const { read } = reader({ [url]: `module.exports = { x: require("left-pad") };` });
  await assert.rejects(loadVendorModule(`${url}?module=x`, host, read), /needs 'left-pad'/);
});

test("compiled overlay code gets default, named and namespace imports of vendor modules", async () => {
  const entry = `${ROOT}/sfc/ui/main.mjs`;
  const bundleUrl = `${ROOT}/sfc/vendor/m1.cjs`;
  const sources: Record<string, string> = {
    [entry]: [
      `import make, { Thing } from "fake-lib";`,
      `import * as ns from "fake-lib";`,
      `import { isThing } from "fake-lib/extra";`,
      `import pad, { twice } from "cjs-lib";`,
      `const t = make();`,
      `export const result = [t instanceof Thing, isThing(t), ns.default === make, pad("a"), twice("b")];`,
    ].join("\n"),
  };
  const { read } = reader({ [bundleUrl]: BUNDLE });
  const vendors = new Map([["sfc", vendor("m1.cjs")]]);
  const vendorUrls = new Set<string>();
  // The same order as pathResolve in useSfcComponent: host module, relative path, npm module, cross-plugin file.
  const mod = (await loadModule(entry, {
    moduleCache: { vue: host.vue },
    pathResolve({ refPath, relPath }: { refPath?: string; relPath: string }) {
      const rel = String(relPath);
      if (rel === "vue" || /^https?:\/\//.test(rel)) return rel;
      const owner = refPath ? ownerPlugin(String(refPath)) : null;
      const v = owner ? vendors.get(owner) : undefined;
      if (owner && v?.modules.has(rel)) {
        const u = vendorUrl(ROOT, owner, v, rel);
        vendorUrls.add(u);
        return u;
      }
      return `${ROOT}/${rel}`;
    },
    async getFile(u: string) {
      if (vendorUrls.has(u)) return { type: VENDOR_TYPE, getContentData: async () => "" };
      return { getContentData: async () => sources[u] ?? "" };
    },
    async handleModule(type: string, _get: unknown, path: string) {
      if (type === VENDOR_TYPE) return loadVendorModule(String(path), host, read);
      return undefined;
    },
    addStyle() {},
  })) as { result: unknown[] };
  assert.deepEqual(mod.result, [true, true, true, "[a]", "bb"]);
});
