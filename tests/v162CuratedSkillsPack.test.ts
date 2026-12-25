import AdmZip from 'adm-zip';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface CatalogEntry {
  slug: string;
  name: string;
  description: string;
  category: string;
  relPath: string;
}

describe('v1.6.2 curated built-in skills pack integrity', () => {
  const packDir = path.resolve(process.cwd(), 'andy-skills-backup');
  const catalogPath = path.join(packDir, 'catalog.json');
  const zipPath = path.join(packDir, 'skills-pack.zip');

  const entries = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as CatalogEntry[];
  const zip = new AdmZip(zipPath);

  it('keeps total skill count cleanly within 400..620 curated target', () => {
    expect(entries.length).toBeGreaterThanOrEqual(400);
    expect(entries.length).toBeLessThanOrEqual(620);
  });

  it('has zero missing zip entries, zero exact body duplicates, and zero junk/stubs', () => {
    const seenHashes = new Set<string>();
    const badSlugs = new Set(['template-skill', 'sample_skill', 'flawed_skill', 'flawed-skill', 'converted_skill', 'skills']);

    for (const e of entries) {
      expect(badSlugs.has(e.slug.toLowerCase()), `forbidden stub slug: ${e.slug}`).toBe(false);
      expect(/^(scienceworld|alfworld|webshop)[-_]/i.test(e.slug), `RL benchmark leaked: ${e.slug}`).toBe(false);

      const ze = zip.getEntry(e.relPath);
      expect(ze, `missing zip entry for ${e.slug}: ${e.relPath}`).toBeTruthy();

      const text = ze!.getData().toString('utf8').trim();
      expect(text.length, `skill too short: ${e.slug}`).toBeGreaterThanOrEqual(450);
      expect(/rube_search_tools|composio_search_tools/i.test(text), `composio/rube leaked: ${e.slug}`).toBe(false);

      const body = text.replace(/^---\s*\n[\s\S]*?\n---\s*/, '').trim().toLowerCase().replace(/\s+/g, ' ');
      const hash = crypto.createHash('sha256').update(body).digest('hex');
      expect(seenHashes.has(hash), `duplicate body detected: ${e.slug}`).toBe(false);
      seenHashes.add(hash);
    }
  });

  it('preserves core elite skills across design, engineering, SEO, docs, security, and research', () => {
    const slugSet = new Set(entries.map((e) => e.slug));
    const expected = [
      'frontend-design',
      'ui-ux-pro-max',
      'code-review-and-quality',
      'seo-audit',
      'pdf',
      'docx',
      'xlsx',
      'pptx',
      'exploratory-data-analysis',
      'literature-review',
      'security-and-hardening',
    ];
    for (const slug of expected) {
      expect(slugSet.has(slug), `missing core elite skill: ${slug}`).toBe(true);
    }
  });
});
