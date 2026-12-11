// Public release build: `npx tauri build` with every local path remapped out of the
// binary, then a scan of the exe that fails the build if a local path or the username
// survived. Run from app/:
//
//   npm run release                              build, then scan
//   npm run release -- --bundles nsis            extra args go to `tauri build`
//   node scripts/build-release.js --check-only   scan the existing exe only
//
// Why: panic locations and file!() strings carry the absolute path of every crate
// source file (cargo registry, rustup toolchain, this repo), and stripping does not
// remove them. --remap-path-prefix rewrites them at compile time. Changing RUSTFLAGS
// makes cargo rebuild everything, so the first release build after a change is slow.
//
// Private builds that include app/ui/art.local.js: set CLAWD_ALLOW_LOCAL_ART=1 (see
// scripts/check-release.js). Nothing user-specific is written into this file; all
// paths are computed at run time.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const APP_DIR = path.resolve(__dirname, '..');
const REPO_DIR = path.resolve(APP_DIR, '..');
const TAURI_DIR = path.join(APP_DIR, 'src-tauri');
const EXE_NAME = process.platform === 'win32' ? 'clawd-pet.exe' : 'clawd-pet';

function cargoHomeDir() {
  return process.env.CARGO_HOME
    ? path.resolve(TAURI_DIR, process.env.CARGO_HOME)
    : path.join(os.homedir(), '.cargo');
}

function rustupHomeDir() {
  return process.env.RUSTUP_HOME
    ? path.resolve(TAURI_DIR, process.env.RUSTUP_HOME)
    : path.join(os.homedir(), '.rustup');
}

function targetDir() {
  // Cargo resolves a relative CARGO_TARGET_DIR against the directory it runs in (src-tauri).
  return process.env.CARGO_TARGET_DIR
    ? path.resolve(TAURI_DIR, process.env.CARGO_TARGET_DIR)
    : path.join(TAURI_DIR, 'target');
}

function releaseExePath() {
  return path.join(targetDir(), 'release', EXE_NAME);
}

// rustc applies the LAST matching --remap-path-prefix, so the broad home mapping comes
// first and the more specific ones (cargo/rustup homes and the repo, which may sit
// under home) come after it.
function remapTargets() {
  return [
    { label: 'home', from: os.homedir(), to: '/home' },
    { label: 'cargo home', from: cargoHomeDir(), to: '/cargo' },
    { label: 'rustup home', from: rustupHomeDir(), to: '/rustup' },
    { label: 'repo', from: REPO_DIR, to: '/clawd-pet' },
  ];
}

// Cargo takes RUSTFLAGS from the environment in place of any rustflags in a config
// file, so a config with rustflags would be silently dropped. Refuse instead.
function cargoConfigsWithRustflags() {
  const dirs = [];
  for (let d = TAURI_DIR; ; ) {
    dirs.push(d);
    const parent = path.dirname(d);
    if (parent === d) break;
    d = parent;
  }
  const candidates = [];
  for (const d of dirs) {
    candidates.push(path.join(d, '.cargo', 'config.toml'), path.join(d, '.cargo', 'config'));
  }
  candidates.push(path.join(cargoHomeDir(), 'config.toml'), path.join(cargoHomeDir(), 'config'));
  return candidates.filter(
    (f) => fs.existsSync(f) && /\brustflags\s*=/.test(fs.readFileSync(f, 'utf8'))
  );
}

// Builds the child environment. Existing flags are folded into CARGO_ENCODED_RUSTFLAGS
// so none is lost. The encoded variable is used instead of RUSTFLAGS because RUSTFLAGS
// is split on whitespace, which would break a home folder with a space in its name.
function buildEnv(targets) {
  const env = { ...process.env };
  let existing;
  if (env.CARGO_ENCODED_RUSTFLAGS) {
    existing = env.CARGO_ENCODED_RUSTFLAGS.split('\x1f').filter(Boolean);
  } else {
    existing = (env.RUSTFLAGS || '').split(/\s+/).filter(Boolean);
  }
  for (const key of Object.keys(env)) {
    if (/^CARGO_(BUILD|TARGET_[A-Z0-9_]+)_RUSTFLAGS$/.test(key)) {
      existing.push(...env[key].split(/\s+/).filter(Boolean));
    }
  }
  const remap = targets.map((t) => `--remap-path-prefix=${t.from}=${t.to}`);
  env.CARGO_ENCODED_RUSTFLAGS = existing.concat(remap).join('\x1f');
  delete env.RUSTFLAGS;
  return env;
}

