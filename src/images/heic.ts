import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);

export async function readablePhoto(file: File, purpose: 'capture' | 'collage'): Promise<Blob> {
  if (!/\.(heic|heif)$/i.test(file.name) && !/^image\/hei[cf]$/i.test(file.type)) {
    return file;
  }
  if (process.platform !== 'darwin') throw new Error('Export the HEIC photo as JPEG or PNG first.');
  const directory = await mkdtemp(join(tmpdir(), 'image-ledger-heic-'));
  try {
    const source = join(directory, 'photo.heic');
    const collage = purpose === 'collage';
    const output = join(directory, collage ? 'photo.png' : 'photo.jpg');
    const options = collage
      ? ['-Z', '1600', '-s', 'format', 'png']
      : ['-s', 'format', 'jpeg', '-s', 'formatOptions', '95'];
    await writeFile(source, new Uint8Array(await file.arrayBuffer()));
    await execute('/usr/bin/sips', [...options, source, '--out', output], {timeout: 30000});
    const bytes = await readFile(output);
    return new Blob([new Uint8Array(bytes)], {type: collage ? 'image/png' : 'image/jpeg'});
  } catch (cause) {
    throw new Error('Could not convert the HEIC/HEIF photo. Export it as JPEG or PNG and try again.', {cause});
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
}
