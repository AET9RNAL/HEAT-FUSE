// Runs a local npm registry (Verdaccio) and publishes the working copy of this
// package to it. With it, the plugin author workflow in README.md can be tried
// before a public release, with the same npm commands.
//
//   npm run registry           Start the registry, publish, and keep the registry running.
//   npm run registry:publish   Publish the working copy again to the running registry.
//
// A terminal gets the package from the local registry when npm_config_userconfig
// names the npmrc file that this script writes. Other terminals do not change.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PKG_DIR = fileURLToPath(new URL("..", import.meta.url));
const CONFIG = path.join(PKG_DIR, "local-registry", "config.yaml");
const STORAGE = path.join(PKG_DIR, "local-registry", "storage");
const NPMRC = path.join(STORAGE, "npmrc");
// The same address as `listen` in local-registry/config.yaml.
const REGISTRY = "http://127.0.0.1:4873/";
// Verdaccio 7 needs Node 24 or later. Version 6 runs on Node 22.
const VERDACCIO = "verdaccio@6.11.5";
const USER = "local";

const pkg = JSON.parse(fs.readFileSync(path.join(PKG_DIR, "package.json"), "utf-8"));
const scope = pkg.name.split("/")[0];

/** Runs npm. Through `npm run`, npm_execpath names npm-cli.js, which Node can start with no shell. */
function npm(args, { quiet = false, wait = true } = {}) {
  const npmCli = process.env.npm_execpath;
  const opts = { cwd: PKG_DIR, stdio: quiet ? "pipe" : "inherit", encoding: "utf-8" };
  const [cmd, argv, o] =
    npmCli && /npm-cli\.c?js$/.test(npmCli)
      ? [process.execPath, [npmCli, ...args], opts]
      : // npm is npm.cmd on Windows, which Node starts only through a shell.
        ["npm", args.map((a) => (/[\s"&|<>^]/.test(a) ? `"${a}"` : a)), { ...opts, shell: true }];
  return wait ? spawnSync(cmd, argv, o) : spawn(cmd, argv, o);
}

async function isUp() {
  try {
    return (await fetch(new URL("-/ping", REGISTRY))).ok;
  } catch {
    return false;
  }
}

async function waitUp(child) {
  // The first start downloads Verdaccio, so give it time.
  for (let i = 0; i < 600; i++) {
    if (child.exitCode !== null) throw new Error(`verdaccio stopped with code ${child.exitCode}`);
    if (await isUp()) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`no answer from ${REGISTRY} after 5 minutes`);
}

/** A token for the one local user. The first call makes the user. */
async function login() {
  const url = new URL(`-/user/org.couchdb.user:${USER}`, REGISTRY);
  const body = JSON.stringify({ name: USER, password: USER });
  const headers = { "content-type": "application/json" };
  let res = await fetch(url, { method: "PUT", headers, body });
  // Verdaccio answers 409 when the user exists. It logs in a user that sends its password as basic auth.
  if (res.status === 409) {
    const basic = Buffer.from(`${USER}:${USER}`).toString("base64");
    res = await fetch(url, { method: "PUT", headers: { ...headers, authorization: `Basic ${basic}` }, body });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) throw new Error(`login to ${REGISTRY} failed: ${res.status} ${data.error ?? ""}`.trim());
  return data.token;
}

async function publish() {
  if (!(await isUp())) throw new Error(`no registry at ${REGISTRY}. Start it with: npm run registry`);
  fs.mkdirSync(STORAGE, { recursive: true });
  fs.writeFileSync(NPMRC, `${scope}:registry=${REGISTRY}\n${REGISTRY.replace(/^https?:/, "")}:_authToken=${await login()}\n`);

  // Options on the command line override every npmrc file, so these calls cannot reach the public registry.
  const target = ["--registry", REGISTRY, `--${scope}:registry=${REGISTRY}`, "--userconfig", NPMRC];
  const spec = `${pkg.name}@${pkg.version}`;
  // A registry takes a version one time only. Remove the old copy, so that each run publishes the working copy.
  if (npm(["unpublish", spec, "--force", ...target], { quiet: true }).status === 0) console.log(`Removed the old ${spec} from the local registry.`);
  const r = npm(["publish", ...target]);
  if (r.status !== 0) throw new Error(`npm publish stopped with code ${r.status}`);

  console.log(`
The local registry has ${spec}.

To work as a plugin author, open a new terminal and give it this setting:

  PowerShell:  $env:npm_config_userconfig = "${NPMRC}"
  bash:        export npm_config_userconfig="${NPMRC.replace(/\\/g, "/")}"

Then use the commands in README.md, in a folder outside this repository.
After the next publish, delete node_modules and package-lock.json in the plugin, then run npm install.
`);
}

async function start() {
  if (await isUp()) throw new Error(`a registry runs at ${REGISTRY} already. To publish again: npm run registry:publish`);
  const child = npm(["exec", "--yes", `--package=${VERDACCIO}`, "--", "verdaccio", "--config", CONFIG], { wait: false });
  child.on("exit", (code) => process.exit(code ?? 0));
  await waitUp(child);
  await publish();
  console.log("The registry keeps running. Press Ctrl+C to stop it.\n");
}

const commands = { start, publish };
const command = commands[process.argv[2] ?? "start"];
if (!command) {
  console.error("Usage: node scripts/local-registry.mjs [start | publish]");
  process.exit(2);
}
// exitCode and not exit(): a failed publish keeps the registry running, so a second publish can follow.
command().catch((e) => {
  console.error(`\nerror: ${e.message}`);
  process.exitCode = 1;
});
