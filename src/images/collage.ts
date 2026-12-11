import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);

async function decodePhoto(file: File): Promise<ImageBitmap> {
  if (!/\.(heic|heif)$/i.test(file.name) && !/^image\/hei[cf]$/i.test(file.type)) {
    return createImageBitmap(file);
  }
  if (process.platform !== 'darwin') throw new Error('Export the HEIC photo as JPEG or PNG first.');
  const directory = await mkdtemp(join(tmpdir(), 'image-ledger-collage-'));
  try {
    const source = join(directory, 'photo.heic');
    const output = join(directory, 'photo.png');
    await writeFile(source, new Uint8Array(await file.arrayBuffer()));
    await execute('/usr/bin/sips', ['-Z', '1600', '-s', 'format', 'png', source, '--out', output], {timeout: 30000});
    const bytes = await readFile(output);
    return await createImageBitmap(new Blob([new Uint8Array(bytes)], {type: 'image/png'}));
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
}

export async function createCollage(files: File[]): Promise<File> {
  if (files.length < 2) throw new Error('Select at least two photos for a collage.');
  const ordered = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true}));
  const columns = Math.min(4, Math.ceil(Math.sqrt(files.length)));
  const rows = Math.ceil(files.length / columns);
  const tile = Math.min(1024, Math.floor(8192 / rows));
  if (tile < 64) throw new Error('Select fewer photos for a readable collage.');

  const canvas = document.createElement('canvas');
  canvas.width = columns * tile;
  canvas.height = rows * tile;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not create a canvas for the collage.');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const gutter = Math.max(2, Math.round(tile / 100));
  for (const [index, file] of ordered.entries()) {
    let photo: ImageBitmap;
    try {
      photo = await decodePhoto(file);
    } catch (error) {
      throw new Error(`Cannot read ${file.name}. ${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      const scale = (tile - gutter) / Math.max(photo.width, photo.height);
      const width = photo.width * scale;
      const height = photo.height * scale;
      const x = (index % columns) * tile + (tile - width) / 2;
      const y = Math.floor(index / columns) * tile + (tile - height) / 2;
      ctx.drawImage(photo, x, y, width, height);
    } finally {
      photo.close();
    }
  }
  const jpeg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  if (!jpeg) throw new Error('Could not encode the collage.');
  return new File([jpeg], 'collage.jpg', {type: 'image/jpeg'});
}
