import * as Schema from "effect/Schema";

export const MARKETPLACE_FILE_NAME = "marketplace.json";
export const MARKETPLACE_BRANCH = "main";

/** `marketplace.json`, modelled on Claude Code's: `name` of each plugin is its id. */
export const MarketplaceFile = Schema.Struct({
  name: Schema.String,
  owner: Schema.optional(Schema.Unknown),
  plugins: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      source: Schema.String,
      description: Schema.optional(Schema.String),
    }),
  ),
});
export const MarketplaceFileFromJson = Schema.fromJsonString(MarketplaceFile);

/** The URL without a user or token, for messages and links. */
export const redactUrl = (url: string): string => {
  try {
    const parsed = new URL(url);
    if (parsed.username === "" && parsed.password === "") return url;
    parsed.username = "";
    parsed.password = "";
    return parsed.toString();
  } catch {
    return url;
  }
};

/**
 * GitLab's page for opening a merge request from `branch` into main, or undefined for a URL that
 * names no web host (a local path).
 */
export const createMergeRequestUrl = (remote: string, branch: string): string | undefined => {
  const web = webProject(remote);
  const path = web?.path.replace(/^\/+/, "").replace(/\.git\/?$/, "");
  if (!web || !path) return undefined;
  const query = new URLSearchParams({
    "merge_request[source_branch]": branch,
    "merge_request[target_branch]": MARKETPLACE_BRANCH,
  });
  return `${web.base}/${path}/-/merge_requests/new?${query.toString()}`;
};

const webProject = (remote: string) => {
  const scp = /^[^@/]+@([^:/]+):(.+)$/.exec(remote);
  if (scp) return { base: `https://${scp[1]}`, path: scp[2]! };
  try {
    const url = new URL(remote);
    if (url.protocol === "https:" || url.protocol === "http:") {
      return { base: `${url.protocol}//${url.host}`, path: url.pathname };
    }
    if (url.protocol === "ssh:" || url.protocol === "git:") {
      return { base: `https://${url.hostname}`, path: url.pathname };
    }
  } catch {
    // A local path has no web page.
  }
  return undefined;
};

// shortcut: pre-release tags compare as plain strings, not by semver's identifier rules; fine
// while teams publish plain x.y.z versions.
export const compareVersions = (a: string, b: string): number => {
  const parse = (version: string) => {
    const [core = "", pre] = version.split("+")[0]!.split(/-(.*)/s);
    return { parts: core.split(".").map(Number), pre };
  };
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < 3; index++) {
    const difference = (left.parts[index] ?? 0) - (right.parts[index] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  if (left.pre === right.pre) return 0;
  if (left.pre === undefined) return 1;
  if (right.pre === undefined) return -1;
  return left.pre < right.pre ? -1 : 1;
};
