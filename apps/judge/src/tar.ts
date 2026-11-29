/**
 * Zero-dependency POSIX ustar TAR archive builder.
 * Streams compiled binaries & test inputs into ephemeral Docker `--tmpfs /tmp` via stdin,
 * completely eliminating any need for host bind mounts (`-v`) (PA#3 T07 — Chuẩn 8).
 */
export interface TarEntry {
  name: string;
  content: Buffer;
  mode?: number;
}

function writeOctal(buf: Buffer, offset: number, length: number, value: number): void {
  const str = value.toString(8).padStart(length - 1, "0");
  buf.write(str.slice(-(length - 1)), offset, length - 1, "ascii");
  buf[offset + length - 1] = 0;
}

export function createTarArchive(entries: readonly TarEntry[]): Buffer {
  const chunks: Buffer[] = [];

  for (const entry of entries) {
    const header = Buffer.alloc(512, 0);
    header.write(entry.name.slice(0, 99), 0, "utf8");
    writeOctal(header, 100, 8, entry.mode ?? 0o644);
    writeOctal(header, 108, 8, 10001); // uid: runner
    writeOctal(header, 116, 8, 10001); // gid: runner
    writeOctal(header, 124, 12, entry.content.length);
    writeOctal(header, 136, 12, Math.floor(Date.now() / 1000));

    // Checksum placeholder (8 spaces)
    header.fill(0x20, 148, 156);
    header.write("0", 156, 1, "ascii"); // regular file
    header.write("ustar\0", 257, 6, "ascii");
    header.write("00", 263, 2, "ascii");

    let checksum = 0;
    for (let i = 0; i < 512; i++) {
      checksum += header[i]!;
    }
    writeOctal(header, 148, 7, checksum);
    header[155] = 0x20;

    chunks.push(header);
    chunks.push(entry.content);

    const remainder = entry.content.length % 512;
    if (remainder !== 0) {
      chunks.push(Buffer.alloc(512 - remainder, 0));
    }
  }

  // Two 512-byte zero blocks terminate a POSIX tar archive
  chunks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(chunks);
}
