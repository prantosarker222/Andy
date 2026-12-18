export interface LineDiffResult {
  additions: number;
  deletions: number;
  unified: string;
}

export function computeLineDiff(before: string, after: string): LineDiffResult {
  const a = before ? before.replace(/\r\n/g, '\n').split('\n') : [];
  const b = after ? after.replace(/\r\n/g, '\n').split('\n') : [];
  const m = a.length;
  const n = b.length;

  // Fallback for very large files so LCS stays instantaneous
  if (m * n > 250000) {
    return {
      additions: b.length,
      deletions: a.length,
      unified: [
        ...a.slice(0, 40).map((l) => `- ${l}`),
        ...b.slice(0, 40).map((l) => `+ ${l}`),
      ].join('\n'),
    };
  }

  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const lines: string[] = [];
  let additions = 0;
  let deletions = 0;
  let i = 0;
  let j = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      lines.push(`  ${a[i]}`);
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push(`- ${a[i]}`);
      deletions += 1;
      i += 1;
    } else {
      lines.push(`+ ${b[j]}`);
      additions += 1;
      j += 1;
    }
  }

  while (i < m) {
    lines.push(`- ${a[i]}`);
    deletions += 1;
    i += 1;
  }
  while (j < n) {
    lines.push(`+ ${b[j]}`);
    additions += 1;
    j += 1;
  }

  return { additions, deletions, unified: lines.join('\n') };
}
