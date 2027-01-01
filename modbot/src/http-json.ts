export async function readBoundedJson(response: Response, source: string): Promise<unknown> {
  if (!response.body) throw new Error(`Invalid ${source} response.`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > 65536) throw new Error(`${source} response exceeded the size limit.`);
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error(`Invalid ${source} response.`);
  }
}
