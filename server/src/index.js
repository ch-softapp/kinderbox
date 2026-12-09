#!/usr/bin/env node
import { loadConfig } from './config.js';
import { createApp } from './app.js';

const cfg = loadConfig();
const app = createApp(cfg);
const addr = await app.start();
console.log(`Kinderbox läuft auf Port ${addr.port}. Kinder-Oberfläche: /  Eltern-Seite: /eltern`);
const bye = async () => { await app.stop().catch(() => {}); process.exit(0); };
process.on('SIGTERM', bye); process.on('SIGINT', bye);
