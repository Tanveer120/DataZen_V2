/**
 * Convert a Windows Active Directory binary objectSid / tokenGroups Buffer
 * into its canonical string representation (e.g. S-1-5-21-...).
 */
export function sidToString(buf: Buffer): string {
  if (!Buffer.isBuffer(buf) || buf.length < 8) {
    throw new Error("Invalid SID buffer");
  }
  const revision = buf[0]!;
  const subAuthCount = buf[1]!;
  if (buf.length < 8 + subAuthCount * 4) {
    throw new Error("Truncated SID buffer");
  }
  const authority = buf.readUIntBE(2, 6);
  const subs: string[] = [];
  for (let i = 0; i < subAuthCount; i++) {
    subs.push(buf.readUInt32LE(8 + i * 4).toString());
  }
  return `S-${revision}-${authority}${subs.length > 0 ? `-${subs.join("-")}` : ""}`;
}
