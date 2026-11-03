#!/usr/bin/env node
// The `shapeshift` command. Node runs the TypeScript source directly (type stripping, Node >= 22.18).
import { main } from '../src/cli.ts';

await main(process.argv.slice(2));
