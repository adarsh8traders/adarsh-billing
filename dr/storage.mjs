// Copies item photos (Supabase Storage) between a server and a folder on this PC.
//   node storage.mjs download <serverUrl> <secretKey> <folder>   -> server to folder (only new/changed files)
//   node storage.mjs upload   <serverUrl> <secretKey> <folder>   -> folder to server (creates buckets if missing)
import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';
import path from 'node:path';

const [mode, url, key, dir] = process.argv.slice(2);
if (!['download', 'upload'].includes(mode) || !url || !key || !dir) { console.error('usage: node storage.mjs download|upload <url> <key> <folder>'); process.exit(2); }
const sb = createClient(url, key, { auth: { persistSession: false } });
const metaFile = path.join(dir, '_buckets.json');
let fail = 0, done = 0, skip = 0;

async function listAll(bucket, prefix = '') {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await sb.storage.from(bucket).list(prefix, { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw error;
    for (const f of data) {
      const p = prefix ? `${prefix}/${f.name}` : f.name;
      if (f.id === null || !f.metadata) out.push(...await listAll(bucket, p));   // a folder
      else out.push({ path: p, size: f.metadata.size || 0, type: f.metadata.mimetype || 'application/octet-stream' });
    }
    if (data.length < 1000) break;
  }
  return out;
}

if (mode === 'download') {
  const { data: buckets, error } = await sb.storage.listBuckets();
  if (error) { console.error('Could not list buckets:', error.message); process.exit(1); }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(metaFile, JSON.stringify(buckets.map(b => ({ id: b.id, public: b.public })), null, 1));
  for (const b of buckets) {
    const files = await listAll(b.id);
    for (const f of files) {
      const dest = path.join(dir, b.id, ...f.path.split('/'));
      if (fs.existsSync(dest) && fs.statSync(dest).size === f.size) { skip++; continue; }
      const { data, error: e } = await sb.storage.from(b.id).download(f.path);
      if (e) { fail++; console.error('  failed', b.id + '/' + f.path, e.message); continue; }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, Buffer.from(await data.arrayBuffer()));
      done++;
    }
    console.log(`Bucket ${b.id}: ${files.length} files`);
  }
} else {
  const buckets = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : [];
  const { data: have } = await sb.storage.listBuckets();
  for (const b of buckets) {
    if (!(have || []).some(h => h.id === b.id)) { const { error } = await sb.storage.createBucket(b.id, { public: b.public }); if (error) console.error('  bucket', b.id, error.message); }
    const root = path.join(dir, b.id);
    if (!fs.existsSync(root)) continue;
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    for (const file of walk(root)) {
      const rel = path.relative(root, file).split(path.sep).join('/');
      const ext = rel.split('.').pop().toLowerCase();
      const type = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[ext] || 'application/octet-stream';
      const { error } = await sb.storage.from(b.id).upload(rel, fs.readFileSync(file), { contentType: type, upsert: true });
      if (error) { fail++; console.error('  failed', b.id + '/' + rel, error.message); } else done++;
    }
    console.log(`Bucket ${b.id}: uploaded`);
  }
}
console.log(`Photos: ${done} copied, ${skip} unchanged, ${fail} failed`);
process.exit(fail ? 1 : 0);
