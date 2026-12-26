/**
 * Check that tool and trigger slugs in the docs (site and SDK), skills and examples
 * exist in the toolkit catalog (public/data/toolkits.json + meta-tools.json).
 *
 * Check uppercase names with a catalog or known legacy prefix. Skip local
 * tools (LOCAL_*), unrelated constants and unknown toolkit prefixes.
 *
 * Usage (from docs/): bun run check:tool-slugs
 * Exit codes: 0 all slugs exist, 1 unknown slugs found, 2 the check could not run.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const docsRoot = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = join(docsRoot, '..');

// Paths outside docs/ also need to be in the docs-tests scope of .github/ci-scopes.json.
export const ROOTS = [
  'docs/content/docs',
  'docs/content/examples',
  'docs/content/reference/sdk-reference',
  'docs/content/toolkits',
  'docs/components',
  'docs/agent-guidance',
  'skills',
  'README.md',
  'python/docs',
  'python/examples',
  'ts/docs',
  'ts/examples',
  'CONTEXT7.md',
];

// Lists retired slugs on purpose.
const SKIP_FILES = new Set(['docs/content/docs/migration-guide/triggers-v1-to-v2.mdx']);

// Retired toolkits and aliases used in older examples have no catalog entry.
const LEGACY_PREFIXES = new Set(['CALENDAR', 'GDRIVE', 'TEXT_TO_PDF', 'WEATHERMAP']);

// A name that starts with one of these after the toolkit is always treated as a tool.
const ACTION =
  /^(?:ADD|CREATE|DELETE|EXECUTE|FETCH|FIND|GET|LIST|MANAGE|POST|QUERY|RECEIVE|REMOVE|RETRIEVE|SEARCH|SEND|SET|UPDATE|UPLOAD)(?:_|$)/;

// Endings of environment variables and constants, such as SLACK_SIGNING_SECRET.
const CONSTANT_ENDING = /_(?:CHANNEL|CONFIG|ID|KEY|MODEL|NAME|PASSWORD|SECRET|TOKEN|URL)$/;

// Slugs can start with an underscore (_2CHAT_...) and contain dots (..._VIDEOS.EDIT).
const NAME = /(?<![A-Za-z0-9_])_?[A-Z0-9]+(?:_[A-Z0-9]+)+(?:\.[A-Z0-9_]+)*(?![A-Za-z0-9_])/g;

const slugsSchema = z.array(z.object({ slug: z.string() }));
const toolkitsSchema = z
  .array(z.object({ slug: z.string(), tools: slugsSchema, triggers: slugsSchema }))
  .min(1);

/** Uppercase toolkit slug -> its tool and trigger slugs. */
export type Catalog = Map<string, Set<string>>;

export interface Finding {
  slug: string;
  file: string;
  line: number;
  suggestions: string[];
}

function readData(name: string): unknown {
  return JSON.parse(readFileSync(join(docsRoot, 'public/data', name), 'utf8'));
}

export function loadCatalog(): Catalog {
  const catalog: Catalog = new Map();
  for (const { slug, tools, triggers } of toolkitsSchema.parse(readData('toolkits.json'))) {
    catalog.set(slug.toUpperCase(), new Set([...tools, ...triggers].map(item => item.slug)));
  }
  const metaTools = slugsSchema.parse(readData('meta-tools.json')).map(item => item.slug);
  catalog.set('COMPOSIO', new Set([...(catalog.get('COMPOSIO') ?? []), ...metaTools]));
  return catalog;
}

/** The longest toolkit slug that prefixes `name`, so GITHUB_MCP_X belongs to GITHUB_MCP. */
function toolkitOf(name: string, catalog: Catalog): string | undefined {
  for (let end = name.lastIndexOf('_'); end > 0; end = name.lastIndexOf('_', end - 1)) {
    const prefix = name.slice(0, end);
    if (catalog.has(prefix) || LEGACY_PREFIXES.has(prefix)) return prefix;
  }
  return undefined;
}

function isConstant(toolkit: string, rest: string): boolean {
  if (ACTION.test(rest)) return false;
  if (CONSTANT_ENDING.test(`_${rest}`)) return true;
  // Most COMPOSIO_* names are settings, but these also introduce meta tools.
  if (toolkit === 'COMPOSIO') return !/^(?:MULTI|PROXY|REMOTE|WORKBENCH)(?:_|$)/.test(rest);
  return !rest.includes('_') && !LEGACY_PREFIXES.has(toolkit);
}

function bigrams(text: string): Set<string> {
  return new Set(Array.from({ length: text.length - 1 }, (_, i) => text.slice(i, i + 2)));
}

/** The toolkit's slugs with the most similar spelling, best first. */
function suggest(slug: string, toolkit: string, catalog: Catalog): string[] {
  const wanted = bigrams(slug.slice(toolkit.length));
  return [...(catalog.get(toolkit) ?? [])]
    .map(candidate => {
      const pairs = bigrams(candidate.slice(toolkit.length));
      const shared = [...wanted].filter(pair => pairs.has(pair)).length;
      return { candidate, score: (2 * shared) / (wanted.size + pairs.size) };
    })
    .sort((a, b) => b.score - a.score || (a.candidate < b.candidate ? -1 : 1))
    .slice(0, 3)
    .map(({ candidate }) => candidate);
}

export function findUnknownSlugs(source: string, file: string, catalog: Catalog): Finding[] {
  return source.split('\n').flatMap((text, index) =>
    [...text.matchAll(NAME)].flatMap(([slug]) => {
      if (catalog.has(slug)) return [];
      const toolkit = toolkitOf(slug, catalog);
      if (!toolkit || catalog.get(toolkit)?.has(slug)) return [];
      if (isConstant(toolkit, slug.slice(toolkit.length + 1))) return [];
      return [{ slug, file, line: index + 1, suggestions: suggest(slug, toolkit, catalog) }];
    })
  );
}

/** Repository-relative paths to check, including new files not yet added to git. */
export function listFiles(): string[] {
  const output = execFileSync(
    'git',
    [
      '-C',
      repoRoot,
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      ...ROOTS,
    ],
    { encoding: 'utf8' }
  );
  const files = [...new Set(output.split('\0'))]
    .filter(file => /\.(?:mdx?|py|[jt]sx?|m[jt]s)$/.test(file) && !SKIP_FILES.has(file))
    .filter(file => existsSync(join(repoRoot, file)))
    .sort();
  if (files.length === 0) throw new Error('No files to check');
  return files;
}

export function checkFiles(files: string[], catalog: Catalog): Finding[] {
  return files.flatMap(file =>
    findUnknownSlugs(readFileSync(join(repoRoot, file), 'utf8'), file, catalog)
  );
}

export function formatFindings(findings: Finding[]): string {
  return findings
    .map(({ slug, file, line, suggestions }) => {
      const hint = suggestions.length > 0 ? ` (closest: ${suggestions.join(', ')})` : '';
      return `${file}:${line} ${slug}${hint}`;
    })
    .join('\n');
}

function main(): void {
  const files = listFiles();
  const findings = checkFiles(files, loadCatalog());
  if (findings.length === 0) {
    console.log(`Checked ${files.length} files: no unknown tool or trigger slugs found.`);
    return;
  }
  const count = new Set(findings.map(finding => finding.slug)).size;
  console.error(formatFindings(findings));
  console.error(
    `\n${count} unknown slugs in ${findings.length} places (${files.length} files checked).`
  );
  process.exitCode = 1;
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error('Could not check tool slugs:', error);
    process.exitCode = 2;
  }
}