// Strings that must not appear in a public exe. Matched case-insensitively (ASCII),
// as UTF-8 and as UTF-16LE, in backslash and forward-slash form.
function leakNeedles(targets) {
  const needles = [];
  for (const t of targets) {
    const forms = new Set([t.from, t.from.replace(/\\/g, '/'), t.from.replace(/\//g, '\\')]);
    for (const text of forms) needles.push({ label: t.label, text });
  }
  const names = new Set([os.userInfo().username, path.basename(os.homedir())]);
  for (const name of names) {
    if (name) needles.push({ label: 'username', text: name });
  }
  return needles;
}

function lowerAscii(s) {
  return s.replace(/[A-Z]+/g, (m) => m.toLowerCase());
}

// Printable run around a match, for the report only.
function snippet(buf, offset, enc) {
  const step = enc === 'utf16le' ? 2 : 1;
  const printable = (i) =>
    i >= 0 && i < buf.length && buf[i] >= 0x20 && buf[i] < 0x7f && (step === 1 || buf[i + 1] === 0);
  let start = offset;
  while (printable(start - step) && offset - start < 200) start -= step;
  let end = offset;
  while (printable(end) && end - offset < 200) end += step;
  return buf.toString(enc, start, end);
}

function findLeaks(buf, needles) {
  // latin1 maps each byte to one char, so indexOf works on bytes and offsets are byte offsets.
  const hay = lowerAscii(buf.toString('latin1'));
  const hits = [];
  for (const { label, text } of needles) {
    for (const enc of ['utf8', 'utf16le']) {
      const pat = lowerAscii(Buffer.from(text, enc).toString('latin1'));
      for (let i = hay.indexOf(pat); i !== -1; i = hay.indexOf(pat, i + 1)) {
        hits.push({ label, enc, offset: i, text: snippet(buf, i, enc) });
      }
    }
  }
  return hits;
}

// Exported so other tooling can scan any exe with the same rules.
function scanExe(exe, targets = remapTargets()) {
  return findLeaks(fs.readFileSync(exe), leakNeedles(targets));
}

function runScan(exe) {
  if (!fs.existsSync(exe)) {
    console.error(`release-scan: ${exe} not found`);
    return 1;
  }
  const hits = scanExe(exe);
  if (hits.length === 0) {
    console.log(`release-scan: clean, no local path or username found in ${exe}`);
    return 0;
  }
  console.error(`release-scan: ${hits.length} local path match(es) in ${exe}`);
  for (const h of hits.slice(0, 20)) {
    console.error(`  [${h.label}, ${h.enc}] @${h.offset}: ${h.text}`);
  }
  if (hits.length > 20) console.error(`  ... ${hits.length - 20} more`);
  return 1;
}

function quoteArg(a) {
  return /\s/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a;
}

// Only this version's installers: bundle/ keeps the output of earlier builds.
function listBundles() {
  const version = JSON.parse(fs.readFileSync(path.join(TAURI_DIR, 'tauri.conf.json'), 'utf8')).version;
  const out = [];
  for (const sub of ['nsis', 'msi']) {
    const dir = path.join(targetDir(), 'release', 'bundle', sub);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (/\.(exe|msi)$/i.test(f) && f.includes(`_${version}_`)) out.push(path.join(dir, f));
    }
  }
  return out;
}

function runBuild(extra) {
  const configs = cargoConfigsWithRustflags();
  if (configs.length) {
    console.error('build-release: these cargo config files set rustflags, which RUSTFLAGS would override:');
    for (const c of configs) console.error(`  ${c}`);
    console.error('Merge the remap flags into them by hand, then run again.');
    return 1;
  }

  const targets = remapTargets();
  console.log(`build-release: remapping ${targets.map((t) => t.label).join(', ')}`);

  // npx.cmd cannot be spawned without a shell on Windows, so run the whole command line
  // through the shell. Extra args are quoted, not escaped; keep them simple.
  const cmd = ['npx', 'tauri', 'build', ...extra].map(quoteArg).join(' ');
  const res = spawnSync(cmd, {
    cwd: APP_DIR,
    stdio: 'inherit',
    env: buildEnv(targets),
    shell: true,
  });
  if (res.error) {
    console.error(`build-release: failed to start tauri build: ${res.error.message}`);
    return 1;
  }
  if (res.status !== 0) {
    console.error(`build-release: tauri build exited with ${res.status}; not scanning`);
    return res.status === null ? 1 : res.status;
  }

  const exe = releaseExePath();
  const code = runScan(exe);
  if (code === 0) {
    const bundles = listBundles();
    console.log('build-release: bundles:');
    for (const b of bundles) console.log(`  ${b}`);
  }
  return code;
}

function main(argv) {
  if (argv.includes('--check-only')) {
    if (argv.length > 1) {
      console.error('build-release: --check-only takes no other arguments');
      return 1;
    }
    return runScan(releaseExePath());
  }
  return runBuild(argv);
}

module.exports = { remapTargets, buildEnv, scanExe, findLeaks, leakNeedles };

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
