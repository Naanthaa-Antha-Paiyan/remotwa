// One version for the whole release: the number in the VERSION file at the repository root.
// Run `node scripts/version.mjs` to copy it into the web app and the Windows app (package.json and package-lock.json)
// and to check that the firmware has exactly the same version (kFwMajor, kFwMinor, kFwPatch in desk_controller.ino).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = readFileSync(join(root, 'VERSION'), 'utf8').trim();
if (!/^\d+\.\d+\.\d+$/.test(version)) { console.error(`VERSION must look like 1.5.0, got "${version}"`); process.exit(1); }

for (const dir of ['web', 'desktop']) {
  for (const file of ['package.json', 'package-lock.json']) {
    const p = join(root, dir, file); if (!existsSync(p)) continue;
    const text = readFileSync(p, 'utf8'); const json = JSON.parse(text);
    if (json.version === version && (!json.packages || json.packages[''].version === version)) continue;
    json.version = version; if (json.packages && json.packages['']) json.packages[''].version = version;
    writeFileSync(p, JSON.stringify(json, null, 2) + (text.endsWith('\n') ? '\n' : ''));
    console.log(`${dir}/${file} -> ${version}`);
  }
}

const ino = readFileSync(join(root, 'firmware/desk_controller/desk_controller.ino'), 'utf8');
const m = ino.match(/kFwMajor = (\d+), kFwMinor = (\d+), kFwPatch = (\d+)/);
const [maj, min, pat] = version.split('.');
if (!m) { console.error('could not read the firmware version'); process.exit(1); }
if (m[1] !== maj || m[2] !== min || m[3] !== pat) { console.error(`Firmware is ${m[1]}.${m[2]}.${m[3]} but VERSION is ${version}: they must be the same. Change the number in VERSION and in kFwMajor/kFwMinor/kFwPatch + the REMOTWA-FW marker.`); process.exit(1); }
console.log(`remotwa ${version}: firmware, web app and Windows app agree.`);
