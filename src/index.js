#!/usr/bin/env node

import { Command } from 'commander';
import { config } from 'dotenv';
import chalk from 'chalk';
import * as readline from 'node:readline/promises';

import { createSourceClient, createTargetClient, verifyConnection } from './es-client.js';
import { cloneAll, cloneIndex, discoverIndices } from './clone-engine.js';
import { log, printSummary } from './logger.js';

// Load .env file
config();

const program = new Command();

program
  .name('clone-es')
  .description('Clone Elasticsearch indices and data from cloud to local')
  .version('1.0.0')
  .requiredOption('-s, --source <url>', 'Source Elasticsearch URL (cloud)', process.env.SOURCE_ES_URL)
  .requiredOption('-k, --api-key <key>', 'API Key for source ES', process.env.SOURCE_ES_API_KEY)
  .option('-t, --target <url>', 'Target Elasticsearch URL (local)', process.env.TARGET_ES_URL || 'http://localhost:9200')
  .option('-p, --prefix <prefix>', 'Index prefix to filter (e.g. "stage_", "prod_")')
  .option('-i, --index <name>', 'Clone a specific index by name')
  .option('-m, --mode <mode>', 'Clone mode: full, data-only, mapping-only', 'full')
  .option('-b, --batch-size <size>', 'Bulk batch size', '1000')
  .option('-y, --yes', 'Skip confirmation prompt', false)
  .option('--list', 'List matching indices without cloning', false)
  .addHelpText('after', `
${chalk.bold('Examples:')}

  ${chalk.dim('# Clone all stage_ indices (mapping + data)')}
  $ node src/index.js -s https://cloud-es:9200 -k YOUR_API_KEY -p stage_

  ${chalk.dim('# Clone only data (keep local mapping)')}
  $ node src/index.js -s https://cloud-es:9200 -k YOUR_API_KEY -p prod_ -m data-only

  ${chalk.dim('# Clone a specific index')}
  $ node src/index.js -s https://cloud-es:9200 -k YOUR_API_KEY -i stage_products

  ${chalk.dim('# List indices matching a prefix')}
  $ node src/index.js -s https://cloud-es:9200 -k YOUR_API_KEY -p stage_ --list

  ${chalk.dim('# Use .env file for config')}
  $ cp .env.example .env && node src/index.js -p stage_
`);

program.parse();

const opts = program.opts();

async function main() {
  console.log();
  console.log(chalk.bold.magenta('  ⚡ Elasticsearch Clone Tool'));
  console.log(chalk.dim('  ─────────────────────────────'));
  console.log();

  // Validate options
  if (!opts.prefix && !opts.index) {
    log.error('You must specify either --prefix or --index.');
    process.exit(1);
  }

  if (!['full', 'data-only', 'mapping-only'].includes(opts.mode)) {
    log.error(`Invalid mode "${opts.mode}". Must be: full, data-only, or mapping-only.`);
    process.exit(1);
  }

  const batchSize = parseInt(opts.batchSize, 10);
  if (isNaN(batchSize) || batchSize < 1) {
    log.error('Batch size must be a positive integer.');
    process.exit(1);
  }

  // Create clients
  log.info(`Source: ${chalk.underline(opts.source)}`);
  log.info(`Target: ${chalk.underline(opts.target)}`);
  log.info(`Mode:   ${chalk.bold(opts.mode)}`);
  console.log();

  const source = createSourceClient({ url: opts.source, apiKey: opts.apiKey });
  const target = createTargetClient({ url: opts.target });

  // Verify connections
  log.info('Verifying connections...');

  const [sourceInfo, targetInfo] = await Promise.all([
    verifyConnection(source, 'Source'),
    verifyConnection(target, 'Target'),
  ]);

  if (!sourceInfo.ok) {
    log.error(`Cannot connect to source: ${sourceInfo.error}`);
    process.exit(1);
  }
  log.success(`Source connected — ${sourceInfo.cluster} (ES ${sourceInfo.version})`);

  if (!targetInfo.ok) {
    log.error(`Cannot connect to target: ${targetInfo.error}`);
    process.exit(1);
  }
  log.success(`Target connected — ${targetInfo.cluster} (ES ${targetInfo.version})`);
  console.log();

  // List mode — just show indices and exit
  if (opts.list) {
    const prefix = opts.prefix || opts.index;
    const indices = await discoverIndices(source, prefix);
    if (indices.length === 0) {
      log.warn(`No indices found matching "${prefix}*"`);
    } else {
      log.header(`Found ${indices.length} indices:`);
      for (const idx of indices) {
        log.dim(
          `${idx.index}  (${idx['docs.count'] || '0'} docs, ${idx['store.size'] || 'N/A'}, ${idx.health})`
        );
      }
    }
    process.exit(0);
  }

  // Confirmation prompt
  if (!opts.yes) {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

    const target_label =
      opts.mode === 'data-only'
        ? 'OVERWRITE DATA in target indices'
        : opts.mode === 'mapping-only'
          ? 'OVERWRITE MAPPING in target indices'
          : 'DELETE & RECREATE target indices';

    const answer = await rl.question(
      chalk.yellow(`⚠  This will ${target_label}. Continue? (y/N) `)
    );
    rl.close();

    if (answer.toLowerCase() !== 'y' && answer.toLowerCase() !== 'yes') {
      log.info('Aborted.');
      process.exit(0);
    }
    console.log();
  }

  // Execute clone
  let results;

  if (opts.index) {
    // Clone a single specific index
    const result = await cloneIndex({
      source,
      target,
      index: opts.index,
      mode: opts.mode,
      batchSize,
    });
    results = [result];
  } else {
    // Clone all indices by prefix
    results = await cloneAll({
      source,
      target,
      prefix: opts.prefix,
      mode: opts.mode,
      batchSize,
    });
  }

  if (results.length > 0) {
    printSummary(results);
  }

  console.log();
}

main().catch((err) => {
  log.error(`Unexpected error: ${err.message}`);
  if (err.stack) {
    console.error(chalk.dim(err.stack));
  }
  process.exit(1);
});
