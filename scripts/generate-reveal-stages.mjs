#!/usr/bin/env node
// Finds the pencil strokes of the first screen's drawing in the approved
// Esterno master (0.8-T7c, D346) and writes them to
// public/img/reveal/esterno-linee.json. Generated in code, so it ships as build
// output only; the master itself never reaches dist/. Run automatically before
// `astro build` (see package.json); safe to re-run by hand after a frame changes.
import sharp from 'sharp';
import { mkdirSync, writeFileSync } from 'node:fs';
import { trovaTratti } from './tratti.mjs';
import { faseDelPunto } from '../src/lib/home-reveal-fasi.mjs';

const SOURCE = 'assets/approved/A-0.1-01-esterno.png';
const OUT_DIR = 'public/img/reveal';
const WIDTH = 1800;

const { data, info } = await sharp(SOURCE).resize({ width: WIDTH }).removeAlpha().blur(1.6).raw().toBuffer({ resolveWithObject: true });
const k = info.height / info.width;
const tratti = trovaTratti(data, info.width, info.height, (x, y) => faseDelPunto((x / info.width) * 100, (y / info.height) * 100, k));
mkdirSync(OUT_DIR, { recursive: true });
const testo = JSON.stringify({ w: info.width, h: info.height, tratti: tratti.map(({ fase, punti }) => [fase, ...punti.map((v) => Math.round(v))]) });
writeFileSync(`${OUT_DIR}/esterno-linee.json`, testo);
console.log(`esterno-linee.json: ${tratti.length} strokes, ${(testo.length / 1024).toFixed(1)} KB`);
