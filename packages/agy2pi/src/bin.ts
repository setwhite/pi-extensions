#!/usr/bin/env node
import { main, processDeps } from "./cli/index.ts";

process.exitCode = await main(process.argv.slice(2), processDeps());
