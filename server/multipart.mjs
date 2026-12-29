// Minimal multipart/form-data parser (RFC 7578) for small uploads.
// Browsers pick a boundary that does not occur in the payload, so
// plain buffer scanning is safe here. Returns one entry per part.
export function parseMultipart(body, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;,\s]+))/i.exec(contentType ?? '');
  if (!match) throw new Error('Multipart-Boundary fehlt.');
  const boundary = Buffer.from(`--${match[1] ?? match[2]}`);
  const parts = [];
  let cursor = body.indexOf(boundary);
  while (cursor !== -1) {
    let head = cursor + boundary.length;
    const tail = body.slice(head, head + 2).toString('latin1');
    if (tail === '--') break;
    head += 2;
    const headEnd = body.indexOf('\r\n\r\n', head);
    const next = body.indexOf(boundary, head);
    if (headEnd === -1 || headEnd > next) break;
    const headers = {};
    for (const line of body.slice(head, headEnd).toString('utf8').split('\r\n')) {
      const at = line.indexOf(':');
      if (at > 0) headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
    }
    const disposition = headers['content-disposition'] ?? '';
    const quoted = pattern => {
      const found = pattern.exec(disposition);
      return found ? found[1].replaceAll('\\"', '"').replaceAll('\\\\', '\\') : null;
    };
    parts.push({
      name: quoted(/name="((?:[^"\\]|\\.)*)"/i),
      filename: quoted(/filename="((?:[^"\\]|\\.)*)"/i),
      type: headers['content-type'] ?? null,
      data: body.slice(headEnd + 4, next - 2),
    });
    cursor = next;
  }
  return parts;
}
