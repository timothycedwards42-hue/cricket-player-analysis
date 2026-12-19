#!/usr/bin/env node
// Local Mac Bridge Server for Cricket Player Analysis (YouTube clip downloader)
// Listens ONLY on 127.0.0.1:8765 and runs yt-dlp + ffmpeg locally.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');

const PORT = 8765;
const OUT_DIR = path.join(__dirname, 'YouTube Clips');
fs.mkdirSync(OUT_DIR, { recursive: true });

const PATH_ENV = `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ''}`;

function hasBin(bin) {
  try {
    execSync(`command -v ${bin}`, { env: { ...process.env, PATH: PATH_ENV }, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const jobs = new Map();

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function sendJson(res, status, obj) {
  setCors(res);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

function sanitizeName(str) {
  const clean = String(str || '').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
  return clean || `YT_Clip_${Date.now()}`;
}

const server = http.createServer((req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const reqUrl = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathname = reqUrl.pathname;

  if (req.method === 'GET' && pathname === '/health') {
    return sendJson(res, 200, {
      ok: true,
      ytdlp: hasBin('yt-dlp'),
      ffmpeg: hasBin('ffmpeg'),
      outDir: OUT_DIR
    });
  }

  if (req.method === 'GET' && pathname.startsWith('/job/')) {
    const id = pathname.slice(5);
    const job = jobs.get(id);
    if (!job) return sendJson(res, 404, { error: 'Job not found' });
    return sendJson(res, 200, job);
  }

  if (req.method === 'GET' && pathname === '/files') {
    try {
      const files = fs.readdirSync(OUT_DIR)
        .filter(f => /\.(mp4|mov|webm|m4v)$/i.test(f))
        .map(f => {
          const stat = fs.statSync(path.join(OUT_DIR, f));
          return { name: f, size: stat.size, mtimeMs: stat.mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      return sendJson(res, 200, { files });
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === 'GET' && pathname.startsWith('/file/')) {
    const base = path.basename(decodeURIComponent(pathname.slice(6)));
    const fullPath = path.join(OUT_DIR, base);
    if (!fs.existsSync(fullPath)) {
      return sendJson(res, 404, { error: 'File not found' });
    }
    const stat = fs.statSync(fullPath);
    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Content-Length': stat.size,
      'Content-Disposition': `inline; filename="${base}"`
    });
    fs.createReadStream(fullPath).pipe(res);
    return;
  }

  if (req.method === 'POST' && pathname === '/download') {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 64 * 1024) req.destroy();
    });
    req.on('end', () => {
      let payload = {};
      try { payload = JSON.parse(body || '{}'); } catch {
        return sendJson(res, 400, { error: 'Invalid JSON payload' });
      }
      const ytUrl = String(payload.url || '').trim();
      if (!/^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(ytUrl)) {
        return sendJson(res, 400, { error: 'Please provide a valid YouTube URL.' });
      }
      if (!hasBin('yt-dlp') || !hasBin('ffmpeg')) {
        return sendJson(res, 500, { error: 'Missing yt-dlp or ffmpeg. Run: brew install yt-dlp ffmpeg' });
      }

      const baseName = sanitizeName(payload.name || 'Match_Clip');
      const uniquePrefix = `${baseName}_${Date.now().toString(36).slice(-4)}`;
      const rangesRaw = String(payload.ranges || '').trim();
      const ranges = rangesRaw
        ? rangesRaw.split(',').map(r => r.trim()).filter(Boolean)
        : [];

      const quality = String(payload.quality || '1080').trim().toLowerCase();
      let formatSpec = 'bv*[height<=1080][vcodec^=avc1][ext=mp4]+ba[ext=m4a]/bv*[height<=1080][ext=mp4]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/bv*+ba/b';
      if (quality === '720') {
        formatSpec = 'bv*[height<=720][vcodec^=avc1][ext=mp4]+ba[ext=m4a]/bv*[height<=720][ext=mp4]+ba[ext=m4a]/bv*[height<=720]+ba/b[height<=720]/bv*+ba/b';
      } else if (quality === 'best' || quality === '4k') {
        formatSpec = 'bv*[vcodec^=avc1][ext=mp4]+ba[ext=m4a]/bv*[ext=mp4]+ba[ext=m4a]/bv*+ba/b';
      }

      const args = [
        '--cookies-from-browser', 'chrome',
        '-f', formatSpec,
        '--merge-output-format', 'mp4',
        '-N', '4',
        '--newline'
      ];
      ranges.forEach(r => args.push('--download-sections', `*${r}`));

      const outTemplate = ranges.length > 1
        ? path.join(OUT_DIR, `${uniquePrefix}_part%(autonumber)s.%(ext)s`)
        : path.join(OUT_DIR, `${uniquePrefix}.%(ext)s`);
      args.push('-o', outTemplate, ytUrl);

      const jobId = `yt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const job = {
        id: jobId,
        status: 'running',
        progress: 'Starting yt-dlp...',
        startedAt: Date.now(),
        sizeMb: 0,
        files: [],
        error: ''
      };
      jobs.set(jobId, job);

      const updatePartSize = () => {
        try {
          const bytes = fs.readdirSync(OUT_DIR)
            .filter(f => f.startsWith(uniquePrefix))
            .reduce((sum, f) => {
              try { return sum + fs.statSync(path.join(OUT_DIR, f)).size; } catch { return sum; }
            }, 0);
          job.sizeMb = Number((bytes / (1024 * 1024)).toFixed(1));
        } catch {}
      };
      const sizeTimer = setInterval(updatePartSize, 1500);

      console.log(`[${jobId}] yt-dlp ${args.join(' ')}`);
      const child = spawn('yt-dlp', args, { env: { ...process.env, PATH: PATH_ENV } });

      const onOutput = (buf) => {
        const lines = buf.toString().split(/[\r\n]+/).map(l => l.trim()).filter(Boolean);
        if (lines.length) {
          const last = lines[lines.length - 1];
          const timeMatch = last.match(/time=(\d+:\d+:\d+(?:\.\d+)?)/);
          const pctMatch = last.match(/(\d+(?:\.\d+)?%)/);
          updatePartSize();
          if (timeMatch) {
            job.progress = `Cutting & downloading · ${timeMatch[1]} processed${job.sizeMb ? ` · ${job.sizeMb} MB` : ''}`;
          } else if (pctMatch) {
            job.progress = `Downloading ${pctMatch[1]}${job.sizeMb ? ` · ${job.sizeMb} MB` : ''}`;
          } else {
            job.progress = `${last.slice(0, 120)}${job.sizeMb ? ` (${job.sizeMb} MB)` : ''}`;
          }
          process.stdout.write(`\r[${jobId}] ${job.progress}   `);
        }
      };
      child.stdout.on('data', onOutput);
      child.stderr.on('data', onOutput);

      child.on('close', (code) => {
        clearInterval(sizeTimer);
        process.stdout.write('\n');
        if (code !== 0) {
          job.status = 'error';
          job.error = job.progress || `yt-dlp exited with code ${code}`;
          console.error(`[${jobId}] Failed:`, job.error);
          return;
        }
        try {
          const matched = fs.readdirSync(OUT_DIR)
            .filter(f => f.startsWith(uniquePrefix) && f.endsWith('.mp4'))
            .sort()
            .map(f => ({ name: f, size: fs.statSync(path.join(OUT_DIR, f)).size }));
          if (matched.length === 0) {
            job.status = 'error';
            job.error = 'Download finished but no .mp4 file was produced. Check your time range format (e.g. 1:14:20-1:29:00).';
            return;
          }
          job.files = matched;
          job.status = 'done';
          job.progress = `Ready (${matched.length} file${matched.length === 1 ? '' : 's'})`;
          console.log(`[${jobId}] Done:`, matched.map(m => m.name).join(', '));
        } catch (err) {
          job.status = 'error';
          job.error = err.message;
        }
      });

      return sendJson(res, 200, { jobId });
    });
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('========================================================');
  console.log(`  🏏 Cricket YouTube Bridge running at http://127.0.0.1:${PORT}`);
  console.log(`  📁 Saving clips to: ${OUT_DIR}`);
  console.log(`  ✅ yt-dlp: ${hasBin('yt-dlp') ? 'installed' : 'MISSING (brew install yt-dlp)'}`);
  console.log(`  ✅ ffmpeg: ${hasBin('ffmpeg') ? 'installed' : 'MISSING (brew install ffmpeg)'}`);
  console.log('  Leave this window open while downloading YouTube clips.');
  console.log('========================================================');
});
