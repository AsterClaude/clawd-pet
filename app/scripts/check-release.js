// Runs as tauri build.beforeBuildCommand. The frontend dir is embedded into the
// installer wholesale, and boot.js loads ui/art.local.js whenever it exists, so
// a private art file must never ship in a public build.
const fs = require('fs');
const path = require('path');

const local = path.join(__dirname, '..', 'ui', 'art.local.js');
if (fs.existsSync(local) && process.env.CLAWD_ALLOW_LOCAL_ART !== '1') {
  console.error(
    'check-release: app/ui/art.local.js exists and would be embedded in the installer.\n' +
    'Move it away before building a public release, or set CLAWD_ALLOW_LOCAL_ART=1 for a private build.'
  );
  process.exit(1);
}
