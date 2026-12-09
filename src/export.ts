// Pure TypeScript artifact export renderers for Cloudflare Workers.
// Supports: md, json, csv, openapi, pdf, docx.

import { Row } from './types';

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'with', 'must',
  'can', 'may', 'should', 'will', 'is', 'are', 'be', 'all', 'each', 'their',
]);

const ACTION_METHODS: Record<string, string> = {
  create: 'post', add: 'post', register: 'post', place: 'post',
  submit: 'post', cancel: 'post', send: 'post', upload: 'post',
  delete: 'delete', remove: 'delete', archive: 'delete',
  update: 'patch', edit: 'patch', change: 'patch', confirm: 'patch',
  view: 'get', see: 'get', list: 'get', read: 'get', retrieve: 'get',
  search: 'get', report: 'get', track: 'get',
};

function words(text: string): string[] {
  return ((text || '').toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => !STOP_WORDS.has(w));
}

function plural(word: string): string {
  if (word.endsWith('y') && word.length > 1 && !'aeiou'.includes(word[word.length - 2])) {
    return word.slice(0, -1) + 'ies';
  }
  if (/(?:s|x|z|ch|sh)$/.test(word)) return word + 'es';
  return word + 's';
}

function resourceName(row: Row): string {
  const w = words(row.title);
  const list = w.length ? w : ['resource'];
  const nouns = list.filter((x) => !(x in ACTION_METHODS));
  const chosen = nouns.length ? nouns : list;
  const noun = plural(chosen[chosen.length - 1]);
  const prefix = list.slice(0, -1).filter((x) => !(x in ACTION_METHODS)).slice(0, 2);
  return [...new Set([...prefix, noun])].join('-');
}

function inferSecurity(row: Row): [Array<Record<string, unknown[]>> | null, string | null, string] {
  const text = `${row.answer || ''} ${row.title || ''}`.toLowerCase();
  if (/\bpublic\b|without (login|authentication)|no authentication/.test(text)) {
    return [[], null, 'The requirement states a public endpoint.'];
  }
  if (/api key|api-key/.test(text)) {
    return [[{ apiKeyAuth: [] }], 'apiKeyAuth', 'A named API key is stated.'];
  }
  if (/\boauth\b|openid/.test(text)) {
    return [null, 'oauth', 'OAuth is stated, but flow details are not configured.'];
  }
  if (/token|bearer/.test(text)) {
    return [[{ bearerAuth: [] }], 'bearerAuth', 'Token authentication is stated.'];
  }
  if (/session|cookie|sign in|login/.test(text)) {
    return [[{ sessionCookie: [] }], 'sessionCookie', 'Cookie session authentication is stated.'];
  }
  return [null, null, 'The requirement does not state an authentication mechanism.'];
}

function inferMethod(row: Row): string {
  for (const w of words(`${row.answer || ''} ${row.title || ''}`)) {
    if (w in ACTION_METHODS) return ACTION_METHODS[w];
  }
  return 'get';
}

export function buildOpenApiSpec(title: string, rows: Row[]): Record<string, unknown> {
  const paths: Record<string, Record<string, any>> = {};
  const securitySchemes: Record<string, unknown> = {};

  for (const row of rows) {
    const res = resourceName(row);
    const path = `/api/${res}`;
    const method = inferMethod(row);
    const [sec, schemeName, secNote] = inferSecurity(row);
    if (schemeName === 'apiKeyAuth') {
      securitySchemes.apiKeyAuth = { type: 'apiKey', in: 'header', name: 'X-API-Key' };
    } else if (schemeName === 'bearerAuth') {
      securitySchemes.bearerAuth = { type: 'http', scheme: 'bearer' };
    } else if (schemeName === 'sessionCookie') {
      securitySchemes.sessionCookie = { type: 'apiKey', in: 'cookie', name: 'br_session' };
    }

    const op: Record<string, unknown> = {
      summary: row.title,
      description: `${row.answer || row.question || row.title}\n\n${secNote}`,
      'x-requirement-ids': [row.id],
      responses: {
        '200': {
          description: 'Successful response',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                description: `Proposed ${res} representation. Fields require design review.`,
                properties: {},
                additionalProperties: true,
                'x-proposed-fields': true,
              },
            },
          },
        },
      },
    };
    if (sec !== null) op.security = sec;
    if (method === 'post' || method === 'patch') {
      op.requestBody = {
        required: true,
        content: {
          'application/json': {
            schema: { type: 'object', properties: {}, additionalProperties: true, 'x-proposed-fields': true },
          },
        },
      };
    }

    paths[path] ??= {};
    if (!(method in paths[path])) {
      paths[path][method] = op;
    } else {
      const existing = paths[path][method];
      const ids = (existing['x-requirement-ids'] as string[]) ?? [];
      if (!ids.includes(row.id)) ids.push(row.id);
      existing['x-requirement-ids'] = ids;
      const candidates = (existing['x-additional-requirement-proposals'] as any[]) ?? [];
      if (!candidates.some((c) => c.requirement_id === row.id)) {
        candidates.push({
          requirement_id: row.id,
          summary: op.summary,
          description: op.description,
          security: op.security,
          requestBody: op.requestBody,
          responses: op.responses,
        });
      }
      existing['x-additional-requirement-proposals'] = candidates;
      existing['x-review-required'] = true;
    }
  }

  return {
    openapi: '3.1.0',
    info: { title: title || 'BriefReady API Design', version: '0.1.0' },
    paths,
    ...(Object.keys(securitySchemes).length ? { components: { securitySchemes } } : {}),
  };
}

