/**
 * Hands a file to the browser as a download (feature 008, research R6): an object URL on an
 * `<a download>`, clicked and revoked. A download link is a navigation, not a resource load, so
 * no CSP directive is involved; nothing is sent anywhere.
 */
export function downloadBlob(blob: Blob, fileName: string, doc: Document = document): void {
  const url = URL.createObjectURL(blob);
  const link = doc.createElement("a");
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  doc.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    // Revoked on the next task: Firefox starts the download after the click handler returns.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
