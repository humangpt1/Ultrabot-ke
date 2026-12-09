import { store } from '../db/store.js';
import { getGeminiClient } from './geminiHelper.js';
export const MAX_DECODED_BYTES = 4.5 * 1024 * 1024;
export const MAX_STORED_CHARS = 150_000;
export const MAX_USER_KNOWLEDGE_DOCS = 50;
const CODE_EXTENSIONS = new Set([
    'ts',
    'tsx',
    'js',
    'jsx',
    'mjs',
    'cjs',
    'py',
    'json',
    'sql',
    'html',
    'css',
    'scss',
    'sh',
    'bash',
    'yaml',
    'yml',
    'toml',
    'go',
    'rs',
    'java',
    'php',
    'rb',
    'c',
    'cpp',
    'h',
    'xml',
]);
const TEXT_EXTENSIONS = new Set(['txt', 'csv', 'log', 'faq', 'tsv']);
const STOPWORDS = new Set([
    'the',
    'and',
    'for',
    'that',
    'with',
    'this',
    'from',
    'your',
    'have',
    'are',
    'was',
    'were',
    'will',
    'would',
    'about',
    'into',
    'what',
    'when',
    'where',
    'which',
    'their',
    'there',
    'they',
    'them',
    'then',
    'than',
    'been',
    'being',
    'just',
    'more',
    'some',
    'only',
    'also',
    'very',
    'much',
    'like',
    'make',
    'does',
    'did',
    'can',
    'could',
    'should',
    'how',
    'who',
    'why',
    'any',
    'all',
    'not',
    'but',
    'you',
    'our',
    'out',
    'use',
]);
export function detectKnowledgeDocType(fileName, mimeType = '') {
    const ext = fileName.toLowerCase().split('.').pop() || '';
    if (ext === 'pdf' || mimeType.toLowerCase().includes('pdf'))
        return 'pdf';
    if (ext === 'md' || ext === 'mdx' || mimeType.toLowerCase().includes('markdown'))
        return 'markdown';
    if (CODE_EXTENSIONS.has(ext) || mimeType.toLowerCase().includes('json') || mimeType.toLowerCase().includes('javascript')) {
        return 'code';
    }
    return 'text';
}
function cleanTextPreserveBreaks(raw) {
    return raw
        .replace(/\0/g, '')
        .replace(/\r\n/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{4,}/g, '\n\n')
        .trim();
}
function tokenizeKeywords(text, limit = 18) {
    const counts = new Map();
    const words = text
        .toLowerCase()
        .split(/[^a-z0-9_]+/)
        .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
    for (const w of words) {
        counts.set(w, (counts.get(w) ?? 0) + 1);
    }
    return [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, limit)
        .map(([w]) => w)
        .join(' ');
}
function normalizeStructuredContent(docType, fileName, raw) {
    const ext = fileName.toLowerCase().split('.').pop() || '';
    const cleaned = cleanTextPreserveBreaks(raw);
    if (docType === 'code' && ext === 'json') {
        try {
            const parsed = JSON.parse(cleaned);
            return JSON.stringify(parsed, null, 2);
        }
        catch {
            return cleaned;
        }
    }
    return cleaned;
}
async function tryGeminiPdfOcr(buffer, totalPages) {
    if (buffer.byteLength > 4 * 1024 * 1024) {
        throw new Error('Scanned PDF exceeds 4 MB OCR inline limit. Split the PDF into smaller files or paste key text.');
    }
    const gemini = getGeminiClient();
    if (!gemini) {
        throw new Error(`Scanned or image-only PDF detected (${totalPages} page${totalPages === 1 ? '' : 's'}) with no selectable text, and OCR fallback is not configured. Paste the text directly or upload a searchable PDF.`);
    }
    const response = await gemini.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: [
            {
                inlineData: {
                    mimeType: 'application/pdf',
                    data: buffer.toString('base64'),
                },
            },
            {
                text: 'Extract all readable text accurately from this PDF page by page. Preserve headings, prices, tables, and lists cleanly. Prefix each page with "=== PAGE N ===". Output extracted text only.',
            },
        ],
    });
    const ocrText = cleanTextPreserveBreaks(response.text ?? '');
    if (ocrText.replace(/\s+/g, '').length < 15) {
        throw new Error(`OCR fallback inspected ${totalPages} page(s) but could not read clear text from the images. Try a sharper scan or paste the notes.`);
    }
    const pageMatches = [...ocrText.matchAll(/===\s*PAGE\s+(\d+)\s*===/gi)];
    if (pageMatches.length === 0) {
        return [{ pageNumber: 1, text: ocrText }];
    }
    const pages = [];
    for (let i = 0; i < pageMatches.length; i++) {
        const start = (pageMatches[i].index ?? 0) + pageMatches[i][0].length;
        const end = i + 1 < pageMatches.length ? (pageMatches[i + 1].index ?? ocrText.length) : ocrText.length;
        const pageNum = Math.max(1, Number(pageMatches[i][1]) || i + 1);
        const body = ocrText.slice(start, end).trim();
        if (body)
            pages.push({ pageNumber: pageNum, text: body });
    }
    return pages.length > 0 ? pages : [{ pageNumber: 1, text: ocrText }];
}
export async function extractStructuredKnowledge(input) {
    const fileName = input.fileName.trim() || 'notes.txt';
    const docType = detectKnowledgeDocType(fileName, input.mimeType);
    if (input.rawText !== undefined && !input.base64Data) {
        const cleaned = normalizeStructuredContent(docType, fileName, input.rawText).slice(0, MAX_STORED_CHARS);
        if (cleaned.length < 10) {
            throw new Error('Knowledge content must contain at least 10 readable characters.');
        }
        return {
            docType,
            contentText: cleaned,
            charCount: cleaned.length,
            fileSizeBytes: Buffer.byteLength(cleaned, 'utf8'),
            pageCount: 1,
            pages: [{ pageNumber: 1, text: cleaned }],
            metadata: {
                format: docType,
                ocrUsed: false,
            },
        };
    }
    if (!input.base64Data) {
        throw new Error('Please upload a supported file or paste training notes.');
    }
    const base64Clean = input.base64Data.includes(',')
        ? input.base64Data.split(',')[1] || ''
        : input.base64Data;
    const buffer = Buffer.from(base64Clean, 'base64');
    if (buffer.byteLength === 0) {
        throw new Error('Uploaded file appears to be empty (0 bytes).');
    }
    if (buffer.byteLength > MAX_DECODED_BYTES) {
        throw new Error('File exceeds the 4.5 MB limit. Split large documents into smaller parts.');
    }
    if (docType === 'pdf') {
        const { extractText, getMeta, inspectPages } = await import('unpdf');
        const uint8 = new Uint8Array(buffer);
        let totalPages = 1;
        let rawPageTexts = [];
        let pdfMeta = {};
        let ocrUsed = false;
        try {
            const extracted = await extractText(uint8, { mergePages: false });
            totalPages = Math.max(1, Number(extracted.totalPages) || (extracted.text?.length ?? 1));
            rawPageTexts = Array.isArray(extracted.text)
                ? extracted.text.map((t) => cleanTextPreserveBreaks(String(t ?? '')))
                : [cleanTextPreserveBreaks(String(extracted.text ?? ''))];
        }
        catch (pdfErr) {
            throw new Error(`Could not parse PDF binary (${pdfErr instanceof Error ? pdfErr.message : 'invalid or password-protected PDF'}).`);
        }
        try {
            const meta = await getMeta(uint8);
            if (meta?.info && typeof meta.info === 'object') {
                const info = meta.info;
                pdfMeta = {
                    pdfTitle: typeof info.Title === 'string' ? info.Title : undefined,
                    pdfAuthor: typeof info.Author === 'string' ? info.Author : undefined,
                };
            }
        }
        catch {
            // optional metadata
        }
        let pages = rawPageTexts
            .map((text, idx) => ({ pageNumber: idx + 1, text }))
            .filter((p) => p.text.length > 0);
        const nonWhitespaceTotal = pages.reduce((sum, p) => sum + p.text.replace(/\s+/g, '').length, 0);
        if (nonWhitespaceTotal < 25) {
            let hasImages = true;
            try {
                const inspection = await inspectPages(uint8);
                totalPages = Math.max(totalPages, inspection.totalPages || 1);
                hasImages = inspection.pages.some((p) => p.imageCount > 0 || p.imageCoverage > 0.05);
            }
            catch {
                hasImages = true;
            }
            if (!hasImages) {
                throw new Error('This PDF contains no readable text or scanned page images.');
            }
            pages = await tryGeminiPdfOcr(buffer, totalPages);
            ocrUsed = true;
        }
        let combined = pages
            .map((p) => (pages.length > 1 ? `[Page ${p.pageNumber}]\n${p.text}` : p.text))
            .join('\n\n')
            .slice(0, MAX_STORED_CHARS);
        if (combined.length < 10) {
            throw new Error('Extracted PDF text was too short to index.');
        }
        // Clamp pages proportionally if trimmed at MAX_STORED_CHARS
        return {
            docType: 'pdf',
            contentText: combined,
            charCount: combined.length,
            fileSizeBytes: buffer.byteLength,
            pageCount: totalPages,
            pages,
            metadata: {
                ...pdfMeta,
                ocrUsed,
                extractedPages: pages.length,
            },
        };
    }
    const ext = fileName.toLowerCase().split('.').pop() || '';
    const allowedTextExt = docType === 'code' ||
        docType === 'markdown' ||
        TEXT_EXTENSIONS.has(ext) ||
        (input.mimeType || '').startsWith('text/');
    if (!allowedTextExt) {
        throw new Error(`Unsupported format (.${ext || 'unknown'}). Supported formats: PDF, TXT, Markdown (.md), JavaScript, TypeScript, Python, JSON, SQL, CSV.`);
    }
    const decoded = normalizeStructuredContent(docType, fileName, buffer.toString('utf8')).slice(0, MAX_STORED_CHARS);
    if (decoded.length < 10) {
        throw new Error('Uploaded file has fewer than 10 readable characters.');
    }
    return {
        docType,
        contentText: decoded,
        charCount: decoded.length,
        fileSizeBytes: buffer.byteLength,
        pageCount: 1,
        pages: [{ pageNumber: 1, text: decoded }],
        metadata: {
            extension: ext || docType,
            ocrUsed: false,
        },
    };
}
export function chunkDocumentPages(pages, opts) {
    const targetChars = opts?.targetChars ?? 850;
    const overlapChars = opts?.overlapChars ?? 140;
    const chunks = [];
    let chunkIndex = 0;
    for (const page of pages) {
        const text = cleanTextPreserveBreaks(page.text);
        if (!text)
            continue;
        if (text.length <= targetChars) {
            chunks.push({
                chunkIndex,
                pageNumber: page.pageNumber,
                content: text,
                keywords: tokenizeKeywords(text),
                tokenEstimate: Math.max(1, Math.round(text.length / 4)),
            });
            chunkIndex += 1;
            continue;
        }
        let cursor = 0;
        while (cursor < text.length) {
            let end = Math.min(text.length, cursor + targetChars);
            if (end < text.length) {
                const searchWindowStart = Math.max(cursor + Math.floor(targetChars * 0.55), cursor);
                const slice = text.slice(searchWindowStart, end);
                const paraBreak = slice.lastIndexOf('\n\n');
                const lineBreak = slice.lastIndexOf('\n');
                const sentenceBreak = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('? '), slice.lastIndexOf('! '));
                const bestRelative = paraBreak > 40 ? paraBreak : lineBreak > 40 ? lineBreak : sentenceBreak > 40 ? sentenceBreak + 1 : -1;
                if (bestRelative > 0) {
                    end = searchWindowStart + bestRelative;
                }
            }
            const segment = text.slice(cursor, end).trim();
            if (segment.length >= 10) {
                chunks.push({
                    chunkIndex,
                    pageNumber: page.pageNumber,
                    content: segment,
                    keywords: tokenizeKeywords(segment),
                    tokenEstimate: Math.max(1, Math.round(segment.length / 4)),
                });
                chunkIndex += 1;
            }
            if (end >= text.length)
                break;
            const nextCursor = Math.max(cursor + 120, end - overlapChars);
            cursor = nextCursor;
        }
    }
    return chunks;
}
export async function processAndIndexKnowledgeDoc(params) {
    const fileName = params.fileName.trim() || 'notes.txt';
    const title = (params.title || fileName).trim().slice(0, 100);
    const collection = (params.collection || 'General').trim().slice(0, 50) || 'General';
    const sourceType = params.sourceType || (params.base64Data ? 'file' : 'text');
    const detectedType = detectKnowledgeDocType(fileName, params.mimeType);
    let rawBytes = 0;
    let storeableBase64 = null;
    if (params.base64Data) {
        const clean = params.base64Data.includes(',') ? params.base64Data.split(',')[1] || '' : params.base64Data;
        rawBytes = Buffer.from(clean, 'base64').byteLength;
        if (rawBytes <= MAX_DECODED_BYTES) {
            storeableBase64 = clean;
        }
    }
    else if (params.rawText) {
        rawBytes = Buffer.byteLength(params.rawText, 'utf8');
    }
    let doc;
    if (params.docId) {
        const existing = await store.getKnowledgeDocById(params.docId, params.userId);
        if (!existing) {
            throw new Error('Knowledge document not found.');
        }
        const updated = await store.updateKnowledgeDocState(existing.id, params.userId, {
            title,
            collection,
            status: 'extracting',
            errorMessage: null,
            ...(storeableBase64 ? { fileBlobBase64: storeableBase64 } : {}),
        });
        doc = updated ?? existing;
    }
    else {
        doc = await store.createKnowledgeDocEntry({
            userId: params.userId,
            title,
            fileName,
            docType: detectedType,
            sourceType,
            collection,
            status: 'extracting',
            fileSizeBytes: rawBytes,
            fileBlobBase64: storeableBase64,
            contentText: '',
        });
    }
    try {
        const extracted = await extractStructuredKnowledge({
            fileName,
            mimeType: params.mimeType,
            base64Data: params.base64Data,
            rawText: params.rawText,
        });
        await store.updateKnowledgeDocState(doc.id, params.userId, {
            status: 'processing',
            docType: extracted.docType,
            fileSizeBytes: extracted.fileSizeBytes,
            pageCount: extracted.pageCount,
            charCount: extracted.charCount,
            contentText: extracted.contentText,
            metadata: extracted.metadata,
        });
        const chunkCandidates = chunkDocumentPages(extracted.pages);
        if (chunkCandidates.length === 0) {
            throw new Error('Document text could not be segmented into searchable chunks.');
        }
        await store.updateKnowledgeDocState(doc.id, params.userId, {
            status: 'indexing',
        });
        const storedChunks = await store.replaceKnowledgeDocChunks(doc.id, params.userId, collection, chunkCandidates);
        const readyDoc = await store.updateKnowledgeDocState(doc.id, params.userId, {
            status: 'ready',
            chunkCount: storedChunks.length,
            errorMessage: null,
        });
        return {
            doc: readyDoc ?? doc,
            chunks: storedChunks,
        };
    }
    catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Knowledge document processing failed.';
        const failedDoc = await store.updateKnowledgeDocState(doc.id, params.userId, {
            status: 'failed',
            chunkCount: 0,
            errorMessage: errMsg.slice(0, 600),
        });
        return {
            doc: failedDoc ?? doc,
            chunks: [],
        };
    }
}
export async function reprocessExistingKnowledgeDoc(docId, userId) {
    const existing = await store.getKnowledgeDocById(docId, userId);
    if (!existing) {
        throw new Error('Knowledge document not found.');
    }
    return processAndIndexKnowledgeDoc({
        userId,
        docId: existing.id,
        title: existing.title,
        fileName: existing.fileName,
        base64Data: existing.fileBlobBase64 || undefined,
        rawText: existing.fileBlobBase64 ? undefined : existing.contentText,
        collection: existing.collection,
        sourceType: existing.sourceType,
    });
}
export function retrieveRelevantChunks(params) {
    const readyDocs = params.docs.filter((d) => !d.status || d.status === 'ready' || d.contentText.length >= 10);
    const filteredDocs = params.collection && params.collection !== 'All'
        ? readyDocs.filter((d) => (d.collection || 'General') === params.collection)
        : readyDocs;
    if (filteredDocs.length === 0) {
        return { contextText: '', citations: [] };
    }
    const docMap = new Map(filteredDocs.map((d) => [d.id, d]));
    // Synthesize chunks for any legacy docs that existed before chunk indexing
    const allChunks = [];
    const chunksByDoc = new Map();
    for (const ch of params.chunks ?? []) {
        if (!docMap.has(ch.docId))
            continue;
        const arr = chunksByDoc.get(ch.docId) ?? [];
        arr.push(ch);
        chunksByDoc.set(ch.docId, arr);
    }
    for (const doc of filteredDocs) {
        const saved = chunksByDoc.get(doc.id);
        if (saved && saved.length > 0) {
            for (const ch of saved) {
                allChunks.push({
                    docId: doc.id,
                    docTitle: doc.title,
                    docType: doc.docType,
                    collection: ch.collection || doc.collection || 'General',
                    pageNumber: ch.pageNumber || 1,
                    chunkIndex: ch.chunkIndex,
                    content: ch.content,
                    keywords: ch.keywords || '',
                });
            }
        }
        else if (doc.contentText.trim().length > 0) {
            const legacy = chunkDocumentPages([{ pageNumber: 1, text: doc.contentText }]);
            for (const ch of legacy) {
                allChunks.push({
                    docId: doc.id,
                    docTitle: doc.title,
                    docType: doc.docType,
                    collection: doc.collection || 'General',
                    pageNumber: ch.pageNumber,
                    chunkIndex: ch.chunkIndex,
                    content: ch.content,
                    keywords: ch.keywords,
                });
            }
        }
    }
    if (allChunks.length === 0) {
        return { contextText: '', citations: [] };
    }
    const cleanQuery = params.query.trim().toLowerCase();
    const terms = cleanQuery
        .split(/[^a-z0-9_]+/)
        .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
    const bigrams = [];
    for (let i = 0; i < terms.length - 1; i++) {
        bigrams.push(`${terms[i]} ${terms[i + 1]}`);
    }
    const scored = allChunks.map((ch) => {
        const titleLower = ch.docTitle.toLowerCase();
        const contentLower = ch.content.toLowerCase();
        const kwLower = ch.keywords.toLowerCase();
        let score = 0;
        if (cleanQuery.length >= 6 && contentLower.includes(cleanQuery)) {
            score += 14;
        }
        for (const bg of bigrams) {
            if (contentLower.includes(bg))
                score += 6;
            if (titleLower.includes(bg))
                score += 4;
        }
        for (const term of terms) {
            if (titleLower.includes(term))
                score += 3.5;
            if (kwLower.includes(term))
                score += 2.5;
            if (contentLower.includes(term)) {
                const occurrences = contentLower.split(term).length - 1;
                score += Math.min(6, 2 + occurrences * 0.8);
            }
        }
        return { chunk: ch, score };
    });
    scored.sort((a, b) => b.score - a.score || a.chunk.chunkIndex - b.chunk.chunkIndex);
    const positiveMatches = scored.filter((s) => s.score > 0);
    if (params.requirePositiveScore && positiveMatches.length === 0) {
        return { contextText: '', citations: [] };
    }
    // In conversational replies, if query is broad ("summarize my docs") include top chunks cleanly
    const isBroadQuery = /\b(summar|overview|all|uploaded|knowledge base|what is inside|files|docs)\b/i.test(cleanQuery);
    const pool = positiveMatches.length > 0
        ? positiveMatches
        : isBroadQuery || !params.requirePositiveScore
            ? scored
            : [];
    const maxChunks = params.maxChunks ?? 6;
    const maxTotalChars = params.maxTotalChars ?? 6800;
    const citations = [];
    const blocks = [];
    let used = 0;
    for (const item of pool) {
        if (citations.length >= maxChunks || used >= maxTotalChars)
            break;
        const ch = item.chunk;
        const header = `[Source: ${ch.docTitle} (${ch.docType.toUpperCase()}) · Collection: ${ch.collection} · Page ${ch.pageNumber}]`;
        const budget = Math.max(200, maxTotalChars - used - header.length - 8);
        const body = ch.content.slice(0, budget);
        const block = `${header}\n${body}`;
        blocks.push(block);
        used += block.length + 2;
        citations.push({
            docId: ch.docId,
            docTitle: ch.docTitle,
            collection: ch.collection,
            pageNumber: ch.pageNumber,
            chunkIndex: ch.chunkIndex,
            score: Math.round(item.score * 10) / 10,
            excerpt: body.slice(0, 320),
        });
    }
    return {
        contextText: blocks.join('\n\n'),
        citations,
    };
}
export function selectRelevantKnowledgeContext(docs, query, maxTotalChars = 7500) {
    const wrapped = docs.map((d, idx) => ({
        id: `legacy_${idx}`,
        title: d.title,
        docType: d.docType,
        contentText: d.contentText,
    }));
    return retrieveRelevantChunks({
        docs: wrapped,
        query,
        maxTotalChars,
        maxChunks: 6,
    }).contextText;
}
