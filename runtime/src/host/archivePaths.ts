/**
 * True when an archive entry name can resolve outside the folder it is extracted to.
 * The registry worker refuses the same names on upload (workers/registry-processor/src/zip.ts),
 * but a `.fuse` file that a user copies into the plugins folder skips the registry.
 *
 * Windows takes `\` as a separator, and it removes trailing dots and spaces from each
 * path part, so `.. ` and `...` can act as `..`. A colon names a drive or an NTFS
 * alternate data stream.
 */
export function unsafeEntryName(name: string): boolean {
  const n = name.replace(/\\/g, "/");
  if (n.startsWith("/") || /[\x00-\x1f:]/.test(n)) return true;
  return n.split("/").some((part, i, all) => {
    // A trailing slash marks a directory entry and gives one empty last part.
    if (part === "" && i === all.length - 1) return false;
    return part.replace(/[. ]+$/, "") === "";
  });
}
