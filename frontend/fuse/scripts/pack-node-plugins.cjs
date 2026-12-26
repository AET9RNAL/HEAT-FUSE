const { execSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const RUNTIME_DIR = path.resolve(__dirname, '..', '..', '..', 'runtime')
const PLUGINS_SRC_DIR = path.resolve(__dirname, '..', '..', '..', 'plugins-src')
const packer = path.join(RUNTIME_DIR, 'scripts', 'pack-plugins.mjs')

// Plugins bundle the libraries of plugins-src/package.json. A fresh clone has no install yet.
if (!fs.existsSync(path.join(PLUGINS_SRC_DIR, 'node_modules'))) {
  console.log('[pack-plugins] installing plugins-src deps…')
  execSync('npm install', { cwd: PLUGINS_SRC_DIR, stdio: 'inherit' })
}

console.log('[pack-plugins] packing plugins-src → plugins-dist…')
execSync(`node "${packer}"`, { cwd: RUNTIME_DIR, stdio: 'inherit' })
