import JSZip from 'jszip';
import { ProjectFile } from '../types';
import {
  arrayBufferToBase64,
  classifyFileByName,
  estimateUtf8Bytes,
  formatBytesVi,
  isExecutableFileName,
  isLikelyBinaryBytes,
  PROJECT_LIMITS,
  stripUtf8Bom,
  validateStrictProjectPath,
} from './projectFileRules';

export interface ZipImportSkippedItem {
  path: string;
  reason: string;
}

export interface ZipImportedFile extends ProjectFile {
  blob?: Blob;
}

export interface ZipImportResult {
  ok: boolean;
  files: ZipImportedFile[];
  skipped: ZipImportSkippedItem[];
  totalBytes: number;
  error?: string;
}

const IGNORED_PATH_SEGMENTS = new Set(['__macosx', 'node_modules']);
const IGNORED_FILE_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);

function shouldIgnoreZipPath(rawPath: string): string | null {
  const cleaned = rawPath.replace(/\\/g, '/').trim();
  if (!cleaned) return 'Đường dẫn rỗng';
  const segments = cleaned.split('/').filter(Boolean);
  for (const seg of segments) {
    const lower = seg.toLowerCase();
    if (IGNORED_PATH_SEGMENTS.has(lower)) {
      return `Bỏ qua thư mục hệ thống (${seg})`;
    }
    if (IGNORED_FILE_NAMES.has(lower)) {
      return `Bỏ qua tệp rác hệ thống (${seg})`;
    }
    if (seg.startsWith('.') && seg !== '.' && seg !== '..') {
      return `Bỏ qua tệp/thư mục ẩn (${seg})`;
    }
  }
  return null;
}

function stripCommonSingleRootFolder(paths: string[]): string {
  if (paths.length === 0) return '';
  const firstParts = paths.map((p) => p.split('/'));
  if (firstParts.some((parts) => parts.length < 2)) return '';
  const rootCandidate = firstParts[0][0];
  if (firstParts.every((parts) => parts[0] === rootCandidate)) {
    return `${rootCandidate}/`;
  }
  return '';
}

/**
 * Đọc và kiểm tra an toàn một tệp .zip trước khi nhập vào dự án:
 * - Chặn zip slip (`..`, đường dẫn tuyệt đối, backslash)
 * - Bỏ qua `__MACOSX`, `.DS_Store`, `node_modules`, thư mục ẩn (bắt đầu bằng `.`)
 * - Giới hạn tối đa 100 tệp, 15 MB giải nén, kiểm tra tỷ lệ nén chống zip bomb
 * - Bỏ BOM UTF-8 cho tệp văn bản, chặn tệp thực thi & tệp nhị phân không hỗ trợ
 */
