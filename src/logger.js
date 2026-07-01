import chalk from 'chalk';
import cliProgress from 'cli-progress';

/**
 * Create a progress bar for document cloning.
 * @param {number} total
 * @param {string} indexName
 * @returns {cliProgress.SingleBar}
 */
export function createProgressBar(total, indexName) {
  const bar = new cliProgress.SingleBar({
    format: `  ${chalk.cyan('{bar}')} {percentage}% | {value}/{total} docs | ${chalk.dim(indexName)}`,
    barCompleteChar: '█',
    barIncompleteChar: '░',
    hideCursor: true,
  });
  bar.start(total, 0);
  return bar;
}

export const log = {
  info: (msg) => console.log(chalk.blue('ℹ'), msg),
  success: (msg) => console.log(chalk.green('✔'), msg),
  warn: (msg) => console.log(chalk.yellow('⚠'), msg),
  error: (msg) => console.log(chalk.red('✖'), msg),
  dim: (msg) => console.log(chalk.dim(`  ${msg}`)),
  header: (msg) => {
    console.log();
    console.log(chalk.bold.underline(msg));
  },
};

/**
 * Print a summary table of cloned indices.
 * @param {Array<{ index: string, docs: number, status: string, duration: number }>} results
 */
export function printSummary(results) {
  log.header('Clone Summary');
  console.log();

  const maxName = Math.max(...results.map((r) => r.index.length), 5);
  const header = `  ${'Index'.padEnd(maxName)}  ${'Docs'.padStart(10)}  ${'Time'.padStart(8)}  Status`;
  console.log(chalk.dim(header));
  console.log(chalk.dim('  ' + '─'.repeat(header.length - 2)));

  for (const r of results) {
    const statusIcon =
      r.status === 'success' ? chalk.green('✔') : chalk.red('✖');
    const timeStr = `${(r.duration / 1000).toFixed(1)}s`;
    console.log(
      `  ${r.index.padEnd(maxName)}  ${String(r.docs).padStart(10)}  ${timeStr.padStart(8)}  ${statusIcon} ${r.status}`
    );
  }

  const totalDocs = results.reduce((sum, r) => sum + r.docs, 0);
  const totalTime = results.reduce((sum, r) => sum + r.duration, 0);
  console.log();
  log.success(
    `Total: ${results.length} indices, ${totalDocs.toLocaleString()} docs in ${(totalTime / 1000).toFixed(1)}s`
  );
}
