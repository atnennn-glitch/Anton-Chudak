import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('./public/', import.meta.url));
const types = {'.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8'};
const port = Number(process.env.PORT || 4173);
createServer(async (request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405).end(); return; }
  const files = {'/':'index.html','/index.html':'index.html','/app.js':'app.js','/beta-data.js':'beta-data.js','/contact-matching.js':'contact-matching.js','/styles.css':'styles.css'};
  const file = files[pathname];
  if (!file) { response.writeHead(404).end('Not found'); return; }
  try {
    const data = await readFile(path.join(root,file));
    response.writeHead(200, {'Content-Type':types[path.extname(file)],'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    response.end(request.method === 'HEAD' ? undefined : data);
  } catch { response.writeHead(404).end('Not found'); }
}).listen(port, '127.0.0.1', () => console.log(`Viktoria Romaniuk beta: http://127.0.0.1:${port}`));
