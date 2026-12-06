import * as fs from "fs";
import * as os from "os";
import * as path from "path";

export interface PresetFile {
  path: string;
  name: string;
  directory: string;
  size: number;
  modifiedAt: string;
}

function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function uniqueExistingDirs(pathsToCheck: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const p of pathsToCheck) {
    if (!p) {
      continue;
    }
    const normalized = path.normalize(p);
    if (!seen.has(normalized) && isDirectory(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

/** Subdirectories of `parent` whose names start with `prefix`, newest version first. */
function childDirsStartingWith(parent: string, prefix: string): string[] {
  try {
    return fs
      .readdirSync(parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
      .map((entry) => path.join(parent, entry.name))
      .sort()
      .reverse();
  } catch {
    return [];
  }
}

/** Installed After Effects application folders. */
export function findAfterEffectsInstalls(): string[] {
  if (process.platform === "darwin") {
    return childDirsStartingWith("/Applications", "Adobe After Effects");
  }
  if (process.platform === "win32") {
    const programFiles = process.env.ProgramFiles || "C:\\Program Files";
    return childDirsStartingWith(path.join(programFiles, "Adobe"), "Adobe After Effects");
  }
  return [];
}

export function getDefaultPresetRoots(): string[] {
  const home = os.homedir();
  const roots = [
    path.join(home, "Documents", "Adobe"),
    path.join(home, "Documents", "Adobe", "After Effects User Presets"),
    ...childDirsStartingWith(path.join(home, "Documents", "Adobe"), "After Effects"),
  ];

  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    roots.push(path.join(appData, "Adobe", "After Effects"));
    for (const install of findAfterEffectsInstalls()) {
      roots.push(path.join(install, "Support Files", "Presets"));
    }
  } else if (process.platform === "darwin") {
    roots.push(path.join(home, "Library", "Preferences", "Adobe", "After Effects"));
    for (const install of findAfterEffectsInstalls()) {
      roots.push(path.join(install, "Presets"));
    }
  }

  return uniqueExistingDirs(roots);
}

export function collectPresetFiles(
  roots: string[],
  recursive: boolean,
  query?: string,
  maxResults = 500,
  maxDepth = 10,
): PresetFile[] {
  const results: PresetFile[] = [];
  const seenFiles = new Set<string>();
  const loweredQuery = query ? query.toLowerCase() : "";

  function walk(currentDir: string, depth: number): void {
    if (results.length >= maxResults || depth > maxDepth) {
      return;
    }

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (results.length >= maxResults) {
        return;
      }
      const entryPath = path.join(currentDir, entry.name);

      if (entry.isDirectory()) {
        if (recursive) {
          walk(entryPath, depth + 1);
        }
        continue;
      }
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".ffx")) {
        continue;
      }
      // Roots can overlap (for example Documents/Adobe and a folder inside it).
      if (seenFiles.has(entryPath)) {
        continue;
      }
      if (loweredQuery && !entryPath.toLowerCase().includes(loweredQuery)) {
        continue;
      }

      try {
        const stat = fs.statSync(entryPath);
        seenFiles.add(entryPath);
        results.push({
          path: entryPath,
          name: entry.name,
          directory: currentDir,
          size: stat.size,
          modifiedAt: stat.mtime.toISOString(),
        });
      } catch {
        // Skip unreadable files.
      }
    }
  }

  for (const root of roots) {
    if (results.length >= maxResults) {
      break;
    }
    walk(root, 0);
  }

  return results;
}
