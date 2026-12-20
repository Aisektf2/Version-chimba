import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type, type GenerateContentResponse } from '@google/genai';
import { resolveRadioRoot, scanRadioDirectory } from './src/game/radioCatalog.ts';
import type { RadioCatalog } from './src/game/radio.ts';
import { TtlLruCache, isRateLimitStatusOrText } from './src/utils/networkCache.ts';
import {
  DiskTtlCache,
  computeSha256,
  defaultServerRateLimitCoordinator,
  extractErrorRetryDelayMs,
  extractErrorStatus,
  getLatestMtimeMs,
  isDistBundleStale,
  withServerRetry,
} from './src/utils/serverRetryCache.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const USE_UNBUNDLED_VITE = process.env.VITE_DEV_UNBUNDLED === '1';

const SUPPORTED_MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

const SUPPORTED_MIME_TYPES = new Set<string>(Object.values(SUPPORTED_MIME_BY_EXT));

interface DocumentAnalysisPayload {
  title: string;
  documentType: string;
  summary: string;
  keyPoints: string[];
  structuredData: Array<{ label: string; value: string }>;
  answer: string;
}

interface CachedRadioPayload {
  catalog: RadioCatalog;
  json: string;
  etag: string;
  dirMtimeMs: number;
  checkedAtMs: number;
}

const radioCatalogCache = new TtlLruCache<CachedRadioPayload>({
  maxEntries: 4,
  defaultTtlMs: 24 * 60 * 60_000,
});

const documentAnalysisCache = new DiskTtlCache<DocumentAnalysisPayload>({
  filePath: path.join(__dirname, '.cache', 'document-analysis.json'),
  maxEntries: 60,
  defaultTtlMs: 7 * 24 * 60 * 60_000,
});

const inFlightDocumentAnalyses = new Map<string, Promise<DocumentAnalysisPayload>>();