function escapePdfText(text: string): string {
  return text
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapLines(text: string, maxChars = 88): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) {
      out.push('');
      continue;
    }
    let line = raw;
    while (line.length > maxChars) {
      let cut = line.lastIndexOf(' ', maxChars);
      if (cut <= 0) cut = maxChars;
      out.push(line.slice(0, cut));
      line = line.slice(cut).trimStart();
    }
    out.push(line);
  }
  return out;
}

export function renderPdf(text: string): Uint8Array {
  const lines = wrapLines(text, 88);
  const perPage = 48;
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += perPage) {
    pages.push(lines.slice(i, i + perPage));
  }
  if (!pages.length) pages.push(['']);

  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Font
  const pageObjIds: number[] = [];
  let nextId = 4;
  for (let p = 0; p < pages.length; p++) {
    pageObjIds.push(nextId++);
    nextId++; // content stream id
  }

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`);
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');

  pages.forEach((pageLines, idx) => {
    const pageId = pageObjIds[idx];
    const contentId = pageId + 1;
    const commands = ['BT', '/F1 10 Tf', '50 750 Td', '14 TL'];
    pageLines.forEach((line, li) => {
      const escaped = escapePdfText(line);
      if (li === 0) commands.push(`(${escaped}) Tj`);
      else commands.push(`T* (${escaped}) Tj`);
    });
    commands.push('ET');
    const stream = commands.join('\n');
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  });

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [encoder.encode('%PDF-1.4\n')];
  const offsets: number[] = [0];
  let cursor = chunks[0].length;

  for (const obj of objects) {
    offsets.push(cursor);
    const bytes = encoder.encode(obj);
    chunks.push(bytes);
    cursor += bytes.length;
  }

  const xrefStart = cursor;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(encoder.encode(xrefLines.join('') + trailer));

  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function xmlEscape(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    localParts.push(local, entry.data);
    centralParts.push(central);
    offset += local.length + entry.data.length;
  }

  const centralSize = centralParts.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

export function renderDocx(text: string): Uint8Array {
  const paragraphs = text.split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return '<w:p/>';
    if (trimmed.startsWith('# ')) {
      return `<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t>${xmlEscape(trimmed.slice(2))}</w:t></w:r></w:p>`;
    }
    if (trimmed.startsWith('## ')) {
      return `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="26"/></w:rPr><w:t>${xmlEscape(trimmed.slice(3))}</w:t></w:r></w:p>`;
    }
    return `<w:p><w:r><w:t xml:space="preserve">${xmlEscape(line)}</w:t></w:r></w:p>`;
  });

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${paragraphs.join('')}<w:sectPr/></w:body>
</w:document>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const enc = new TextEncoder();
  return buildZip([
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(rels) },
    { name: 'word/document.xml', data: enc.encode(documentXml) },
  ]);
}

export function renderCsv(rows: Array<[string, string]>): string {
  const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = ['Requirement,Input fingerprint'];
  for (const [req, fp] of rows) {
    lines.push(`${esc(req)},${esc(fp)}`);
  }
  return lines.join('\r\n') + '\r\n';
}
