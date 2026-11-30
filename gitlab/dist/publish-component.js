"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// scripts/publish-component.ts
var import_child_process = require("child_process");
var import_crypto = require("crypto");
var fs2 = __toESM(require("fs"));
var os = __toESM(require("os"));
var path2 = __toESM(require("path"));

// scripts/render.ts
var fs = __toESM(require("fs"));
var path = __toESM(require("path"));
var PLACEHOLDER = /\{\{([^{}\n]*)\}\}/g;
var NAME = /^[A-Z][A-Z0-9_]*$/;
function render(files, values) {
  const errors = [];
  const used = /* @__PURE__ */ new Set();
  for (const [name, value] of Object.entries(values)) {
    if (!NAME.test(name)) {
      errors.push(`invalid placeholder name '${name}'`);
    }
    if (value === "") {
      errors.push(`empty value for {{${name}}}`);
    }
  }
  const rendered = /* @__PURE__ */ new Map();
  for (const [file, content] of files) {
    const invalid = /* @__PURE__ */ new Set();
    const missing = /* @__PURE__ */ new Set();
    const result = content.replace(PLACEHOLDER, (match, name) => {
      if (!NAME.test(name)) {
        invalid.add(name);
        return match;
      }
      if (!Object.hasOwn(values, name)) {
        missing.add(name);
        return match;
      }
      used.add(name);
      return values[name];
    });
    for (const name of invalid) {
      errors.push(`${file}: invalid placeholder name {{${name}}}`);
    }
    for (const name of missing) {
      errors.push(`${file}: no value for {{${name}}}`);
    }
    if (invalid.size === 0 && missing.size === 0) {
      result.split("\n").forEach((line, index) => {
        if (line.includes("{{") || line.includes("}}")) {
          errors.push(`${file}:${index + 1}: unrendered braces: ${line.trim()}`);
        }
      });
    }
    rendered.set(file, result);
  }
  for (const name of Object.keys(values)) {
    if (!used.has(name)) {
      errors.push(`value for {{${name}}} is not used in any file`);
    }
  }
  if (errors.length > 0) {
    throw new Error(`Rendering failed:
  ${errors.join("\n  ")}`);
  }
  return rendered;
}
function readTree(root) {
  const files = /* @__PURE__ */ new Map();
  for (const entry of fs.readdirSync(root, {
    recursive: true,
    withFileTypes: true
  })) {
    if (entry.isDirectory()) continue;
    const file = path.join(entry.parentPath, entry.name);
    if (!entry.isFile()) {
      throw new Error(
        `${file}: only regular files and directories are supported`
      );
    }
    const relative2 = path.relative(root, file).split(path.sep).join("/");
    files.set(relative2, fs.readFileSync(file, "utf8"));
  }
  return files;
}
function writeTree(root, files) {
  for (const [file, content] of files) {
    const target = path.join(root, ...file.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
}

// scripts/publish.ts
var SCRIPT = "gitlab/dist/qodana-gitlab.js";
var SCRIPT_REPOSITORY = "JetBrains/qodana-action";
var VERSION = /^(\d+)\.(\d+)\.(\d+)$/;
var RELEASE_TAG = /^v(\d+\.\d+\.\d+)$/;
function componentValues(inputs) {
  return {
    SCRIPT_URL: `https://raw.githubusercontent.com/${SCRIPT_REPOSITORY}/${inputs.scriptCommit}/${SCRIPT}`,
    SCRIPT_SHA256: inputs.scriptSha256,
    SCRIPT_REF: inputs.scriptRef,
    CACHE_PREFIX: inputs.cachePrefix,
    VERSION: inputs.version,
    MINOR_VERSION: minorVersion(inputs.version)
  };
}
function parseVersion(version) {
  const match = VERSION.exec(version);
  if (match === null) {
    throw new Error(`Invalid version '${version}', expected X.Y.Z`);
  }
  return match.slice(1).map(Number);
}
function minorVersion(version) {
  const [major, minor] = parseVersion(version);
  return `${major}.${minor}`;
}
function compareVersions(a, b) {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  for (let i = 0; i < x.length; i++) {
    if (x[i] !== y[i]) {
      return x[i] - y[i];
    }
  }
  return 0;
}
function parseReleaseTag(tag) {
  const match = RELEASE_TAG.exec(tag);
  if (match === null) {
    throw new Error(`'${tag}' is not a vX.Y.Z tag`);
  }
  return { tag, version: match[1], minorTag: `v${minorVersion(match[1])}` };
}
function planReleaseTag(tag, renderedTree, existing) {
  if (existing === void 0) {
    return "create";
  }
  if (existing.tree !== renderedTree) {
    throw new Error(
      `${tag} already exists with different content; published tags are never overwritten`
    );
  }
  return "reuse";
}
function planMinorTag(release, commit, current) {
  if (current === void 0) {
    return { move: true, lease: "" };
  }
  if (current.commit === commit) {
    return {
      move: false,
      reason: `${release.minorTag} already points to ${release.tag}`
    };
  }
  const newest = current.tagsOnCommit.filter((tag) => RELEASE_TAG.test(tag)).map((tag) => tag.slice(1)).reduce(
    (a, b) => a === void 0 || compareVersions(b, a) > 0 ? b : a,
    void 0
  );
  if (newest !== void 0 && compareVersions(release.version, newest) <= 0) {
    return {
      move: false,
      reason: `${release.minorTag} points to v${newest}, which is not older than ${release.tag}`
    };
  }
  return { move: true, lease: current.object };
}

// scripts/publish-component.ts
var GITLAB_HOST_KEY = "gitlab.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAfuCHKVTjquxvt6CM6tdG4SLp1Btn/nOeHHE5UOzRdf";
var COMPONENT_DIR = "gitlab/component";
var MAX_BUFFER = 64 * 1024 * 1024;
function git(args, cwd) {
  return (0, import_child_process.execFileSync)("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: MAX_BUFFER,
    stdio: ["ignore", "pipe", "inherit"]
  }).trim();
}
function gitSucceeds(args, cwd) {
  const result = (0, import_child_process.spawnSync)("git", args, { cwd, stdio: "inherit" });
  if (result.error) {
    throw result.error;
  }
  return result.status === 0;
}
function resolve(ref, cwd) {
  const result = (0, import_child_process.spawnSync)("git", ["rev-parse", "-q", "--verify", ref], {
    cwd,
    encoding: "utf8"
  });
  if (result.error) {
    throw result.error;
  }
  return result.status === 0 ? result.stdout.trim() : void 0;
}
function requiredEnv(name) {
  const value = process.env[name];
  if (value === void 0 || value === "") {
    throw new Error(`${name} is not set`);
  }
  return value;
}
function renderComponent(scriptCommit, scriptRef, cachePrefix, version) {
  const script = (0, import_child_process.execFileSync)("git", ["show", `${scriptCommit}:${SCRIPT}`], {
    maxBuffer: MAX_BUFFER
  });
  const values = componentValues({
    scriptCommit,
    scriptSha256: (0, import_crypto.createHash)("sha256").update(script).digest("hex"),
    scriptRef,
    cachePrefix,
    version
  });
  return render(readTree(COMPONENT_DIR), values);
}
function withClone(action) {
  const project = requiredEnv("GITLAB_PROJECT");
  const key = requiredEnv("GITLAB_DEPLOY_KEY");
  const tmp = fs2.mkdtempSync(path2.join(os.tmpdir(), "qodana-gitlab-"));
  try {
    const keyFile = path2.join(tmp, "deploy-key");
    const knownHosts = path2.join(tmp, "known_hosts");
    fs2.writeFileSync(keyFile, `${key.replace(/\r/g, "").trimEnd()}
`, {
      mode: 384
    });
    fs2.writeFileSync(knownHosts, `${GITLAB_HOST_KEY}
`);
    process.env.GIT_SSH_COMMAND = `ssh -i '${keyFile}' -o IdentitiesOnly=yes -o UserKnownHostsFile='${knownHosts}' -o StrictHostKeyChecking=yes`;
    const dir = path2.join(tmp, "project");
    git(["clone", "-q", `git@gitlab.com:${project}.git`, dir]);
    git(["config", "user.name", "qodana-bot"], dir);
    git(["config", "user.email", "qodana-support@jetbrains.com"], dir);
    action(dir);
  } finally {
    fs2.rmSync(tmp, { recursive: true, force: true });
  }
}
function replaceTree(dir, files) {
  for (const entry of fs2.readdirSync(dir)) {
    if (entry !== ".git") {
      fs2.rmSync(path2.join(dir, entry), { recursive: true, force: true });
    }
  }
  writeTree(dir, files);
  git(["add", "-A"], dir);
}
function publishMain() {
  if (git(["rev-parse", "--is-shallow-repository"]) !== "false") {
    throw new Error(
      `Needs the full history to find the last commit that changed ${SCRIPT}`
    );
  }
  const scriptCommit = git(["log", "-1", "--format=%H", "--", SCRIPT]);
  const cli = JSON.parse(fs2.readFileSync("common/cli.json", "utf8"));
  const files = renderComponent(scriptCommit, "main", "main", cli.version);
  withClone((dir) => {
    replaceTree(dir, files);
    if (gitSucceeds(["diff", "--cached", "--quiet"], dir)) {
      console.log("main is up to date");
      return;
    }
    git(["commit", "-q", "-m", `Publish ${SCRIPT_REPOSITORY} main`], dir);
    git(["push", "origin", "HEAD:refs/heads/main"], dir);
  });
}
function publishRelease(tag) {
  const release = parseReleaseTag(tag);
  const files = renderComponent(
    git(["rev-parse", "HEAD"]),
    release.tag,
    minorVersion(release.version),
    release.version
  );
  withClone((dir) => {
    git(["fetch", "-q", "origin", "+refs/tags/*:refs/tags/*"], dir);
    replaceTree(dir, files);
    const tree = git(["write-tree"], dir);
    const refspecs = [];
    const options = [];
    const existingCommit = resolve(`refs/tags/${release.tag}^{commit}`, dir);
    const existing = existingCommit === void 0 ? void 0 : {
      commit: existingCommit,
      tree: git(["rev-parse", `${existingCommit}^{tree}`], dir)
    };
    let commit;
    if (planReleaseTag(release.tag, tree, existing) === "reuse" && existing) {
      console.log(`${release.tag} is already published`);
      commit = existing.commit;
    } else {
      git(
        ["commit", "-q", "--allow-empty", "-m", `Release ${release.tag}`],
        dir
      );
      commit = git(["rev-parse", "HEAD"], dir);
      refspecs.push(`${commit}:refs/tags/${release.tag}`);
    }
    const object = resolve(`refs/tags/${release.minorTag}`, dir);
    let current;
    if (object !== void 0) {
      const currentCommit = git(["rev-parse", `${object}^{commit}`], dir);
      current = {
        object,
        commit: currentCommit,
        tagsOnCommit: git(["tag", "--points-at", currentCommit], dir).split("\n").filter(Boolean)
      };
    }
    const minor = planMinorTag(release, commit, current);
    if (minor.move) {
      options.push(
        `--force-with-lease=refs/tags/${release.minorTag}:${minor.lease}`
      );
      refspecs.push(`${commit}:refs/tags/${release.minorTag}`);
    } else {
      console.log(minor.reason);
    }
    if (refspecs.length === 0) {
      console.log("Nothing to push");
      return;
    }
    git(["push", "--atomic", ...options, "origin", ...refspecs], dir);
  });
}
function main(args) {
  if (args.length === 1 && args[0] === "main") {
    publishMain();
  } else if (args.length === 2 && args[0] === "release") {
    publishRelease(args[1]);
  } else {
    throw new Error(
      "Usage: publish-component main | publish-component release vX.Y.Z"
    );
  }
}
try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(
    `::error::${error instanceof Error ? error.message : String(error)}`
  );
  process.exit(1);
}
