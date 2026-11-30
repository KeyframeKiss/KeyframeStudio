/** Hide the Windows user name (C:\Users\<name>\…) and the home folder in anything shared. */
export function redact(text: string, home?: string) {
  let t = text;
  if (home) {
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // as written, and as it appears inside JSON (backslashes doubled), any case
    for (const h of [home, home.replace(/\\/g, '\\\\')]) t = t.replace(new RegExp(esc(h), 'gi'), '~');
  }
  // C:\Users\<name>, C:/Users/<name> and the JSON-escaped C:\\Users\\<name>
  return t.replace(/([A-Za-z]:(?:\\\\|[\\/])+Users(?:\\\\|[\\/])+)[^\\/\s"']+/gi, '$1<user>');
}