function resolveMimeType(fileName: string, providedMime?: string): string | null {
  if (providedMime && SUPPORTED_MIME_TYPES.has(providedMime)) {
    return providedMime;
  }
  const ext = path.extname(fileName || '').toLowerCase();
  return SUPPORTED_MIME_BY_EXT[ext] ?? null;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeEtagHeader(rawTag: string): string {
  return rawTag.trim().replace(/^W\//i, '').replace(/^"|"$/g, '');
}

function headerMatchesEtag(headerVal: string | string[] | undefined, etag: string): boolean {
  if (!headerVal) return false;
  const target = normalizeEtagHeader(etag);
  const raw = Array.isArray(headerVal) ? headerVal.join(',') : headerVal;
  return raw
    .split(',')
    .map((part) => part.trim())
    .some((part) => part === '*' || normalizeEtagHeader(part) === target);
}

function getCachedRadioCatalog(radioRoot: string): CachedRadioPayload {
  const key = radioRoot;
  const now = Date.now();
  const cached = radioCatalogCache.get(key);
  if (cached) {
    if (now - cached.checkedAtMs < 30_000) {
      return cached;
    }
    const currentMtimeMs = getLatestMtimeMs(radioRoot);
    if (currentMtimeMs === cached.dirMtimeMs) {
      cached.checkedAtMs = now;
      return cached;
    }
  }
  const dirMtimeMs = getLatestMtimeMs(radioRoot);
  const catalog = scanRadioDirectory(radioRoot);
  const json = JSON.stringify(catalog);
  const etag = `"${computeSha256(json).slice(0, 24)}"`;
  const payload: CachedRadioPayload = { catalog, json, etag, dirMtimeMs, checkedAtMs: now };
  radioCatalogCache.set(key, payload);
  return payload;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '35mb' }));

  const radioRoot = resolveRadioRoot(__dirname);
  if (fs.existsSync(radioRoot)) {
    app.use(
      '/Radio',
      express.static(radioRoot, {
        maxAge: '7d',
        etag: true,
        lastModified: true,
        setHeaders: (res, filePath) => {
          if (/\.(mp3|wav|ogg|m4a|jpeg|jpg|png|webp)$/i.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=2592000');
          }
        },
      })
    );
  }

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  app.get('/api/radio/stations', (req, res) => {
    const root = resolveRadioRoot(__dirname);
    const { json, etag } = getCachedRadioCatalog(root);
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.setHeader('ETag', etag);

    if (headerMatchesEtag(req.headers['if-none-match'], etag)) {
      res.status(304).end();
      return;
    }

    res.type('application/json').send(json);
  });

  const LOCAL_RELEASE_DIR = path.resolve(__dirname, 'local-release');
  const DOWNLOAD_CATALOG: ReadonlyArray<{
    file: string;
    label: string;
    description: string;
    badge?: string;
    recommended?: boolean;
  }> = [
    {
      file: 'Caldas-Zona-Sur-Windows-x64.zip',
      label: 'Ejecutable Windows 64-bit (Caldas Zona Sur.exe)',
      description:
        'Listo para jugar en PC (Windows 10/11 64-bit): descomprime una vez y haz doble clic en "Caldas Zona Sur.exe". Sin instalar Node.js, sin Rate Exceeded, arranque instantáneo, incluye el juego 3D completo, toda la música de las emisoras y te permite agregar tus propias canciones en Radio/.',
      badge: 'Recomendado · .EXE',
      recommended: true,
    },
    {
      file: 'caldas-zona-sur-codigo-fuente.zip',
      label: 'Código fuente + lanzadores (desarrolladores)',
      description:
        'Incluye src/, server.ts, configuración de Electron y scripts locales (JUGAR_CALDAS.bat / jugar_caldas.sh) para seguir editando el proyecto.',
    },
  ];
  const ALLOWED_DOWNLOADS = new Set(DOWNLOAD_CATALOG.map((item) => item.file));

  app.get('/api/download/:fileName', (req, res) => {
    const fileName = String(req.params.fileName || '');
    if (!ALLOWED_DOWNLOADS.has(fileName)) {
      res.status(404).json({ error: 'Archivo no disponible.' });
      return;
    }
    const fullPath = path.resolve(LOCAL_RELEASE_DIR, fileName);
    if (!fullPath.startsWith(LOCAL_RELEASE_DIR + path.sep) || !fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Paquete no encontrado en el servidor.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.download(fullPath, fileName);
  });

  app.get('/descargar', (_req, res) => {
    const cards = DOWNLOAD_CATALOG.map((item) => {
      const fullPath = path.join(LOCAL_RELEASE_DIR, item.file);
      const exists = fs.existsSync(fullPath);
      const sizeMb = exists
        ? `${(fs.statSync(fullPath).size / (1024 * 1024)).toFixed(1)} MB`
        : 'Pendiente';
      const accent = item.recommended
        ? 'border-color:rgba(245,158,11,0.65);background:rgba(245,158,11,0.08);'
        : 'border-color:rgba(255,255,255,0.14);background:rgba(15,23,42,0.72);';
      const btnStyle = item.recommended
        ? 'background:#f59e0b;color:#080c12;'
        : 'background:#1e293b;color:#f8fafc;border:1px solid rgba(255,255,255,0.2);';
      const badgeHtml = item.badge
        ? `<span style="display:inline-block;margin-left:8px;padding:2px 7px;border-radius:3px;font-size:10px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;background:${
            item.recommended ? '#f59e0b' : '#334155'
          };color:${item.recommended ? '#080c12' : '#e2e8f0'};vertical-align:middle;">${item.badge}</span>`
        : '';
      return `<article style="border:1px solid;${accent}border-radius:6px;padding:18px 20px;display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;">
        <div style="min-width:240px;flex:1;">
          <div style="font-size:16px;font-weight:700;color:#f8fafc;">${item.label}${badgeHtml}</div>
          <div style="font-size:13px;color:#94a3b8;margin-top:5px;line-height:1.45;">${item.description}</div>
          <div style="font-size:12px;color:#cbd5e1;margin-top:8px;font-family:monospace;">${item.file} · ${sizeMb}</div>
        </div>
        ${
          exists
            ? `<a href="/api/download/${encodeURIComponent(item.file)}" download="${item.file}" style="text-decoration:none;${btnStyle}font-weight:800;font-size:13px;padding:11px 18px;border-radius:4px;white-space:nowrap;text-transform:uppercase;letter-spacing:0.05em;">Descargar</a>`
            : `<span style="color:#94a3b8;font-size:12px;">No disponible</span>`
        }
      </article>`;
    }).join('\n');

    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Descargar Caldas: Zona Sur — Ejecutable Windows (.exe)</title>
</head>
<body style="margin:0;min-height:100vh;background:#0b0f14;color:#e2e8f0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:36px 20px;">
  <main style="max-width:780px;margin:0 auto;">
    <header style="margin-bottom:28px;">
      <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.18em;color:#f59e0b;font-weight:700;margin-bottom:8px;">Caldas, Antioquia · Edición Escritorio Windows</div>
      <h1 style="margin:0;font-size:32px;color:#f8fafc;letter-spacing:-0.01em;">Descargar Caldas: Zona Sur (.exe)</h1>
      <p style="margin:8px 0 0;color:#94a3b8;font-size:15px;line-height:1.5;">Ejecutable nativo para jugar directamente en tu PC sin errores de <strong>Rate Exceeded</strong>, sin navegador y sin instalar dependencias.</p>
    </header>
    <section style="display:flex;flex-direction:column;gap:14px;margin-bottom:26px;">
      ${cards}
    </section>
    <section style="border:1px solid rgba(255,255,255,0.12);border-radius:6px;padding:18px 20px;background:rgba(15,23,42,0.65);font-size:14px;line-height:1.6;color:#cbd5e1;">
      <strong style="color:#f8fafc;">Instrucciones rápidas para Windows:</strong>
      <ol style="margin:8px 0 0;padding-left:20px;">
        <li>Descarga <strong>Caldas-Zona-Sur-Windows-x64.zip</strong> y descomprímelo en una carpeta (por ejemplo <code>C:\\CaldasZonaSur</code>).</li>
        <li>Haz doble clic en <strong>Caldas Zona Sur.exe</strong> para jugar directamente. Pulsa <strong>F11</strong> para pantalla completa.</li>
        <li>Si Windows SmartScreen muestra <em>"Windows protegió su PC"</em> (normal en apps independientes sin firma comercial), pulsa <strong>Más información → Ejecutar de todas formas</strong>.</li>
        <li>Las emisoras, el mapa 1:1 y los gráficos 3D corren 100% en tu PC desde <code>127.0.0.1</code> sin ningún límite de solicitudes.</li>
        <li>Opcional: agrega más canciones MP3 en <code>resources\\Radio\\emisora1\\...</code> (o en <code>Radio\\</code> junto al <code>.exe</code>).</li>
      </ol>
    </section>
    <p style="margin-top:22px;font-size:14px;"><a href="/" style="color:#f59e0b;text-decoration:none;font-weight:600;">← Volver al juego</a></p>
  </main>
</body>
</html>`);
  });

  app.post('/api/documents/analyze', async (req, res) => {
    try {
      const body = req.body as {
        fileName?: string;
        mimeType?: string;
        dataBase64?: string;
        mode?: 'summary' | 'extract' | 'qa';
        question?: string;
      };

      const fileName = String(body.fileName ?? '').trim();
      const rawBase64 = String(body.dataBase64 ?? '').trim();
      const mode = body.mode === 'extract' || body.mode === 'qa' ? body.mode : 'summary';
      const question = String(body.question ?? '').trim();

      if (!fileName || !rawBase64) {
        res.status(400).json({ error: 'Debes adjuntar un documento PDF, DOCX, XLSX o PPTX válido.' });
        return;
      }

      const cleanBase64 = rawBase64.includes(',') ? rawBase64.split(',').pop() ?? '' : rawBase64;
      const mimeType = resolveMimeType(fileName, body.mimeType);
      if (!mimeType) {
        res.status(400).json({
          error: 'Formato no compatible. Sube un archivo .pdf, .docx, .xlsx o .pptx.',
        });
        return;
      }

      if (mode === 'qa' && !question) {
        res.status(400).json({ error: 'Escribe una pregunta específica sobre el documento.' });
        return;
      }

      const fileBuffer = Buffer.from(cleanBase64, 'base64');
      if (fileBuffer.byteLength === 0) {
        res.status(400).json({ error: 'El archivo cargado está vacío.' });
        return;
      }
      if (fileBuffer.byteLength > 25 * 1024 * 1024) {
        res.status(413).json({ error: 'El documento supera el límite de 25 MB.' });
        return;
      }

      const fileHash = computeSha256(fileBuffer);
      const cacheKey = computeSha256(`${fileHash}:${mimeType}:${mode}:${question}`);
      const cached = documentAnalysisCache.get(cacheKey);
      if (cached) {
        res.setHeader('X-Cache', 'HIT');
        res.json(cached);
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'GEMINI_API_KEY no está configurada en el servidor.',
        });
        return;
      }

      let pending = inFlightDocumentAnalyses.get(cacheKey);
      if (!pending) {
        pending = (async (): Promise<DocumentAnalysisPayload> => {
          const modeInstruction =
            mode === 'extract'
              ? 'Extrae todos los datos clave estructurados (fechas, cifras, tablas, responsables, ubicaciones o métricas) del archivo.'
              : mode === 'qa'
              ? `Responde de forma precisa y fundamentada exclusivamente en el contenido del documento a la pregunta: "${question}".`
              : 'Genera un resumen ejecutivo claro, los puntos clave principales y los datos estructurados más relevantes del documento.';

          const promptText = [
            `Archivo analizado: ${fileName}`,
            modeInstruction,
            question && mode !== 'qa' ? `Pregunta adicional del usuario: ${question}` : '',
            'Responde en español, sin inventar información que no esté en el documento.',
          ]
            .filter(Boolean)
            .join('\n');

          let uploadedFileName: string | null = null;
          let filePart:
            | { inlineData: { mimeType: string; data: string } }
            | { fileData: { fileUri: string; mimeType: string } };

          if (fileBuffer.byteLength <= 15 * 1024 * 1024) {
            filePart = {
              inlineData: {
                mimeType,
                data: cleanBase64,
              },
            };
          } else {
            const blob = new Blob([fileBuffer], { type: mimeType });
            const uploaded = await withServerRetry(
              () =>
                ai.files.upload({
                  file: blob,
                  config: { mimeType, displayName: fileName },
                }),
              {
                maxRetries: 3,
                baseDelayMs: 1000,
                coordinator: defaultServerRateLimitCoordinator,
              }
            );
            uploadedFileName = uploaded.name ?? null;
            if (!uploaded.uri) {
              throw new Error('No se pudo obtener la referencia del archivo cargado.');
            }
            filePart = {
              fileData: {
                fileUri: uploaded.uri,
                mimeType,
              },
            };
          }

          try {
            const response: GenerateContentResponse = await withServerRetry(
              () =>
                ai.models.generateContent({
                  model: 'gemini-4-hydrogen',
                  contents: {
                    parts: [filePart, { text: promptText }],
                  },
                  config: {
                    systemInstruction:
                      'Eres un analista documental preciso. Lee íntegramente el documento adjunto (PDF, Word, Excel o PowerPoint), extrae hechos verificables y responde en JSON estructurado en español sin inventar datos.',
                    thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                    responseMimeType: 'application/json',
                    responseSchema: {
                      type: Type.OBJECT,
                      properties: {
                        title: {
                          type: Type.STRING,
                          description: 'Título o asunto principal del documento.',
                        },
                        documentType: {
                          type: Type.STRING,
                          description: 'Tipo de documento detectado.',
                        },
                        summary: {
                          type: Type.STRING,
                          description: 'Resumen conciso y preciso del contenido.',
                        },
                        keyPoints: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                          description: 'Lista de entre 3 y 7 puntos clave extraídos del archivo.',
                        },
                        structuredData: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              label: { type: Type.STRING },
                              value: { type: Type.STRING },
                            },
                          },
                          description:
                            'Pares clave-valor con cifras, fechas, nombres o métricas extraídas.',
                        },
                        answer: {
                          type: Type.STRING,
                          description:
                            'Respuesta directa fundamentada en el archivo si hubo pregunta; cadena vacía si no aplica.',
                        },
                      },
                    },
                  },
                }),
              {
                maxRetries: 3,
                baseDelayMs: 1200,
                coordinator: defaultServerRateLimitCoordinator,
              }
            );

            const rawJson = (response.text ?? '{}').trim();
            const parsed = JSON.parse(rawJson);
            const result: DocumentAnalysisPayload = {
              title: typeof parsed.title === 'string' && parsed.title ? parsed.title : fileName,
              documentType: typeof parsed.documentType === 'string' ? parsed.documentType : mimeType,
              summary: typeof parsed.summary === 'string' ? parsed.summary : '',
              keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [],
              structuredData: Array.isArray(parsed.structuredData) ? parsed.structuredData : [],
              answer: typeof parsed.answer === 'string' ? parsed.answer : '',
            };
            documentAnalysisCache.set(cacheKey, result);
            return result;
          } finally {
            if (uploadedFileName) {
              await ai.files.delete({ name: uploadedFileName }).catch(() => undefined);
            }
          }
        })();
        inFlightDocumentAnalyses.set(cacheKey, pending);
      }

      try {
        const result = await pending;
        res.setHeader('X-Cache', 'MISS');
        res.json(result);
      } finally {
        if (inFlightDocumentAnalyses.get(cacheKey) === pending) {
          inFlightDocumentAnalyses.delete(cacheKey);
        }
      }
    } catch (err) {
      const status = extractErrorStatus(err);
      const message = err instanceof Error ? err.message : 'Error al analizar el documento.';
      if (isRateLimitStatusOrText(status, message)) {
        const retryDelayMs = extractErrorRetryDelayMs(err) ?? 5000;
        const retryAfterSec = Math.max(1, Math.ceil(retryDelayMs / 1000));
        res.setHeader('Retry-After', String(retryAfterSec));
        res.status(429).json({
          error: `Límite de solicitudes temporal alcanzado. Reintentando en ${retryAfterSec}s.`,
        });
        return;
      }
      res.status(status && status >= 400 && status < 600 ? status : 500).json({ error: message });
    }
  });

  if (!IS_PROD && USE_UNBUNDLED_VITE) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // Serve the bundled production build in preview/dev as well so opening the AI Studio
    // preview issues ~3 HTTP requests instead of 100+ unbundled module requests (preventing 429 Rate Exceeded).
    let bundlePromise: Promise<void> | null = null;
    if (!IS_PROD && isDistBundleStale(__dirname)) {
      bundlePromise = (async () => {
        const { build } = await import('vite');
        await build({ mode: 'production', logLevel: 'warn' });
      })();
    }

    const ensureBundleReady: express.RequestHandler = async (_req, _res, next) => {
      if (bundlePromise) {
        try {
          await bundlePromise;
        } catch (err) {
          next(err);
          return;
        } finally {
          bundlePromise = null;
        }
      }
      next();
    };

    const distDir = path.resolve(__dirname, 'dist');
    const distAssetsDir = path.join(distDir, 'assets');

    // Cache Brotli/gzip-compressed buffers for JS/CSS/HTML with distinct per-encoding ETags
    // so proxies/browsers can never mix up a cached 304 across encodings or stale index.html hashes.
    const compressedAssetCache = new Map<
      string,
      { mtimeMs: number; raw: Buffer; gz: Buffer; br: Buffer | null; contentType: string; hash: string }
    >();
    const COMPRESSIBLE_MIME: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.svg': 'image/svg+xml',
    };
    const normalizeEtag = (rawTag: string): string =>
      rawTag.trim().replace(/^W\//i, '').replace(/^"|"$/g, '');
    const ifNoneMatchMatches = (headerVal: string | string[] | undefined, etag: string): boolean => {
      if (!headerVal) return false;
      const target = normalizeEtag(etag);
      const raw = Array.isArray(headerVal) ? headerVal.join(',') : headerVal;
      return raw
        .split(',')
        .map((part) => part.trim())
        .some((part) => part === '*' || normalizeEtag(part) === target);
    };
    const sendCompressedFile = (
      req: express.Request,
      res: express.Response,
      fullPath: string,
      cacheControl: string,
      allowConditional = true
    ): boolean => {
      const ext = path.extname(fullPath).toLowerCase();
      const contentType = COMPRESSIBLE_MIME[ext];
      if (!contentType || !fs.existsSync(fullPath)) return false;
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) return false;

      let entry = compressedAssetCache.get(fullPath);
      if (!entry || entry.mtimeMs !== stat.mtimeMs) {
        const raw = fs.readFileSync(fullPath);
        const gz = zlib.gzipSync(raw, { level: 6 });
        const br =
          typeof zlib.brotliCompressSync === 'function'
            ? zlib.brotliCompressSync(raw, {
                params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
              })
            : null;
        const hash = computeSha256(raw).slice(0, 24);
        entry = { mtimeMs: stat.mtimeMs, raw, gz, br, contentType, hash };
        compressedAssetCache.set(fullPath, entry);
      }

      const acceptEncoding = String(req.headers['accept-encoding'] || '');
      let encoding: 'br' | 'gzip' | 'identity' = 'identity';
      let body = entry.raw;
      if (entry.br && /\bbr\b/i.test(acceptEncoding)) {
        encoding = 'br';
        body = entry.br;
      } else if (/\bgzip\b/i.test(acceptEncoding)) {
        encoding = 'gzip';
        body = entry.gz;
      }

      const etag = `"${entry.hash}-${encoding === 'gzip' ? 'gz' : encoding === 'br' ? 'br' : 'raw'}"`;
      res.setHeader('Content-Type', entry.contentType);
      res.setHeader('Cache-Control', cacheControl);
      res.setHeader('Vary', 'Accept-Encoding');
      if (allowConditional) {
        res.setHeader('ETag', etag);
        if (ifNoneMatchMatches(req.headers['if-none-match'], etag)) {
          res.status(304).end();
          return true;
        }
      } else {
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      }

      if (encoding !== 'identity') {
        res.setHeader('Content-Encoding', encoding);
      }
      res.setHeader('Content-Length', String(body.byteLength));
      res.end(req.method === 'HEAD' ? undefined : body);
      return true;
    };

    app.use('/api', (_req, res) => {
      res.status(404).json({ error: 'Ruta de API no encontrada.' });
    });
    app.use('/Radio', (_req, res) => {
      res.status(404).end();
    });

    app.use(ensureBundleReady);
    app.use('/assets', (req, res, next) => {
      const rel = path.normalize(decodeURIComponent(req.path || '')).replace(/^(\.\.[/\\])+/, '');
      const fullPath = path.join(distAssetsDir, rel);
      if (
        fullPath.startsWith(distAssetsDir + path.sep) &&
        sendCompressedFile(req, res, fullPath, 'public, max-age=31536000, immutable')
      ) {
        return;
      }
      next();
    });
    app.use(
      '/assets',
      express.static(distAssetsDir, {
        maxAge: '1y',
        immutable: true,
        etag: true,
      })
    );
    app.use('/assets', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.status(404).end();
    });
    app.get('/sw.js', (req, res) => {
      const swPath = path.join(distDir, 'sw.js');
      const fallbackSwPath = path.join(__dirname, 'public', 'sw.js');
      const resolvedSw = fs.existsSync(swPath) ? swPath : fallbackSwPath;
      if (
        !sendCompressedFile(
          req,
          res,
          resolvedSw,
          'no-cache, must-revalidate',
          true
        )
      ) {
        res.status(404).end();
      }
    });
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: '1d',
        etag: true,
      })
    );
    app.get('/favicon.ico', (_req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.status(204).end();
    });
    app.get('*', (req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (
        !sendCompressedFile(
          req,
          res,
          indexPath,
          'no-cache, must-revalidate',
          true
        )
      ) {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        res.sendFile(indexPath);
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
