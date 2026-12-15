// Small, self-contained maths worksheet. All PDF source is ASCII, so offsets
// in the cross-reference table also equal the string lengths below.
export function pdfFixture(count = 3) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' +
      count +
      ' /Kids [' +
      Array.from({ length: count }, (_, i) => 4 + 2 * i + ' 0 R').join(' ') +
      '] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  for (let n = 1; n <= count; n++) {
    const [w, h] = n % 2 ? [360, 480] : [480, 360];
    const center = w / 2,
      base = h - 182;
    const color = '0.08 0.31 0.22';
    const formula = n % 2 ? 'f\\(x\\) = x\\262 - ' + (n + 3) : 'f\\(x\\) = 2x + ' + n;
    const draw = [
      color + ' rg 22 ' + (h - 52) + ' 32 30 re f',
      'BT /F1 15 Tf 1 1 1 rg 30 ' + (h - 42) + ' Td (' + String(n).padStart(2, '0') + ') Tj ET',
      'BT /F1 20 Tf ' + color + ' rg 67 ' + (h - 44) + ' Td (' + formula + ') Tj ET',
      'q 1 0 0 1 ' + center + ' ' + base + ' cm',
      '0.87 0.90 0.89 RG 0.6 w',
    ];
    for (let x = -132; x <= 132; x += 22) draw.push(x + ' -88 m ' + x + ' 88 l S');
    for (let y = -88; y <= 88; y += 22) draw.push('-132 ' + y + ' m 132 ' + y + ' l S');
    draw.push(
      '0.25 0.31 0.3 RG 1 w -143 0 m 143 0 l 138 3 l 143 0 m 138 -3 l S',
      '0 -98 m 0 99 l 3 94 l 0 99 m -3 94 l S',
      'BT /F1 12 Tf 136 -15 Td (x) Tj ET BT /F1 12 Tf 9 91 Td (y) Tj ET',
      'BT /F1 11 Tf -11 -14 Td (0) Tj ET Q',
      '0.78 0.82 0.8 RG 0.8 w 25 36 m ' + (w - 25) + ' 36 l S',
    );
    const stream = draw.join('\n') + '\n';
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' +
        w +
        ' ' +
        h +
        '] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
        (objects.length + 2) +
        ' 0 R >>',
      '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream',
    );
  }
  let bytes = '%PDF-1.4\n';
  const offsets = ['0000000000 65535 f '];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(String(bytes.length).padStart(10, '0') + ' 00000 n ');
    bytes += i + 1 + ' 0 obj\n' + objects[i] + '\nendobj\n';
  }
  const start = bytes.length;
  bytes += 'xref\n0 ' + offsets.length + '\n' + offsets.join('\n') + '\n';
  bytes += 'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n';
  return Buffer.from(bytes, 'ascii');
}

export function pdfAttachment(count = 3) {
  return { name: 'Задачи.pdf', mimeType: 'application/pdf', buffer: pdfFixture(count) };
}
