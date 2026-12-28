#!/usr/bin/env node
import { main } from '../src/cli.js';

// uisheet --list | head closes the pipe early. That is no error.
process.stdout.on('error', (error) => {
  if (error.code === 'EPIPE') process.exit(process.exitCode ?? 0);
  throw error;
});

process.exitCode = await main(process.argv.slice(2));
