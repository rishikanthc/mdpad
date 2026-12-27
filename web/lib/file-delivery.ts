/** Test the actual file: platforms support different extensions and MIME types. */
export function canShareFile(file: File): boolean {
  try { return typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) === true; }
  catch { return false; }
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url; link.download = file.name;
  document.body.append(link); link.click(); link.remove();
  // Give mobile browsers time to consume the blob before releasing it.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
