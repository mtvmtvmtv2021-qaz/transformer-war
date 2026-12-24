// src/ を1つの index.html にまとめる(開発用)。 ESBUILD=<esbuild実行ファイル> で場所を指定可能
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const bin = process.env.ESBUILD || 'esbuild', dbg = process.argv.includes('--dev');
const js = execFileSync(bin, [process.env.ENTRY || 'src/main.js', '--bundle', '--format=iife', '--target=es2020', '--alias:three=./vendor/three.module.js', '--legal-comments=none', '--charset=utf8', ...(dbg ? [] : ['--minify'])], { maxBuffer: 1 << 28 }).toString().replace(/<\/script/gi, '<\\/script');
const html = fs.readFileSync(process.env.TPL || 'src/template.html', 'utf8').replace('/*CSS*/', () => fs.readFileSync('src/style.css', 'utf8')).replace('/*JS*/', () => js);
fs.writeFileSync(process.env.OUT || 'index.html', html); console.log((process.env.OUT || 'index.html') + ' ' + (html.length / 1024 | 0) + 'KB');
