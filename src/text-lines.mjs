export function splitTextLines(text) {
  const value = String(text ?? '');
  if (value === '') return [];
  const lines = value.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}