export async function parseAndValidateZipBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options?: {
    existingPaths?: string[];
    isTeamProject?: boolean;
    compressedByteSize?: number;
  }
): Promise<ZipImportResult> {
  const rawCompressedSize =
    options?.compressedByteSize ??
    (buffer instanceof Uint8Array ? buffer.byteLength : buffer.byteLength);

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    return {
      ok: false,
      files: [],
      skipped: [],
      totalBytes: 0,
      error: 'Không thể đọc tệp .zip (tệp có thể bị hỏng hoặc sai định dạng).',
    };
  }

  const skipped: ZipImportSkippedItem[] = [];
  const rawEntries: Array<{ rawPath: string; entry: JSZip.JSZipObject }> = [];

  zip.forEach((relativePath, entry) => {
    if (entry.dir) return;
    // JSZip sanitizes `entry.name`/`relativePath` by stripping `..`, keeping the raw name in `unsafeOriginalName`
    const originalName =
      (entry as JSZip.JSZipObject & { unsafeOriginalName?: string }).unsafeOriginalName ||
      relativePath;
    // Check zip slip BEFORE stripping any root folder
    if (
      originalName.startsWith('/') ||
      originalName.includes('..') ||
      originalName.includes('\\') ||
      relativePath.startsWith('/') ||
      relativePath.includes('..') ||
      relativePath.includes('\\')
    ) {
      skipped.push({
        path: originalName,
        reason: 'Bị chặn vì đường dẫn không an toàn (chứa /, \\ hoặc ..)',
      });
      return;
    }
    const ignoreReason = shouldIgnoreZipPath(originalName);
    if (ignoreReason) {
      skipped.push({ path: originalName, reason: ignoreReason });
      return;
    }
    rawEntries.push({ rawPath: relativePath, entry });
  });

  if (rawEntries.length === 0) {
    return {
      ok: false,
      files: [],
      skipped,
      totalBytes: 0,
      error: 'Tệp .zip không chứa tệp hợp lệ nào để nhập.',
    };
  }

  const commonPrefix = stripCommonSingleRootFolder(rawEntries.map((r) => r.rawPath));
  const acceptedPaths = new Set<string>((options?.existingPaths || []).map((p) => p.toLowerCase()));
  const files: ZipImportedFile[] = [];
  let totalUncompressed = 0;

  for (const { rawPath, entry } of rawEntries) {
    const cleanPath = commonPrefix && rawPath.startsWith(commonPrefix)
      ? rawPath.slice(commonPrefix.length)
      : rawPath;

    if (files.length >= PROJECT_LIMITS.MAX_FILES) {
      skipped.push({
        path: cleanPath,
        reason: `Vượt giới hạn tối đa ${PROJECT_LIMITS.MAX_FILES} tệp mỗi dự án`,
      });
      continue;
    }

    const pathCheck = validateStrictProjectPath(cleanPath, Array.from(acceptedPaths));
    if (!pathCheck.valid) {
      skipped.push({
        path: cleanPath,
        reason: pathCheck.error || 'Đường dẫn không hợp lệ hoặc bị trùng tên',
      });
      continue;
    }

    if (isExecutableFileName(cleanPath)) {
      skipped.push({
        path: cleanPath,
        reason: 'Không cho phép nhập tệp thực thi',
      });
      continue;
    }

    const cls = classifyFileByName(cleanPath);
    if (!cls.supported) {
      skipped.push({
        path: cleanPath,
        reason: 'Định dạng tệp không được hỗ trợ',
      });
      continue;
    }

    const bytes = await entry.async('uint8array');
    totalUncompressed += bytes.byteLength;

    if (
      cls.kind === 'text' &&
      totalUncompressed > PROJECT_LIMITS.ZIP_MAX_UNCOMPRESSED_BYTES
    ) {
      return {
        ok: false,
        files: [],
        skipped,
        totalBytes: totalUncompressed,
        error: 'Tổng dung lượng tệp văn bản giải nén vượt quá giới hạn an toàn 15 MB.',
      };
    }

    if (
      cls.kind === 'text' &&
      rawCompressedSize > 0 &&
      totalUncompressed > 512 * 1024 &&
      totalUncompressed / rawCompressedSize > PROJECT_LIMITS.ZIP_MAX_COMPRESSION_RATIO
    ) {
      return {
        ok: false,
        files: [],
        skipped,
        totalBytes: totalUncompressed,
        error: 'Phát hiện tỷ lệ nén bất thường (nguy cơ zip bomb). Đã hủy nhập để đảm bảo an toàn.',
      };
    }

    if (cls.kind === 'text') {
      if (isLikelyBinaryBytes(bytes)) {
        skipped.push({
          path: cleanPath,
          reason: 'Nội dung nhị phân không khớp với phần mở rộng văn bản',
        });
        continue;
      }
      if (bytes.byteLength > PROJECT_LIMITS.MAX_TEXT_BYTES) {
        skipped.push({
          path: cleanPath,
          reason: `Tệp văn bản quá lớn (${formatBytesVi(bytes.byteLength)} > 500 KB)`,
        });
        continue;
      }
      const decoder = new TextDecoder('utf-8', { fatal: false });
      const text = stripUtf8Bom(decoder.decode(bytes));
      files.push({
        id: `file_zip_${Date.now().toString(36)}_${files.length}_${Math.random().toString(36).slice(2, 6)}`,
        path: pathCheck.path,
        kind: 'text',
        mime: cls.mime,
        content: text,
        size: estimateUtf8Bytes(text),
        updatedAt: Date.now(),
      });
      acceptedPaths.add(pathCheck.path.toLowerCase());
    } else {
      const perFileLimit = options?.isTeamProject
        ? PROJECT_LIMITS.MAX_TEAM_BINARY_BYTES
        : PROJECT_LIMITS.MAX_BINARY_BYTES;
      if (bytes.byteLength > perFileLimit) {
        // Large media stored as local Blob via assetId (populated by caller via localMediaStorage)
        files.push({
          id: `file_zip_${Date.now().toString(36)}_${files.length}_${Math.random().toString(36).slice(2, 6)}`,
          path: pathCheck.path,
          kind: cls.kind,
          mime: cls.mime,
          data: '',
          size: bytes.byteLength,
          updatedAt: Date.now(),
          blob: new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: cls.mime }),
        });
        acceptedPaths.add(pathCheck.path.toLowerCase());
        continue;
      }
      files.push({
        id: `file_zip_${Date.now().toString(36)}_${files.length}_${Math.random().toString(36).slice(2, 6)}`,
        path: pathCheck.path,
        kind: cls.kind,
        mime: cls.mime,
        data: arrayBufferToBase64(bytes),
        size: bytes.byteLength,
        updatedAt: Date.now(),
      });
      acceptedPaths.add(pathCheck.path.toLowerCase());
    }
  }

  if (files.length === 0) {
    return {
      ok: false,
      files: [],
      skipped,
      totalBytes: totalUncompressed,
      error: 'Không có tệp hợp lệ nào vượt qua bước kiểm tra an toàn.',
    };
  }

  return {
    ok: true,
    files,
    skipped,
    totalBytes: files.reduce((s, f) => s + f.size, 0),
  };
}
