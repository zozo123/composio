import { describe, expect, test } from 'bun:test';
import ciScopes from '../../../.github/ci-scopes.json';
import {
  ROOTS,
  checkFiles,
  findUnknownSlugs,
  formatFindings,
  listFiles,
  loadCatalog,
} from '../../scripts/check-doc-tool-slugs';

const catalog = loadCatalog();
const unknown = (source: string) =>
  findUnknownSlugs(source, 'page.mdx', catalog).map(finding => finding.slug);

describe('docs tool slugs', () => {
  test('reports an unknown slug with its location and close matches', () => {
    const [finding, ...rest] = findUnknownSlugs(
      'intro\n"disable": ["GITHUB_DELETE_REPO", "GITHUB_DELETE_A_REPOSITORY"]',
      'page.mdx',
      catalog
    );
    expect(rest).toEqual([]);
    expect(finding).toMatchObject({ slug: 'GITHUB_DELETE_REPO', file: 'page.mdx', line: 2 });
    expect(finding?.suggestions).toContain('GITHUB_DELETE_A_REPOSITORY');
  });

  test('reports unknown triggers, meta tools and tools that end like a constant', () => {
    const slugs = [
      'LINEAR_ISSUE_ASSIGNED',
      'COMPOSIO_SEARCH_TOOL',
      'COMPOSIO_WORKBENCH',
      'COMPOSIO_MULTI_EXECUTE_TOOLS',
      'SLACK_GET_CHANNEL',
      'GMAIL_SEARCH',
    ];
    expect(unknown(slugs.join(' '))).toEqual(slugs);
  });

  test('reports retired toolkits and old aliases even without a catalog prefix', () => {
    const slugs = [
      'COMPOSIO_SEARCH',
      'COMPOSIO_SEARCH_DUCK_DUCK_GO_SEARCH',
      'TEXT_TO_PDF_CONVERT_TEXT_TO_PDF',
      'WEATHERMAP_WEATHER',
      'GDRIVE_CREATE_FOLDER',
      'CALENDAR_LIST_EVENTS',
    ];
    expect(unknown(slugs.join(' '))).toEqual(slugs);
  });

  test('accepts tools, triggers, meta tools and toolkit names', () => {
    expect(
      unknown(
        'GITHUB_CREATE_AN_ISSUE LINEAR_PUBLIC_TEAM_ISSUE_PROPERTIES_UPDATED COMPOSIO_SEARCH_TOOLS ' +
          'COMPOSIO_REMOTE_WORKBENCH COMPOSIO_MULTI_EXECUTE_TOOL COMPOSIO_PROXY_EXECUTE ' +
          'NOTION_MCP_NOTION_CREATE_PAGES BEATRA_MCP_BEATRA.VIDEOS.EDIT BROWSER_USE'
      )
    ).toEqual([]);
  });

  test('ignores environment variables, constants, prefixes and other uppercase names', () => {
    expect(
      unknown(
        'GITHUB_CLIENT_ID SLACK_SIGNING_SECRET SLACK_CONNECTION_ID SLACK_CHANNEL OPENAI_MODEL GITHUB_SHA ' +
          'CALENDAR_ID GDRIVE_TOKEN COMPOSIO_REMOTE_URL COMPOSIO_DISABLE_TELEMETRY COMPOSIO_API_KEY ' +
          'GITHUB_ GITHUB_GET_${name} LOCAL_GET_USER MAX_RETRIES'
      )
    ).toEqual([]);
  });

  test('docs, skills and examples name only catalog slugs', () => {
    expect(formatFindings(checkFiles(listFiles(), catalog))).toBe('');
  });

  test('CI runs this check when a scanned path outside docs/ changes', () => {
    const paths = ciScopes.scopes['docs-tests'].paths;
    const outside = ROOTS.filter(root => !root.startsWith('docs/'));
    expect(outside.filter(root => !paths.includes(root) && !paths.includes(`${root}/**`))).toEqual(
      []
    );
  });
});
