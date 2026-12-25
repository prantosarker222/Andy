import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

let AdmZip;
try {
  AdmZip = require('adm-zip');
} catch {
  AdmZip = require('C:/Users/skpra/.cache/andy-runtime/node_modules/adm-zip');
}

const PACK_DIR = path.resolve('andy-skills-backup');
const CATALOG_PATH = path.join(PACK_DIR, 'catalog.json');
const ZIP_PATH = path.join(PACK_DIR, 'skills-pack.zip');

const MUST_KEEP_SLUGS = new Set([
  // Design / UI
  'frontend-design',
  'ui-ux-pro-max',
  'emil-design-eng',
  'frontend-ui-engineering',
  'diagram-design',
  'design-system',
  'canvas-design',
  'apple-design',
  'web-artifacts-builder',
  'animation-performance',
  'ui-styling',
  // Engineering / QA / DevOps
  'code-review-and-quality',
  'open-code-review',
  'pr-review-expert',
  'test-driven-development',
  'webapp-testing',
  'browser-testing-with-devtools',
  'git-workflow-and-versioning',
  'ci-cd-and-automation',
  'api-and-interface-design',
  'context-engineering',
  'spec-driven-development',
  'performance-optimization',
  'mcp-builder',
  'skill-creator',
  'javascript-testing-patterns',
  'supabase-rls-policies',
  // Security
  'security-and-hardening',
  'security-review',
  // Docs / Office / Writing
  'pdf',
  'docx',
  'xlsx',
  'pptx',
  'doc-coauthoring',
  'humanizer',
  'technical-writing',
  // SEO / Marketing / PM / Career
  'seo-audit',
  'programmatic-seo',
  'local-seo',
  'seo-specialist',
  'copywriting',
  'content-strategy',
  'competitor-profiling',
  'create-prd',
  'review-resume',
  // General Research / Data / ML
  'exploratory-data-analysis',
  'statistical-analysis',
  'literature-review',
  'peer-review',
  'research-lookup',
  'customer-research',
  'scikit-learn',
  'transformers',
  'ml-pipeline-workflow',
  'citation-management',
  'scientific-slides',
  'scientific-schematics',
  'scientific-brainstorming',
]);

const WETLAB_BIO_SLUG_RE =
  /^(13c-metabolic|adaptyv|alphafold|alphagenome|anndata|arbor|arboreto|astropy|benchling|bgpt-paper|bids|bio|biopython|blast|bulk-rnaseq|cantera|cell|chembl|cirq|clinical|clinvar|cobrapy|datalad|datamol|deepchem|deepspot|deeptools|depmap|dhdna|drug|ensembl|esm|flowio|gene|gwas|kegg|labarchive|light-|metabol|microbi|mne|mol|neuro|nextflow|omic|onekgpd|openpiv|opentrons|pdb|pennylane|primer-design|protein|pubchem|pydeseq|pydicom|pytdc|qiskit|rdkit|relsa|rnaseq|scanpy|scvi|seurat|single-cell|tiledbvcf|uniprot|waypoint-bio)/i;

const WETLAB_BIO_DESC_RE =
  /\b(bioinformatics|genomics|proteomics|transcriptomics|metabolomics|single-cell|rna-seq|rnaseq|molecular docking|cheminformatics|wet lab|pcr primer|crispr|phylogen|alphafold|rdkit|scanpy|biopython|anndata|uniprot|pubchem|chembl|clinvar|ensembl|kegg|drug discovery|clinical trial|fmri|electroencephalography|quantum circuit|qiskit|vcf|nextflow|therapeutics|rodent|animal severity|cell line|sequencing|microarray|antibody|histolog|pathology|radiology|astronomy|particle image velocimetry|flow cytometry)\b/i;

const INTERNAL_JUNK_RE =
  /^(cherry|paperclip|kicad|cangjie|v0|v7-roster|academy-guide|brand-guidelines|discernment-nudge|slack-gif-creator|internal-comms|ponytail|archify|gstack|100x-|copilot-studio|power-platform|awesome-copilot|skills|template[-_]?skill|sample[-_]?skill|flawed[-_]?skill|converted[-_]?skill|example[-_]?skill|test[-_]?skill|weread|salesforce-|sap-|power-bi-|dynamics-|workday-|servicenow-)/i;

const RL_BENCH_RE =
  /^(scienceworld|alfworld|webshop|babyai|textworld|osworld|tau[-_]?bench|gaia|swe[-_]?bench)[-_]/i;

const TEMPLATE_CARDS_RE = /^(frame|deck|card|od|doc-kami|html|asc)[-_]/i;

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'use', 'when', 'your', 'you', 'are', 'how',
  'into', 'best', 'guide', 'skill', 'expert', 'pro', 'master', 'helper', 'agent', 'assistant',
  'system', 'tool', 'tools', 'workflow', 'workflows', 'using', 'based', 'build', 'building',
  'create', 'creating', 'write', 'writing', 'code', 'data', 'web', 'app', 'apps', 'review',
  'design', 'management', 'development', 'engineering', 'patterns', 'practices', 'analysis',
  'automation', 'integration',
]);

