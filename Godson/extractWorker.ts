// Browser Web Worker for client-side document extraction (.docx, .xlsx, .pdf).
// Runs off the main UI thread using native Web APIs (DecompressionStream).
// Results are sent to the server as untrusted client-extracted data for validation.

export interface ClientSegment {
  kind: string;
  text: string;
  start: number;
  end: number;
  locator: Record<string, unknown>;
}

export interface ClientExtractionResult {
  text: string;
  segments: ClientSegment[];
  warnings: string[];
  meta: Record<string, unknown>;
  extractor: string;
  extractor_version: string;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(data);
  writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function inflateZlib(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  writer.write(data);
  writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function unzipEntries(buffer: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const entries = new Map<string, Uint8Array>();

  // Locate End of Central Directory (0x06054b50)
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error('Invalid ZIP archive.');

  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const decoder = new TextDecoder('utf-8');
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const compSize = view.getUint32(cursor + 20, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const compressed = bytes.subarray(dataStart, dataStart + compSize);

    if (method === 0) {
      entries.set(name, compressed);
    } else if (method === 8) {
      entries.set(name, await inflateRaw(compressed));
    }
  }
  return entries;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

async function extractDocx(buffer: ArrayBuffer): Promise<ClientExtractionResult> {
  const entries = await unzipEntries(buffer);
  const docBytes = entries.get('word/document.xml');
  if (!docBytes) {
    return {
      text: '',
      segments: [],
      warnings: ['DOCX archive does not contain word/document.xml.'],
      meta: {},
      extractor: 'browser-docx',
      extractor_version: '1.0.0',
    };
  }
  const xml = new TextDecoder('utf-8').decode(docBytes);
  const paragraphs: string[] = [];
  const pMatches = xml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) ?? [];
  for (const p of pMatches) {
    const texts: string[] = [];
    const tRegex = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
    let m: RegExpExecArray | null;
    while ((m = tRegex.exec(p)) !== null) {
      texts.push(decodeXmlEntities(m[1]));
    }
    const joined = texts.join('').trim();
    if (joined) paragraphs.push(joined);
  }

  let fullText = '';
  const segments: ClientSegment[] = [];
  paragraphs.forEach((p, idx) => {
    if (fullText.length > 0) fullText += '\n';
    const start = fullText.length;
    fullText += p;
    segments.push({
      kind: 'paragraph',
      text: p,
      start,
      end: fullText.length,
      locator: { paragraph: idx + 1 },
    });
  });

  return {
    text: fullText,
    segments,
    warnings: fullText ? [] : ['No readable paragraphs found in DOCX.'],
    meta: {},
    extractor: 'browser-docx',
    extractor_version: '1.0.0',
  };
}

async function extractXlsx(buffer: ArrayBuffer): Promise<ClientExtractionResult> {
  const entries = await unzipEntries(buffer);
  const decoder = new TextDecoder('utf-8');

  // Shared strings
  const sharedStrings: string[] = [];
  const ssBytes = entries.get('xl/sharedStrings.xml');
  if (ssBytes) {
    const ssXml = decoder.decode(ssBytes);
    const siMatches = ssXml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) ?? [];
    for (const si of siMatches) {
      const tMatches = si.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g) ?? [];
      const val = tMatches.map((t) => decodeXmlEntities(t.replace(/<[^>]+>/g, ''))).join('');
      sharedStrings.push(val);
    }
  }

  // Sheet names
  const sheetNames: string[] = [];
  const wbBytes = entries.get('xl/workbook.xml');
  if (wbBytes) {
    const wbXml = decoder.decode(wbBytes);
    const sRegex = /<sheet\b[^>]*name="([^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = sRegex.exec(wbXml)) !== null) {
      sheetNames.push(decodeXmlEntities(m[1]));
    }
  }

  const sheetKeys = [...entries.keys()]
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))
    .sort((a, b) => {
      const na = parseInt(a.match(/\d+/)![0], 10);
      const nb = parseInt(b.match(/\d+/)![0], 10);
      return na - nb;
    });

  let fullText = '';
  const segments: ClientSegment[] = [];
  const sheetsMeta: Array<{ name: string; state: string; rows: number; filled_cells: number }> = [];

  sheetKeys.forEach((key, idx) => {
    const sheetName = sheetNames[idx] || `Sheet${idx + 1}`;
    const xml = decoder.decode(entries.get(key)!);
    const rowMatches = xml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) ?? [];
    let filledCells = 0;
    let nonEmptyRows = 0;

    rowMatches.forEach((rowXml, rIdx) => {
      const cells: string[] = [];
      const cRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
      let cm: RegExpExecArray | null;
      while ((cm = cRegex.exec(rowXml)) !== null) {
        const attrs = cm[1];
        const inner = cm[2];
        const isShared = /\bt="s"/.test(attrs);
        const isInline = /\bt="inlineStr"/.test(attrs);
        let val = '';
        if (isInline) {
          const tm = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/.exec(inner);
          val = tm ? decodeXmlEntities(tm[1]) : '';
        } else {
          const vm = /<v>([\s\S]*?)<\/v>/.exec(inner);
          if (vm) {
            val = isShared ? (sharedStrings[parseInt(vm[1], 10)] ?? '') : decodeXmlEntities(vm[1]);
          }
        }
        if (val.trim()) {
          cells.push(val.trim());
          filledCells++;
        }
      }
      if (cells.length > 0) {
        nonEmptyRows++;
        const line = cells.join(' | ');
        if (fullText.length > 0) fullText += '\n';
        const start = fullText.length;
        fullText += line;
        segments.push({
          kind: rIdx === 0 ? 'header' : 'row',
          text: line,
          start,
          end: fullText.length,
          locator: { sheet: sheetName, row: rIdx + 1 },
        });
      }
    });

    sheetsMeta.push({
      name: sheetName,
      state: nonEmptyRows > 0 ? 'non_empty' : 'empty',
      rows: nonEmptyRows,
      filled_cells: filledCells,
    });
  });

  return {
    text: fullText,
    segments,
    warnings: fullText ? [] : ['No readable cells found in XLSX.'],
    meta: { sheets: sheetsMeta },
    extractor: 'browser-xlsx',
    extractor_version: '1.0.0',
  };
}

