export interface PickedTextFile {
  name: string;
  content: string;
  size: number;
}

export const MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024;

export function downloadText(
  filename: string,
  content: string,
  mime = 'text/plain;charset=utf-8',
): boolean {
  if (
    typeof globalThis.document === 'undefined' ||
    typeof globalThis.Blob === 'undefined' ||
    typeof globalThis.URL === 'undefined'
  ) {
    return false;
  }
  const blob = new globalThis.Blob([content], { type: mime });
  const url = globalThis.URL.createObjectURL(blob);
  const anchor = globalThis.document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  globalThis.document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  globalThis.URL.revokeObjectURL(url);
  return true;
}

export async function readTextFile(file: File, maxBytes = MAX_TEXT_FILE_BYTES): Promise<string> {
  if (file.size > maxBytes) {
    throw new Error(`文件超过 ${maxBytes} 字节上限，无法读取。`);
  }
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    if (typeof globalThis.FileReader === 'undefined') {
      reject(new Error('当前环境不支持读取文件。'));
      return;
    }
    const reader = new globalThis.FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败。'));
    reader.readAsText(file, 'utf-8');
  });
}

export function pickFile(
  accept = '.md,.markdown,.txt,.json',
): Promise<PickedTextFile | null> {
  if (typeof globalThis.document === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve, reject) => {
    const input = globalThis.document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      try {
        const content = await readTextFile(file);
        resolve({ name: file.name, content, size: file.size });
      } catch (err) {
        reject(err);
      }
    };
    input.click();
  });
}
