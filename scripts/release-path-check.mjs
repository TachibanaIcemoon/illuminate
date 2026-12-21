import { createHash } from "node:crypto";
import upstream from "./verified-runner-paths.json" with { type: "json" };

function markers(path) {
  if (path.length <= 4) return [];
  return [...new Set([path, path.toUpperCase(), path.toLowerCase()])].flatMap(name =>
    [name, name.replaceAll("\\", "/"), name.replaceAll("\\", "\\\\")].flatMap(value =>
      [Buffer.from(value, "utf8"), Buffer.from(value, "utf16le")]));
}

// Some upstream Windows wheels and the npm Skia binary were themselves built
// on GitHub-hosted runners. Their debug strings already contain the runner's
// home directory. Only accept exact files independently verified against the
// lockfile-pinned npm archive and wheels. Recheck upstream bytes on upgrades.
export function createReleasePathCheck(root, home) {
  const project = markers(root);
  const user = markers(home);
  const sharedHome = home.toLowerCase() === "c:\\users\\runneradmin";
  return (name, contents) => {
    const matches = marker => contents.includes(marker);
    if (project.some(matches)) throw Error("Build path embedded in " + name);
    if (!user.some(matches)) return;
    if (sharedHome && Object.hasOwn(upstream, name) &&
        createHash("sha256").update(contents).digest("hex") === upstream[name]) return;
    throw Error("Build path embedded in " + name);
  };
}