function unescapePdfString(s: string): string {
  return s
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\');
}

function extractTextOperators(streamText: string): string {
  const parts: string[] = [];
  const btRegex = /BT\b([\s\S]*?)ET\b/g;
  let bm: RegExpExecArray | null;
  while ((bm = btRegex.exec(streamText)) !== null) {
    const block = bm[1];
    const lineParts: string[] = [];
    const tjRegex = /\(((?:\\.|[^\\)])*)\)\s*Tj|\[((?:\\.|[^\]])*)\]\s*TJ/g;
    let tm: RegExpExecArray | null;
    while ((tm = tjRegex.exec(block)) !== null) {
      if (tm[1] !== undefined) {
        lineParts.push(unescapePdfString(tm[1]));
      } else if (tm[2] !== undefined) {
        const innerRegex = /\(((?:\\.|[^\\)])*)\)/g;
        let im: RegExpExecArray | null;
        while ((im = innerRegex.exec(tm[2])) !== null) {
          lineParts.push(unescapePdfString(im[1]));
        }
      }
    }
    const joined = lineParts.join('').replace(/\s+/g, ' ').trim();
    if (joined) parts.push(joined);
  }
  return parts.join('\n');
}

async function extractPdf(buffer: ArrayBuffer): Promise<ClientExtractionResult> {
  const bytes = new Uint8Array(buffer);
  const latin = new TextDecoder('latin1').decode(bytes);
  const pageMatches = latin.match(/\/Type\s*\/Page\b/g);
  const pageCount = pageMatches ? pageMatches.length : 1;

  const chunks: string[] = [];
  const streamRegex = /<<([\s\S]*?)>>\s*stream\r?\n/g;
  let sm: RegExpExecArray | null;

  while ((sm = streamRegex.exec(latin)) !== null) {
    const dict = sm[1];
    const startIdx = sm.index + sm[0].length;
    const endIdx = latin.indexOf('endstream', startIdx);
    if (endIdx === -1) continue;
    let rawStream = bytes.subarray(startIdx, endIdx);
    // Trim trailing newline before endstream
    if (rawStream.length >= 2 && rawStream[rawStream.length - 2] === 13 && rawStream[rawStream.length - 1] === 10) {
      rawStream = rawStream.subarray(0, rawStream.length - 2);
    } else if (rawStream.length >= 1 && (rawStream[rawStream.length - 1] === 10 || rawStream[rawStream.length - 1] === 13)) {
      rawStream = rawStream.subarray(0, rawStream.length - 1);
    }

    let decodedText = '';
    if (/\/FlateDecode\b/.test(dict)) {
      try {
        const inflated = await inflateZlib(rawStream);
        decodedText = new TextDecoder('latin1').decode(inflated);
      } catch {
        continue;
      }
    } else {
      decodedText = new TextDecoder('latin1').decode(rawStream);
    }

    const extracted = extractTextOperators(decodedText);
    if (extracted) chunks.push(extracted);
  }

  let fullText = '';
  const segments: ClientSegment[] = [];
  chunks.forEach((chunk, idx) => {
    for (const line of chunk.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (fullText.length > 0) fullText += '\n';
      const start = fullText.length;
      fullText += trimmed;
      segments.push({
        kind: 'paragraph',
        text: trimmed,
        start,
        end: fullText.length,
        locator: { page: Math.min(pageCount, idx + 1) },
      });
    }
  });

  const warnings = fullText
    ? []
    : ['No embedded text found in PDF (it may be scanned images or encrypted).'];

  return {
    text: fullText,
    segments,
    warnings,
    meta: { pages: pageCount },
    extractor: 'browser-pdf',
    extractor_version: '1.0.0',
  };
}

self.onmessage = async (event: MessageEvent<{ id: string; ext: string; buffer: ArrayBuffer }>) => {
  const { id, ext, buffer } = event.data;
  try {
    let result: ClientExtractionResult;
    if (ext === 'docx') {
      result = await extractDocx(buffer);
    } else if (ext === 'xlsx') {
      result = await extractXlsx(buffer);
    } else if (ext === 'pdf') {
      result = await extractPdf(buffer);
    } else {
      throw new Error(`Unsupported client extraction format: .${ext}`);
    }
    self.postMessage({ id, ok: true, result });
  } catch (err: any) {
    self.postMessage({ id, ok: false, error: err?.message || 'Client extraction failed.' });
  }
};
