// Public startup routes. The HTTP dispatcher applies demo and admin policy first.
import fs from 'node:fs';
import path from 'node:path';
import { demoOn } from './demo-quota.mjs';
import { injectDemoBoot, injectNodeAdmin } from './demo-boot.mjs';
import { readShell, fillShellMarkers } from './shellhtml.mjs';
import { SW_PATH } from './offline.mjs';
import { appNotesJson, embedInTemplateLiteral } from './vernotes.mjs';
import { autoSince } from './version-auto.mjs';
import { releaseTime } from './version-time.mjs';

export function makeVersionRoutes({ ROOT, buildId, cfg, send, sendFile, sendHtml }) {
  // Read per request (like index.html itself) so a version bump shows without a restart.
  // …plus the build id (lib/buildid.mjs), because the version alone did not change across the fixes it shipped.
  // …and '+N' merges since the newest tag (lib/version-auto.mjs, the SAME N the Release Notes sheet shows).
  const plusN = () => { const n = autoSince(ROOT, buildId.head()).n; return n ? '+' + n : ''; };
  // The date/time is NOT in the string: the footer draws it from data-vtime/data-vdate (web/version-time.js),
  // in the viewer's zone, so this string — what PAUpdate compares — does not depend on where it is read.
  const pkgVersion = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const appVersion = () => { try { const b = buildId(); return 'v' + pkgVersion() + plusN() + (b ? ' · ' + b : ''); } catch { return ''; } };
  const appVTime = () => { try { return releaseTime(ROOT, pkgVersion()); } catch { return ''; } };   // no package.json: no time; the version line is already ''

  function serveVersionRoute(res, p) {
    if (p === '/' || p === '/index.html') {
      const html = fillShellMarkers(readShell(ROOT), { version: appVersion(), vtime: appVTime(), vdate: buildId.date(),
        notes: embedInTemplateLiteral(appNotesJson(ROOT, undefined, buildId.head())) });
      sendHtml(res, demoOn(cfg) ? injectDemoBoot(html, cfg) : injectNodeAdmin(html));
    } else if (p === SW_PATH) {
      sendFile(res, path.join(ROOT, 'web', 'sw.js'), { type: 'application/javascript', extra: { 'cache-control': 'no-cache' } });
    } else if (p === '/api/build') {
      send(res, 200, 'application/json', JSON.stringify({ build: buildId(), version: appVersion() }));
    } else if (p === '/manifest.webmanifest') {
      send(res, 200, 'application/manifest+json', JSON.stringify({
        name: 'superelf', short_name: '管家', start_url: '/', scope: '/',
        display: 'standalone', background_color: '#111514', theme_color: '#111514',
      }));
    } else return false;
    return true;
  }
  return { appVersion, serveVersionRoute };
}
