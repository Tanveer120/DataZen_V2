import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const RELEASE_DIR = path.join(ROOT, "release");
const STAGE_DIR = path.join(RELEASE_DIR, "datazen-v2");
const ZIP_PATH = path.join(RELEASE_DIR, "datazen-v2.zip");

const EXCLUDED_NAMES = new Set(["dev-users.json", ".env", "cred.txt"]);

function isExcludedPath(filePath) {
  const base = path.basename(filePath).toLowerCase();
  if (
    EXCLUDED_NAMES.has(base) ||
    base.startsWith(".env.") ||
    base.endsWith(".key") ||
    base.endsWith(".pem") ||
    base.endsWith(".pfx") ||
    base.endsWith(".p12") ||
    base.endsWith(".jks")
  ) {
    return true;
  }
  return false;
}

function copyRecursive(src, dest) {
  if (!fs.existsSync(src) || isExcludedPath(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

console.log("Building DataZen v2 release artifacts...");
execSync("npm run build", { cwd: ROOT, stdio: "inherit" });

fs.rmSync(STAGE_DIR, { recursive: true, force: true });
fs.rmSync(ZIP_PATH, { force: true });
fs.mkdirSync(STAGE_DIR, { recursive: true });

for (const rel of [
  "dist",
  "public/css/app.css",
  "public/js",
  "public/fonts",
  "database/migrations",
  "database/seeds",
  "deploy",
  "package.json",
  "package-lock.json",
]) {
  copyRecursive(path.join(ROOT, rel), path.join(STAGE_DIR, rel));
}

if (process.platform === "win32") {
  execSync(
    `powershell -NoProfile -Command "Compress-Archive -Path '${STAGE_DIR}\\*' -DestinationPath '${ZIP_PATH}' -Force"`,
    { stdio: "inherit" }
  );
} else {
  execSync(`zip -r "${ZIP_PATH}" .`, { cwd: STAGE_DIR, stdio: "inherit" });
}

console.log(`Release packaged at: ${ZIP_PATH}`);