const CAT_CAPS = {
  engineering: 125,
  'design-ui': 65,
  general: 65,
  'marketing-seo': 50,
  'product-pm': 45,
  'automation-ops': 45,
  'writing-docs': 40,
  security: 35,
  'science-research': 30,
  'career-business': 25,
  'media-video': 25,
};

function jaccard(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function main() {
  const beforeCatalogSize = fs.statSync(CATALOG_PATH).size;
  const beforeZipSize = fs.statSync(ZIP_PATH).size;

  const rawCatalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  const entries = Array.isArray(rawCatalog) ? rawCatalog : rawCatalog.entries || rawCatalog.skills || [];
  const srcZip = new AdmZip(ZIP_PATH);

  const rejected = {
    missingInZip: 0,
    stub: 0,
    composio: 0,
    rl: 0,
    cjk: 0,
    internal: 0,
    templateCards: 0,
    wetlabBio: 0,
    exactDup: 0,
    nearDup: 0,
    categoryCap: 0,
  };

  const candidates = [];

  for (const e of entries) {
    const ze = srcZip.getEntry(e.relPath);
    if (!ze) {
      rejected.missingInZip++;
      continue;
    }
    const rawBuf = ze.getData();
    const content = rawBuf.toString('utf8').trim();
    const len = content.length;
    const slug = (e.slug || '').toLowerCase();
    const desc = e.description || '';
    const descLower = desc.toLowerCase();
    const lower = content.toLowerCase();

    const isMust = MUST_KEEP_SLUGS.has(slug);

    const cjk = (content.match(/[\u4e00-\u9fff\u3040-\u30ff]/g) || []).length;
    const isCjk = cjk > 25 && cjk / Math.max(1, len) > 0.05;
    const isComposio =
      (/-automation$/.test(slug) && /composio|rube_search_tools|composio_search_tools|rube mcp/i.test(content)) ||
      /rube_search_tools|composio_search_tools/i.test(content);
    const isStub =
      len < 450 ||
      /replace with description of the skill|this is a (sample|template|flawed|dummy|test) skill|lorem ipsum/i.test(
        lower,
      );
    const isInternal =
      INTERNAL_JUNK_RE.test(slug) ||
      /cherry studio|paperclip|claude academy|anthropic.?s official brand/i.test(descLower);
    const isRl = RL_BENCH_RE.test(slug);
    const isCard = TEMPLATE_CARDS_RE.test(slug);
    const isWetlab = WETLAB_BIO_SLUG_RE.test(slug) || WETLAB_BIO_DESC_RE.test(desc);

    if (!isMust) {
      if (isStub) {
        rejected.stub++;
        continue;
      }
      if (isComposio) {
        rejected.composio++;
        continue;
      }
      if (isRl) {
        rejected.rl++;
        continue;
      }
      if (isCjk) {
        rejected.cjk++;
        continue;
      }
      if (isInternal) {
        rejected.internal++;
        continue;
      }
      if (isCard) {
        rejected.templateCards++;
        continue;
      }
      if (isWetlab) {
        rejected.wetlabBio++;
        continue;
      }
    }

    const body = content.replace(/^---\s*\n[\s\S]*?\n---\s*/, '').trim();
    const headings = (body.match(/^#{1,3}\s+/gm) || []).length;
    const lists = (body.match(/^(\s*[-*+]|\s*\d+\.)\s+/gm) || []).length;
    const codeBlocks = Math.floor((body.match(/```/g) || []).length / 2);

    let score = 0;
    if (len >= 2000 && len <= 22000) score += 28;
    else if (len >= 1200 && len <= 30000) score += 22;
    else if (len >= 800) score += 14;
    else score += 6;

    if (
      desc.length >= 60 &&
      /use (this|when)|when (the user|working|building|creating|reviewing|debugging|writing|designing)/i.test(desc)
    ) {
      score += 16;
    } else if (desc.length >= 40) {
      score += 10;
    } else if (desc.length >= 20) {
      score += 4;
    }

    if (headings >= 4) score += 14;
    else if (headings >= 2) score += 9;
    else if (headings >= 1) score += 4;

    if (lists >= 10) score += 12;
    else if (lists >= 4) score += 8;
    else if (lists >= 2) score += 4;

    if (codeBlocks >= 2) score += 12;
    else if (codeBlocks >= 1) score += 7;

    let actHits = 0;
    for (const re of [
      /when to use|triggers?|activation/i,
      /workflow|step[- ]by[- ]step|process|phase/i,
      /checklist|verification|verify|audit/i,
      /anti[- ]pattern|avoid|never|pitfall|common mistake/i,
      /example|before.*after|good.*bad|output format/i,
      /best practice|guideline|principle|rule/i,
    ]) {
      if (re.test(body)) actHits++;
    }
    score += actHits * 3;

    if ((e.priority || 0) >= 120) score += 12;
    else if ((e.priority || 0) >= 90) score += 6;

    if (len > 40000) score -= 10;
    if (isMust) score += 30;

    const nameTokens = (slug + ' ' + (e.name || ''))
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
    const coreTopic = Array.from(new Set(nameTokens)).sort().join('-');

    const descTokens = new Set(
      (slug + ' ' + (e.name || '') + ' ' + desc)
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w)),
    );

    const bodyHash = crypto
      .createHash('sha256')
      .update(body.toLowerCase().replace(/\s+/g, ' '))
      .digest('hex')
      .slice(0, 16);

    candidates.push({
      entry: e,
      rawBuf,
      slug,
      cat: e.category || 'general',
      len,
      score,
      bodyHash,
      coreTopic,
      descTokens,
      isMust,
    });
  }

  // Highest quality score first
  candidates.sort((a, b) => b.score - a.score || b.len - a.len || a.slug.localeCompare(b.slug));

  // Deduplicate exact bodies + core topic collisions + Jaccard semantic overlap
  const kept = [];
  const seenHashes = new Set();
  const topicCounts = new Map();

  for (const c of candidates) {
    if (seenHashes.has(c.bodyHash)) {
      rejected.exactDup++;
      continue;
    }

    if (!c.isMust && c.coreTopic && (topicCounts.get(c.coreTopic) || 0) >= 1) {
      rejected.nearDup++;
      continue;
    }

    if (!c.isMust) {
      let isDup = false;
      for (const k of kept) {
        if (k.cat === c.cat && jaccard(k.descTokens, c.descTokens) >= 0.48) {
          isDup = true;
          break;
        }
      }
      if (isDup) {
        rejected.nearDup++;
        continue;
      }
    }

    seenHashes.add(c.bodyHash);
    if (c.coreTopic) topicCounts.set(c.coreTopic, (topicCounts.get(c.coreTopic) || 0) + 1);
    kept.push(c);
  }

  // Apply category caps while preserving all MUST_KEEP skills
  const finalKept = [];
  const catCounts = {};
  // Reserve must-keep items first
  for (const c of kept) {
    if (c.isMust) {
      finalKept.push(c);
      catCounts[c.cat] = (catCounts[c.cat] || 0) + 1;
    }
  }
  for (const c of kept) {
    if (c.isMust) continue;
    const cap = CAT_CAPS[c.cat] ?? 25;
    const cur = catCounts[c.cat] || 0;
    if (cur < cap) {
      finalKept.push(c);
      catCounts[c.cat] = cur + 1;
    } else {
      rejected.categoryCap++;
    }
  }

  // Build deterministic catalog sorted by priority desc then slug asc
  const finalEntries = finalKept
    .map((c) => c.entry)
    .sort((a, b) => (b.priority || 0) - (a.priority || 0) || a.slug.localeCompare(b.slug));

  const outZip = new AdmZip();
  const keptByPath = new Map(finalKept.map((c) => [c.entry.relPath, c.rawBuf]));
  for (const e of finalEntries) {
    const buf = keptByPath.get(e.relPath);
    outZip.addFile(e.relPath, buf);
  }

  // Atomic writes
  const tmpCatalog = `${CATALOG_PATH}.tmp`;
  const tmpZip = `${ZIP_PATH}.tmp`;
  fs.writeFileSync(tmpCatalog, JSON.stringify(finalEntries, null, 2) + '\n', 'utf8');
  outZip.writeZip(tmpZip);
  fs.renameSync(tmpCatalog, CATALOG_PATH);
  fs.renameSync(tmpZip, ZIP_PATH);

  const afterCatalogSize = fs.statSync(CATALOG_PATH).size;
  const afterZipSize = fs.statSync(ZIP_PATH).size;

  const summary = {
    originalCount: entries.length,
    finalCount: finalEntries.length,
    mustKeepPresent: MUST_KEEP_SLUGS.size,
    mustKeepMatched: finalKept.filter((c) => c.isMust).length,
    rejected,
    finalByCategory: catCounts,
    catalogBytesBefore: beforeCatalogSize,
    catalogBytesAfter: afterCatalogSize,
    zipBytesBefore: beforeZipSize,
    zipBytesAfter: afterZipSize,
    zipSavedBytes: beforeZipSize - afterZipSize,
    zipSavedPercent: Number((((beforeZipSize - afterZipSize) / Math.max(1, beforeZipSize)) * 100).toFixed(1)),
  };

  console.log(JSON.stringify(summary, null, 2));
}

main();
