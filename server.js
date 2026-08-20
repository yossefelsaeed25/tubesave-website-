const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { pipeline } = require('stream');
const { promisify } = require('util');

const PORT = 3000;
const projectRoot = __dirname;
const streamPipeline = promisify(pipeline);

function getDesktopDirectory() {
  const candidates = [
    path.join(process.env.USERPROFILE || '', 'OneDrive', 'Desktop'),
    path.join(process.env.USERPROFILE || '', 'Desktop'),
    path.join(process.env.HOMEDRIVE || '', process.env.HOMEPATH || '', 'Desktop'),
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (!fs.existsSync(candidate)) {
        fs.mkdirSync(candidate, { recursive: true });
      }
      return candidate;
    } catch {
      // keep trying other candidates
    }
  }

  return process.cwd();
}

const desktopPath = getDesktopDirectory();

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

function isValidDownloadUrl(value) {
  if (!value || typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol);
  } catch {
    return false;
  }
}

function isYouTubeUrl(value) {
  try {
    const url = new URL(value);
    return /(?:youtube\.com|youtu\.be|youtube-nocookie\.com)/i.test(url.hostname);
  } catch {
    return false;
  }
}

function safeFilenameFromUrl(urlString) {
  const url = new URL(urlString);
  const pathname = url.pathname || '/';
  const trimmed = pathname.split('/').filter(Boolean).pop() || 'downloaded-video';
  const base = trimmed.split('?')[0].split('#')[0];
  const clean = base.replace(/[^a-zA-Z0-9._-]/g, '_') || 'downloaded-video';
  return clean;
}

async function downloadYoutubeVideo(targetUrl) {
  const tempDir = path.join(desktopPath, 'TubeSaveDownloads');
  fs.mkdirSync(tempDir, { recursive: true });

  const outputPattern = path.join(tempDir, '%(title)s.%(ext)s');

  await new Promise((resolve, reject) => {
    const child = spawn('python', ['-m', 'yt_dlp', '--restrict-filenames', '--no-playlist', '-o', outputPattern, targetUrl], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (error) => {
      reject(new Error(`Python download failed: ${error.message}`));
    });

    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || `yt-dlp exited with code ${code}`));
        return;
      }

      resolve({ stdout, stderr });
    });
  });

  const files = fs.readdirSync(tempDir)
    .filter((name) => name !== 'desktop.ini')
    .map((name) => ({ name, time: fs.statSync(path.join(tempDir, name)).mtimeMs }))
    .sort((a, b) => b.time - a.time);

  if (!files.length) {
    throw new Error('The download completed but no file was created.');
  }

  const newestFile = files[0].name;
  const sourcePath = path.join(tempDir, newestFile);
  const finalPath = path.join(desktopPath, newestFile);

  if (sourcePath !== finalPath) {
    fs.copyFileSync(sourcePath, finalPath);
    fs.unlinkSync(sourcePath);
  }

  return { filePath: finalPath, filename: newestFile };
}

function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = mimeTypes[ext] || 'application/octet-stream';

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Failed to read file');
      return;
    }

    res.writeHead(200, { 'Content-Type': contentType });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/api/download') {
    const targetUrl = url.searchParams.get('url');

    if (!isValidDownloadUrl(targetUrl)) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ success: false, message: 'Please provide a valid http or https URL.' }));
      return;
    }

    try {
      let filePath = '';
      let filename = '';

      if (isYouTubeUrl(targetUrl)) {
        const youtubeResult = await downloadYoutubeVideo(targetUrl);
        filePath = youtubeResult.filePath;
        filename = youtubeResult.filename;
      } else {
        const response = await fetch(targetUrl, { redirect: 'follow' });

        if (!response.ok || !response.headers.get('content-type')) {
          throw new Error('The URL is not a downloadable media file or the server blocked access.');
        }

        const contentType = response.headers.get('content-type') || '';
        if (!contentType.includes('video') && !contentType.includes('audio') && !contentType.includes('application/octet-stream')) {
          throw new Error('The URL does not point to a downloadable media file.');
        }

        filename = safeFilenameFromUrl(targetUrl);
        filePath = path.join(desktopPath, filename);
        const fileStream = fs.createWriteStream(filePath);

        await streamPipeline(response.body, fileStream);
      }

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        success: true,
        message: `Downloaded to Desktop: ${filename}`,
        file: filePath,
      }));
    } catch (error) {
      const msg = error && error.message ? error.message : 'Download failed.';
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ success: false, message: msg }));
    }

    return;
  }

  if (url.pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  const requestedFile = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const filePath = path.join(projectRoot, requestedFile);

  if (!filePath.startsWith(projectRoot)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (error, stats) => {
    if (error || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    sendFile(res, filePath);
  });
});

server.listen(PORT, () => {
  console.log(`TubeSave app running at http://localhost:${PORT}`);
});
